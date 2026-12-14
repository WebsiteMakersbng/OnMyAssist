// Driver preference dispatch (spec 0016): a booking made with saved
// favourite drivers waits hidden from Open jobs, then gives the
// eligible favourites a shared priority window, then opens to every
// eligible driver. The phase and deadline live on the booking row so
// restarts, payment retries, and concurrent workers all see the same
// window. Every transition happens under the request lock (request row
// first, the order the rest of dispatch uses) and reads the database
// UTC clock after the lock is taken.
//
// On an unmigrated database (no favorite_dispatch_* columns) the whole
// feature degrades to ordinary dispatch, like the other Batch probes.
import { sqlDateTime } from './auth.js';
import { isOfferable } from './availability.js';
import { config } from './config.js';
import { query } from './db.js';
import { favoriteIdsFromSnapshot, favoriteWindowMinutes } from './driver-booking.js';
import { bookingNotification } from './notifications.js';
import { inTransaction } from './requests.js';
import { coverageBlocksDispatch } from './pickup-coverage.js';

function cachedProbe(setup) {
  let probe = null;
  return () => {
    if (!probe) {
      probe = setup().catch((error) => { probe = null; throw error; });
    }
    return probe;
  };
}

const requestColumnsProbe = cachedProbe(async () => {
  const rows = await query(
    `SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'service_requests'
       AND COLUMN_NAME IN ('favorite_dispatch_state', 'favorite_dispatch_expires_at', 'favorite_dispatch_opened_at')`,
    [config.db.database]
  );
  return new Set(rows.map((row) => row.name));
});

export async function hasFavoriteDispatchColumns() {
  try {
    const columns = await requestColumnsProbe();
    return columns.has('favorite_dispatch_state')
      && columns.has('favorite_dispatch_expires_at')
      && columns.has('favorite_dispatch_opened_at');
  } catch {
    return false;
  }
}

const assignmentColumnsProbe = cachedProbe(async () => {
  const rows = await query(
    `SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'request_assignments' AND COLUMN_NAME = 'is_favorite_priority'`,
    [config.db.database]
  );
  return new Set(rows.map((row) => row.name));
});

export async function hasFavoritePriorityColumn() {
  try {
    return (await assignmentColumnsProbe()).has('is_favorite_priority');
  } catch {
    return false;
  }
}

// The payment gate, kept local so this module needs no import from the
// payment state machine (which imports this module for its hook).
export const favoriteDispatchAllowed = (booking) => !coverageBlocksDispatch(booking)
  && (booking.payment_method !== 'online' || booking.payment_status === 'paid');

export function parseSnapshot(value) {
  if (!value) return null;
  if (typeof value === 'string') {
    try { return JSON.parse(value); } catch { return null; }
  }
  return value;
}

// Database UTC instant as milliseconds. DATETIME(6) reads come back as
// wall clock strings (dateStrings), so parse them as UTC.
export function dbUtcMs(value) {
  if (value == null) return NaN;
  if (value instanceof Date) return value.getTime();
  const text = String(value);
  return Date.parse(text.includes('T') ? text : `${text.replace(' ', 'T')}Z`);
}

export async function dbNowMs(db) {
  const [[{ now }]] = await db.query('SELECT UTC_TIMESTAMP(6) AS now');
  return dbUtcMs(now);
}

async function auditTx(db, action, requestId, detail) {
  try {
    await db.execute(
      `INSERT INTO admin_audit_log (actor_id, actor_name, actor_role, action, entity_type, entity_id, detail)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [null, 'System', 'system', action, 'request', requestId, JSON.stringify(detail)]
    );
  } catch {
    // Audit tables ride the same migration; a missing trail never
    // blocks the dispatch transition itself.
  }
}

// Moves a priority booking to Open jobs. The caller holds the request
// lock. `reason` distinguishes expiry, all-declined, and no-recipient
// releases in the audit trail. The recorded opened_at is the database
// UTC time of the transition itself, written once and preserved after.
export async function openFavoriteWindowTx(db, request, reason) {
  const nowMs = await dbNowMs(db);
  const openedText = sqlDateTime(new Date(nowMs));
  await db.execute(
    `UPDATE service_requests
     SET favorite_dispatch_state = 'open', favorite_dispatch_opened_at = COALESCE(favorite_dispatch_opened_at, ?)
     WHERE id = ?`,
    [openedText, request.id]
  );
  request.favorite_dispatch_state = 'open';
  request.favorite_dispatch_opened_at = openedText;
  await auditTx(db, 'favorite_dispatch.opened', request.id, { reason });
  return openedText;
}

// Closes the pending priority offers of a booking whose window has
// ended. Caller holds the request lock; assignment rows are locked
// after the request, matching dispatch order everywhere else.
export async function closePriorityOffersTx(db, requestId, { note = 'Offer expired', responded = true } = {}) {
  await db.execute(
    `UPDATE request_assignments
     SET status = 'cancelled', note = ?, responded_at = ${responded ? 'NOW()' : 'responded_at'}
     WHERE request_id = ? AND status = 'pending' AND is_favorite_priority = 1`,
    [note, requestId]
  );
}

// Applies the deadline to a locked priority booking: at or past the
// deadline every pending priority offer closes and the trip opens.
// Returns true when the transition ran.
export async function expireFavoriteWindowTx(db, request) {
  if (request.favorite_dispatch_state !== 'priority') return false;
  const nowMs = await dbNowMs(db);
  const deadlineMs = dbUtcMs(request.favorite_dispatch_expires_at);
  if (!(nowMs >= deadlineMs)) return false;
  await closePriorityOffersTx(db, request.id);
  await openFavoriteWindowTx(db, request, 'expired');
  return true;
}

// Starts the priority window for a locked waiting booking that is open
// and dispatchable. Recipients are the selected drivers passing the
// existing account, exact service, online, and area availability rules
// at this moment; offers are inserted in the same transaction as the
// move to priority, sharing one deadline computed from the database
// clock sampled here. The request stays 'new' with no assignee until a
// driver accepts. With no eligible recipient the trip opens at once.
// Returns { state, recipients: [{ employeeId, assignmentId }], expiresAtIso }.
export async function startFavoriteDispatchTx(db, request) {
  if (!request || request.favorite_dispatch_state !== 'waiting') return null;
  if (request.status !== 'new' || request.assigned_employee_id != null) return null;
  if (!favoriteDispatchAllowed(request)) return null;

  const snapshot = parseSnapshot(request.driver_booking_snapshot);
  const ids = favoriteIdsFromSnapshot(snapshot);
  const nowMs = await dbNowMs(db);
  if (!ids.length) {
    await openFavoriteWindowTx(db, request, 'no_favourites');
    return { state: 'open', recipients: [] };
  }

  const recipients = [];
  for (const employeeId of ids) {
    const [[driver]] = await db.execute(
      `SELECT id FROM users WHERE id = ? AND role = 'employee' AND is_active = 1`,
      [employeeId]
    );
    if (!driver) continue;
    if (!(await isOfferable(employeeId, request.service_id, request.area_id, {
      executor: db, now: new Date(nowMs)
    }))) continue;
    recipients.push(employeeId);
  }

  if (!recipients.length) {
    await openFavoriteWindowTx(db, request, 'no_eligible_recipients');
    return { state: 'open', recipients: [] };
  }

  const minutes = favoriteWindowMinutes(snapshot?.trip?.scheduleAt, nowMs);
  const deadlineMs = nowMs + minutes * 60_000;
  const deadlineText = sqlDateTime(new Date(deadlineMs));
  const offers = [];
  for (const employeeId of recipients) {
    const [result] = await db.execute(
      `INSERT INTO request_assignments (request_id, employee_id, assigned_by, expires_at, is_favorite_priority)
       VALUES (?, ?, NULL, ?, 1)`,
      [request.id, employeeId, deadlineText]
    );
    offers.push({ employeeId, assignmentId: result.insertId });
  }
  await db.execute(
    `UPDATE service_requests
     SET favorite_dispatch_state = 'priority', favorite_dispatch_expires_at = ?
     WHERE id = ?`,
    [deadlineText, request.id]
  );
  request.favorite_dispatch_state = 'priority';
  request.favorite_dispatch_expires_at = deadlineText;
  await auditTx(db, 'favorite_dispatch.started', request.id, {
    expiresAt: new Date(deadlineMs).toISOString(),
    windowMinutes: minutes,
    recipientIds: recipients
  });
  return { state: 'priority', recipients: offers, expiresAtIso: new Date(deadlineMs).toISOString() };
}

// Sends the existing offer notification to each priority recipient.
// Runs after the starting transaction commits; a failure leaves the
// offer visible in the driver's Offers list.
export async function notifyFavoriteOffers(requestId, recipients = []) {
  for (const recipient of recipients) {
    try {
      await bookingNotification(requestId, 'offer_sent', { userId: recipient.employeeId });
    } catch (error) {
      console.warn('Favourite offer notification failed', requestId, error?.code || error?.name || 'Error');
    }
  }
}

// The worker sweep (also run on dispatch reads): retries waiting
// bookings that became dispatchable (for example a payment that
// cleared while no hook ran) and closes expired priority windows.
// Each booking transitions under its own request lock, so concurrent
// workers cannot double-start a window or duplicate offers.
export async function sweepFavoriteDispatch({ limit = 100 } = {}) {
  try {
    if (!(await hasFavoriteDispatchColumns())) return 0;
    const outcomes = [];
    const waiting = await query(
      `SELECT id FROM service_requests
       WHERE favorite_dispatch_state = 'waiting' AND status = 'new' AND assigned_employee_id IS NULL
         AND (payment_method IS NULL OR payment_method <> 'online' OR payment_status = 'paid')
       ORDER BY id ASC LIMIT ?`,
      [Number(limit) || 100]
    ).catch(() => []);
    for (const { id } of waiting) {
      try {
        const outcome = await inTransaction(async (db) => {
          const [[request]] = await db.execute(
            'SELECT * FROM service_requests WHERE id = ? FOR UPDATE', [id]
          );
          if (!request) return null;
          return startFavoriteDispatchTx(db, request);
        });
        if (outcome?.recipients?.length) outcomes.push({ requestId: id, recipients: outcome.recipients });
      } catch (error) {
        console.warn('Favourite dispatch start failed', id, error?.code || error?.name || 'Error');
      }
    }
    const overdue = await query(
      `SELECT id FROM service_requests
       WHERE favorite_dispatch_state = 'priority' AND favorite_dispatch_expires_at <= UTC_TIMESTAMP(6)
       ORDER BY favorite_dispatch_expires_at ASC, id ASC LIMIT ?`,
      [Number(limit) || 100]
    ).catch(() => []);
    for (const { id } of overdue) {
      try {
        await inTransaction(async (db) => {
          const [[request]] = await db.execute(
            'SELECT * FROM service_requests WHERE id = ? FOR UPDATE', [id]
          );
          if (request) await expireFavoriteWindowTx(db, request);
        });
      } catch (error) {
        console.warn('Favourite dispatch expiry failed', id, error?.code || error?.name || 'Error');
      }
    }
    for (const outcome of outcomes) await notifyFavoriteOffers(outcome.requestId, outcome.recipients);
    return outcomes.length;
  } catch (error) {
    console.warn('Favourite dispatch sweep failed', error?.code || error?.name || 'Error');
    return 0;
  }
}

// Marks a cancelled booking's dispatch finished (caller holds the
// request lock). Rows from unmigrated databases lack the column and
// skip silently through the caller's column check.
export async function finishFavoriteDispatchTx(db, request) {
  if (!request || !('favorite_dispatch_state' in request)) return;
  if (['waiting', 'priority', 'open'].includes(request.favorite_dispatch_state)) {
    await db.execute(
      `UPDATE service_requests SET favorite_dispatch_state = 'finished' WHERE id = ?`,
      [request.id]
    );
    request.favorite_dispatch_state = 'finished';
  }
  await closePriorityOffersTx(db, request.id, { note: null, responded: false })
    .catch(() => {});
}
