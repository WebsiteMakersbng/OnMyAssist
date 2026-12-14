import { randomUUID } from 'node:crypto';
import { payloadDigest, sqlUtcDate, utcDate } from '../checkout-terms.js';
import { Router } from 'express';
import { query } from '../db.js';
import { DRIVER_ASSIST_SLUG, favoriteIdsFromSnapshot } from '../driver-booking.js';
import {
  hasFavoriteDispatchColumns, notifyFavoriteOffers, startFavoriteDispatchTx
} from '../favorite-dispatch.js';
import { requireRole } from '../middleware.js';
import { checkBooking, inTransaction, loadRequest, loadRequests, parseRequestPage, PAGE_MAX_LIMIT, requestCursor, requestReference, utcDateTime } from '../requests.js';
import { mountCustomerPayments } from './payments.js';
import { bookingNotification, enqueueNotification } from '../notifications.js';
import { cancelPayment } from '../driver-payment-state.js';
import { writeAudit } from '../audit.js';
import { applyBookingFieldEdit, answersObject, EDITABLE_FIELDS, storedJson } from '../booking-edit.js';
import { hasAssignmentColumn } from '../availability.js';
import { hasFavouritesTable, hasRatingsTable, ratingFromRow, validateRatingBody } from '../user-depth.js';
import { hasRequestLocationsTable, LOCATION_SHARING_STATUSES, locationFromRow } from '../request-locations.js';
import { fileRequestIssue } from '../request-issues.js';
import { serviceFromRow } from '../services.js';
import { listTripContacts, removeTripContact, saveTripContact, updateTripContact } from '../trip-contacts.js';
import { bookingFavourites } from '../booking-favourites.js';
import { hasPickupCoverageColumns } from '../pickup-coverage.js';
import { hasPostalSchema, pinCodeCoverageEnabled } from '../pickup-postal.js';

// Customers see the employee's name and phone only once the job is accepted.
function forCustomer(request) {
  const { customer, tripOtp, ...rest } = request;
  const visible = ['accepted', 'in_progress', 'completed'].includes(request.status);
  // Trip OTP (AUD-052): the booking owner sees the code only while the
  // job is accepted or in progress (arrived assignments keep those
  // request statuses).
  const otpVisible = ['accepted', 'in_progress'].includes(request.status);
  // AUD-072: once the trip is completed the driver phone is dropped;
  // the customer keeps the driver's name only.
  const employee = visible && request.employee
    ? (request.status === 'completed'
      ? { id: request.employee.id, displayName: request.employee.displayName }
      : request.employee)
    : null;
  // Live location (AUD-051): the owner's latest driver ping rides along
  // only while the job is accepted/in-progress, the same window in
  // which the driver phone and trip OTP are visible.
  const locationVisible = LOCATION_SHARING_STATUSES.includes(request.status);
  return {
    ...rest,
    employee,
    driverLocation: locationVisible ? (request.driverLocation ?? null) : null,
    ...(otpVisible && tripOtp ? { tripOtp } : {})
  };
}

// Tracking timeline (AUD-025): every step the booking has reached, with
// its instant; unreached steps carry at: null so the card can render the
// full journey and name the next step from the current status.
function buildTimeline(request, stamps = {}) {
  return [
    { key: 'received', label: 'Booking received', at: utcDateTime(request.createdAt ?? null) },
    { key: 'assigned', label: 'Driver assigned', at: utcDateTime(stamps.assignedAt ?? null) },
    { key: 'driver_arrived', label: 'Driver arrived', at: utcDateTime(stamps.arrivedAt ?? null) },
    { key: 'started', label: 'Trip started', at: utcDateTime(stamps.startedAt ?? null) },
    {
      key: 'completed',
      label: 'Trip completed',
      at: utcDateTime(stamps.completedAt ?? (request.status === 'completed' ? request.updatedAt : null))
    }
  ];
}

// Attaches timeline + own rating (AUD-044) to raw request rows before
// forCustomer maps them. Both degrade to nulls on unmigrated databases.
async function attachBookingMeta(requests, customerId) {
  if (!requests.length) return requests;
  const ids = requests.map((request) => request.id);
  const placeholders = ids.map(() => '?').join(',');
  const [hasArrived, hasStarted, hasCompleted, ratingsTable, locationsTable] = await Promise.all([
    hasAssignmentColumn('arrived_at').catch(() => false),
    hasAssignmentColumn('started_at').catch(() => false),
    hasAssignmentColumn('completed_at').catch(() => false),
    hasRatingsTable().catch(() => false),
    hasRequestLocationsTable().catch(() => false)
  ]);
  const [assignmentRows, ratingRows, locationRows] = await Promise.all([
    query(
      `SELECT request_id, status, assigned_at, responded_at
         ${hasArrived ? ', arrived_at' : ''}
         ${hasStarted ? ', started_at' : ''}
         ${hasCompleted ? ', completed_at' : ''}
       FROM request_assignments
       WHERE request_id IN (${placeholders})
       ORDER BY assigned_at ASC, id ASC`,
      ids
    ).catch(() => []),
    ratingsTable
      ? query(
        `SELECT request_id, stars, tags, note, created_at FROM ratings
         WHERE customer_id = ? AND request_id IN (${placeholders})`,
        [customerId, ...ids]
      ).catch(() => [])
      : Promise.resolve([]),
    locationsTable
      ? query(
        `SELECT request_id, employee_id, lat, lng, accuracy_m,
                UNIX_TIMESTAMP(created_at) AS shared_at_seconds FROM request_locations
         WHERE request_id IN (${placeholders})`,
        ids
      ).catch(() => [])
      : Promise.resolve([])
  ]);
  const stampsByRequest = new Map();
  for (const row of assignmentRows) {
    const stamps = {
      // Only an accepted assignment earns the "driver assigned" instant
      // (its respond time); other rows keep the offer time aside as the
      // fallback for bookings a driver is serving without an accepted
      // row. Arrived/started/completed stamps live on the serving
      // assignment, so they merge across rows instead of being lost
      // when declines or expiries precede the accepted offer.
      assignedAt: row.status === 'accepted' ? (row.responded_at ?? row.assigned_at ?? null) : null,
      firstAssignedAt: row.assigned_at ?? null,
      arrivedAt: row.arrived_at ?? null,
      startedAt: row.started_at ?? null,
      completedAt: row.completed_at ?? null,
      accepted: row.status === 'accepted'
    };
    const current = stampsByRequest.get(row.request_id);
    if (!current) {
      stampsByRequest.set(row.request_id, stamps);
    } else {
      const merged = { ...current };
      if (stamps.accepted && !merged.accepted) {
        merged.assignedAt = stamps.assignedAt;
        merged.accepted = true;
      }
      for (const key of ['arrivedAt', 'startedAt', 'completedAt']) {
        if (merged[key] == null && stamps[key] != null) merged[key] = stamps[key];
      }
      if (merged.firstAssignedAt == null) merged.firstAssignedAt = stamps.firstAssignedAt;
      stampsByRequest.set(row.request_id, merged);
    }
  }
  const ratingByRequest = new Map(ratingRows.map((row) => [row.request_id, ratingFromRow(row)]));
  const locationByRequest = new Map(locationRows.map((row) => [row.request_id, row]));
  for (const request of requests) {
    const stamps = stampsByRequest.get(request.id) ?? {};
    // The assigned step is only reached once a driver has accepted (or
    // is serving the trip); a pending/declined/expired offer alone does
    // not mark it reached with the offer time.
    const serving = ['accepted', 'in_progress', 'completed'].includes(request.status);
    request.timeline = buildTimeline(request, {
      ...stamps,
      assignedAt: stamps.accepted ? stamps.assignedAt : (serving ? stamps.firstAssignedAt : null)
    });
    request.myRating = ratingByRequest.get(request.id) ?? null;
    const location = locationByRequest.get(request.id);
    request.driverLocation = location && location.employee_id === request.employee?.id
      && LOCATION_SHARING_STATUSES.includes(request.status)
      ? locationFromRow(location)
      : null;
  }
  return requests;
}

async function customerView(id) {
  const raw = await loadRequest(id, { payments: true, tripOtp: true });
  if (!raw) return null;
  const [withMeta] = await attachBookingMeta([raw], raw.customer.id);
  return forCustomer(withMeta);
}

export const customerRouter = Router();

customerRouter.use(requireRole('customer'));
mountCustomerPayments(customerRouter);

// The booking page sends the account that started an action. A write from another
// account in the same browser is refused before anything changes.
function accountGuard(required) {
  return (req, res, next) => {
    const header = req.get('X-Booking-Customer-Id');
    if (header === undefined) {
      return required
        ? res.status(400).json({ error: 'Send the booking account with this request.' })
        : next();
    }
    if (!/^\d+$/.test(header) || Number(header) !== req.user.id) {
      return res.status(403).json({ error: 'This booking belongs to another account.', code: 'booking_account_changed' });
    }
    return next();
  };
}

customerRouter.get('/trip-contacts', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    return res.json({ contacts: await listTripContacts(req.user.id) });
  } catch (error) {
    return next(error);
  }
});

customerRouter.post('/trip-contacts', accountGuard(true), async (req, res, next) => {
  try {
    const outcome = await saveTripContact(req.user.id, req.body);
    return res.status(outcome.status).set('Cache-Control', 'no-store').json(outcome.body);
  } catch (error) {
    return next(error);
  }
});

customerRouter.patch('/trip-contacts/:id', accountGuard(true), async (req, res, next) => {
  try {
    const outcome = await updateTripContact(req.user.id, req.params.id, req.body);
    return res.status(outcome.status).set('Cache-Control', 'no-store').json(outcome.body);
  } catch (error) {
    return next(error);
  }
});

customerRouter.delete('/trip-contacts/:id', accountGuard(true), async (req, res, next) => {
  try {
    const outcome = await removeTripContact(req.user.id, req.params.id);
    if (outcome.status === 204) return res.status(204).end();
    return res.status(outcome.status).json(outcome.body);
  } catch (error) {
    return next(error);
  }
});

customerRouter.get('/services', async (req, res, next) => {
  try {
    const rows = await query(
      'SELECT * FROM services WHERE slug = ? AND is_active = 1',
      [DRIVER_ASSIST_SLUG]
    );
    res.set('Cache-Control', 'no-store').json({ services: rows.map((row) => serviceFromRow(row)) });
  } catch (error) {
    next(error);
  }
});

customerRouter.get('/areas', async (req, res, next) => {
  try {
    const areas = await query('SELECT id, name FROM areas ORDER BY name ASC');
    res.json({ areas });
  } catch (error) {
    next(error);
  }
});

customerRouter.get('/requests', async (req, res, next) => {
  // Bounded list (AUD-018): with limit/cursor params the response is
  // { requests, nextCursor, limit }; without them the legacy { requests }
  // shape is kept but capped at PAGE_MAX_LIMIT rows, so a legacy caller
  // with more bookings than the cap sees only the newest page.
  const page = parseRequestPage(req.query);
  if (page.invalid) {
    return res.status(400).json({ error: 'Validation failed', details: { cursor: 'Send a valid pagination cursor.' } });
  }
  try {
    const fetchLimit = page.paginated ? page.limit + 1 : PAGE_MAX_LIMIT;
    const loaded = await loadRequests('r.customer_id = ?', [req.user.id], {
      limit: fetchLimit, payments: true, cursor: page.cursor, tripOtp: true
    });
    const requests = page.paginated ? loaded.slice(0, page.limit) : loaded;
    await attachBookingMeta(requests, req.user.id);
    const body = { requests: requests.map(forCustomer) };
    if (page.paginated) {
      body.nextCursor = loaded.length > page.limit && requests.length
        ? requestCursor(requests.at(-1))
        : null;
      body.limit = page.limit;
    }
    return res.json(body);
  } catch (error) {
    return next(error);
  }
});

function parseJsonColumn(value, fallback) {
  if (value == null) return fallback;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

// Owner-only invoice/receipt (AUD-028): booking price, pricing snapshot
// breakdown, and payment state. Another customer's booking reads as absent.
customerRouter.get('/requests/:id/invoice', async (req, res, next) => {
  if (!/^\d+$/.test(req.params.id) || Number(req.params.id) < 1) {
    return res.status(404).json({ error: 'Booking not found.' });
  }
  const id = Number(req.params.id);
  try {
    const [row] = await query(
      `SELECT r.*, u.display_name AS customer_name
       FROM service_requests r JOIN users u ON u.id = r.customer_id
       WHERE r.id = ? AND r.customer_id = ?`,
      [id, req.user.id]
    );
    if (!row) return res.status(404).json({ error: 'Booking not found.' });
    const quote = parseJsonColumn(row.quote, null);
    const snapshot = parseJsonColumn(row.driver_booking_snapshot, null);
    const trip = snapshot?.trip ?? {};
    let paidAt = utcDate(row.payment_staff_at);
    if (!paidAt && row.payment_status === 'paid') {
      const [attempt] = await query(
        `SELECT capture_verified_at AS paidAt FROM driver_payment_attempts
         WHERE request_id = ? AND capture_verified_at IS NOT NULL
         ORDER BY capture_verified_at DESC LIMIT 1`,
        [id]
      );
      paidAt = utcDate(attempt?.paidAt);
    }
    return res.json({
      invoice: {
        id: row.id,
        reference: requestReference(row.id),
        customerName: row.customer_name,
        serviceName: row.service_name,
        status: row.status,
        createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : utcDate(row.created_at),
        schedule: {
          pickupAt: trip.scheduleAt ?? null,
          pickupAddress: trip.pickupAddress ?? null,
          destination: trip.destination ?? null,
          returnAt: trip.returnAt ?? null
        },
        pricing: {
          quote,
          ratePerKmPaise: snapshot?.pricing?.ratePerKmPaise ?? null,
          tripAreaLabel: snapshot?.choices?.tripArea?.label ?? null,
          approxDistanceKm: trip.approxDistanceKm ?? null
        },
        priceAmount: row.price_amount,
        durationMinutes: row.duration_minutes,
        payment: {
          method: row.payment_method,
          status: row.payment_status,
          deadline: utcDate(row.payment_deadline),
          paidAt,
          staffReference: row.payment_staff_reference
        }
      }
    });
  } catch (error) {
    return next(error);
  }
});

// Report an issue on an own booking (AUD-042). Another customer's
// booking reads as absent. Batch 8/9 UIs call this endpoint.
customerRouter.post('/requests/:id/issues', async (req, res, next) => {
  try {
    return await fileRequestIssue(req, res, {
      authorize: async (requestId, user) => {
        const rows = await query(
          'SELECT id FROM service_requests WHERE id = ? AND customer_id = ?',
          [requestId, user.id]
        );
        return rows.length ? 'customer' : null;
      }
    });
  } catch (error) {
    return next(error);
  }
});

function parseOwnedId(req) {
  return /^\d+$/.test(req.params.id) && Number(req.params.id) >= 1 ? Number(req.params.id) : null;
}

// Customer self-service cancel (AUD-006). Owner-only: another customer's
// booking reads as absent. Allowed while the booking is new, assigned
// (offer pending), or accepted (driver not started); refused once the
// trip is in progress, completed, or already cancelled. Effects mirror
// the admin cancel (admin.js PATCH /requests/:id): open assignments are
// cancelled, cancelPayment closes the payment (paid online becomes
// refund_due, unpaid becomes closed_unpaid via the same path), the
// employee is notified, and the cancellation is audit-logged with the
// customer's reason.
customerRouter.post('/requests/:id/cancel', async (req, res, next) => {
  const id = parseOwnedId(req);
  if (!id) return res.status(404).json({ error: 'Booking not found.' });
  const reason = String(req.body?.reason ?? '').trim();
  if (reason.length > 500) {
    return res.status(400).json({
      error: 'Validation failed',
      details: { reason: 'Keep the cancellation reason under 500 characters.' }
    });
  }
  try {
    const outcome = await inTransaction(async (db) => {
      const [[request]] = await db.execute(
        'SELECT * FROM service_requests WHERE id = ? AND customer_id = ? FOR UPDATE',
        [id, req.user.id]
      );
      if (!request) return { status: 404, error: 'Booking not found.' };
      if (request.status === 'in_progress') {
        return {
          status: 409,
          error: 'This trip is already in progress and cannot be cancelled here. Call the coordinator and we will help.'
        };
      }
      if (['completed', 'cancelled'].includes(request.status)) {
        return { status: 409, error: `This booking is already ${request.status} and cannot be cancelled.` };
      }
      const from = request.status;
      const employeeId = request.assigned_employee_id;
      await db.execute(
        `UPDATE request_assignments SET status = 'cancelled', responded_at = NOW()
         WHERE request_id = ? AND status IN ('pending', 'accepted')`,
        [id]
      );
      await cancelPayment(db, request, null);
      return { from, employeeId };
    });
    if (outcome?.error) return res.status(outcome.status).json({ error: outcome.error });
    await writeAudit(req, 'request.cancelled_by_customer', 'request', id, {
      from: outcome.from, to: 'cancelled', reason: reason || null
    });
    const updated = await customerView(id);
    try {
      await bookingNotification(id, 'booking_cancelled', { dedupe: true });
      if (outcome.employeeId) {
        await enqueueNotification({
          userId: outcome.employeeId, type: 'booking_cancelled',
          data: { requestId: id, reference: requestReference(id), amount: updated?.priceAmount }
        });
      }
      if (updated?.paymentStatus === 'refund_due') {
        await bookingNotification(id, 'refund_due', { dedupe: true });
      }
    } catch {
      // Best-effort only; the cancellation itself has committed.
    }
    return res.json({ request: updated });
  } catch (error) {
    return next(error);
  }
});

// Customer self-edit (AUD-006): the same whitelist and checkBooking
// revalidation as the admin correction (booking-edit.js), but only
// before assignment (status 'new'). Duration edits on a paid booking
// refuse inside the shared core (price changes need coordinator help).
customerRouter.patch('/requests/:id/fields', async (req, res, next) => {
  const id = parseOwnedId(req);
  if (!id) return res.status(404).json({ error: 'Booking not found.' });
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const has = (key) => Object.hasOwn(body, key) && body[key] !== undefined;
  if (!EDITABLE_FIELDS.some(has)) {
    return res.status(400).json({
      error: 'Validation failed',
      details: { fields: 'Send at least one editable field.' }
    });
  }
  if (has('customerNote') && String(body.customerNote ?? '').trim().length > 2000) {
    return res.status(400).json({
      error: 'Validation failed',
      details: { customerNote: 'Keep the customer note under 2000 characters.' }
    });
  }
  try {
    const outcome = await inTransaction(async (db) => {
      const [[request]] = await db.execute(
        'SELECT * FROM service_requests WHERE id = ? AND customer_id = ? FOR UPDATE',
        [id, req.user.id]
      );
      if (!request) return { status: 404, error: 'Booking not found.' };
      if (request.status !== 'new') {
        return {
          status: 409,
          error: 'This booking can only be edited before a driver is assigned. Call the coordinator and we will update it for you.'
        };
      }
      return applyBookingFieldEdit(db, request, body);
    });
    if (outcome?.failure) return res.status(outcome.failure.status).json(outcome.failure.body);
    if (outcome?.error) return res.status(outcome.status).json({ error: outcome.error, code: outcome.code });
    await writeAudit(req, 'request.fields_updated', 'request', id, {
      before: outcome.before,
      after: outcome.after,
      repriced: outcome.repriced,
      previousPriceAmount: outcome.previousPriceAmount,
      priceAmount: outcome.priceAmount,
      source: 'customer'
    });
    return res.json({ request: await customerView(id) });
  } catch (error) {
    return next(error);
  }
});

// "Book again" seed (AUD-024): the original answers/snapshot needed to
// pre-fill a fresh draft. No payment, status, or price is copied; the
// booking wizard revalidates everything against current terms.
customerRouter.get('/requests/:id/rebook-snapshot', async (req, res, next) => {
  const id = parseOwnedId(req);
  if (!id) return res.status(404).json({ error: 'Booking not found.' });
  try {
    const [row] = await query(
      'SELECT * FROM service_requests WHERE id = ? AND customer_id = ?', [id, req.user.id]
    );
    if (!row) return res.status(404).json({ error: 'Booking not found.' });
    const [service] = row.service_id
      ? await query('SELECT slug FROM services WHERE id = ?', [row.service_id])
      : [null];
    const snapshot = storedJson(row.driver_booking_snapshot, {}) || {};
    const storedQuote = storedJson(row.quote, null);
    const answers = answersObject(storedJson(row.answers, []));
    delete answers.contact_phone;
    const choices = {};
    for (const [group, choice] of Object.entries(snapshot.choices ?? {})) choices[group] = choice?.id;
    return res.json({
      snapshot: {
        serviceId: row.service_id,
        serviceSlug: service?.slug ?? null,
        serviceName: row.service_name,
        areaId: row.area_id,
        pickupAreaText: row.pickup_area_text ?? null,
        pickupPostalCode: row.pickup_postal_code ?? null,
        pickupCoverageMode: snapshot.pickupCoverageMode ?? null,
        pickupCoverageState: row.pickup_coverage_state ?? null,
        quantity: storedQuote?.quantity ?? null,
        answers,
        driverBooking: snapshot.trip || snapshot.choices ? {
          choices,
          trip: snapshot.trip ?? {},
          pickupPin: snapshot.pickupPin ?? null,
          favoriteEmployeeId: snapshot.favoriteEmployeeId ?? null,
          favoriteEmployeeIds: favoriteIdsFromSnapshot(snapshot),
          vehicle: {
            carTypeId: snapshot.vehicle?.carType?.id ?? null,
            carTypeLabel: snapshot.vehicle?.carType?.label ?? null,
            transmissionId: snapshot.vehicle?.transmission?.id ?? null,
            transmissionLabel: snapshot.vehicle?.transmission?.label ?? null
          }
        } : null
      }
    });
  } catch (error) {
    return next(error);
  }
});

// Trip rating (AUD-044): once per completed booking, then updatable by
// its author. Another customer's booking reads as absent; an unfinished
// booking refuses with 409.
async function ratingGate(req, res) {
  const id = parseOwnedId(req);
  if (!id) {
    res.status(404).json({ error: 'Booking not found.' });
    return null;
  }
  if (!(await hasRatingsTable().catch(() => false))) {
    res.status(503).json({ error: 'Ratings are unavailable until the database migration has run.' });
    return null;
  }
  const { errors, values } = validateRatingBody(req.body || {});
  if (Object.keys(errors).length) {
    res.status(400).json({ error: 'Validation failed', details: errors });
    return null;
  }
  const [request] = await query(
    'SELECT id, status, assigned_employee_id FROM service_requests WHERE id = ? AND customer_id = ?',
    [id, req.user.id]
  );
  if (!request) {
    res.status(404).json({ error: 'Booking not found.' });
    return null;
  }
  if (request.status !== 'completed') {
    res.status(409).json({ error: 'You can rate this trip after it is completed.' });
    return null;
  }
  return { id, request, values };
}

customerRouter.post('/requests/:id/rating', async (req, res, next) => {
  try {
    const gate = await ratingGate(req, res);
    if (!gate) return undefined;
    const { id, request, values } = gate;
    if (!request.assigned_employee_id) {
      return res.status(409).json({ error: 'This trip has no driver to rate.' });
    }
    try {
      await query(
        `INSERT INTO ratings (request_id, customer_id, employee_id, stars, tags, note)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [id, req.user.id, request.assigned_employee_id, values.stars, JSON.stringify(values.tags), values.note]
      );
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ error: 'You have already rated this trip. You can update your rating instead.' });
      }
      throw error;
    }
    const [row] = await query('SELECT * FROM ratings WHERE request_id = ?', [id]);
    return res.status(201).json({ rating: ratingFromRow(row) });
  } catch (error) {
    return next(error);
  }
});

customerRouter.put('/requests/:id/rating', async (req, res, next) => {
  try {
    const gate = await ratingGate(req, res);
    if (!gate) return undefined;
    const { id, values } = gate;
    const result = await query(
      `UPDATE ratings SET stars = ?, tags = ?, note = ?, updated_at = NOW()
       WHERE request_id = ? AND customer_id = ?`,
      [values.stars, JSON.stringify(values.tags), values.note, id, req.user.id]
    );
    if (!result.affectedRows) {
      return res.status(404).json({ error: 'No rating to update yet. Rate this trip first.' });
    }
    const [row] = await query('SELECT * FROM ratings WHERE request_id = ?', [id]);
    return res.json({ rating: ratingFromRow(row) });
  } catch (error) {
    return next(error);
  }
});

customerRouter.get('/booking-favourites', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    return res.json({ favourites: await bookingFavourites(req.user.id) });
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE' || error.errno === 1146) {
      return res.status(503).json({ error: 'Favourite drivers are currently unavailable.' });
    }
    return next(error);
  }
});

// Favourite drivers (AUD-045). A driver can be saved only after a
// completed trip for this customer; booking-time eligibility (active,
// serving the service) is re-checked in checkBooking.
customerRouter.get('/favourites', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    if (!(await hasFavouritesTable().catch(() => false))) {
      return res.json({ favourites: [] });
    }
    const rows = await query(
      `SELECT cf.employee_id AS employeeId, u.display_name AS displayName
       FROM customer_favourites cf JOIN users u ON u.id = cf.employee_id
       WHERE cf.customer_id = ?
       ORDER BY cf.created_at DESC, cf.employee_id DESC`,
      [req.user.id]
    );
    return res.json({ favourites: rows });
  } catch (error) {
    return next(error);
  }
});

customerRouter.post('/favourites', async (req, res, next) => {
  try {
    if (!(await hasFavouritesTable().catch(() => false))) {
      return res.status(503).json({ error: 'Favourite drivers are unavailable until the database migration has run.' });
    }
    const employeeId = Number(req.body?.employeeId);
    if (!Number.isInteger(employeeId) || employeeId < 1) {
      return res.status(400).json({
        error: 'Validation failed',
        details: { employeeId: 'Choose a driver to save.' }
      });
    }
    const [driver] = await query(
      `SELECT u.id, u.display_name FROM users u
       WHERE u.id = ? AND u.role = 'employee' AND u.is_active = 1
         AND EXISTS (SELECT 1 FROM service_requests r
                     JOIN services s ON s.id = r.service_id AND s.slug = ?
                     WHERE r.customer_id = ? AND r.assigned_employee_id = u.id AND r.status = 'completed')`,
      [employeeId, DRIVER_ASSIST_SLUG, req.user.id]
    );
    if (!driver) {
      return res.status(400).json({
        error: 'Validation failed',
        details: { employeeId: 'You can only save a driver who has completed a trip for you.' }
      });
    }
    await query(
      `INSERT INTO customer_favourites (customer_id, employee_id) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE created_at = created_at`,
      [req.user.id, employeeId]
    );
    return res.status(201).json({
      favourite: { employeeId: driver.id, displayName: driver.display_name }
    });
  } catch (error) {
    return next(error);
  }
});

customerRouter.delete('/favourites/:employeeId', async (req, res, next) => {
  try {
    if (!(await hasFavouritesTable().catch(() => false))) {
      return res.status(503).json({ error: 'Favourite drivers are unavailable until the database migration has run.' });
    }
    const employeeId = /^\d+$/.test(req.params.employeeId) ? Number(req.params.employeeId) : null;
    if (!employeeId) return res.status(404).json({ error: 'Favourite driver not found.' });
    const result = await query(
      'DELETE FROM customer_favourites WHERE customer_id = ? AND employee_id = ?',
      [req.user.id, employeeId]
    );
    if (!result.affectedRows) return res.status(404).json({ error: 'Favourite driver not found.' });
    return res.status(204).end();
  } catch (error) {
    return next(error);
  }
});

// Trip extension (AUD-051): while the driver is assigned/accepted or on
// the trip, add whole hours at the snapshotted hourly rate. Paid
// bookings refuse here — a paid trip extension goes through the
// coordinator so the money matches the new total.
customerRouter.post('/requests/:id/extend', async (req, res, next) => {
  const id = parseOwnedId(req);
  if (!id) return res.status(404).json({ error: 'Booking not found.' });
  const extraHours = Number(req.body?.extraHours);
  if (!Number.isInteger(extraHours) || extraHours < 1 || extraHours > 12) {
    return res.status(400).json({
      error: 'Validation failed',
      details: { extraHours: 'Choose an extension of 1 to 12 hours.' }
    });
  }
  try {
    const outcome = await inTransaction(async (db) => {
      const [[request]] = await db.execute(
        'SELECT * FROM service_requests WHERE id = ? AND customer_id = ? FOR UPDATE',
        [id, req.user.id]
      );
      if (!request) return { status: 404, error: 'Booking not found.' };
      if (!['accepted', 'in_progress'].includes(request.status)) {
        return {
          status: 409,
          error: 'You can extend this trip once a driver is confirmed for it. Call the coordinator if you need more hours sooner.'
        };
      }
      if (request.payment_status === 'paid') {
        return {
          status: 409,
          code: 'booking_paid_extension',
          error: 'Contact the coordinator to extend a paid trip.'
        };
      }
      const storedQuote = storedJson(request.quote, null);
      const rateAmount = storedQuote?.rateAmount;
      if (!Number.isSafeInteger(rateAmount) || rateAmount < 1) {
        return {
          status: 400,
          error: 'Validation failed',
          details: { extraHours: 'This booking cannot be extended here. Call the coordinator.' }
        };
      }
      const currentQuantity = storedQuote.quantity ?? Math.round(request.duration_minutes / 60);
      const newQuantity = currentQuantity + extraHours;
      if (newQuantity > 24) {
        return {
          status: 400,
          error: 'Validation failed',
          details: { extraHours: 'Extensions are limited to 24 hours in total. Call the coordinator for a longer trip.' }
        };
      }
      const previousPriceAmount = request.price_amount;
      const priceAmount = previousPriceAmount + rateAmount * extraHours;
      const durationMinutes = request.duration_minutes + extraHours * 60;
      const quote = {
        ...storedQuote,
        quantity: newQuantity,
        priceAmount,
        durationMinutes
      };
      const snapshot = storedJson(request.driver_booking_snapshot, {}) || {};
      const pricing = snapshot.pricing ?? {};
      const extended = {
        ...snapshot,
        pricing: { ...pricing, extendedHours: (pricing.extendedHours ?? 0) + extraHours }
      };
      await db.execute(
        `UPDATE service_requests
         SET price_amount = ?, duration_minutes = ?, quote = ?, driver_booking_snapshot = ?
         WHERE id = ?`,
        [priceAmount, durationMinutes, JSON.stringify(quote), JSON.stringify(extended), id]
      );
      return {
        employeeId: request.assigned_employee_id,
        previousPriceAmount,
        priceAmount,
        extraHours
      };
    });
    if (outcome?.error) return res.status(outcome.status).json({ error: outcome.error, code: outcome.code });
    await writeAudit(req, 'request.extended_by_customer', 'request', id, {
      extraHours: outcome.extraHours,
      previousPriceAmount: outcome.previousPriceAmount,
      priceAmount: outcome.priceAmount
    });
    if (outcome.employeeId) {
      try {
        await enqueueNotification({
          userId: outcome.employeeId,
          type: 'booking_updated',
          data: {
            requestId: id, reference: requestReference(id),
            amount: outcome.priceAmount, fields: ['duration']
          }
        });
      } catch {
        // Best-effort only; the extension itself has committed.
      }
    }
    return res.json({ request: await customerView(id) });
  } catch (error) {
    return next(error);
  }
});

customerRouter.post('/requests', accountGuard(false), async (req, res, next) => {
  const { submissionId, ...payload } = req.body ?? {};
  const hasSubmission = typeof submissionId === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(submissionId);
  const uuid = hasSubmission ? submissionId.toLowerCase() : null;
  const digest = uuid ? payloadDigest(payload) : null;
  const owner = req.user.id;

  async function existingSubmission(db) {
    if (!uuid) return null;
    const sql = 'SELECT id, submission_digest FROM service_requests WHERE customer_id = ? AND submission_uuid = ?';
    const [existing] = db ? (await db.execute(sql, [owner, uuid]))[0] : await query(sql, [owner, uuid]);
    return existing ?? null;
  }

  async function replyExisting(existing) {
    if (existing.submission_digest !== digest) return res.status(409).json({
      error: 'This submission was already used for a different booking.', code: 'booking_submission_conflict'
    });
    return res.json({ request: await customerView(existing.id) });
  }

  try {
    let outcome;
    let favoriteStart = null;
    const favCols = await hasFavoriteDispatchColumns();
    const coverageCols = await hasPickupCoverageColumns();
    const postalCols = await hasPostalSchema();
    // PIN mode (spec 0019): repeatable read holds the mapped code (or
    // its index gap) until the insert commits. The existing-UUID
    // lookup still runs first inside the transaction, so an exact
    // retry recovers the saved booking before any receipt, readiness,
    // or mapping validation.
    const pinTx = pinCodeCoverageEnabled();
    try {
      outcome = await inTransaction(async (db) => {
        const existing = await existingSubmission(db);
        if (existing) return { existing };
        const { failure, service, values, quote, areaId, driverBookingSnapshot, checkout, paymentMethod, pickupAreaText, pickupCoverageState, pickupPostalCode, pinMode } =
          await checkBooking(payload, { db, booker: req.user });
        if (failure) return { failure };
        if ((checkout || pinMode) && !uuid) return { failure: { status: 400, body: {
          error: 'A valid booking submission ID is required.'
        } } };

        const online = paymentMethod === 'online';
        const scheduled = online && driverBookingSnapshot.trip.scheduleAt;
        // Only pending typed exceptions store the typed text (spec
        // 0017); PIN mode bookings always store null text (spec 0019).
        const storedPickupText = pinMode ? null
          : pickupCoverageState === 'pending' ? pickupAreaText : null;
        const [result] = await db.execute(
          `INSERT INTO service_requests
            (service_id, customer_id, service_name, price_amount, duration_minutes, quote, answers, area_id${coverageCols ? ', pickup_area_text, pickup_coverage_state' : ''}${postalCols ? ', pickup_postal_code' : ''},
             driver_booking_snapshot, submission_uuid, submission_digest, payment_method, payment_status,
             payment_deadline, provider_receipt, next_payment_check_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?${coverageCols ? ', ?, ?' : ''}${postalCols ? ', ?' : ''}, ?, ?, ?, ?, ?,
             IF(?, COALESCE(?, UTC_TIMESTAMP(6) + INTERVAL 30 MINUTE), NULL), ?,
             IF(?, UTC_TIMESTAMP(6) + INTERVAL 1 MINUTE, NULL))`,
          [
            service.id, owner, service.name, quote.priceAmount, quote.durationMinutes,
            JSON.stringify(quote), JSON.stringify(values), areaId,
            ...(coverageCols ? [storedPickupText, pickupCoverageState ?? null] : []),
            ...(postalCols ? [pinMode ? pickupPostalCode : null] : []),
            JSON.stringify(driverBookingSnapshot),
            checkout || pinMode ? uuid : null, checkout || pinMode ? digest : null, paymentMethod ?? null,
            online ? 'online_pending' : checkout ? 'offline_due' : null,
            online, scheduled ? sqlUtcDate(scheduled) : null, online ? randomUUID() : null, online
          ]
        );
        // Favourite bookings enter dispatch hidden (spec 0016): the
        // waiting phase is set with the row, and a dispatchable
        // booking starts its priority window in this transaction.
        // Online bookings stay waiting until payment verifies.
        if (favCols && favoriteIdsFromSnapshot(driverBookingSnapshot).length) {
          await db.execute(
            `UPDATE service_requests SET favorite_dispatch_state = 'waiting' WHERE id = ?`,
            [result.insertId]
          );
          favoriteStart = await startFavoriteDispatchTx(db, {
            id: result.insertId,
            status: 'new',
            assigned_employee_id: null,
            service_id: service.id,
            area_id: areaId,
            payment_method: paymentMethod ?? null,
            payment_status: online ? 'online_pending' : checkout ? 'offline_due' : null,
            driver_booking_snapshot: JSON.stringify(driverBookingSnapshot),
            favorite_dispatch_state: 'waiting'
          });
        }
        return { requestId: result.insertId };
      }, { repeatableRead: pinTx, deadlockRetries: pinTx ? 1 : 0 });
    } catch (error) {
      if (!uuid || !['ER_DUP_ENTRY', 'ER_LOCK_DEADLOCK'].includes(error.code)) throw error;
      const existing = await existingSubmission();
      if (!existing) throw error;
      return await replyExisting(existing);
    }

    if (outcome.existing) return await replyExisting(outcome.existing);
    if (outcome.failure) {
      const existing = await existingSubmission();
      if (existing) return await replyExisting(existing);
      return res.status(outcome.failure.status).json(outcome.failure.body);
    }
    const created = await customerView(outcome.requestId);
    if (favoriteStart?.recipients?.length) {
      await notifyFavoriteOffers(outcome.requestId, favoriteStart.recipients);
    }
    // Outbox hooks run after the booking transaction has committed; a
    // notification failure must never fail the booking (AUD-004).
    try {
      await bookingNotification(outcome.requestId, 'booking_created', { userId: owner });
      if (created.paymentMethod === 'online') {
        await bookingNotification(outcome.requestId, 'payment_pending', { userId: owner });
      }
    } catch {
      // Best-effort only; the booking response below is unaffected.
    }
    return res.status(201).json({ request: created });
  } catch (error) {
    return next(error);
  }
});
