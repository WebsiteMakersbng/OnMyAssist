// Offer TTL, expiry sweep, and admin SLA (AUD-039). A pending assignment
// carries an expires_at; when it passes with the booking still awaiting a
// reply, the sweep returns the booking to the unassigned queue exactly as
// an employee decline does (assignment closed, request back to 'new' with
// no assignee), notifies the driver, and writes a system audit row.
//
// Expiry timestamps are stored as UTC DATETIME(6) text via sqlDateTime so
// comparisons never depend on the database server timezone (the Batch 2
// session pattern). On an unmigrated database (no expires_at column) the
// sweep is a no-op and assignments simply never expire.
import { sqlDateTime } from './auth.js';
import { writeAudit } from './audit.js';
import { query } from './db.js';
import { enqueueNotification } from './notifications.js';
import { hasAssignmentExpiresAt, inTransaction } from './requests.js';

const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

function positiveMinutes(raw, fallback) {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

// Offer TTL in minutes (OFFER_TTL_MINUTES, default 45).
export function offerTtlMinutes(env = process.env) {
  return positiveMinutes(env.OFFER_TTL_MINUTES, 45);
}

// Shorter TTL for trips scheduled within 2 hours
// (OFFER_TTL_URGENT_MINUTES, default 15).
export function offerTtlUrgentMinutes(env = process.env) {
  return positiveMinutes(env.OFFER_TTL_URGENT_MINUTES, 15);
}

// Minutes a booking may wait before the admin UI flags an SLA breach
// (ADMIN_SLA_MINUTES, default 60). Display only.
export function slaMinutes(env = process.env) {
  return positiveMinutes(env.ADMIN_SLA_MINUTES, 60);
}

function snapshotOf(value) {
  if (!value) return null;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  }
  return value;
}

// Picks the urgent TTL when the trip schedule is within 2 hours (or in
// the past, which is at least as urgent), otherwise the standard TTL.
// Returns the expiry as UTC DATETIME(6) text plus the TTL used.
export function computeOfferExpiry(snapshot, { env = process.env, now = new Date() } = {}) {
  const trip = snapshotOf(snapshot)?.trip;
  const scheduleMs = trip?.scheduleAt ? Date.parse(trip.scheduleAt) : NaN;
  const urgent = Number.isFinite(scheduleMs) && scheduleMs - now.getTime() <= TWO_HOURS_MS;
  const ttlMinutes = urgent ? offerTtlUrgentMinutes(env) : offerTtlMinutes(env);
  const expiresAt = new Date(now.getTime() + ttlMinutes * 60_000);
  return {
    ttlMinutes,
    urgent,
    expiresAtText: sqlDateTime(expiresAt),
    expiresAtIso: expiresAt.toISOString()
  };
}

const SYSTEM_ACTOR = { id: null, display_name: 'System', role: 'system' };

// Returns every pending offer past its expiry whose booking is still
// awaiting that driver's reply to the queue. Accepted assignments are
// never touched (their status is no longer 'pending'). Best-effort:
// failures are logged by code and reported as zero so list reads that
// trigger a sweep never fail because of it. Notifications and the audit
// row are written after each booking's transaction commits.
export async function expireStaleOffers({ now = new Date(), limit = 100 } = {}) {
  try {
    if (!(await hasAssignmentExpiresAt())) return 0;
    const nowText = sqlDateTime(now);
    const candidates = await query(
      `SELECT ra.id AS assignmentId, ra.request_id AS requestId, ra.employee_id AS employeeId
       FROM request_assignments ra JOIN service_requests r ON r.id = ra.request_id
       WHERE ra.status = 'pending' AND ra.expires_at IS NOT NULL AND ra.expires_at <= ?
         AND r.status = 'assigned'
       ORDER BY ra.expires_at ASC, ra.id ASC LIMIT ?`,
      [nowText, Number(limit) || 100]
    ).catch(() => []);
    let expired = 0;
    for (const candidate of candidates) {
      try {
        const outcome = await inTransaction(async (db) => {
          // Lock in the dispatch order: request first, then assignment.
          const [[request]] = await db.execute(
            'SELECT status, assigned_employee_id FROM service_requests WHERE id = ? FOR UPDATE',
            [candidate.requestId]
          );
          if (!request || request.status !== 'assigned'
            || request.assigned_employee_id !== candidate.employeeId) return null;
          const [[assignment]] = await db.execute(
            'SELECT id, status, expires_at FROM request_assignments WHERE id = ? FOR UPDATE',
            [candidate.assignmentId]
          );
          if (!assignment || assignment.status !== 'pending') return null;
          const expiresMs = assignment.expires_at instanceof Date
            ? assignment.expires_at.getTime()
            : Date.parse(String(assignment.expires_at).replace(' ', 'T') + 'Z');
          if (!(expiresMs <= now.getTime())) return null;
          // Decline semantics for the booking (employee.js decline path):
          // close out the assignment and return the request to 'new' with
          // no assignee. The assignment itself is 'cancelled', not
          // 'declined', so the driver is not marked as having refused and
          // can be offered the job again.
          await db.execute(
            "UPDATE request_assignments SET status = 'cancelled', note = 'Offer expired', responded_at = NOW() WHERE id = ?",
            [assignment.id]
          );
          await db.execute(
            "UPDATE service_requests SET status = 'new', assigned_employee_id = NULL WHERE id = ?",
            [candidate.requestId]
          );
          return { assignmentId: assignment.id };
        });
        if (!outcome) continue;
        expired += 1;
        try {
          await enqueueNotification({
            userId: candidate.employeeId,
            type: 'offer_expired',
            data: { requestId: candidate.requestId }
          });
        } catch {
          // Best-effort only; the booking is already back in the queue.
        }
        await writeAudit(SYSTEM_ACTOR, 'offer.expired', 'request', candidate.requestId, {
          assignmentId: outcome.assignmentId,
          employeeId: candidate.employeeId
        });
      } catch (error) {
        console.warn('Offer expiry failed', error?.code || error?.name || 'Error');
      }
    }
    return expired;
  } catch (error) {
    console.warn('Offer expiry sweep failed', error?.code || error?.name || 'Error');
    return 0;
  }
}
