import { Router } from 'express';
import { query } from '../db.js';
import { employeeServices } from '../employee-services.js';
import { requireRole } from '../middleware.js';
import {
  hasAssignmentExpiresAt, inTransaction, loadEmployeeAssignments, loadRequests,
  parseAssignmentCursor, parseHistoryDays, parsePageLimit, requestReference
} from '../requests.js';
import { bookingNotification, enqueueNotification, vapidConfigured } from '../notifications.js';
import { computeOfferExpiry, expireStaleOffers } from '../offers.js';
import { createRequestIssue, fileRequestIssue } from '../request-issues.js';
import { writeAudit } from '../audit.js';
import { dispatchAllowed } from '../driver-payment-state.js';
import {
  completeGateMs, generateTripOtp, hasAssignmentColumn, hasAvailabilityWindowsTable,
  hasPushSubscriptionsTable, hasTripOtpColumns, hashTripOtp, isOfferable,
  loadAvailabilityWindows, nextOfferableLabel, startGateMs, tripOtpExpiry,
  tripOtpMatches, windowCoversNow
} from '../availability.js';
import { applyCollection } from '../driver-payment-state.js';
import {
  closePriorityOffersTx, expireFavoriteWindowTx, hasFavoriteDispatchColumns,
  hasFavoritePriorityColumn, openFavoriteWindowTx, sweepFavoriteDispatch
} from '../favorite-dispatch.js';
import { commissionFor, driverShareFor, payoutColumns, platformCommissionPercent } from '../payout-core.js';
import { coverageBlocksDispatch, hasPickupCoverageColumns, isApprovedException } from '../pickup-coverage.js';
import { hasRatingsTable, ratingSummary } from '../user-depth.js';
import {
  hasRequestLocationsTable, LOCATION_SHARING_STATUSES, locationFromRow, validateLocationBody
} from '../request-locations.js';

export const employeeRouter = Router();

employeeRouter.use(requireRole('employee'));

function parseId(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value))) return null;
  const id = Number(value);
  return Number.isInteger(id) && id > 0 && id <= 4294967295 ? id : null;
}

employeeRouter.get('/availability', async (req, res, next) => {
  try {
    const services = await employeeServices([req.user.id]);
    return res.json({ services: services.get(req.user.id) });
  } catch (error) {
    return next(error);
  }
});

employeeRouter.put('/availability', async (req, res, next) => {
  const employeeId = req.user.id;
  const serviceId = parseId(req.body?.serviceId);
  const isOnline = req.body?.isOnline;
  if (!serviceId || typeof isOnline !== 'boolean') {
    return res.status(400).json({ error: 'Choose a service and an availability setting.' });
  }
  try {
    const outcome = await inTransaction(async (db) => {
      const [[employee]] = await db.execute('SELECT is_active FROM users WHERE id = ? FOR UPDATE', [employeeId]);
      if (!employee?.is_active) return { status: 401, error: 'Sign in again.' };
      const [[service]] = await db.execute(
        `SELECT s.is_active FROM employee_services es JOIN services s ON s.id = es.service_id
         WHERE es.employee_id = ? AND es.service_id = ? FOR UPDATE`,
        [employeeId, serviceId]
      );
      if (!service || (isOnline && !service.is_active)) {
        return { status: 409, error: 'This service is unavailable for your account.' };
      }
      // Offline guard (AUD-011): pending offers and active jobs must be
      // finished or handed back before going offline.
      if (!isOnline) {
        const [[open]] = await db.execute(
          `SELECT COUNT(*) AS n FROM request_assignments ra
           JOIN service_requests r ON r.id = ra.request_id
           WHERE ra.employee_id = ? AND r.assigned_employee_id = ?
             AND ((ra.status = 'pending' AND r.status = 'assigned')
               OR (ra.status = 'accepted' AND r.status IN ('accepted', 'in_progress')))`,
          [employeeId, employeeId]
        );
        const openCount = Number(open?.n ?? 0);
        if (openCount > 0) {
          return {
            status: 409,
            error: `You have ${openCount} pending or active ${openCount === 1 ? 'job' : 'jobs'}. Finish or hand back ${openCount === 1 ? 'it' : 'them'} before going offline.`
          };
        }
      }
      await db.execute('UPDATE employee_services SET is_online = ? WHERE employee_id = ? AND service_id = ?', [
        Number(isOnline), employeeId, serviceId
      ]);
      return null;
    });
    if (outcome) return res.status(outcome.status).json({ error: outcome.error });
    const services = await employeeServices([employeeId]);
    return res.json({ services: services.get(employeeId) });
  } catch (error) {
    return next(error);
  }
});

// Everything offered to or taken on by this employee, grouped for the dashboard.
employeeRouter.get('/assignments', async (req, res, next) => {
  let cursor = null;
  if (req.query.cursor !== undefined) {
    cursor = parseAssignmentCursor(req.query.cursor);
    if (!cursor) return res.status(400).json({ error: 'Validation failed', details: { cursor: 'Send a valid pagination cursor.' } });
  }
  try {
    // Favourite dispatch transitions run before reads (spec 0016), then
    // stale ordinary offers expire back to the queue (AUD-039).
    await sweepFavoriteDispatch();
    await expireStaleOffers();
    res.json(await loadEmployeeAssignments(req.user.id, {
      limit: parsePageLimit(req.query.limit),
      cursor,
      historyDays: parseHistoryDays(req.query.historyDays)
    }));
  } catch (error) {
    next(error);
  }
});

/* ---------- Availability windows (AUD-011) ---------- */

employeeRouter.get('/availability-windows', async (req, res, next) => {
  try {
    if (!(await hasAvailabilityWindowsTable().catch(() => false))) {
      return res.status(503).json({ error: 'Availability windows are unavailable until the database migration has run.' });
    }
    const [windows, areas] = await Promise.all([
      loadAvailabilityWindows(req.user.id),
      query('SELECT id, name FROM areas ORDER BY name ASC')
    ]);
    res.json({ windows, areas, nextOfferable: nextOfferableLabel(windows) });
  } catch (error) {
    return next(error);
  }
});

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;

employeeRouter.put('/availability-windows', async (req, res, next) => {
  const rawWindows = req.body?.windows;
  const errors = {};
  const windows = [];
  if (!Array.isArray(rawWindows)) {
    errors.windows = 'Send a list of availability windows.';
  } else if (rawWindows.length > 28) {
    errors.windows = 'Keep your weekly schedule to 28 windows or fewer.';
  } else {
    rawWindows.forEach((entry, index) => {
      const weekday = Number(entry?.weekday);
      const startMatch = TIME_RE.exec(String(entry?.startTime || ''));
      const endMatch = TIME_RE.exec(String(entry?.endTime || ''));
      const areaId = entry?.areaId == null || entry?.areaId === '' ? null : parseId(entry.areaId);
      const startTime = startMatch ? `${startMatch[1]}:${startMatch[2]}:${startMatch[3] ?? '00'}` : null;
      const endTime = endMatch ? `${endMatch[1]}:${endMatch[2]}:${endMatch[3] ?? '00'}` : null;
      if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) errors[`windows.${index}.weekday`] = 'Choose a day of the week.';
      if (!startTime) errors[`windows.${index}.startTime`] = 'Enter a start time as HH:MM.';
      if (!endTime) errors[`windows.${index}.endTime`] = 'Enter an end time as HH:MM.';
      if (startTime && endTime && startTime >= endTime) errors[`windows.${index}.endTime`] = 'The end time must be after the start time.';
      if (entry?.areaId != null && entry?.areaId !== '' && !areaId) errors[`windows.${index}.areaId`] = 'Choose an area.';
      windows.push({ weekday, startTime, endTime, areaId });
    });
  }
  if (Object.keys(errors).length) {
    return res.status(400).json({ error: 'Validation failed', details: errors });
  }
  try {
    if (!(await hasAvailabilityWindowsTable().catch(() => false))) {
      return res.status(503).json({ error: 'Availability windows are unavailable until the database migration has run.' });
    }
    for (const window of windows) {
      if (window.areaId && !(await query('SELECT id FROM areas WHERE id = ?', [window.areaId])).length) {
        return res.status(400).json({ error: 'Validation failed', details: { 'windows.areaId': 'That area no longer exists.' } });
      }
    }
    await inTransaction(async (db) => {
      await db.execute('DELETE FROM employee_availability_windows WHERE employee_id = ?', [req.user.id]);
      for (const window of windows) {
        await db.execute(
          'INSERT INTO employee_availability_windows (employee_id, weekday, start_time, end_time, area_id) VALUES (?, ?, ?, ?, ?)',
          [req.user.id, window.weekday, window.startTime, window.endTime, window.areaId]
        );
      }
    });
    const saved = await loadAvailabilityWindows(req.user.id);
    const areas = await query('SELECT id, name FROM areas ORDER BY name ASC');
    return res.json({ windows: saved, areas, nextOfferable: nextOfferableLabel(saved) });
  } catch (error) {
    return next(error);
  }
});

/* ---------- Open-request queue (AUD-046) ---------- */

const DISPATCH_ALLOWED_SQL = `(r.payment_method IS NULL OR r.payment_method <> 'online' OR r.payment_status = 'paid')`;
const DECLINED_BY_ME_SQL = `NOT EXISTS (
  SELECT 1 FROM request_assignments dra
  WHERE dra.request_id = r.id AND dra.employee_id = ?
    AND (dra.status = 'declined' OR (dra.status = 'cancelled' AND dra.note = 'Offer expired'))
)`;

employeeRouter.get('/open-requests', async (req, res, next) => {
  try {
    await sweepFavoriteDispatch();
    await expireStaleOffers();
    const [employee] = await query('SELECT area_id FROM users WHERE id = ?', [req.user.id]);
    const services = await query(
      `SELECT es.service_id FROM employee_services es JOIN services s ON s.id = es.service_id
       WHERE es.employee_id = ? AND es.is_online = 1 AND s.is_active = 1`,
      [req.user.id]
    );
    if (!services.length) return res.json({ requests: [], online: false });
    const windows = await loadAvailabilityWindows(req.user.id).catch(() => null);
    const allowedAreas = new Set();
    if (employee?.area_id != null) allowedAreas.add(Number(employee.area_id));
    for (const window of windows ?? []) if (window.areaId != null) allowedAreas.add(Number(window.areaId));

    const favCols = await hasFavoriteDispatchColumns();
    const covCols = await hasPickupCoverageColumns();
    const conditions = [
      "r.status = 'new'",
      `r.service_id IN (${services.map(() => '?').join(',')})`,
      DISPATCH_ALLOWED_SQL,
      // Pending pickup coverage stays hidden from drivers (spec 0017).
      ...(covCols ? ["(r.pickup_coverage_state IS NULL OR r.pickup_coverage_state = 'approved')"] : []),
      // Favourite bookings appear only once their window opens
      // (spec 0016); from then on an earlier decline or silence does
      // not block this driver. Ordinary bookings keep the declined
      // exclusion.
      ...(favCols
        ? ["(r.favorite_dispatch_state IS NULL OR r.favorite_dispatch_state = 'open')",
           `(r.favorite_dispatch_state = 'open' OR ${DECLINED_BY_ME_SQL})`]
        : [DECLINED_BY_ME_SQL])
    ];
    // Placeholder order in the SQL: services, declined-by-me, then areas.
    const params = [...services.map((service) => service.service_id), req.user.id];
    if (allowedAreas.size) {
      // Approved exceptions skip the home-area filter (spec 0017).
      conditions.push(`(r.area_id IN (${[...allowedAreas].map(() => '?').join(',')})${covCols ? " OR r.pickup_coverage_state = 'approved'" : ''})`);
      params.push(...allowedAreas);
    }
    const loaded = await loadRequests(conditions.join(' AND '), params, { limit: 100 });
    // The selected favourite list never reaches driver payloads.
    for (const request of loaded) {
      if (request.driverBookingSnapshot) {
        delete request.driverBookingSnapshot.favoriteEmployeeIds;
        delete request.driverBookingSnapshot.favoriteEmployeeId;
      }
    }
    const requests = windows?.length
      ? loaded.filter((request) => windowCoversNow(
        windows, request.area?.id ?? null, new Date(), request.pickupCoverageState === 'approved'
      ))
      : loaded;
    return res.json({ requests, online: true });
  } catch (error) {
    return next(error);
  }
});

employeeRouter.post('/open-requests/:id/claim', async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Request not found' });
  try {
    await sweepFavoriteDispatch();
    await expireStaleOffers();
    const hasExpires = await hasAssignmentExpiresAt().catch(() => false);
    const favCols = await hasFavoriteDispatchColumns();
    const covCols = await hasPickupCoverageColumns();
    const outcome = await inTransaction(async (db) => {
      // Same lock order as admin dispatch: request first, then assignment.
      const [[request]] = await db.execute(
        `SELECT id, status, service_id, area_id, assigned_employee_id, payment_method,
                payment_status, driver_booking_snapshot
                ${favCols ? ', favorite_dispatch_state, favorite_dispatch_expires_at' : ''}
                ${covCols ? ', pickup_coverage_state' : ''}
         FROM service_requests WHERE id = ? FOR UPDATE`,
        [id]
      );
      if (!request) return { status: 404, error: 'Request not found' };
      if (request.status !== 'new') return { status: 409, error: 'This job is no longer open.' };
      if (!dispatchAllowed(request)) return { status: 409, error: 'This booking is not ready to claim yet.' };
      // Claim is the ordinary dispatch path only (spec 0016): favourite
      // bookings in waiting, priority, or open refuse here. An overdue
      // priority window opens under this lock first.
      if (favCols && ['waiting', 'priority', 'open'].includes(request.favorite_dispatch_state)) {
        if (request.favorite_dispatch_state === 'priority') {
          await expireFavoriteWindowTx(db, request);
        }
        return { status: 409, error: 'This booking is being handled through favourite driver dispatch.' };
      }
      const [[declined]] = await db.execute(
        `SELECT id FROM request_assignments
         WHERE request_id = ? AND employee_id = ?
           AND (status = 'declined' OR (status = 'cancelled' AND note = 'Offer expired')) LIMIT 1`,
        [id, req.user.id]
      );
      if (declined) return { status: 409, error: 'You already passed on this job.' };
      if (!request.service_id
        || !(await isOfferable(req.user.id, request.service_id, request.area_id, {
          executor: db, ignoreWindowArea: isApprovedException(request)
        }))) {
        return { status: 409, error: 'You are not available for this job right now. Go online and check your availability windows.' };
      }
      const expiry = hasExpires ? computeOfferExpiry(request.driver_booking_snapshot) : null;
      let assignmentId;
      if (expiry) {
        const [result] = await db.execute(
          'INSERT INTO request_assignments (request_id, employee_id, assigned_by, expires_at) VALUES (?, ?, NULL, ?)',
          [id, req.user.id, expiry.expiresAtText]
        );
        assignmentId = result.insertId;
      } else {
        const [result] = await db.execute(
          'INSERT INTO request_assignments (request_id, employee_id, assigned_by) VALUES (?, ?, NULL)',
          [id, req.user.id]
        );
        assignmentId = result.insertId;
      }
      await db.execute(
        "UPDATE service_requests SET status = 'assigned', assigned_employee_id = ? WHERE id = ?",
        [req.user.id, id]
      );
      return { assignmentId };
    });
    if (outcome?.error) return res.status(outcome.status).json({ error: outcome.error });
    await writeAudit(req, 'request.claimed', 'request', id, { assignmentId: outcome.assignmentId, employeeId: req.user.id });
    return res.json({ ok: true, assignmentId: outcome.assignmentId });
  } catch (error) {
    return next(error);
  }
});

// Full Open jobs eligibility (spec 0016): the same service, online,
// area, and window rules the Open jobs list applies, rechecked at
// acceptance time inside the request lock.
async function isOpenJobsEligible(db, employeeId, request) {
  const approved = isApprovedException(request);
  if (!request.service_id
    || !(await isOfferable(employeeId, request.service_id, request.area_id, {
      executor: db, ignoreWindowArea: approved
    }))) {
    return false;
  }
  // Approved exceptions skip the home-area and window-area filters.
  if (approved) return true;
  const [[employee]] = await db.execute('SELECT area_id FROM users WHERE id = ?', [employeeId]);
  const windows = await loadAvailabilityWindows(employeeId, db).catch(() => null);
  const allowedAreas = new Set();
  if (employee?.area_id != null) allowedAreas.add(Number(employee.area_id));
  for (const window of windows ?? []) if (window.areaId != null) allowedAreas.add(Number(window.areaId));
  if (!allowedAreas.size) return true;
  return request.area_id != null && allowedAreas.has(Number(request.area_id));
}

// Direct Open jobs acceptance for favourite bookings whose window has
// opened (spec 0016). The request lock serializes competing accepts,
// the priority offer path, expiry, and cancellation, so exactly one
// driver wins and only that driver lands on the schedule.
employeeRouter.post('/open-requests/:id/accept', async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Request not found' });
  try {
    const favCols = await hasFavoriteDispatchColumns();
    const covCols = await hasPickupCoverageColumns();
    if (!favCols && !covCols) {
      return res.status(409).json({ error: 'This booking cannot be accepted here yet.' });
    }
    const otpColumns = await hasTripOtpColumns().catch(() => false);
    const outcome = await inTransaction(async (db) => {
      const [[request]] = await db.execute(
        `SELECT id, status, service_id, area_id, assigned_employee_id, payment_method,
                payment_status, driver_booking_snapshot
                ${favCols ? ', favorite_dispatch_state, favorite_dispatch_expires_at, favorite_dispatch_opened_at' : ''}
                ${covCols ? ', pickup_coverage_state' : ''}
                ${otpColumns ? ', trip_otp_hash' : ''}
         FROM service_requests WHERE id = ? FOR UPDATE`,
        [id]
      );
      if (!request) return { status: 404, error: 'Request not found' };
      // A repeat from the winning driver returns their acceptance
      // without a second assignment or trip code.
      if (request.assigned_employee_id === req.user.id && request.status === 'accepted') {
        const [[accepted]] = await db.execute(
          `SELECT id FROM request_assignments WHERE request_id = ? AND employee_id = ? AND status = 'accepted' LIMIT 1`,
          [id, req.user.id]
        );
        if (accepted) return { assignmentId: accepted.id, repeat: true };
      }
      if (request.status !== 'new') return { status: 409, error: 'This job is no longer open.' };
      if (!dispatchAllowed(request)) return { status: 409, error: 'This booking is not ready to accept yet.' };
      // Approved pickup exceptions enter general dispatch directly and
      // skip the favourite-window requirement (spec 0017).
      if (!isApprovedException(request)) {
        if (request.favorite_dispatch_state === 'priority') {
          const opened = await expireFavoriteWindowTx(db, request);
          if (!opened) {
            return { status: 409, error: 'This booking is reserved for the customer favourite drivers right now.' };
          }
        }
        if (request.favorite_dispatch_state !== 'open') {
          return { status: 409, error: 'This booking is not open to eligible drivers yet.' };
        }
      }
      if (!(await isOpenJobsEligible(db, req.user.id, request))) {
        return { status: 409, error: 'You are not available for this job right now. Go online and check your availability windows.' };
      }
      const [result] = await db.execute(
        'INSERT INTO request_assignments (request_id, employee_id, assigned_by) VALUES (?, ?, NULL)',
        [id, req.user.id]
      );
      await db.execute(
        `UPDATE request_assignments SET status = 'accepted', responded_at = NOW() WHERE id = ?`,
        [result.insertId]
      );
      await db.execute(
        `UPDATE service_requests SET status = 'accepted', assigned_employee_id = ? WHERE id = ?`,
        [req.user.id, id]
      );
      if (otpColumns) {
        const code = generateTripOtp();
        await db.execute(
          'UPDATE service_requests SET trip_otp_hash = ?, trip_otp_code = ?, trip_otp_expires_at = ? WHERE id = ?',
          [hashTripOtp(code), code, tripOtpExpiry(request.driver_booking_snapshot), id]
        );
      }
      await closePriorityOffersTx(db, id, { note: 'Trip filled' }).catch(() => {});
      if ('favorite_dispatch_state' in request) {
        await db.execute(
          `UPDATE service_requests SET favorite_dispatch_state = 'finished' WHERE id = ?`, [id]
        );
      }
      return { assignmentId: result.insertId };
    });
    if (outcome?.error) return res.status(outcome.status).json({ error: outcome.error });
    if (!outcome.repeat) {
      await writeAudit(req, 'favorite_dispatch.accepted', 'request', id, {
        assignmentId: outcome.assignmentId, employeeId: req.user.id, via: 'open_jobs'
      });
      try {
        await bookingNotification(id, 'offer_accepted', {});
      } catch {
        // Best-effort only; the acceptance has committed.
      }
    }
    return res.json({
      ok: true, assignmentId: outcome.assignmentId, status: 'accepted', requestStatus: 'accepted'
    });
  } catch (error) {
    return next(error);
  }
});

/* ---------- Push subscriptions (AUD-075) ---------- */

employeeRouter.get('/push-vapid-key', async (req, res) => {
  res.json({ publicKey: vapidConfigured() ? process.env.VAPID_PUBLIC_KEY : null });
});

employeeRouter.post('/push-subscriptions', async (req, res, next) => {
  const endpoint = String(req.body?.endpoint || '').trim();
  const p256dh = String(req.body?.p256dh || '').trim();
  const auth = String(req.body?.auth || '').trim();
  const userAgent = req.body?.userAgent ? String(req.body.userAgent).slice(0, 255) : null;
  if (!endpoint.startsWith('http') || endpoint.length > 512) {
    return res.status(400).json({ error: 'Send a valid push endpoint.' });
  }
  if (!p256dh || p256dh.length > 255 || !auth || auth.length > 255) {
    return res.status(400).json({ error: 'Send valid subscription keys.' });
  }
  try {
    if (!(await hasPushSubscriptionsTable().catch(() => false))) {
      return res.status(503).json({ error: 'Push subscriptions are unavailable until the database migration has run.' });
    }
    await query(
      `INSERT INTO push_subscriptions (employee_id, endpoint, p256dh, auth, user_agent)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE employee_id = VALUES(employee_id), p256dh = VALUES(p256dh),
         auth = VALUES(auth), user_agent = VALUES(user_agent)`,
      [req.user.id, endpoint, p256dh, auth, userAgent]
    );
    return res.status(201).json({ ok: true });
  } catch (error) {
    return next(error);
  }
});

employeeRouter.delete('/push-subscriptions', async (req, res, next) => {
  const endpoint = String(req.body?.endpoint || req.query?.endpoint || '').trim();
  if (!endpoint) return res.status(400).json({ error: 'Send the push endpoint to remove.' });
  try {
    if (!(await hasPushSubscriptionsTable().catch(() => false))) {
      return res.status(503).json({ error: 'Push subscriptions are unavailable until the database migration has run.' });
    }
    await query('DELETE FROM push_subscriptions WHERE employee_id = ? AND endpoint = ?', [req.user.id, endpoint]);
    return res.json({ ok: true });
  } catch (error) {
    return next(error);
  }
});

// Report an issue on a job currently assigned to this driver (AUD-042).
// Another driver's booking reads as absent.
employeeRouter.post('/requests/:id/issues', async (req, res, next) => {
  try {
    return await fileRequestIssue(req, res, {
      authorize: async (requestId, user) => {
        const rows = await query(
          'SELECT id FROM service_requests WHERE id = ? AND assigned_employee_id = ?',
          [requestId, user.id]
        );
        return rows.length ? 'employee' : null;
      }
    });
  } catch (error) {
    return next(error);
  }
});

// Live location share (AUD-051): the assigned driver posts their latest
// ping while the job is accepted/in-progress; the booking owner reads it
// in that same window (customer.js). Another driver's booking reads as
// absent; a pending offer refuses until acceptance, mirroring the trip
// OTP visibility window.
employeeRouter.post('/requests/:id/location', async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Request not found.' });
  const { errors, values } = validateLocationBody(req.body);
  if (Object.keys(errors).length) {
    return res.status(400).json({ error: 'Validation failed', details: errors });
  }
  try {
    if (!(await hasRequestLocationsTable().catch(() => false))) {
      return res.status(503).json({ error: 'Live location is unavailable until the database migration has run.' });
    }
    const outcome = await inTransaction(async (db) => {
      const [[request]] = await db.execute(
        'SELECT status FROM service_requests WHERE id = ? AND assigned_employee_id = ? FOR UPDATE',
        [id, req.user.id]
      );
      if (!request) return { status: 404, error: 'Request not found.' };
      if (!LOCATION_SHARING_STATUSES.includes(request.status)) {
        return { status: 409, error: 'Location sharing opens once you have accepted the job and closes when it finishes.' };
      }
      const [[assignment]] = await db.execute(
        "SELECT id FROM request_assignments WHERE request_id = ? AND employee_id = ? AND status = 'accepted' LIMIT 1",
        [id, req.user.id]
      );
      if (!assignment) return { status: 409, error: 'This job is no longer assigned to you.' };
      await db.execute(
        `INSERT INTO request_locations (request_id, employee_id, lat, lng, accuracy_m)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE employee_id = VALUES(employee_id), lat = VALUES(lat),
           lng = VALUES(lng), accuracy_m = VALUES(accuracy_m), created_at = CURRENT_TIMESTAMP`,
        [id, req.user.id, values.lat, values.lng, values.accuracyM]
      );
      const [[row]] = await db.execute(
        `SELECT lat, lng, accuracy_m, UNIX_TIMESTAMP(created_at) AS shared_at_seconds
         FROM request_locations WHERE request_id = ?`,
        [id]
      );
      return { location: locationFromRow(row) };
    });
    if (outcome.error) return res.status(outcome.status).json({ error: outcome.error });
    return res.json(outcome);
  } catch (error) {
    return next(error);
  }
});

// Own payouts plus completed, paid jobs still waiting for a payout (AUD-009).
// Voided rows stay listed flagged; they never count toward totals and their
// jobs return to the pending-to-pay list (AUD-037).
employeeRouter.get('/payouts', async (req, res, next) => {
  try {
    const columns = await payoutColumns();
    const has = (column) => columns.has(column);
    const percent = platformCommissionPercent();
    const employeeId = req.user.id;
    const payoutRows = await query(
      `SELECT p.request_id AS id, r.service_name AS serviceName, r.price_amount AS bookingTotal,
        p.amount, UNIX_TIMESTAMP(p.paid_at) AS paidAtSeconds,
        ${has('payment_method') ? 'p.payment_method AS payoutMethod,' : 'NULL AS payoutMethod,'}
        ${has('payment_reference') ? 'p.payment_reference AS payoutReference,' : 'NULL AS payoutReference,'}
        ${has('voided_at') ? 'p.voided_at AS voidedAt,' : 'NULL AS voidedAt,'}
        ${has('void_reason') ? 'p.void_reason AS voidReason,' : 'NULL AS voidReason,'}
        ${has('override_reason') ? 'p.override_reason AS overrideReason' : 'NULL AS overrideReason'}
       FROM employee_payouts p JOIN service_requests r ON r.id = p.request_id
       WHERE p.employee_id = ?
       ORDER BY p.paid_at DESC, p.request_id DESC`,
      [employeeId]
    );
    const pendingRows = await query(
      `SELECT r.id, r.service_name AS serviceName, r.price_amount AS bookingTotal,
        r.payment_method AS paymentMethod, r.payment_status AS paymentStatus
       FROM service_requests r
       WHERE r.status = 'completed' AND r.assigned_employee_id = ? AND r.payment_status = 'paid'
         AND NOT EXISTS (SELECT 1 FROM employee_payouts p WHERE p.request_id = r.id${has('voided_at') ? ' AND p.voided_at IS NULL' : ''})
       ORDER BY r.id DESC`,
      [employeeId]
    );
    const withCommission = (job) => ({
      ...job,
      reference: requestReference(job.id),
      commissionAmount: commissionFor(job.bookingTotal, percent),
      driverShareAmount: driverShareFor(job.bookingTotal, percent)
    });
    const payouts = payoutRows.map(({ paidAtSeconds, ...row }) => ({
      ...withCommission(row), amount: Number(row.amount), paidAt: new Date(Number(paidAtSeconds) * 1000).toISOString()
    }));
    const pending = pendingRows.map(withCommission);
    const activePayouts = payouts.filter((row) => !row.voidedAt);
    const grossBooked = pending.reduce((sum, job) => sum + Number(job.bookingTotal), 0)
      + activePayouts.reduce((sum, row) => sum + Number(row.bookingTotal), 0);
    const paidOut = activePayouts.reduce((sum, row) => sum + Number(row.amount), 0);
    const pendingTotal = pending.reduce((sum, job) => sum + job.driverShareAmount, 0);
    res.json({
      payouts,
      pending,
      totals: {
        grossBooked,
        paidOut,
        pending: pendingTotal,
        commissionPercent: percent
      }
    });
  } catch (error) {
    next(error);
  }
});

// Own trip-rating aggregate (AUD-044): average stars and rating count
// across completed trips customers rated.
employeeRouter.get('/ratings-summary', async (req, res, next) => {
  try {
    if (!(await hasRatingsTable().catch(() => false))) {
      return res.status(503).json({ error: 'Ratings are unavailable until the database migration has run.' });
    }
    const [row] = await query(
      'SELECT COUNT(*) AS count, AVG(stars) AS average FROM ratings WHERE employee_id = ?',
      [req.user.id]
    );
    return res.json({ summary: ratingSummary(row?.count, row?.average) });
  } catch (error) {
    return next(error);
  }
});

// Priority offer responses (spec 0016): the request lock is already
// held and the assignment row is locked by the caller. Acceptance
// reuses the ordinary acceptance work (assignment accepted, request
// accepted with this driver, trip code, finished dispatch phase) and
// closes the remaining priority offers. The final decline opens the
// trip to all eligible drivers in the same transaction.
async function actPriority(db, assignment, { userId, action, note }) {
  const closed = { status: 409, error: 'This offer is no longer available.' };
  if (action === 'accept' && assignment.status === 'accepted'
    && assignment.assigned_employee_id === userId
    && ['accepted', 'in_progress'].includes(assignment.request_status)) {
    return {
      status: 'accepted', requestStatus: assignment.request_status,
      requestId: assignment.request_id, assignmentId: assignment.id,
      favoriteAccepted: true, favoriteRepeat: true, favoriteHandled: true
    };
  }
  if (assignment.favorite_dispatch_state === 'priority') {
    const opened = await expireFavoriteWindowTx(db, {
      id: assignment.request_id,
      favorite_dispatch_state: assignment.favorite_dispatch_state,
      favorite_dispatch_expires_at: assignment.favorite_dispatch_expires_at
    });
    if (opened) {
      return { status: 409, error: 'This favourite offer has expired. The trip is now open to eligible drivers.' };
    }
  }
  if (assignment.status !== 'pending' || assignment.favorite_dispatch_state !== 'priority'
    || assignment.request_status !== 'new') return closed;
  if (!dispatchAllowed(assignment)) {
    return { status: 409, error: 'This booking is not ready to accept yet.' };
  }
  if (action === 'accept') {
    const [[service]] = await db.execute(
      'SELECT service_id FROM employee_services WHERE employee_id = ? AND service_id = ? FOR UPDATE',
      [userId, assignment.service_id]
    );
    if (!service) return { status: 409, error: 'This job offer is no longer available for your service.' };
    await db.execute("UPDATE request_assignments SET status = 'accepted', responded_at = NOW() WHERE id = ?", [assignment.id]);
    await db.execute(
      "UPDATE service_requests SET status = 'accepted', assigned_employee_id = ? WHERE id = ?",
      [userId, assignment.request_id]
    );
    if (assignment.otp_columns) {
      const code = generateTripOtp();
      await db.execute(
        'UPDATE service_requests SET trip_otp_hash = ?, trip_otp_code = ?, trip_otp_expires_at = ? WHERE id = ?',
        [hashTripOtp(code), code, tripOtpExpiry(assignment.driver_booking_snapshot), assignment.request_id]
      );
    }
    await closePriorityOffersTx(db, assignment.request_id, { note: 'Trip filled' });
    await db.execute(
      `UPDATE service_requests SET favorite_dispatch_state = 'finished' WHERE id = ?`,
      [assignment.request_id]
    );
    return {
      status: 'accepted', requestStatus: 'accepted',
      requestId: assignment.request_id, assignmentId: assignment.id,
      favoriteAccepted: true, favoriteHandled: true
    };
  }
  await db.execute(
    "UPDATE request_assignments SET status = 'declined', note = ?, responded_at = NOW() WHERE id = ?",
    [note, assignment.id]
  );
  const [[{ pending }]] = await db.execute(
    `SELECT COUNT(*) AS pending FROM request_assignments
     WHERE request_id = ? AND status = 'pending' AND is_favorite_priority = 1`,
    [assignment.request_id]
  );
  if (!Number(pending)) {
    await openFavoriteWindowTx(db, { id: assignment.request_id }, 'all_declined');
  }
  return {
    status: 'declined', requestStatus: 'new', requestId: assignment.request_id, favoriteHandled: true
  };
}

// Loads and locks this employee's assignment and its request, then applies `change`.
async function act(req, res, next, change, action) {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Assignment not found' });
  try {
    const outcome = await inTransaction(async (db) => {
      const [[offer]] = await db.execute('SELECT request_id FROM request_assignments WHERE id = ? AND employee_id = ?', [
        id, req.user.id
      ]);
      if (!offer) return { status: 404, error: 'Assignment not found' };

      // Match the admin's lock order so responses and transfers serialize on the request.
      const otpColumns = await hasTripOtpColumns().catch(() => false);
      const favCols = await hasFavoriteDispatchColumns();
      const covCols = await hasPickupCoverageColumns();
      const favPriority = await hasFavoritePriorityColumn().catch(() => false);
      const [[request]] = await db.execute(
        `SELECT status, assigned_employee_id, service_id, area_id, payment_method, payment_status, price_amount,
                driver_booking_snapshot${otpColumns ? ', trip_otp_hash, trip_otp_expires_at' : ''}
                ${favCols ? ', favorite_dispatch_state, favorite_dispatch_expires_at' : ''}
                ${covCols ? ', pickup_coverage_state' : ''}
         FROM service_requests WHERE id = ? FOR UPDATE`, [offer.request_id]
      );
      if (!request) return gone;
      const [[employee]] = await db.execute('SELECT is_active FROM users WHERE id = ? FOR UPDATE', [req.user.id]);
      if (!employee?.is_active) return { status: 401, error: 'Sign in again.' };
      const [[assignment]] = await db.execute(
        `SELECT id, request_id, status${favPriority ? ', is_favorite_priority' : ''}
         FROM request_assignments WHERE id = ? AND employee_id = ? FOR UPDATE`,
        [id, req.user.id]
      );
      if (!assignment) return { status: 404, error: 'Assignment not found' };
      const context = {
        ...assignment,
        assigned_employee_id: request.assigned_employee_id,
        request_status: request.status,
        service_id: request.service_id,
        payment_method: request.payment_method,
        payment_status: request.payment_status,
        price_amount: request.price_amount,
        driver_booking_snapshot: request.driver_booking_snapshot,
        trip_otp_hash: request.trip_otp_hash ?? null,
        trip_otp_expires_at: request.trip_otp_expires_at ?? null,
        otp_columns: otpColumns,
        favorite_dispatch_state: request.favorite_dispatch_state ?? null,
        favorite_dispatch_expires_at: request.favorite_dispatch_expires_at ?? null,
        area_id: request.area_id ?? null,
        pickup_coverage_state: request.pickup_coverage_state ?? null
      };
      if (assignment.is_favorite_priority && (action === 'accept' || action === 'decline')) {
        return actPriority(db, context, {
          userId: req.user.id,
          action,
          note: String(req.body?.note || '').trim().slice(0, 255) || null
        });
      }
      if (request.assigned_employee_id !== req.user.id) return gone;
      if (favCols && ['waiting', 'priority', 'open'].includes(request.favorite_dispatch_state)) {
        return { status: 409, error: 'This booking is being handled through favourite driver dispatch.' };
      }
      // Pending or declined pickup coverage blocks driver actions
      // (spec 0017); a driver may still pass on an offer by declining.
      if (action !== 'decline' && coverageBlocksDispatch(request)) {
        return { status: 409, error: 'This booking is not ready for drivers yet.' };
      }
      return change(db, context);
    });
    if (outcome?.error) return res.status(outcome.status).json({ error: outcome.error });
    if (outcome?.favoriteAccepted && !outcome?.favoriteRepeat) {
      await writeAudit(req, 'favorite_dispatch.accepted', 'request', outcome.requestId, {
        assignmentId: id, employeeId: req.user.id, via: 'priority_offer'
      });
    }
    // Customer lifecycle notification after commit (AUD-004). Declines send
    // nothing to the customer: dispatch re-offers the job instead.
    try {
      const type = {
        accept: 'offer_accepted', start: 'job_started', complete: 'job_completed', arrive: 'job_arrived'
      }[action];
      if (type && !outcome?.favoriteRepeat) {
        const [offer] = await query('SELECT request_id FROM request_assignments WHERE id = ?', [id]);
        if (offer) {
          await bookingNotification(offer.request_id, type, {
            dedupe: type === 'job_completed' || type === 'job_arrived'
          });
        }
      }
      // Cancellation request (AUD-013): issue flag + audit + every admin.
      if (action === 'request-cancel' && outcome?.requestId) {
        try {
          await createRequestIssue({
            requestId: outcome.requestId, reporterId: req.user.id,
            reporterRole: 'employee', category: 'other', detail: outcome.detail
          });
        } catch { /* issue reporting unavailable on unmigrated databases */ }
        await writeAudit(req, 'assignment.cancel_requested', 'request', outcome.requestId, {
          assignmentId: id, employeeId: req.user.id
        });
        const admins = await query("SELECT id FROM users WHERE role = 'admin' AND is_active = 1");
        for (const admin of admins) {
          await enqueueNotification({
            userId: admin.id, type: 'job_cancel_requested',
            data: { requestId: outcome.requestId, detail: outcome.detail }
          });
        }
      }
    } catch {
      // Best-effort only; the action response below is unaffected.
    }
    if (outcome?.favoriteHandled) {
      const {
        favoriteAccepted, favoriteRepeat, favoriteHandled, requestId, assignmentId, ...pub
        // eslint-disable-next-line no-unused-vars
      } = outcome;
      return res.json({ ok: true, ...pub });
    }
    return res.json({ ok: true, ...outcome });
  } catch (error) {
    return next(error);
  }
}

const gone = { status: 409, error: 'This job is no longer assigned to you.' };

employeeRouter.post('/assignments/:id/accept', (req, res, next) =>
  act(req, res, next, async (db, assignment) => {
    if (assignment.status !== 'pending' || assignment.request_status !== 'assigned') return gone;
    const [[service]] = await db.execute(
      'SELECT service_id FROM employee_services WHERE employee_id = ? AND service_id = ? FOR UPDATE',
      [req.user.id, assignment.service_id]
    );
    if (!service) return { status: 409, error: 'This job offer is no longer available for your service.' };
    await db.execute("UPDATE request_assignments SET status = 'accepted', responded_at = NOW() WHERE id = ?", [assignment.id]);
    await db.execute("UPDATE service_requests SET status = 'accepted' WHERE id = ?", [assignment.request_id]);
    // Trip OTP (AUD-052): generated on acceptance; the customer reads the
    // code from their own booking payload, the driver asks for it at
    // completion. Skipped silently on unmigrated databases.
    if (assignment.otp_columns) {
      const code = generateTripOtp();
      await db.execute(
        'UPDATE service_requests SET trip_otp_hash = ?, trip_otp_code = ?, trip_otp_expires_at = ? WHERE id = ?',
        [hashTripOtp(code), code, tripOtpExpiry(assignment.driver_booking_snapshot), assignment.request_id]
      );
    }
    return { status: 'accepted', requestStatus: 'accepted' };
  }, 'accept')
);

employeeRouter.post('/assignments/:id/decline', (req, res, next) =>
  act(req, res, next, async (db, assignment) => {
    if (assignment.status !== 'pending' || assignment.request_status !== 'assigned') return gone;
    const note = String(req.body?.note || '').trim().slice(0, 255) || null;
    await db.execute(
      "UPDATE request_assignments SET status = 'declined', note = ?, responded_at = NOW() WHERE id = ?",
      [note, assignment.id]
    );
    // Back to the admin's queue for someone else.
    await db.execute(
      "UPDATE service_requests SET status = 'new', assigned_employee_id = NULL WHERE id = ?",
      [assignment.request_id]
    );
    return { status: 'declined', requestStatus: 'new' };
  }, 'decline')
);

employeeRouter.post('/assignments/:id/start', (req, res, next) =>
  act(req, res, next, async (db, assignment) => {
    if (assignment.status !== 'accepted' || assignment.request_status !== 'accepted') {
      return { status: 409, error: 'Only an accepted job that has not started can be started.' };
    }
    const gate = startGateMs(assignment.driver_booking_snapshot);
    if (gate && Date.now() < gate) {
      return { status: 409, error: 'This job cannot be started yet. Starting opens 60 minutes before the scheduled pickup.' };
    }
    await db.execute("UPDATE service_requests SET status = 'in_progress' WHERE id = ?", [assignment.request_id]);
    if (await hasAssignmentColumn('started_at').catch(() => false)) {
      await db.execute('UPDATE request_assignments SET started_at = NOW() WHERE id = ?', [assignment.id]);
    }
    return { status: 'accepted', requestStatus: 'in_progress' };
  }, 'start')
);

// Arrived (AUD-013): stamps the assignment without changing the job
// status enum, and notifies the customer (job_arrived) after commit.
employeeRouter.post('/assignments/:id/arrive', (req, res, next) =>
  act(req, res, next, async (db, assignment) => {
    if (assignment.status !== 'accepted' || !['accepted', 'in_progress'].includes(assignment.request_status)) {
      return { status: 409, error: 'Only a job you are working on can be marked arrived.' };
    }
    if (await hasAssignmentColumn('arrived_at').catch(() => false)) {
      await db.execute(
        'UPDATE request_assignments SET arrived_at = COALESCE(arrived_at, NOW()) WHERE id = ?',
        [assignment.id]
      );
    }
    return { status: 'accepted', requestStatus: assignment.request_status, arrived: true };
  }, 'arrive')
);

// Request cancellation (AUD-013): the issue flag, audit row, and admin
// notifications are written after commit in act().
employeeRouter.post('/assignments/:id/request-cancel', (req, res, next) =>
  act(req, res, next, async (db, assignment) => {
    if (assignment.status !== 'accepted' || !['accepted', 'in_progress'].includes(assignment.request_status)) {
      return { status: 409, error: 'Only a job you are working on can be flagged for cancellation.' };
    }
    const reason = String(req.body?.detail || req.body?.reason || '').trim().slice(0, 1900);
    const detail = `Driver requested cancellation: ${reason || 'driver gave no reason'}`;
    return { status: 'accepted', requestStatus: assignment.request_status, requestId: assignment.request_id, detail };
  }, 'request-cancel')
);

const COLLECTION_METHODS = ['cash', 'upi', 'card'];

function collectionPaise(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const match = /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(String(value).trim());
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0') || 0);
}

// Completing an offline job records the cash/UPI/card collection in the same
// transaction (AUD-043): the full amount due, no partial payments. Jobs that
// are not offline_due complete without a collection, as before.
employeeRouter.post('/assignments/:id/complete', (req, res, next) => {
  const rawAmount = req.body?.collectedAmount;
  const hasAmount = rawAmount !== undefined && rawAmount !== null && rawAmount !== '';
  const method = typeof req.body?.collectedMethod === 'string'
    ? req.body.collectedMethod.trim().toLowerCase() : '';
  let collectedPaise = null;
  if (hasAmount) {
    collectedPaise = collectionPaise(rawAmount);
    if (collectedPaise === null || collectedPaise <= 0) {
      return res.status(400).json({ error: 'Enter the collected amount with up to two decimal places.' });
    }
    if (!COLLECTION_METHODS.includes(method)) {
      return res.status(400).json({ error: 'Choose how the customer paid: cash, UPI, or card.' });
    }
  } else if (method && !COLLECTION_METHODS.includes(method)) {
    return res.status(400).json({ error: 'Choose how the customer paid: cash, UPI, or card.' });
  }
  const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';
  return act(req, res, next, async (db, assignment) => {
    if (assignment.status !== 'accepted' || !['accepted', 'in_progress'].includes(assignment.request_status)) {
      return { status: 409, error: 'Only a job you are working on can be completed.' };
    }
    const gate = completeGateMs(assignment.driver_booking_snapshot);
    if (gate && Date.now() < gate) {
      return { status: 409, error: 'This job cannot be completed yet. Completion opens 30 minutes before the scheduled pickup.' };
    }
    // Trip OTP (AUD-052): bookings with a code require it; pre-deploy
    // bookings without one complete as before.
    if (assignment.otp_columns && assignment.trip_otp_hash) {
      if (!otp) return { status: 400, error: 'Enter the 6-digit trip code from the customer to complete this job.' };
      if (!tripOtpMatches(otp, assignment.trip_otp_hash)) {
        return { status: 400, error: 'That trip code does not match. Ask the customer for the 6-digit code on their booking.' };
      }
      const expiresAt = assignment.trip_otp_expires_at;
      const expiresMs = expiresAt instanceof Date
        ? expiresAt.getTime()
        : expiresAt ? Date.parse(String(expiresAt).replace(' ', 'T') + 'Z') : NaN;
      if (Number.isFinite(expiresMs) && expiresMs < Date.now()) {
        return { status: 400, error: 'This trip code has expired. Ask dispatch to help complete the job.' };
      }
    }
    const offlineDue = assignment.payment_method === 'offline' && assignment.payment_status === 'offline_due';
    if (offlineDue) {
      if (collectedPaise === null) {
        return { status: 400, error: `Record the offline collection of ${assignment.price_amount} (cash, UPI, or card) to complete this job.` };
      }
      if (collectedPaise !== assignment.price_amount * 100) {
        return { status: 400, error: `The collected amount must equal the amount due of ${assignment.price_amount}. Partial payments are not supported.` };
      }
    } else if (collectedPaise !== null) {
      return { status: 400, error: 'This job does not need an offline collection.' };
    }
    await db.execute("UPDATE service_requests SET status = 'completed' WHERE id = ?", [assignment.request_id]);
    if (await hasAssignmentColumn('completed_at').catch(() => false)) {
      await db.execute('UPDATE request_assignments SET completed_at = NOW() WHERE id = ?', [assignment.id]);
    }
    if (offlineDue) {
      const [[{ now }]] = await db.query('SELECT UTC_TIMESTAMP(6) AS now');
      const booking = {
        id: assignment.request_id,
        status: 'completed',
        payment_method: assignment.payment_method,
        payment_status: assignment.payment_status,
        payment_staff_reference: null
      };
      const applied = await applyCollection(db, booking, method, req.user.id, now);
      if (!applied) throw new Error('Offline collection could not be recorded.');
    }
    return { status: 'accepted', requestStatus: 'completed' };
  }, 'complete');
});
