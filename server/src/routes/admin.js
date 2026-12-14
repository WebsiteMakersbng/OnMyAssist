import { cancelPayment, dispatchAllowed } from '../driver-payment-state.js';
import { mountDispatchPayments } from './payments.js';
import { planTripCategoryImages, planVehicleSave, prepareVehicleOptions, vehicleImageHandler } from '../driver-vehicle-images.js';
import { randomBytes } from 'node:crypto';
import { Router, json } from 'express';
import { bumpSessionVersion, hashPassword, hasUsersColumn, purgeUserSessions, sqlDateTime } from '../auth.js';
import { isOfferable } from '../availability.js';
import { payoutColumns } from '../payout-core.js';
import { writeAudit, writeAuditTx, parseAuditDetail } from '../audit.js';
import { config } from '../config.js';
import { pool, query } from '../db.js';
import { HOURLY_PRICING } from '../checkout-terms.js';
import { DRIVER_ASSIST_SLUG, driverBookingEnabled, driverBookingMode, driverBookingSettingsFromRow, validDriverHourlyRate, validateDriverBookingSettings, vehicleOptionsFromRow } from '../driver-booking.js';
import { employeeServices } from '../employee-services.js';
import { requireAdminRole, requireRole } from '../middleware.js';
import { isCommonPassword } from '../password-policy.js';
import { INDIAN_MOBILE_ERROR, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, indianMobileDigits, normalizeLoginEmail } from '../../../shared/account.mjs';
import { checkBooking, hasAssignmentExpiresAt, inTransaction, isLockContention, loadRequest, loadRequests, parseRequestPage, parseSince, PAGE_MAX_LIMIT, requestCursor, requestReference } from '../requests.js';
import { isTripDate, isTripTime } from '../../../shared/driver-trip.mjs';
import { bookingNotification, enqueueNotification } from '../notifications.js';
import { computeOfferExpiry, expireStaleOffers, slaMinutes } from '../offers.js';
import {
  createRequestIssue, ISSUE_SELECT, ISSUE_STATUSES, issueFromRow, loadRequestIssue, validateIssueBody
} from '../request-issues.js';
import { applyBookingFieldEdit, EDITABLE_FIELDS } from '../booking-edit.js';
import { hasFavouritesTable } from '../user-depth.js';
import {
  dbUtcMs, expireFavoriteWindowTx, hasFavoriteDispatchColumns, sweepFavoriteDispatch
} from '../favorite-dispatch.js';
import { hasPickupCoverageColumns, isApprovedException } from '../pickup-coverage.js';
import { hasPostalSchema, pinCodeCoverageEnabled } from '../pickup-postal.js';
import { validatePostalCodes } from '../../../shared/pickup-area.mjs';
import { PAYMENT_TIMINGS, serviceFromRow, slugify, validateService } from '../services.js';

export const adminRouter = Router();

adminRouter.use(requireRole('admin'));
// AUD-038: readonly mutations die here; dispatch/finance pass the gate
// and are narrowed per route group below (super always passes).
adminRouter.use(requireAdminRole('super', 'dispatch', 'finance'));
const dispatchOnly = requireAdminRole('dispatch');
const superOnly = requireAdminRole();
mountDispatchPayments(adminRouter);

const REQUEST_STATUSES = ['new', 'assigned', 'accepted', 'in_progress', 'completed', 'cancelled'];
// Statuses an admin may set directly. 'new' clears the current assignment.
const ADMIN_SETTABLE = ['new', 'completed', 'cancelled'];
const ASSIGNABLE_STATUSES = ['new', 'assigned'];
const PHONE_RE = /^[0-9+\-\s()]{7,20}$/;

function parseId(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value))) return null;
  const id = Number(value);
  return Number.isInteger(id) && id > 0 && id <= 4294967295 ? id : null;
}

async function checkServiceRemoval(db, id) {
  const [[openRequest]] = await db.execute(
    `SELECT id FROM service_requests WHERE service_id = ? AND status NOT IN ('completed', 'cancelled') LIMIT 1`,
    [id]
  );
  if (openRequest) return { status: 409, error: 'Complete or cancel this service’s open requests before deactivating it.' };
  return null;
}

function adminServiceFromRow(row) {
  return serviceFromRow(row, { admin: true });
}

const driverServiceConflict = {
  status: 409,
  code: 'driver_service_conflict',
  error: 'Driver Assist changed since you opened it. Reload the current service before reapplying your changes.'
};

adminRouter.get('/services', async (req, res, next) => {
  try {
    // AUD-071: the full catalog, including paused generic services.
    // Booking stays Driver Assist-only (see POST below).
    const rows = await query('SELECT * FROM services ORDER BY sort_order ASC, id ASC');
    res.set('Cache-Control', 'no-store').json({ services: rows.map(adminServiceFromRow) });
  } catch (error) {
    next(error);
  }
});

// AUD-071 (supersedes the spec 0004 create freeze for a paused-only
// slice): create a service that always starts paused. Booking is
// hard-gated to the Driver Assist slug in checkBooking
// (requests.js), the customer service list (customer.js), and the
// public bookable flag (public.js), so a generic row cannot be
// booked or priced until a per-service booking flow launches.
adminRouter.post('/services', superOnly, json({ limit: '1mb' }), async (req, res, next) => {
  const body = req.body || {};
  const { errors, values } = validateService(body);
  const slug = slugify(body.slug ?? body.name);
  const paymentTiming = String(body.paymentTiming || '').trim();
  if (paymentTiming && !PAYMENT_TIMINGS.includes(paymentTiming)) {
    errors.paymentTiming = 'Choose when this service is paid';
  }
  if (Object.keys(errors).length) {
    return res.status(400).json({ error: 'Validation failed', details: errors });
  }
  values.payment_timing = paymentTiming || PAYMENT_TIMINGS[0];
  const slugConflict = {
    error: 'A service with that web address (slug) already exists. Choose a different one.',
    code: 'service_slug_conflict'
  };
  try {
    const serviceId = await inTransaction(async (db) => {
      const [[duplicate]] = await db.execute('SELECT id FROM services WHERE slug = ? FOR UPDATE', [slug]);
      if (duplicate) return null;
      const [[ordering]] = await db.execute('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM services');
      const [result] = await db.execute(
        `INSERT INTO services
          (slug, name, category, tagline, description, rate_amount, rate_unit, duration_minutes,
           payment_timing, image_url, includes, form_fields, sort_order, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        [
          slug,
          values.name,
          values.category,
          values.tagline,
          values.description,
          values.rate_amount,
          values.rate_unit ?? 'hour',
          values.duration_minutes,
          values.payment_timing,
          values.image_url,
          values.includes,
          values.form_fields,
          Math.min(ordering.next, 255)
        ]
      );
      return result.insertId;
    });
    if (!serviceId) return res.status(409).json(slugConflict);
    await writeAudit(req, 'service.created', 'service', serviceId, { name: values.name, slug });
    const [saved] = await query('SELECT * FROM services WHERE id = ?', [serviceId]);
    return res.status(201).json({ service: adminServiceFromRow(saved) });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') return res.status(409).json(slugConflict);
    return next(error);
  }
});

adminRouter.get('/services/:id/vehicle-images/:imageId', vehicleImageHandler(true));
adminRouter.get('/services/:id/trip-category-images/:imageId', vehicleImageHandler(true, true));

adminRouter.put('/services/:id', superOnly, json({ limit: '8mb' }), async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Service not found' });

  const body = req.body || {};
  const { errors, values } = validateService(body);

  try {
    const input = body.driverBookingSettings?.vehicleOptions;
    const proposed = input === undefined ? null : await prepareVehicleOptions(input, errors);
    const outcome = await inTransaction(async (db) => {
      const [[current]] = await db.execute(
        'SELECT * FROM services WHERE id = ? FOR UPDATE',
        [id]
      );
      if (!current) return { status: 404, error: 'Service not found' };

      // AUD-071: generic services use the plain editor path (no driver
      // revisions, pricing, or vehicle options). Slug never changes.
      if (current.slug !== DRIVER_ASSIST_SLUG) {
        if (Object.keys(errors).length) return { status: 400, error: 'Validation failed', details: errors };
        if (!values.is_active) {
          const blocked = await checkServiceRemoval(db, id);
          if (blocked) return blocked;
        }
        await db.execute(
          `UPDATE services SET
           name = ?, category = ?, tagline = ?, description = ?, rate_amount = ?,
           rate_unit = COALESCE(?, rate_unit), duration_minutes = ?, payment_timing = ?,
           image_url = ?, includes = ?, form_fields = ?, is_active = ?
           WHERE id = ?`,
          [
            values.name,
            values.category,
            values.tagline,
            values.description,
            values.rate_amount,
            values.rate_unit,
            values.duration_minutes,
            values.payment_timing,
            values.image_url,
            values.includes,
            values.form_fields,
            values.is_active,
            id
          ]
        );
        if (!values.is_active) await db.execute('UPDATE employee_services SET is_online = 0 WHERE service_id = ?', [id]);
        const [[saved]] = await db.execute('SELECT * FROM services WHERE id = ?', [id]);
        return { service: adminServiceFromRow(saved) };
      }

      let changedSettings = null;
      let termsChanged = false;
      let vehicleSave;
      let categorySave;
      if (body.driverServiceRevision !== current.driver_service_revision) return driverServiceConflict;
      const requirePricing = driverBookingEnabled();
      if (!validDriverHourlyRate({ ...values, rate_unit: values.rate_unit ?? current.rate_unit })) {
        errors.rateAmount = 'Driver Assist needs a positive hourly rate and valid minimum hours.';
      }
      if (body.driverBookingSettings !== undefined) {
        if (body.driverBookingSettings?.revision !== current.driver_booking_revision) return driverServiceConflict;
        const normalized = validateDriverBookingSettings(body.driverBookingSettings, { requirePricing });
        Object.assign(errors, normalized.errors);
        const previous = validateDriverBookingSettings(driverBookingSettingsFromRow(current, true)).settings;
        const stored = typeof current.driver_booking_settings === 'string'
          ? JSON.parse(current.driver_booking_settings) : current.driver_booking_settings;
        termsChanged = JSON.stringify(normalized.settings) !== JSON.stringify(previous);
        if (!Object.keys(errors).length) {
          categorySave = await planTripCategoryImages(stored?.tripArea.choices ?? [],
            normalized.settings.tripArea.choices, body.driverBookingSettings.tripArea.choices, errors);
          normalized.settings.tripArea.choices = categorySave.categories;
          if (proposed) {
            vehicleSave = planVehicleSave(vehicleOptionsFromRow(current), proposed, errors);
            termsChanged ||= vehicleSave.termsChanged;
          }
        }
        if (termsChanged || vehicleSave || categorySave?.images.size || categorySave?.removed.length) changedSettings = JSON.stringify({
          ...normalized.settings,
          vehicleOptions: vehicleSave?.options ?? stored?.vehicleOptions
        });
      } else if (requirePricing) {
        Object.assign(errors, validateDriverBookingSettings(driverBookingSettingsFromRow(current, true), { requirePricing }).errors);
      }
      if (Object.keys(errors).length) return { status: 400, error: 'Validation failed', details: errors };

      // Spec 0019: while PIN-code coverage is on, an admin save may
      // not disable map pickup or take Driver Assist out of
      // structured mode; new PIN bookings would have nowhere to go.
      if (pinCodeCoverageEnabled()) {
        const candidate = {
          ...current,
          rate_amount: values.rate_amount,
          rate_unit: values.rate_unit ?? current.rate_unit,
          duration_minutes: values.duration_minutes,
          driver_booking_settings: changedSettings ?? current.driver_booking_settings
        };
        if (driverBookingMode(candidate) !== 'structured'
          || !driverBookingSettingsFromRow(candidate).mapPickup?.enabled) {
          return {
            status: 409,
            code: 'pickup_pin_coverage_not_ready',
            error: 'Pickup PIN code coverage is on, so map pickup must stay enabled for structured Driver Assist.',
            details: { driverBookingSettings: 'Keep map pickup enabled while PIN code coverage is on.' }
          };
        }
      }

      if (!values.is_active) {
        const blocked = await checkServiceRemoval(db, id);
        if (blocked) return blocked;
      }
      const storedFields = typeof current.form_fields === 'string' ? JSON.parse(current.form_fields) : current.form_fields;
      const fields = JSON.parse(values.form_fields).filter(({ key }) => key !== 'transmission');
      const fallback = storedFields?.find(({ key }) => key === 'transmission');
      if (fallback) fields.splice(storedFields.indexOf(fallback), 0, fallback);

      for (const imageSave of [vehicleSave, categorySave].filter(Boolean)) {
        for (const [imageId, bytes] of imageSave.images) {
          await db.execute('INSERT INTO driver_vehicle_images (id, service_id, contents) VALUES (?, ?, ?)', [imageId, id, bytes]);
        }
        for (const imageId of imageSave.removed) {
          await db.execute('DELETE FROM driver_vehicle_images WHERE service_id = ? AND id = ?', [id, imageId]);
        }
      }
      await db.execute(
        `UPDATE services SET
         name = ?, category = ?, tagline = ?, description = ?, rate_amount = ?, rate_unit = COALESCE(?, rate_unit),
         duration_minutes = ?, payment_timing = ?, image_url = ?, includes = ?,
         form_fields = ?, is_active = ?,
         driver_service_revision = driver_service_revision + 1,
         driver_booking_revision = driver_booking_revision + ?,
         driver_booking_settings = COALESCE(?, driver_booking_settings)
         WHERE id = ?`,
        [
          values.name,
          values.category,
          values.tagline,
          values.description,
          values.rate_amount,
          values.rate_unit,
          values.duration_minutes,
          values.payment_timing,
          values.image_url,
          values.includes,
          JSON.stringify(fields),
          values.is_active,
          Number(termsChanged),
          changedSettings,
          id
        ]
      );
      if (!values.is_active) await db.execute('UPDATE employee_services SET is_online = 0 WHERE service_id = ?', [id]);
      const [[saved]] = await db.execute('SELECT * FROM services WHERE id = ?', [id]);
      return { service: adminServiceFromRow(saved) };
    });
    if (outcome.error) {
      return res.status(outcome.status).json({ error: outcome.error, code: outcome.code, details: outcome.details });
    }
    await writeAudit(req, 'service.updated', 'service', id, { name: outcome.service?.name ?? values.name });
    return res.json(outcome);
  } catch (error) {
    return next(error);
  }
});

/* ---------- Requests and assignment ---------- */

const PAYMENT_STATUSES = ['offline_due', 'online_pending', 'paid', 'closed_unpaid', 'refund_due', 'refund_pending', 'refunded'];

// Shared filter parsing for the request list and the CSV export (AUD-017/018):
// status, paymentStatus, exception, and free-text search over reference,
// customer, employee, area, and service (the columns the queue UI searches).
async function requestListFilters(rawQuery = {}) {
  const status = String(rawQuery.status || '');
  const paymentStatus = String(rawQuery.paymentStatus || '');
  const pickupCoverage = String(rawQuery.pickupCoverage || '');
  const exception = String(rawQuery.exception || '').trim().slice(0, 64);
  const search = String(rawQuery.search || '').trim().slice(0, 100);
  const coverageCols = await hasPickupCoverageColumns().catch(() => false);
  const postalCols = await hasPostalSchema().catch(() => false);
  const conditions = [];
  const params = [];
  if (REQUEST_STATUSES.includes(status)) {
    conditions.push('r.status = ?');
    params.push(status);
  }
  if (PAYMENT_STATUSES.includes(paymentStatus)) {
    conditions.push('r.payment_status = ?');
    params.push(paymentStatus);
  }
  if (coverageCols && ['pending', 'approved', 'declined'].includes(pickupCoverage)) {
    conditions.push('r.pickup_coverage_state = ?');
    params.push(pickupCoverage);
  }
  if (exception) {
    conditions.push('r.payment_exception_code = ?');
    params.push(exception);
  }
  if (search) {
    const term = likeTerm(search);
    params.push(term, term, term, term, term, ...(coverageCols ? [term] : []), ...(postalCols ? [term] : []));
    let fragment = '(c.display_name LIKE ? OR c.username LIKE ? OR e.display_name LIKE ?'
      + ` OR a.name LIKE ? OR r.service_name LIKE ?${coverageCols ? ' OR r.pickup_area_text LIKE ?' : ''}${postalCols ? ' OR r.pickup_postal_code LIKE ?' : ''}`;
    const referenceMatch = search.match(/^REQ-?(\d+)$/i) || search.match(/^(\d+)$/);
    if (referenceMatch) {
      fragment += ' OR r.id = ?';
      params.push(Number(referenceMatch[1]));
    }
    conditions.push(`${fragment})`);
  }
  return { conditions, params };
}

adminRouter.get('/requests', async (req, res, next) => {
  // Bounded list (AUD-018): with limit/cursor params the response is
  // { requests, nextCursor, limit, slaMinutes }; without them the legacy
  // { requests, slaMinutes } shape is kept but capped at PAGE_MAX_LIMIT
  // rows, so a legacy caller (for example the finance queue) sees only the
  // newest page when more than the cap matches.
  const page = parseRequestPage(req.query);
  if (page.invalid) {
    return res.status(400).json({ error: 'Validation failed', details: { cursor: 'Send a valid pagination cursor.' } });
  }
  // Delta polling (AUD-018): `since` (a previous response's syncCursor)
  // returns only rows changed since then — request rows whose updated_at
  // reached the watermark, plus rows with fresh assignment activity.
  // Requests are never hard-deleted (status updates only), so a changed
  // row always reappears here. A `since` poll ignores `cursor`.
  const { since, invalid: sinceInvalid } = parseSince(req.query.since);
  if (sinceInvalid) {
    return res.status(400).json({ error: 'Validation failed', details: { since: 'Send a valid sync timestamp.' } });
  }
  const { conditions, params } = await requestListFilters(req.query);
  try {
    // Expired offers return to this queue before it is read (AUD-039);
    // the sweep is indexed and a no-op on unmigrated databases.
    // Favourite windows transition first so dispatch sees live state.
    await sweepFavoriteDispatch();
    await expireStaleOffers();
    // Watermark captured before the read: any row changed after this
    // second satisfies `updated_at >= since` on the next poll.
    const [watermark] = await query(
      `SELECT DATE_FORMAT(NOW(), '%Y-%m-%d %H:%i:%s') AS nowText`
    );
    if (since) {
      conditions.push('(r.updated_at >= ? OR EXISTS (SELECT 1 FROM request_assignments ra'
        + ' WHERE ra.request_id = r.id AND (ra.assigned_at >= ? OR ra.responded_at >= ?)))');
      params.push(since, since, since);
    }
    const delta = Boolean(since);
    const fetchLimit = delta ? PAGE_MAX_LIMIT : page.paginated ? page.limit + 1 : PAGE_MAX_LIMIT;
    const loaded = await loadRequests(conditions.join(' AND '), params, {
      history: true, limit: fetchLimit, payments: true, dispatch: true, cursor: delta ? null : page.cursor
    });
    const requests = !delta && page.paginated ? loaded.slice(0, page.limit) : loaded;
    const body = { requests, slaMinutes: slaMinutes() };
    if (page.paginated || delta) {
      // On a delta, null when the cap was hit (the watermark cannot
      // advance safely; the client falls back to a full refetch). A
      // paginated full read always advances: later changes still
      // satisfy `updated_at >= since` on the next poll.
      body.syncCursor = delta && loaded.length >= fetchLimit ? null : watermark.nowText;
    }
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

// One CSV cell (AUD-017): quote when the value carries a comma, quote, or
// newline, double embedded quotes, and prefix spreadsheet-formula leads
// (=, +, -, @) with a single quote so exports cannot inject formulas.
function csvCell(value) {
  let text = value == null ? '' : String(value);
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

adminRouter.get('/requests/export.csv', async (req, res, next) => {
  const { conditions, params } = await requestListFilters(req.query);
  try {
    await expireStaleOffers();
    const rows = await query(
      `SELECT r.id, r.created_at, r.status, r.payment_status, r.price_amount,
              c.display_name AS customer_name, e.display_name AS employee_name, a.name AS area_name
       FROM service_requests r
       JOIN users c ON c.id = r.customer_id
       LEFT JOIN users e ON e.id = r.assigned_employee_id
       LEFT JOIN areas a ON a.id = r.area_id
       ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
       ORDER BY r.created_at DESC, r.id DESC`,
      params
    );
    const lines = ['reference,created,status,payment_status,price,customer,employee,area'];
    for (const row of rows) {
      lines.push([
        requestReference(row.id),
        row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at ?? ''),
        row.status,
        row.payment_status ?? '',
        row.price_amount,
        row.customer_name ?? '',
        row.employee_name ?? '',
        row.area_name ?? ''
      ].map(csvCell).join(','));
    }
    const today = new Date().toISOString().slice(0, 10);
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="requests-${today}-${today}.csv"`);
    return res.send(`${lines.join('\r\n')}\r\n`);
  } catch (error) {
    return next(error);
  }
});

/* ---------- Analytics (AUD-017) ---------- */

// Revenue timestamp: service_requests has no paid-at column, so the paid
// instant is COALESCE(payment_staff_at, latest capture_verified_at) — the
// same precedence the customer invoice uses. Staff collection writes
// payment_staff_at; online capture writes capture_verified_at.
const PAID_AT_EXPR = `COALESCE(r.payment_staff_at, (
  SELECT MAX(dpa.capture_verified_at) FROM driver_payment_attempts dpa
  WHERE dpa.request_id = r.id AND dpa.capture_verified_at IS NOT NULL))`;

function shiftDateText(dateText, days) {
  const date = new Date(`${dateText}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function parseAnalyticsRange(rawQuery = {}) {
  const errors = {};
  const today = new Date().toISOString().slice(0, 10);
  let from = String(rawQuery.from || '').trim();
  let to = String(rawQuery.to || '').trim();
  if (from && !isTripDate(from)) errors.from = 'Use a valid date as YYYY-MM-DD.';
  if (to && !isTripDate(to)) errors.to = 'Use a valid date as YYYY-MM-DD.';
  if (!errors.from && !errors.to) {
    if (!to) to = today;
    if (!from) from = shiftDateText(to, -29);
    const inclusiveDays = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
    if (inclusiveDays < 1) errors.from = 'Start date must be on or before the end date.';
    else if (inclusiveDays > 366) errors.to = 'Choose a range of at most 366 days.';
  }
  return { from, to, errors };
}

function dayText(value) {
  if (value instanceof Date) {
    const pad = (part) => String(part).padStart(2, '0');
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  }
  return String(value).slice(0, 10);
}

function round2(value) {
  return value == null || !Number.isFinite(Number(value)) ? null : Math.round(Number(value) * 100) / 100;
}

adminRouter.get('/analytics', async (req, res, next) => {
  const { from, to, errors } = parseAnalyticsRange(req.query);
  if (Object.keys(errors).length) {
    return res.status(400).json({ error: 'Validation failed', details: errors });
  }
  try {
    const start = `${from} 00:00:00`;
    const endExclusive = `${shiftDateText(to, 1)} 00:00:00`;
    const [
      statusRows, revenueRow, refundRow, assignmentRow, completionRow, areaRows, employeeRows, bookingDays, revenueDays
    ] = await Promise.all([
      query(
        `SELECT status, COUNT(*) AS count FROM service_requests
         WHERE created_at >= ? AND created_at < ? GROUP BY status`,
        [start, endExclusive]
      ),
      query(
        `SELECT COUNT(*) AS count, COALESCE(SUM(price_amount), 0) AS rupees FROM (
           SELECT r.price_amount, ${PAID_AT_EXPR} AS paid_at FROM service_requests r
           WHERE r.payment_status = 'paid'
         ) paid WHERE paid.paid_at >= ? AND paid.paid_at < ?`,
        [start, endExclusive]
      ),
      query(
        `SELECT COUNT(*) AS count, COALESCE(SUM(price_amount), 0) AS rupees FROM service_requests
         WHERE payment_status = 'refund_due' AND created_at >= ? AND created_at < ?`,
        [start, endExclusive]
      ),
      query(
        `SELECT
           COALESCE(SUM(CASE WHEN ra.status = 'declined'
             OR (ra.status = 'cancelled' AND ra.note = 'Offer expired') THEN 1 ELSE 0 END), 0) AS declines,
           COALESCE(SUM(CASE WHEN ra.status = 'accepted' THEN 1 ELSE 0 END), 0) AS accepted,
           AVG(CASE WHEN ra.assigned_at >= r.created_at
             THEN TIMESTAMPDIFF(SECOND, r.created_at, ra.assigned_at) END) AS latencySeconds
         FROM request_assignments ra JOIN service_requests r ON r.id = ra.request_id
         WHERE ra.assigned_at >= ? AND ra.assigned_at < ?`,
        [start, endExclusive]
      ),
      // No completed_at column exists; completion duration is the
      // created_at-to-updated_at span of bookings completed in the range.
      query(
        `SELECT AVG(TIMESTAMPDIFF(SECOND, created_at, updated_at)) AS seconds
         FROM service_requests
         WHERE status = 'completed' AND created_at >= ? AND created_at < ? AND updated_at >= created_at`,
        [start, endExclusive]
      ),
      query(
        `SELECT r.area_id AS areaId, a.name AS name, COUNT(*) AS bookings
         FROM service_requests r LEFT JOIN areas a ON a.id = r.area_id
         WHERE r.created_at >= ? AND r.created_at < ?
         GROUP BY r.area_id, a.name ORDER BY bookings DESC, name ASC LIMIT 5`,
        [start, endExclusive]
      ),
      query(
        `SELECT r.assigned_employee_id AS employeeId, u.display_name AS displayName, COUNT(*) AS completions
         FROM service_requests r JOIN users u ON u.id = r.assigned_employee_id
         WHERE r.status = 'completed' AND r.created_at >= ? AND r.created_at < ?
         GROUP BY r.assigned_employee_id, u.display_name ORDER BY completions DESC, displayName ASC LIMIT 5`,
        [start, endExclusive]
      ),
      query(
        `SELECT DATE(created_at) AS day, COUNT(*) AS bookings FROM service_requests
         WHERE created_at >= ? AND created_at < ? GROUP BY DATE(created_at)`,
        [start, endExclusive]
      ),
      query(
        `SELECT DATE(paid_at) AS day, COALESCE(SUM(price_amount), 0) AS rupees FROM (
           SELECT r.price_amount, ${PAID_AT_EXPR} AS paid_at FROM service_requests r
           WHERE r.payment_status = 'paid'
         ) paid WHERE paid.paid_at >= ? AND paid.paid_at < ? GROUP BY DATE(paid_at)`,
        [start, endExclusive]
      )
    ]);

    const bookingsByStatus = { new: 0, assigned: 0, accepted: 0, in_progress: 0, completed: 0, cancelled: 0 };
    for (const row of statusRows) {
      if (Object.hasOwn(bookingsByStatus, row.status)) bookingsByStatus[row.status] = Number(row.count);
    }
    const totalBookings = Object.values(bookingsByStatus).reduce((sum, count) => sum + count, 0);
    const completions = bookingsByStatus.completed;
    const declines = Number(assignmentRow[0]?.declines ?? 0);
    const accepted = Number(assignmentRow[0]?.accepted ?? 0);
    const declineDenominator = declines + accepted;

    const bookingsByDay = new Map(bookingDays.map((row) => [dayText(row.day), Number(row.bookings)]));
    const revenueByDay = new Map(revenueDays.map((row) => [dayText(row.day), Math.round(Number(row.rupees) * 100)]));
    const daily = [];
    for (let day = from; ; day = shiftDateText(day, 1)) {
      daily.push({
        date: day,
        bookings: bookingsByDay.get(day) ?? 0,
        revenuePaise: revenueByDay.get(day) ?? 0
      });
      if (day === to) break;
    }

    return res.json({
      from,
      to,
      bookingsByStatus,
      totalBookings,
      revenueCollectedPaise: Math.round(Number(revenueRow[0]?.rupees ?? 0) * 100),
      revenueTransactions: Number(revenueRow[0]?.count ?? 0),
      refundsDue: {
        totalPaise: Math.round(Number(refundRow[0]?.rupees ?? 0) * 100),
        count: Number(refundRow[0]?.count ?? 0)
      },
      completions,
      completionRate: totalBookings ? round2((completions / totalBookings) * 100) : null,
      declines: {
        count: declines,
        accepted,
        rate: declineDenominator ? round2((declines / declineDenominator) * 100) : null
      },
      declineCount: declines,
      declineRate: declineDenominator ? round2((declines / declineDenominator) * 100) : null,
      avgAssignmentLatencyMinutes: round2(Number(assignmentRow[0]?.latencySeconds ?? NaN) / 60),
      avgCompletionMinutes: round2(Number(completionRow[0]?.seconds ?? NaN) / 60),
      topAreas: areaRows.map((row) => ({
        areaId: row.areaId ?? null,
        name: row.name ?? 'No area',
        bookings: Number(row.bookings)
      })),
      topEmployees: employeeRows.map((row) => ({
        employeeId: row.employeeId,
        displayName: row.displayName,
        completions: Number(row.completions)
      })),
      daily
    });
  } catch (error) {
    return next(error);
  }
});

// Finance queue totals (AUD-016): counts and amounts by payment status and
// exception code, plus the refund_due total the office still owes.
adminRouter.get('/finance/summary', async (req, res, next) => {
  try {
    const statusRows = await query(
      `SELECT payment_status AS paymentStatus, COUNT(*) AS count, COALESCE(SUM(price_amount), 0) AS amount
       FROM service_requests GROUP BY payment_status`
    );
    const exceptionRows = await query(
      `SELECT payment_exception_code AS exceptionCode, COUNT(*) AS count, COALESCE(SUM(price_amount), 0) AS amount
       FROM service_requests WHERE payment_exception_code IS NOT NULL
       GROUP BY payment_exception_code`
    );
    const byPaymentStatus = {};
    for (const row of statusRows) {
      byPaymentStatus[row.paymentStatus ?? 'none'] = { count: Number(row.count), amount: Number(row.amount) };
    }
    const byException = {};
    for (const row of exceptionRows) {
      byException[row.exceptionCode] = { count: Number(row.count), amount: Number(row.amount) };
    }
    const refundDue = byPaymentStatus.refund_due ?? { count: 0, amount: 0 };
    res.json({
      byPaymentStatus,
      byException,
      refundDueTotal: refundDue.amount,
      refundDueCount: refundDue.count
    });
  } catch (error) {
    next(error);
  }
});

const ASSIGNMENT_REQUEST = (favCols = false, covCols = false) => `SELECT r.id, r.status, r.service_id, r.area_id, r.customer_id, r.assigned_employee_id, r.payment_method, r.payment_status, r.driver_booking_snapshot${favCols ? ', r.favorite_dispatch_state, r.favorite_dispatch_expires_at' : ''}${covCols ? ', r.pickup_coverage_state, r.pickup_area_text' : ''}
                            FROM service_requests r WHERE r.id = ?`;
const LATEST_ASSIGNMENT = `SELECT id, employee_id, status FROM request_assignments
                           WHERE request_id = ? ORDER BY id DESC LIMIT 1`;

function excludedEmployee(request, latest) {
  return request.assigned_employee_id ?? (latest?.status === 'declined' ? latest.employee_id : 0);
}

adminRouter.get('/requests/:id/eligible-employees', async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Request not found' });
  try {
    const favCols = await hasFavoriteDispatchColumns();
    const covCols = await hasPickupCoverageColumns();
    const result = await inTransaction(async (db) => {
      const [[request]] = await db.execute(ASSIGNMENT_REQUEST(favCols, covCols), [id]);
      if (!request) return null;
      const [[latest]] = await db.execute(LATEST_ASSIGNMENT, [id]);
      const assignmentId = latest?.id ?? null;
      if (!ASSIGNABLE_STATUSES.includes(request.status) || !request.service_id || !dispatchAllowed(request)) return { rows: [], assignmentId, customerId: request.customer_id };
      // Manual assignment is blocked while favourite dispatch owns the
      // booking (waiting, priority, or open to all drivers).
      if (favCols && ['waiting', 'priority', 'open'].includes(request.favorite_dispatch_state)) {
        return { rows: [], assignmentId, customerId: request.customer_id };
      }

      const select = await employeeSelectSql();
      const [rows] = await db.execute(
        `${select} AND u.is_active = 1 AND u.id <> ? AND EXISTS (
           SELECT 1 FROM employee_services es JOIN services s ON s.id = es.service_id
           WHERE es.employee_id = u.id AND es.service_id = ? AND es.is_online = 1 AND s.is_active = 1
         ) ORDER BY (u.area_id <=> ?) DESC, u.display_name, u.id`,
        [excludedEmployee(request, latest), request.service_id, request.area_id]
      );
      // Availability windows (AUD-011): online drivers whose configured
      // windows do not cover now for this area are not offerable.
      const offerable = [];
      for (const row of rows) {
        if (await isOfferable(row.id, request.service_id, request.area_id, {
          executor: db, ignoreWindowArea: isApprovedException(request)
        })) {
          offerable.push(row);
        }
      }
      return { rows: offerable, assignmentId, customerId: request.customer_id };
    });
    if (!result) return res.status(404).json({ error: 'Request not found' });
    const employees = await employeesFromRows(result.rows);
    // Favourite-driver visibility (AUD-045): badge the driver this
    // customer has saved, when the favourites table exists.
    if (employees.length && result.customerId && await hasFavouritesTable().catch(() => false)) {
      const favouriteRows = await query(
        'SELECT employee_id FROM customer_favourites WHERE customer_id = ?', [result.customerId]
      ).catch(() => []);
      const favouriteIds = new Set(favouriteRows.map((row) => row.employee_id));
      for (const employee of employees) employee.isCustomerFavourite = favouriteIds.has(employee.id);
    }
    return res.json({ employees, assignmentId: result.assignmentId });
  } catch (error) {
    return next(error);
  }
});

adminRouter.post('/requests/:id/assign', dispatchOnly, async (req, res, next) => {
  const id = parseId(req.params.id);
  const employeeId = parseId(req.body?.employeeId);
  const expectedAssignmentId = req.body?.expectedAssignmentId;
  if (!id) return res.status(404).json({ error: 'Request not found' });
  if (!employeeId) {
    return res.status(400).json({ error: 'Validation failed', details: { employeeId: 'Choose an employee' } });
  }
  if (expectedAssignmentId != null && parseId(expectedAssignmentId) !== expectedAssignmentId) {
    return res.status(400).json({ error: 'Invalid assignment reference.' });
  }

  try {
    const hasExpires = await hasAssignmentExpiresAt();
    const favCols = await hasFavoriteDispatchColumns();
    const covCols = await hasPickupCoverageColumns();
    const outcome = await inTransaction(async (db) => {
      const [[request]] = await db.execute(`${ASSIGNMENT_REQUEST(favCols, covCols)} FOR UPDATE`, [id]);
      if (!request) return { status: 404, error: 'Request not found' };
      if (!dispatchAllowed(request)) return { status: 409, error: 'Verify the online payment before assigning this booking.' };
      // Favourite dispatch owns the booking in waiting, priority, and
      // open (spec 0016); an overdue window opens under this lock and
      // still refuses manual assignment.
      if (favCols && ['waiting', 'priority', 'open'].includes(request.favorite_dispatch_state)) {
        if (request.favorite_dispatch_state === 'priority') {
          await expireFavoriteWindowTx(db, request);
        }
        return { status: 409, error: 'This booking is being handled through favourite driver dispatch.' };
      }
      if (!ASSIGNABLE_STATUSES.includes(request.status)) {
        return { status: 409, error: 'Only requests awaiting assignment or a response can be assigned.' };
      }

      const [[latest]] = await db.execute(LATEST_ASSIGNMENT, [id]);
      const retry = request.status === 'assigned' && request.assigned_employee_id === employeeId &&
        latest?.status === 'pending' && latest.employee_id === employeeId;
      if (!retry && expectedAssignmentId !== undefined && expectedAssignmentId !== (latest?.id ?? null)) {
        return { status: 409, error: 'This request assignment has changed. Refresh the available employees and try again.' };
      }
      if (!retry && employeeId === excludedEmployee(request, latest)) {
        return { status: 409, error: 'Choose a different employee for this request.' };
      }

      const [[employee]] = await db.execute(
        "SELECT id FROM users WHERE id = ? AND role = 'employee' AND is_active = 1 FOR UPDATE",
        [employeeId]
      );
      if (!employee || !request.service_id) {
        return { status: 409, error: 'That employee is no longer available for this service.' };
      }
      const [[eligible]] = await db.execute(
        `SELECT es.is_online FROM employee_services es JOIN services s ON s.id = es.service_id
         WHERE es.employee_id = ? AND es.service_id = ? AND s.is_active = 1 FOR UPDATE`,
        [employeeId, request.service_id]
      );
      if (!eligible || (!retry && !eligible.is_online)) {
        return { status: 409, error: 'That employee is no longer available for this service.' };
      }
      if (!retry && !(await isOfferable(employeeId, request.service_id, request.area_id, {
        executor: db, ignoreWindowArea: isApprovedException(request)
      }))) {
        return { status: 409, error: 'That employee is not available in their stated window for this booking.' };
      }
      if (retry) return { retry: true };
      await db.execute(
        `UPDATE request_assignments SET status = 'cancelled', responded_at = NOW()
         WHERE request_id = ? AND status IN ('pending', 'accepted')`,
        [id]
      );
      // Offer TTL (AUD-039): trips scheduled within 2 hours get the
      // urgent TTL, everything else the standard one. Unmigrated
      // databases have no expires_at column and inserts skip it.
      const expiry = hasExpires ? computeOfferExpiry(request.driver_booking_snapshot) : null;
      if (expiry) {
        await db.execute(
          'INSERT INTO request_assignments (request_id, employee_id, assigned_by, expires_at) VALUES (?, ?, ?, ?)',
          [id, employeeId, req.user.id, expiry.expiresAtText]
        );
      } else {
        await db.execute(
          'INSERT INTO request_assignments (request_id, employee_id, assigned_by) VALUES (?, ?, ?)',
          [id, employeeId, req.user.id]
        );
      }
      await db.execute(
        "UPDATE service_requests SET status = 'assigned', assigned_employee_id = ? WHERE id = ?",
        [employeeId, id]
      );
      return {
        created: true,
        previousStatus: request.status,
        expiresAt: expiry?.expiresAtIso ?? null,
        ttlMinutes: expiry?.ttlMinutes ?? null
      };
    });
    if (outcome?.error) return res.status(outcome.status).json({ error: outcome.error });
    // Offer notification to the driver after commit (AUD-004); the customer
    // is notified when the driver accepts (offer_accepted).
    if (outcome?.created) {
      await writeAudit(req, outcome.previousStatus === 'assigned' ? 'request.transferred' : 'request.assigned', 'request', id, {
        employeeId,
        previousStatus: outcome.previousStatus,
        expiresAt: outcome.expiresAt,
        ttlMinutes: outcome.ttlMinutes
      });
      try {
        await bookingNotification(id, 'offer_sent', { userId: employeeId });
      } catch {
        // Best-effort only; the assignment response below is unaffected.
      }
    }

    return res.json({ request: await loadRequest(id, { history: true, payments: true, dispatch: true }) });
  } catch (error) {
    return next(error);
  }
});

adminRouter.patch('/requests/:id', dispatchOnly, async (req, res, next) => {
  const id = parseId(req.params.id);
  const status = String(req.body?.status || '');
  if (!id) return res.status(404).json({ error: 'Request not found' });
  if (!ADMIN_SETTABLE.includes(status)) {
    return res.status(400).json({ error: 'Validation failed', details: { status: 'Unknown status' } });
  }

  try {
    const outcome = await inTransaction(async (db) => {
      const [[request]] = await db.execute('SELECT * FROM service_requests WHERE id = ? FOR UPDATE', [id]);
      if (!request) return { status: 404, error: 'Request not found' };
      if (['completed', 'cancelled'].includes(request.status) && status !== request.status) {
        return { status: 409, error: `This request is already ${request.status}.` };
      }
      if (status === 'completed' && !dispatchAllowed(request)) {
        return { status: 409, error: 'Verify the online payment before completing this booking.' };
      }
      // Capture before the updates below: cancelPayment mutates the
      // booking object in place (updatePayment Object.assigns it).
      const fromStatus = request.status;
      // Closing the request withdraws open offers, while completed jobs retain their acceptance history.
      await db.execute(
        `UPDATE request_assignments SET status = 'cancelled', responded_at = NOW()
         WHERE request_id = ? AND (status = 'pending' OR (status = 'accepted' AND ? <> 'completed'))`,
        [id, status]
      );
      if (status === 'new') {
        // Reopening an accepted booking returns it to ordinary
        // dispatch without another favourite window (spec 0016).
        const reopen = ['accepted', 'in_progress'].includes(fromStatus)
          && 'favorite_dispatch_state' in request;
        await db.execute(
          `UPDATE service_requests SET status = 'new', assigned_employee_id = NULL
           ${reopen ? `, favorite_dispatch_state = NULL, favorite_dispatch_expires_at = NULL, favorite_dispatch_opened_at = NULL` : ''}
           WHERE id = ?`,
          [id]
        );
      } else if (status === 'cancelled') {
        // cancelPayment also finishes any favourite dispatch window.
        await cancelPayment(db, request, req.user.id);
      } else {
        await db.execute('UPDATE service_requests SET status = ? WHERE id = ?', [status, id]);
      }
      return { from: fromStatus, to: status };
    });
    if (outcome?.error) return res.status(outcome.status).json({ error: outcome.error });
    if (outcome && outcome.from !== outcome.to) {
      const action = { new: 'request.unassigned', cancelled: 'request.cancelled', completed: 'request.completed' }[status];
      if (action) await writeAudit(req, action, 'request', id, { from: outcome.from, to: outcome.to });
    }
    const request = await loadRequest(id, { history: true, payments: true, dispatch: true });
    // Lifecycle notifications after commit (AUD-004), deduped so an
    // employee-side completion plus this admin action notify once.
    try {
      if (status === 'cancelled') {
        await bookingNotification(id, 'booking_cancelled', { dedupe: true });
        if (request?.employee?.id) {
          await enqueueNotification({
            userId: request.employee.id, type: 'booking_cancelled',
            data: { requestId: id, reference: request.reference, amount: request.priceAmount }
          });
        }
        if (request?.paymentStatus === 'refund_due') {
          await bookingNotification(id, 'refund_due', { dedupe: true });
        }
      } else if (status === 'completed') {
        await bookingNotification(id, 'job_completed', { dedupe: true });
      }
    } catch {
      // Best-effort only; the response below is unaffected.
    }
    return res.json({ request });
  } catch (error) {
    return next(error);
  }
});

/* ---------- Pickup coverage review (spec 0017) ---------- */

// Staff decision on a pending typed pickup. Under the booking lock a
// repeat of the saved decision is a no-op 200; the opposite decision,
// a booking with no review pending, and any decision on a closed
// booking without a saved outcome are conflicts. Decline commits the
// cancellation and payment transition together; refunds then follow
// the existing staff flow with no provider call inside this decision.
adminRouter.post('/requests/:id/pickup-coverage', dispatchOnly, async (req, res, next) => {
  const id = parseId(req.params.id);
  const decision = String(req.body?.decision || '');
  if (!id) return res.status(404).json({ error: 'Request not found' });
  if (!['approve', 'decline'].includes(decision)) {
    return res.status(400).json({
      error: 'Validation failed',
      details: { decision: 'Choose approve or decline.' }
    });
  }
  const wanted = decision === 'approve' ? 'approved' : 'declined';
  try {
    if (!(await hasPickupCoverageColumns().catch(() => false))) {
      return res.status(409).json({ error: 'This booking has no pickup coverage review pending.' });
    }
    const outcome = await inTransaction(async (db) => {
      const [[request]] = await db.execute(
        'SELECT * FROM service_requests WHERE id = ? FOR UPDATE', [id]
      );
      if (!request) return { status: 404, error: 'Request not found' };
      const current = request.pickup_coverage_state ?? null;
      if (current === wanted) return { repeat: true };
      if (current !== 'pending' || request.status !== 'new') {
        return { status: 409, error: 'This pickup coverage decision is no longer available.' };
      }
      if (decision === 'approve') {
        if (request.payment_method === 'online' && request.payment_status === 'online_pending'
          && request.payment_deadline) {
          const [[{ now }]] = await db.query('SELECT UTC_TIMESTAMP(6) AS now');
          if (dbUtcMs(request.payment_deadline) <= dbUtcMs(now)) {
            // At or past the payment deadline the existing expiry
            // process closes the booking; approval cannot reopen it.
            await cancelPayment(db, request, null);
            return { status: 409, error: 'This booking payment deadline has passed. It is closed.' };
          }
        }
        await db.execute(
          'UPDATE service_requests SET pickup_coverage_state = ? WHERE id = ?', ['approved', id]
        );
        return { changed: 'approved' };
      }
      await db.execute(
        `UPDATE request_assignments SET status = 'cancelled', responded_at = NOW()
         WHERE request_id = ? AND status IN ('pending', 'accepted')`,
        [id]
      );
      await db.execute(
        'UPDATE service_requests SET pickup_coverage_state = ? WHERE id = ?', ['declined', id]
      );
      request.pickup_coverage_state = 'declined';
      await cancelPayment(db, request, req.user.id);
      return { changed: 'declined' };
    });
    if (outcome?.error) return res.status(outcome.status).json({ error: outcome.error });
    const request = await loadRequest(id, { history: true, payments: true, dispatch: true });
    if (outcome?.changed) {
      await writeAudit(req, `request.pickup_coverage_${outcome.changed}`, 'request', id, {
        decision, pickupCoverageState: outcome.changed
      });
      try {
        if (outcome.changed === 'declined') {
          await bookingNotification(id, 'booking_cancelled', { dedupe: true });
          if (request?.paymentStatus === 'refund_due') {
            await bookingNotification(id, 'refund_due', { dedupe: true });
          }
        }
      } catch {
        // Best-effort only; the decision itself has committed.
      }
    }
    return res.json({ request });
  } catch (error) {
    return next(error);
  }
});

/* ---------- Booking correction and internal notes (AUD-040) ---------- */

// The edit core lives in booking-edit.js, shared with the customer
// self-edit (AUD-006); this route adds the audit trail and the
// assigned-booking notifications. The core re-validates through
// checkBooking against current terms, refuses completed/cancelled
// bookings, and refuses price changes on paid bookings.

adminRouter.patch('/requests/:id/fields', dispatchOnly, async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Request not found' });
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
      const [[request]] = await db.execute('SELECT * FROM service_requests WHERE id = ? FOR UPDATE', [id]);
      if (!request) return { status: 404, error: 'Request not found' };
      return applyBookingFieldEdit(db, request, body);
    });
    if (outcome?.failure) return res.status(outcome.failure.status).json(outcome.failure.body);
    if (outcome?.error) return res.status(outcome.status).json({ error: outcome.error, code: outcome.code });

    await writeAudit(req, 'request.fields_updated', 'request', id, {
      before: outcome.before,
      after: outcome.after,
      repriced: outcome.repriced,
      previousPriceAmount: outcome.previousPriceAmount,
      priceAmount: outcome.priceAmount
    });
    try {
      if (['assigned', 'accepted', 'in_progress'].includes(outcome.status)) {
        await bookingNotification(id, 'booking_updated', {
          userId: outcome.customerId, data: { fields: outcome.changedFields }
        });
        if (outcome.employeeId) {
          await enqueueNotification({
            userId: outcome.employeeId,
            type: 'booking_updated',
            data: {
              requestId: id, reference: requestReference(id),
              amount: outcome.priceAmount, fields: outcome.changedFields
            }
          });
        }
      }
    } catch {
      // Best-effort only; the edit itself has committed.
    }
    return res.json({ request: await loadRequest(id, { history: true, payments: true, dispatch: true }) });
  } catch (error) {
    return next(error);
  }
});


// Internal notes probe (AUD-040): cached information_schema lookup so an
// unmigrated database (no request_notes table yet) degrades gracefully —
// reads return an empty thread and writes answer 503, like the Batch 6
// audit/issues fallbacks, until the migration runs.
let requestNotesProbe = null;
function hasRequestNotesTable() {
  if (!requestNotesProbe) {
    requestNotesProbe = (async () => {
      const rows = await query(
        `SELECT TABLE_NAME AS name FROM information_schema.TABLES
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'request_notes'`,
        [config.db.database]
      );
      return rows.length > 0;
    })().catch((error) => {
      requestNotesProbe = null;
      throw error;
    });
  }
  return requestNotesProbe;
}

function noteFromRow(row) {
  return {
    id: row.id,
    requestId: row.request_id,
    authorId: row.author_id ?? null,
    authorName: row.author_name ?? null,
    body: row.body,
    createdAt: row.created_at
  };
}

adminRouter.get('/requests/:id/notes', async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Request not found' });
  try {
    const found = await query('SELECT id FROM service_requests WHERE id = ?', [id]);
    if (!found.length) return res.status(404).json({ error: 'Request not found' });
    if (!(await hasRequestNotesTable())) return res.json({ notes: [] });
    const rows = await query(
      'SELECT * FROM request_notes WHERE request_id = ? ORDER BY created_at ASC, id ASC',
      [id]
    );
    return res.json({ notes: rows.map(noteFromRow) });
  } catch (error) {
    return next(error);
  }
});

adminRouter.post('/requests/:id/notes', dispatchOnly, async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Request not found' });
  const noteBody = String(req.body?.body || '').trim();
  if (!noteBody || noteBody.length > 2000) {
    return res.status(400).json({
      error: 'Validation failed',
      details: { body: 'Add a note of 1 to 2000 characters.' }
    });
  }
  try {
    const found = await query('SELECT id FROM service_requests WHERE id = ?', [id]);
    if (!found.length) return res.status(404).json({ error: 'Request not found' });
    if (!(await hasRequestNotesTable())) {
      return res.status(503).json({ error: 'Internal notes are unavailable until the database migration has run.' });
    }
    const authorName = req.user.display_name ? String(req.user.display_name).slice(0, 120) : null;
    const result = await query(
      'INSERT INTO request_notes (request_id, author_id, author_name, body) VALUES (?, ?, ?, ?)',
      [id, req.user.id, authorName, noteBody]
    );
    const [row] = await query('SELECT * FROM request_notes WHERE id = ?', [result.insertId]);
    await writeAudit(req, 'request.note_added', 'request', id, { noteId: result.insertId });
    return res.status(201).json({ note: noteFromRow(row) });
  } catch (error) {
    return next(error);
  }
});

/* ---------- Employees ---------- */

const VERIFICATION_STATUSES = ['pending', 'verified', 'rejected'];

function employeeFromRow(row, services) {
  const acceptedCount = Number(row.accepted_count || 0);
  const declinedCount = Number(row.declined_count || 0);
  const responses = acceptedCount + declinedCount;
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    phone: row.phone,
    loginEmail: row.login_email ?? null,
    loginMobile: row.login_mobile ?? null,
    area: row.area_id ? { id: row.area_id, name: row.area_name } : null,
    isActive: Boolean(row.is_active),
    serviceIds: services.map((service) => service.id),
    onlineServiceIds: services.filter((service) => service.isOnline).map((service) => service.id),
    services,
    pendingJobs: Number(row.pending_jobs || 0),
    activeJobs: Number(row.active_jobs || 0),
    // Batch 8 onboarding (AUD-010); defaults on unmigrated databases.
    licenceNumber: row.licence_number ?? null,
    verificationStatus: row.verification_status ?? 'pending',
    verifiedAt: row.verified_at ?? null,
    stats: {
      completedCount: Number(row.completed_count || 0),
      declinedCount,
      acceptedCount,
      acceptanceRate: responses ? Math.round((acceptedCount / responses) * 10000) / 10000 : null,
      payoutPaidTotal: Number(row.payout_paid_total || 0)
    }
  };
}

// Employee roster select with Batch 8 columns when migrated (AUD-010):
// licence/verification plus lifetime stats (completed, declined,
// acceptance rate, payout paid total).
let employeeSelectProbe = null;
async function employeeSelectSql() {
  if (!employeeSelectProbe) {
    employeeSelectProbe = (async () => {
      const [hasLicence, hasVerification, hasLoginEmail, hasLoginMobile, payouts] = await Promise.all([
        hasUsersColumn('licence_number').catch(() => false),
        hasUsersColumn('verification_status').catch(() => false),
        hasUsersColumn('login_email').catch(() => false),
        hasUsersColumn('login_mobile').catch(() => false),
        payoutColumns().catch(() => new Set())
      ]);
      const voidFilter = payouts.has('voided_at') ? ' AND p.voided_at IS NULL' : '';
      return `
  SELECT u.id, u.username, u.display_name, u.phone, u.area_id, u.is_active, a.name AS area_name,
    ${hasLoginEmail ? 'u.login_email,' : 'NULL AS login_email,'}
    ${hasLoginMobile ? 'u.login_mobile,' : 'NULL AS login_mobile,'}
    ${hasLicence ? 'u.licence_number,' : 'NULL AS licence_number,'}
    ${hasVerification ? 'u.verification_status, u.verified_at,' : "'pending' AS verification_status, NULL AS verified_at,"}
    (SELECT COUNT(*) FROM request_assignments ra
      WHERE ra.employee_id = u.id AND ra.status = 'pending') AS pending_jobs,
    (SELECT COUNT(*) FROM request_assignments ra
      JOIN service_requests r ON r.id = ra.request_id
      WHERE ra.employee_id = u.id AND ra.status = 'accepted'
        AND r.status IN ('accepted', 'in_progress')) AS active_jobs,
    (SELECT COUNT(*) FROM service_requests r
      WHERE r.assigned_employee_id = u.id AND r.status = 'completed') AS completed_count,
    (SELECT COUNT(*) FROM request_assignments ra
      WHERE ra.employee_id = u.id AND ra.status = 'declined') AS declined_count,
    (SELECT COUNT(*) FROM request_assignments ra
      WHERE ra.employee_id = u.id AND ra.status = 'accepted') AS accepted_count,
    (SELECT COALESCE(SUM(p.amount), 0) FROM employee_payouts p
      WHERE p.employee_id = u.id${voidFilter}) AS payout_paid_total
  FROM users u LEFT JOIN areas a ON a.id = u.area_id
  WHERE u.role = 'employee'`;
    })().catch((error) => { employeeSelectProbe = null; throw error; });
  }
  return employeeSelectProbe;
}

async function employeesFromRows(rows) {
  const byEmployee = await employeeServices(rows.map((row) => row.id));
  return rows.map((row) => employeeFromRow(row, byEmployee.get(row.id)));
}

// Maps a unique-index duplicate to the form field that owns it (spec 0015).
function duplicateEmployeeField(error) {
  if (!error || error.code !== 'ER_DUP_ENTRY' || typeof error.message !== 'string') return null;
  if (error.message.includes('uniq_users_login_email')) return ['loginEmail', 'That login email is already in use'];
  if (error.message.includes('uniq_users_login_mobile')) return ['loginMobile', 'That login mobile number is already in use'];
  if (error.message.includes('uniq_users_username')) return ['username', 'That username is taken'];
  return null;
}

function generatedEmployeeUsername() {
  return `emp_${randomBytes(8).toString('hex')}`;
}

async function validateEmployee(body, { creating }) {
  const errors = {};
  const displayName = String(body.displayName || '').trim();
  const username = String(body.username || '').trim().toLowerCase();
  const password = String(body.password || '');
  const phone = String(body.phone || '').trim();
  const areaId = body.areaId == null || body.areaId === '' ? null : parseId(body.areaId);
  let serviceId;

  if (displayName.length < 2 || displayName.length > 120) errors.displayName = 'Enter the employee name';
  // Login contacts (spec 0015): stored canonical, independent of profile
  // phone/email. Omission keeps the saved value on edit; empty clears it.
  const loginEmailProvided = body.loginEmail !== undefined;
  const loginMobileProvided = body.loginMobile !== undefined;
  let loginEmail;
  let loginMobile;
  if (loginEmailProvided) {
    const raw = typeof body.loginEmail === 'string' ? body.loginEmail.trim() : null;
    if (raw === null) errors.loginEmail = 'Enter a valid email address';
    else if (!raw) loginEmail = null;
    else {
      loginEmail = normalizeLoginEmail(raw);
      if (!loginEmail) errors.loginEmail = 'Enter a valid email address';
    }
  }
  if (loginMobileProvided) {
    const raw = typeof body.loginMobile === 'string' ? body.loginMobile.trim() : null;
    if (raw === null) errors.loginMobile = INDIAN_MOBILE_ERROR;
    else if (!raw) loginMobile = null;
    else {
      loginMobile = indianMobileDigits(raw);
      if (!loginMobile) errors.loginMobile = INDIAN_MOBILE_ERROR;
    }
  }
  if (creating && !errors.loginEmail && !errors.loginMobile && !loginEmail && !loginMobile) {
    errors.loginEmail = 'Add a login email or mobile number so the driver can sign in';
  }
  if ((creating || password) && password.length < PASSWORD_MIN_LENGTH) {
    errors.password = `Use at least ${PASSWORD_MIN_LENGTH} characters`;
  } else if (password && password.length > PASSWORD_MAX_LENGTH) {
    errors.password = `Use at most ${PASSWORD_MAX_LENGTH} characters`;
  } else if ((creating || password) && isCommonPassword(password)) {
    errors.password = 'That password is too common. Choose a less common password.';
  }
  if (phone && !PHONE_RE.test(phone)) errors.phone = 'Enter a valid phone number';
  const licenceProvided = body.licenceNumber !== undefined;
  const licenceNumber = licenceProvided ? String(body.licenceNumber || '').trim() : undefined;
  if (licenceNumber && licenceNumber.length > 64) errors.licenceNumber = 'Enter a licence number of up to 64 characters';
  const verificationProvided = body.verificationStatus !== undefined;
  const verificationStatus = verificationProvided ? String(body.verificationStatus || '').trim() : undefined;
  if (verificationProvided && !VERIFICATION_STATUSES.includes(verificationStatus)) {
    errors.verificationStatus = 'Choose a verification status';
  }
  if (body.areaId != null && body.areaId !== '' && !areaId) errors.areaId = 'Choose an area';
  if (areaId && !(await query('SELECT id FROM areas WHERE id = ?', [areaId])).length) {
    errors.areaId = 'That area no longer exists';
  }
  if (creating || body.serviceIds !== undefined) {
    if (Array.isArray(body.serviceIds) && body.serviceIds.length === 1) {
      serviceId = parseId(body.serviceIds[0]);
    }
    if (!serviceId) {
      errors.serviceIds = 'Choose one service from the catalog';
    } else if (!(await query('SELECT id FROM services WHERE id = ?', [serviceId])).length) {
      errors.serviceIds = 'The selected service no longer exists';
    }
  }
  return {
    errors,
    values: {
      displayName, username, password, phone: phone || null, areaId, serviceId,
      licenceNumber: licenceProvided ? (licenceNumber || null) : undefined,
      verificationStatus: verificationProvided ? verificationStatus : undefined,
      loginEmail: loginEmailProvided ? loginEmail : undefined,
      loginMobile: loginMobileProvided ? loginMobile : undefined
    }
  };
}

adminRouter.get('/employees', async (req, res, next) => {
  try {
    const rows = await query(`${await employeeSelectSql()} ORDER BY u.is_active DESC, u.display_name ASC`);
    res.json({ employees: await employeesFromRows(rows) });
  } catch (error) {
    next(error);
  }
});

adminRouter.post('/employees', superOnly, async (req, res, next) => {
  try {
    const { errors, values } = await validateEmployee(req.body || {}, { creating: true });
    if (Object.keys(errors).length) return res.status(400).json({ error: 'Validation failed', details: errors });

    const passwordHash = await hashPassword(values.password);
    // Admin-chosen passwords are handed over out of band, so the employee
    // must rotate on first sign-in (AUD-001 deferred rotation).
    const forceChange = await hasUsersColumn('must_change_password').catch(() => false);
    const hasLicence = await hasUsersColumn('licence_number').catch(() => false);
    const hasLoginEmail = await hasUsersColumn('login_email').catch(() => false);
    const hasLoginMobile = await hasUsersColumn('login_mobile').catch(() => false);
    const verificationStatus = values.verificationStatus ?? 'pending';
    // The internal username is generated (spec 0015), never chosen in the
    // form; a collision retries with a fresh name. Login contact conflicts
    // report against their field from the unique indexes.
    let id = null;
    let username = null;
    for (let attempt = 0; attempt < 5 && id === null; attempt += 1) {
      username = generatedEmployeeUsername();
      try {
        id = await inTransaction(async (db) => {
          const columns = 'username, password_hash, role, display_name, phone, area_id';
          const placeholders = "?, ?, 'employee', ?, ?, ?";
          const params = [username, passwordHash, values.displayName, values.phone, values.areaId];
          let columnsSql = columns;
          let placeholdersSql = placeholders;
          if (forceChange) { columnsSql += ', must_change_password'; placeholdersSql += ', 1'; }
          if (hasLicence) {
            columnsSql += ', licence_number, verification_status, verified_at';
            placeholdersSql += ', ?, ?, ?';
            params.push(values.licenceNumber ?? null, verificationStatus, verificationStatus === 'verified' ? sqlDateTime() : null);
          }
          if (hasLoginEmail) { columnsSql += ', login_email'; placeholdersSql += ', ?'; params.push(values.loginEmail ?? null); }
          if (hasLoginMobile) { columnsSql += ', login_mobile'; placeholdersSql += ', ?'; params.push(values.loginMobile ?? null); }
          const [result] = await db.execute(
            `INSERT INTO users (${columnsSql}) VALUES (${placeholdersSql})`,
            params
          );
          await db.execute('INSERT INTO employee_services (employee_id, service_id) VALUES (?, ?)',
            [result.insertId, values.serviceId]);
          return result.insertId;
        });
      } catch (error) {
        const duplicate = duplicateEmployeeField(error);
        if (duplicate && duplicate[0] !== 'username') {
          return res.status(400).json({ error: 'Validation failed', details: { [duplicate[0]]: duplicate[1] } });
        }
        if (error.code === 'ER_NO_REFERENCED_ROW_2') {
          return res.status(400).json({ error: 'Validation failed', details: { serviceIds: 'A selected service no longer exists' } });
        }
        if (error.code !== 'ER_DUP_ENTRY') return next(error);
      }
    }
    if (id === null) {
      return res.status(400).json({ error: 'Validation failed', details: { username: 'That username is taken' } });
    }
    await writeAudit(req, 'employee.created', 'employee', id, {
      username, displayName: values.displayName, serviceId: values.serviceId
    });
    const [employee] = await employeesFromRows(await query(`${await employeeSelectSql()} AND u.id = ?`, [id]));
    return res.status(201).json({ employee });
  } catch (error) {
    if (error.code === 'ER_NO_REFERENCED_ROW_2') {
      return res.status(400).json({ error: 'Validation failed', details: { serviceIds: 'A selected service no longer exists' } });
    }
    return next(error);
  }
});

adminRouter.put('/employees/:id', superOnly, async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Employee not found' });
  try {
    const { errors, values } = await validateEmployee(req.body || {}, { creating: false });
    if (Object.keys(errors).length) return res.status(400).json({ error: 'Validation failed', details: errors });

    const isActive = req.body?.isActive === false ? 0 : 1;
    const passwordHash = values.password ? await hashPassword(values.password) : null;
    const outcome = await inTransaction(async (db) => {
      const hasLoginEmailCols = await hasUsersColumn('login_email').catch(() => false);
      const hasLoginMobileCols = await hasUsersColumn('login_mobile').catch(() => false);
      const loginSelect = `${hasLoginEmailCols ? 'login_email,' : 'NULL AS login_email,'} ${hasLoginMobileCols ? 'login_mobile' : 'NULL AS login_mobile'}`;
      const [[employee]] = await db.execute(`SELECT id, ${loginSelect} FROM users WHERE id = ? AND role = 'employee' FOR UPDATE`, [id]);
      if (!employee) return { status: 404, error: 'Employee not found' };
      // An edit that changes login contacts must leave at least one (spec
      // 0015 AC-5); edits omitting both may touch contactless legacy rows.
      const loginChanged = values.loginEmail !== undefined || values.loginMobile !== undefined;
      const nextLoginEmail = values.loginEmail !== undefined ? values.loginEmail : employee.login_email;
      const nextLoginMobile = values.loginMobile !== undefined ? values.loginMobile : employee.login_mobile;
      if (loginChanged && !nextLoginEmail && !nextLoginMobile) {
        return { status: 400, error: 'Validation failed', details: { loginEmail: 'Add a login email or mobile number so the driver can sign in' } };
      }
      const [services] = await db.execute('SELECT service_id FROM employee_services WHERE employee_id = ?', [id]);
      const currentServiceId = services.length === 1 ? services[0].service_id : null;
      const serviceId = values.serviceId ?? currentServiceId;
      if (!serviceId) {
        return { status: 400, error: 'Validation failed', details: { serviceIds: 'Choose one service from the catalog' } };
      }

      if (serviceId !== currentServiceId) {
        // Dispatch and offer responses take the employee lock before writing their state.
        const [[pending]] = await db.execute(
          `SELECT ra.id FROM request_assignments ra JOIN service_requests r ON r.id = ra.request_id
           WHERE ra.employee_id = ? AND ra.status = 'pending' AND r.assigned_employee_id = ra.employee_id
             AND r.status = 'assigned' LIMIT 1`,
          [id]
        );
        if (pending) return { status: 409, error: 'Return the pending job offer to the queue before changing this service.' };
        await db.execute('DELETE FROM employee_services WHERE employee_id = ?', [id]);
        await db.execute('INSERT INTO employee_services (employee_id, service_id) VALUES (?, ?)', [id, serviceId]);
      }

      const assignments = [
        'display_name = ?', 'phone = ?', 'area_id = ?', 'is_active = ?',
        'password_hash = COALESCE(?, password_hash)'
      ];
      const updateParams = [values.displayName, values.phone, values.areaId, isActive, passwordHash];
      if (values.loginEmail !== undefined && hasLoginEmailCols) {
        assignments.push('login_email = ?');
        updateParams.push(values.loginEmail);
      }
      if (values.loginMobile !== undefined && hasLoginMobileCols) {
        assignments.push('login_mobile = ?');
        updateParams.push(values.loginMobile);
      }
      const hasLicenceCols = await hasUsersColumn('licence_number').catch(() => false);
      if (values.licenceNumber !== undefined && hasLicenceCols) {
        assignments.push('licence_number = ?');
        updateParams.push(values.licenceNumber);
      }
      if (values.verificationStatus !== undefined && hasLicenceCols) {
        const [[current]] = await db.execute('SELECT verified_at FROM users WHERE id = ?', [id]);
        assignments.push('verification_status = ?', 'verified_at = ?');
        updateParams.push(
          values.verificationStatus,
          values.verificationStatus === 'verified'
            ? (current?.verified_at ?? sqlDateTime())
            : null
        );
      }
      await db.execute(
        `UPDATE users SET ${assignments.join(', ')} WHERE id = ?`,
        [...updateParams, id]
      );
      if (!isActive) await db.execute('UPDATE employee_services SET is_online = 0 WHERE employee_id = ?', [id]);
      return null;
    });
    if (outcome) return res.status(outcome.status).json({ error: outcome.error, details: outcome.details });
    // A password set here revokes every live employee session at once
    // (AUD-003); deactivation purges sessions without a version bump.
    if (passwordHash) await bumpSessionVersion(id);
    else if (!isActive) await purgeUserSessions(id);
    await writeAudit(req, isActive ? 'employee.updated' : 'employee.deactivated', 'employee', id, {
      displayName: values.displayName, isActive: Boolean(isActive), passwordReset: Boolean(passwordHash)
    });
    const [employee] = await employeesFromRows(await query(`${await employeeSelectSql()} AND u.id = ?`, [id]));
    return res.json({ employee });
  } catch (error) {
    const duplicate = duplicateEmployeeField(error);
    if (duplicate && duplicate[0] !== 'username') {
      return res.status(400).json({ error: 'Validation failed', details: { [duplicate[0]]: duplicate[1] } });
    }
    if (error.code === 'ER_NO_REFERENCED_ROW_2') {
      return res.status(400).json({ error: 'Validation failed', details: { serviceIds: 'A selected service no longer exists' } });
    }
    return next(error);
  }
});

/* ---------- Areas ---------- */

// One repeatable-read transaction per catalog write (spec 0019):
// PIN keys lock first in ascending order, then the area row. A
// deadlock or lock timeout retries the whole transaction once; a
// second contention answers 503 area_coverage_busy.
async function catalogTransaction(fn) {
  for (let attempt = 1; ; attempt += 1) {
    const connection = await pool.getConnection();
    try {
      await connection.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      await connection.beginTransaction();
      const result = await fn(connection);
      await connection.commit();
      return result;
    } catch (error) {
      await connection.rollback().catch(() => {});
      if (isLockContention(error)) {
        if (attempt === 1) {
          // Fall through: release and retry the whole transaction once.
        } else {
          const busy = new Error('Area coverage is busy. Try again.');
          busy.code = 'area_coverage_busy';
          throw busy;
        }
      } else {
        throw error;
      }
    } finally {
      connection.release();
    }
    await new Promise((resolve) => setTimeout(resolve, attempt * 10));
  }
}

function areaCoverageBusy(res) {
  return res.status(503).json({ error: 'Area coverage is busy. Try again.', code: 'area_coverage_busy' });
}

async function lockPostalCodes(db, codes) {
  const owners = new Map();
  for (const code of [...codes].sort()) {
    const [[row]] = await db.execute(
      'SELECT postal_code, area_id FROM area_postal_codes WHERE postal_code = ? FOR UPDATE', [code]
    );
    if (row) {
      const [[area]] = await db.execute('SELECT name FROM areas WHERE id = ?', [row.area_id]);
      owners.set(code, { area_id: row.area_id, area_name: area?.name ?? null });
    }
  }
  return owners;
}

const AREA_COUNT_COLUMNS = `a.id, a.name,
         (SELECT COUNT(*) FROM users u WHERE u.area_id = a.id AND u.role = 'employee' AND u.is_active = 1) AS employees,
         (SELECT COUNT(*) FROM users u WHERE u.area_id = a.id AND u.role = 'employee') AS all_employees,
         (SELECT COUNT(*) FROM service_requests r WHERE r.area_id = a.id) AS requests,
         (SELECT COUNT(*) FROM users u WHERE u.area_id = a.id AND u.role = 'customer') AS saved_areas`;

function areaPayloadFromRow(row, postalCodes) {
  return {
    id: row.id,
    name: row.name,
    postalCodes,
    revision: Number(row.revision ?? 0),
    employeeCount: Number(row.employees),
    employees: Number(row.all_employees),
    requestCount: Number(row.requests),
    savedAreas: Number(row.saved_areas)
  };
}

async function loadAreaPayload(id) {
  const [row] = await query(
    `SELECT ${AREA_COUNT_COLUMNS}, a.postal_coverage_revision AS revision FROM areas a WHERE a.id = ?`, [id]
  );
  if (!row) return null;
  const codeRows = await query(
    'SELECT postal_code FROM area_postal_codes WHERE area_id = ? ORDER BY postal_code ASC', [id]
  );
  return areaPayloadFromRow(row, codeRows.map((entry) => entry.postal_code));
}

adminRouter.get('/areas', async (req, res, next) => {
  try {
    const postalReady = await hasPostalSchema().catch(() => false);
    const rows = await query(
      `SELECT ${AREA_COUNT_COLUMNS}${postalReady ? ', a.postal_coverage_revision AS revision' : ', 0 AS revision'}
       FROM areas a ORDER BY a.name ASC`
    );
    const codesByArea = new Map();
    if (postalReady) {
      const codeRows = await query('SELECT postal_code, area_id FROM area_postal_codes ORDER BY postal_code ASC');
      for (const entry of codeRows) {
        const list = codesByArea.get(entry.area_id) ?? [];
        list.push(entry.postal_code);
        codesByArea.set(entry.area_id, list);
      }
    }
    res.json({ areas: rows.map((row) => areaPayloadFromRow(row, codesByArea.get(row.id) ?? [])) });
  } catch (error) {
    next(error);
  }
});

adminRouter.post('/areas', superOnly, async (req, res, next) => {
  const name = String(req.body?.name || '').trim();
  if (name.length < 2 || name.length > 80) {
    return res.status(400).json({ error: 'Validation failed', details: { name: 'Enter an area name' } });
  }
  const checkedCodes = validatePostalCodes(req.body?.postalCodes);
  if (!checkedCodes.ok) {
    return res.status(400).json({ error: 'Validation failed', details: { postalCodes: checkedCodes.error } });
  }
  const codes = checkedCodes.codes;
  try {
    const outcome = await catalogTransaction(async (db) => {
      const owners = await lockPostalCodes(db, codes);
      const conflict = codes.find((code) => owners.has(code));
      const [[duplicate]] = await db.execute('SELECT id FROM areas WHERE name = ? FOR UPDATE', [name]);
      if (duplicate) return { status: 409, error: 'Validation failed', details: { name: 'That area already exists' } };
      if (conflict) {
        const owner = owners.get(conflict);
        return {
          status: 409,
          error: 'Validation failed',
          details: { postalCodes: `PIN code ${conflict} already belongs to ${owner.area_name ?? 'another area'}.` }
        };
      }
      const [result] = await db.execute('INSERT INTO areas (name) VALUES (?)', [name]);
      for (const code of codes) {
        await db.execute('INSERT INTO area_postal_codes (postal_code, area_id) VALUES (?, ?)', [code, result.insertId]);
      }
      await writeAuditTx(db, req, 'area.created', 'area', result.insertId, { name, postalCodes: codes });
      return { areaId: result.insertId };
    });
    if (outcome.status) return res.status(outcome.status).json({ error: outcome.error, details: outcome.details });
    return res.status(201).json({ area: await loadAreaPayload(outcome.areaId) });
  } catch (error) {
    if (error.code === 'area_coverage_busy') return areaCoverageBusy(res);
    return next(error);
  }
});

adminRouter.patch('/areas/:id', superOnly, async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Area not found' });
  const body = req.body ?? {};
  const nameSupplied = body.name !== undefined;
  const name = nameSupplied ? String(body.name || '').trim() : null;
  if (nameSupplied && (name.length < 2 || name.length > 80)) {
    return res.status(400).json({ error: 'Validation failed', details: { name: 'Enter an area name' } });
  }
  const codesSupplied = body.postalCodes !== undefined;
  const checkedCodes = codesSupplied ? validatePostalCodes(body.postalCodes) : null;
  if (checkedCodes && !checkedCodes.ok) {
    return res.status(400).json({ error: 'Validation failed', details: { postalCodes: checkedCodes.error } });
  }
  const expectedRevision = body.expectedRevision;
  if (!Number.isInteger(expectedRevision) || expectedRevision < 0) {
    return res.status(400).json({ error: 'Validation failed', details: { expectedRevision: 'Reload the area before saving.' } });
  }
  try {
    const [initial] = await query(
      'SELECT id, name, postal_coverage_revision AS revision FROM areas WHERE id = ?', [id]
    );
    if (!initial) return res.status(404).json({ error: 'Area not found' });
    const initialCodes = (await query(
      'SELECT postal_code FROM area_postal_codes WHERE area_id = ? ORDER BY postal_code ASC', [id]
    )).map((row) => row.postal_code);
    const desiredName = nameSupplied ? name : initial.name;
    const desiredCodes = codesSupplied ? checkedCodes.codes : initialCodes;
    const union = [...new Set([...initialCodes, ...desiredCodes])].sort();
    const outcome = await catalogTransaction(async (db) => {
      const owners = await lockPostalCodes(db, union);
      const [[locked]] = await db.execute(
        'SELECT id, name, postal_coverage_revision AS revision FROM areas WHERE id = ? FOR UPDATE', [id]
      );
      if (!locked) return { status: 404, error: 'Area not found' };
      const currentCodes = (await db.execute(
        'SELECT postal_code FROM area_postal_codes WHERE area_id = ? ORDER BY postal_code ASC', [id]
      ))[0].map((row) => row.postal_code);
      if (Number(locked.revision) !== Number(initial.revision) || Number(locked.revision) !== expectedRevision) {
        return {
          status: 409,
          code: 'area_coverage_changed',
          error: 'This area changed since you opened it. Review the current codes before saving.',
          area: { id: locked.id, name: locked.name, postalCodes: currentCodes, revision: Number(locked.revision) }
        };
      }
      const conflict = desiredCodes.find((code) => owners.get(code) && Number(owners.get(code).area_id) !== id);
      if (conflict) {
        const owner = owners.get(conflict);
        return {
          status: 409,
          error: 'Validation failed',
          details: { postalCodes: `PIN code ${conflict} already belongs to ${owner.area_name ?? 'another area'}.` }
        };
      }
      if (desiredName !== locked.name) {
        const [[duplicate]] = await db.execute(
          'SELECT id FROM areas WHERE name = ? AND id <> ? FOR UPDATE', [desiredName, id]
        );
        if (duplicate) return { status: 409, error: 'Validation failed', details: { name: 'That area already exists' } };
      }
      await db.execute(
        'UPDATE areas SET name = ?, postal_coverage_revision = postal_coverage_revision + 1 WHERE id = ?',
        [desiredName, id]
      );
      for (const code of currentCodes.filter((entry) => !desiredCodes.includes(entry))) {
        await db.execute('DELETE FROM area_postal_codes WHERE postal_code = ? AND area_id = ?', [code, id]);
      }
      for (const code of desiredCodes.filter((entry) => !currentCodes.includes(entry))) {
        await db.execute('INSERT INTO area_postal_codes (postal_code, area_id) VALUES (?, ?)', [code, id]);
      }
      await writeAuditTx(db, req, 'area.updated', 'area', id, { name: desiredName, postalCodes: desiredCodes });
      return { areaId: id };
    });
    if (outcome.status) {
      return res.status(outcome.status).json({
        error: outcome.error,
        ...(outcome.code && { code: outcome.code }),
        ...(outcome.details && { details: outcome.details }),
        ...(outcome.area && { area: outcome.area })
      });
    }
    return res.json({ area: await loadAreaPayload(outcome.areaId) });
  } catch (error) {
    if (error.code === 'area_coverage_busy') return areaCoverageBusy(res);
    return next(error);
  }
});

adminRouter.delete('/areas/:id', superOnly, async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Area not found' });
  try {
    const [initial] = await query(
      'SELECT id, name, postal_coverage_revision AS revision FROM areas WHERE id = ?', [id]
    );
    if (!initial) return res.status(404).json({ error: 'Area not found' });
    const initialCodes = (await query(
      'SELECT postal_code FROM area_postal_codes WHERE area_id = ? ORDER BY postal_code ASC', [id]
    )).map((row) => row.postal_code);
    // AUD-041: an area still referenced by employees, bookings, or saved
    // customer areas cannot be deleted; nothing is silently unlinked.
    // Spec 0019 lock order: PIN keys first, then the area row.
    const outcome = await catalogTransaction(async (db) => {
      await lockPostalCodes(db, initialCodes);
      const [[locked]] = await db.execute(
        'SELECT id, name, postal_coverage_revision AS revision FROM areas WHERE id = ? FOR UPDATE', [id]
      );
      if (!locked) return { status: 404, error: 'Area not found' };
      if (Number(locked.revision) !== Number(initial.revision)) {
        const currentCodes = (await db.execute(
          'SELECT postal_code FROM area_postal_codes WHERE area_id = ? ORDER BY postal_code ASC', [id]
        ))[0].map((row) => row.postal_code);
        return {
          status: 409,
          code: 'area_coverage_changed',
          error: 'This area changed since you opened it. Review the current codes before saving.',
          area: { id: locked.id, name: locked.name, postalCodes: currentCodes, revision: Number(locked.revision) }
        };
      }
      const [[counts]] = await db.execute(
        `SELECT
           (SELECT COUNT(*) FROM users u WHERE u.area_id = ? AND u.role = 'employee') AS employees,
           (SELECT COUNT(*) FROM service_requests r WHERE r.area_id = ?) AS requests,
           (SELECT COUNT(*) FROM users u WHERE u.area_id = ? AND u.role = 'customer') AS savedAreas`,
        [id, id, id]
      );
      const referenced = {
        employees: Number(counts.employees),
        requests: Number(counts.requests),
        savedAreas: Number(counts.savedAreas)
      };
      if (referenced.employees > 0 || referenced.requests > 0 || referenced.savedAreas > 0) {
        return {
          status: 409,
          error: 'This area is still in use. Reassign or edit the drivers, bookings, and saved areas that reference it first.',
          counts: referenced
        };
      }
      await db.execute('DELETE FROM areas WHERE id = ?', [id]);
      await writeAuditTx(db, req, 'area.deleted', 'area', id, { name: locked.name });
      return { deleted: true, name: locked.name };
    });
    if (outcome?.error) {
      return res.status(outcome.status).json({
        error: outcome.error,
        ...(outcome.code && { code: outcome.code }),
        ...(outcome.counts && { counts: outcome.counts }),
        ...(outcome.area && { area: outcome.area })
      });
    }
    return res.json({ ok: true });
  } catch (error) {
    if (error.code === 'area_coverage_busy') return areaCoverageBusy(res);
    return next(error);
  }
});

/* ---------- Enquiries inbox (AUD-014) ---------- */

const ENQUIRY_STATUSES = ['new', 'contacted', 'closed'];

// Cached probe for enquiries.contacted_at so an unmigrated database keeps
// serving the inbox with contactedAt null (Batch 6 migration adds it).
let enquiryColumnsProbe = null;
function enquiryColumns() {
  if (!enquiryColumnsProbe) {
    enquiryColumnsProbe = (async () => {
      const rows = await query(
        `SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'enquiries' AND COLUMN_NAME = 'contacted_at'`,
        [config.db.database]
      );
      return new Set(rows.map((row) => row.name));
    })().catch((error) => {
      enquiryColumnsProbe = null;
      throw error;
    });
  }
  return enquiryColumnsProbe;
}

async function hasContactedAt() {
  try {
    return (await enquiryColumns()).has('contacted_at');
  } catch {
    return false;
  }
}

function likeTerm(value) {
  return `%${String(value).replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

function parseLimit(raw, fallback = 100, maximum = 500) {
  const value = Number.parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(value) || value < 1) return fallback;
  return Math.min(value, maximum);
}

function enquiryReference(id) {
  return `ENQ-${String(id).padStart(5, '0')}`;
}

function enquiryFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    reference: enquiryReference(row.id),
    name: row.name,
    email: row.email,
    phone: row.phone ?? null,
    serviceSlug: row.service_slug ?? null,
    message: row.message,
    status: row.status,
    contactedAt: row.contacted_at ?? null,
    createdAt: row.created_at
  };
}

async function loadEnquiry(id) {
  const contactedExpr = (await hasContactedAt()) ? 'contacted_at' : 'NULL AS contacted_at';
  const rows = await query(
    `SELECT id, name, email, phone, service_slug, message, status, ${contactedExpr}, created_at
     FROM enquiries WHERE id = ?`,
    [id]
  );
  return enquiryFromRow(rows[0]);
}

// Search condition over the enquiry text columns plus the derived
// ENQ-xxxxx reference (matched against the numeric id). Returns null
// when there is no search term.
function enquirySearchCondition(rawSearch) {
  const search = String(rawSearch || '').trim().slice(0, 100);
  if (!search) return null;
  const term = likeTerm(search);
  const params = [term, term, term, term];
  let fragment = '(name LIKE ? OR email LIKE ? OR phone LIKE ? OR message LIKE ?';
  const referenceMatch = search.match(/^ENQ-?(\d+)$/i) || search.match(/^(\d+)$/);
  if (referenceMatch) {
    fragment += ' OR id = ?';
    params.push(Number(referenceMatch[1]));
  }
  fragment += ')';
  return { fragment, params };
}

adminRouter.get('/enquiries', async (req, res, next) => {
  const status = String(req.query.status || '');
  const searchCondition = enquirySearchCondition(req.query.search);
  const conditions = [];
  const params = [];
  if (ENQUIRY_STATUSES.includes(status)) {
    conditions.push('status = ?');
    params.push(status);
  }
  if (searchCondition) {
    conditions.push(searchCondition.fragment);
    params.push(...searchCondition.params);
  }
  const limit = parseLimit(req.query.limit, 100);
  try {
    const contactedExpr = (await hasContactedAt()) ? 'contacted_at' : 'NULL AS contacted_at';
    const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = await query(
      `SELECT id, name, email, phone, service_slug, message, status, ${contactedExpr}, created_at
       FROM enquiries ${whereSql}
       ORDER BY created_at DESC, id DESC LIMIT ?`,
      [...params, limit]
    );
    // Status counts follow the search term (but not the status filter),
    // so the filter chips stay meaningful while searching.
    const countWhere = searchCondition ? `WHERE ${searchCondition.fragment}` : '';
    const countRows = await query(
      `SELECT status, COUNT(*) AS count FROM enquiries ${countWhere} GROUP BY status`,
      searchCondition ? searchCondition.params : []
    );
    const counts = { new: 0, contacted: 0, closed: 0, total: 0 };
    for (const row of countRows) {
      if (Object.prototype.hasOwnProperty.call(counts, row.status)) counts[row.status] = Number(row.count);
      counts.total += Number(row.count);
    }
    res.json({ enquiries: rows.map(enquiryFromRow), counts });
  } catch (error) {
    next(error);
  }
});

adminRouter.get('/enquiries/:id', async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Enquiry not found' });
  try {
    const enquiry = await loadEnquiry(id);
    if (!enquiry) return res.status(404).json({ error: 'Enquiry not found' });
    return res.json({ enquiry });
  } catch (error) {
    return next(error);
  }
});

adminRouter.patch('/enquiries/:id', dispatchOnly, async (req, res, next) => {
  const id = parseId(req.params.id);
  const status = String(req.body?.status || '');
  if (!id) return res.status(404).json({ error: 'Enquiry not found' });
  if (!ENQUIRY_STATUSES.includes(status)) {
    return res.status(400).json({
      error: 'Validation failed',
      details: { status: 'Choose a status: new, contacted or closed' }
    });
  }
  try {
    const existing = await loadEnquiry(id);
    if (!existing) return res.status(404).json({ error: 'Enquiry not found' });
    const sets = ['status = ?'];
    const params = [status];
    if (status !== 'new' && await hasContactedAt()) {
      sets.push('contacted_at = COALESCE(contacted_at, NOW())');
    }
    await query(`UPDATE enquiries SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
    await writeAudit(req, 'enquiry.status', 'enquiry', id, { from: existing.status, to: status });
    return res.json({ enquiry: await loadEnquiry(id) });
  } catch (error) {
    return next(error);
  }
});

adminRouter.post('/enquiries/:id/reply', dispatchOnly, async (req, res, next) => {
  const id = parseId(req.params.id);
  const message = String(req.body?.message || '').trim();
  if (!id) return res.status(404).json({ error: 'Enquiry not found' });
  if (!message || message.length > 2000) {
    return res.status(400).json({
      error: 'Validation failed',
      details: { message: 'Write a reply of 1 to 2000 characters' }
    });
  }
  try {
    const existing = await loadEnquiry(id);
    if (!existing) return res.status(404).json({ error: 'Enquiry not found' });
    const notification = await enqueueNotification({
      userId: null, type: 'enquiry_reply', channel: 'email', destination: existing.email,
      data: { enquiryId: id, reference: existing.reference, name: existing.name, message }
    }).catch(() => null);
    const sets = ["status = 'contacted'"];
    if (await hasContactedAt()) sets.push('contacted_at = COALESCE(contacted_at, NOW())');
    await query(`UPDATE enquiries SET ${sets.join(', ')} WHERE id = ?`, [id]);
    await writeAudit(req, 'enquiry.reply', 'enquiry', id, {
      to: existing.email, messageLength: message.length, previousStatus: existing.status
    });
    return res.json({
      ok: true,
      enquiry: await loadEnquiry(id),
      notificationStatus: notification?.status ?? null
    });
  } catch (error) {
    return next(error);
  }
});

/* ---------- Customers (AUD-015) ---------- */

async function customerColumnExprs() {
  const [hasEmail, hasLoginEmail, hasLoginMobile] = await Promise.all([
    hasUsersColumn('email').catch(() => false),
    hasUsersColumn('login_email').catch(() => false),
    hasUsersColumn('login_mobile').catch(() => false)
  ]);
  return {
    email: hasEmail ? 'u.email' : 'NULL',
    loginEmail: hasLoginEmail ? 'u.login_email' : 'NULL',
    loginMobile: hasLoginMobile ? 'u.login_mobile' : 'NULL'
  };
}

function customerFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    displayName: row.display_name,
    username: row.username,
    phone: row.phone ?? row.login_mobile ?? null,
    email: row.email ?? row.login_email ?? null,
    loginEmail: row.login_email ?? null,
    loginMobile: row.login_mobile ?? null,
    area: row.area_id ? { id: row.area_id, name: row.area_name } : null,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at ?? null,
    bookingCount: row.booking_count != null ? Number(row.booking_count) : null
  };
}

async function fetchCustomerRow(id) {
  const exprs = await customerColumnExprs();
  const rows = await query(
    `SELECT u.id, u.display_name, u.username, u.phone, u.area_id, a.name AS area_name,
       u.is_active, u.created_at,
       ${exprs.email} AS email, ${exprs.loginEmail} AS login_email, ${exprs.loginMobile} AS login_mobile
     FROM users u LEFT JOIN areas a ON a.id = u.area_id
     WHERE u.id = ? AND u.role = 'customer'`,
    [id]
  );
  return rows[0] || null;
}

adminRouter.get('/customers', async (req, res, next) => {
  const search = String(req.query.search || '').trim().slice(0, 100);
  try {
    const exprs = await customerColumnExprs();
    const conditions = ["u.role = 'customer'"];
    const params = [];
    if (search) {
      const term = likeTerm(search);
      params.push(term, term, term, term, term, term);
      conditions.push(
        `(u.display_name LIKE ? OR u.username LIKE ? OR u.phone LIKE ?
          OR ${exprs.loginMobile} LIKE ? OR ${exprs.email} LIKE ? OR ${exprs.loginEmail} LIKE ?`
        + (/^\d+$/.test(search) ? ' OR u.id = ?' : '')
        + ')'
      );
      if (/^\d+$/.test(search)) params.push(Number(search));
    }
    const rows = await query(
      `SELECT u.id, u.display_name, u.username, u.phone, u.area_id, a.name AS area_name,
         u.is_active, u.created_at,
         ${exprs.email} AS email, ${exprs.loginEmail} AS login_email, ${exprs.loginMobile} AS login_mobile,
         (SELECT COUNT(*) FROM service_requests r WHERE r.customer_id = u.id) AS booking_count
       FROM users u LEFT JOIN areas a ON a.id = u.area_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY u.display_name ASC, u.id ASC LIMIT 100`,
      params
    );
    res.json({ customers: rows.map(customerFromRow) });
  } catch (error) {
    next(error);
  }
});

adminRouter.get('/customers/:id', async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Customer not found' });
  try {
    const row = await fetchCustomerRow(id);
    if (!row) return res.status(404).json({ error: 'Customer not found' });
    const countRows = await query(
      'SELECT status, COUNT(*) AS count FROM service_requests WHERE customer_id = ? GROUP BY status',
      [id]
    );
    const bookingCounts = { new: 0, assigned: 0, accepted: 0, in_progress: 0, completed: 0, cancelled: 0 };
    for (const countRow of countRows) {
      if (Object.prototype.hasOwnProperty.call(bookingCounts, countRow.status)) {
        bookingCounts[countRow.status] = Number(countRow.count);
      }
    }
    const recentBookings = await loadRequests('r.customer_id = ?', [id], { limit: 20, payments: true });
    const savedRows = await query(
      'SELECT COUNT(*) AS count FROM customer_trip_contacts WHERE customer_id = ?',
      [id]
    ).catch(() => [{ count: 0 }]);
    res.json({
      customer: {
        ...customerFromRow(row),
        bookingCounts,
        recentBookings,
        savedContactsCount: Number(savedRows[0].count)
      }
    });
  } catch (error) {
    return next(error);
  }
});

adminRouter.patch('/customers/:id', superOnly, async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Customer not found' });
  if (typeof req.body?.isActive !== 'boolean') {
    return res.status(400).json({
      error: 'Validation failed',
      details: { isActive: 'Send isActive as true or false' }
    });
  }
  const isActive = req.body.isActive;
  try {
    const existing = await query("SELECT id FROM users WHERE id = ? AND role = 'customer'", [id]);
    if (!existing.length) return res.status(404).json({ error: 'Customer not found' });
    await query('UPDATE users SET is_active = ? WHERE id = ?', [Number(isActive), id]);
    // Suspension purges live sessions at once (Batch 2), so a suspended
    // customer is signed out everywhere and cannot sign back in.
    if (!isActive) await purgeUserSessions(id);
    await writeAudit(req, isActive ? 'customer.reactivated' : 'customer.suspended', 'customer', id, { isActive });
    return res.json({ customer: customerFromRow(await fetchCustomerRow(id)) });
  } catch (error) {
    return next(error);
  }
});

/* ---------- Audit log (AUD-019) ---------- */

adminRouter.get('/audit-log', async (req, res, next) => {
  const conditions = [];
  const params = [];
  const actorId = parseId(req.query.actorId);
  if (actorId) {
    conditions.push('actor_id = ?');
    params.push(actorId);
  }
  const action = String(req.query.action || '').trim().slice(0, 64);
  if (action) {
    conditions.push('action = ?');
    params.push(action);
  }
  const entityType = String(req.query.entityType || '').trim().slice(0, 64);
  if (entityType) {
    conditions.push('entity_type = ?');
    params.push(entityType);
  }
  const entityId = parseId(req.query.entityId);
  if (entityId) {
    conditions.push('entity_id = ?');
    params.push(entityId);
  }
  const limit = parseLimit(req.query.limit, 100);
  try {
    const rows = await query(
      `SELECT * FROM admin_audit_log ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
       ORDER BY created_at DESC, id DESC LIMIT ?`,
      [...params, limit]
    );
    res.json({
      entries: rows.map((row) => ({
        id: row.id,
        actorId: row.actor_id,
        actorName: row.actor_name,
        actorRole: row.actor_role,
        action: row.action,
        entityType: row.entity_type,
        entityId: row.entity_id,
        detail: parseAuditDetail(row.detail),
        createdAt: row.created_at
      }))
    });
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE' || error.errno === 1146) {
      return res.json({ entries: [] });
    }
    return next(error);
  }
});

/* ---------- Issues and disputes (AUD-042) ---------- */

adminRouter.post('/requests/:id/issues', dispatchOnly, async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Request not found' });
  const { errors, values } = validateIssueBody(req.body || {});
  if (Object.keys(errors).length) {
    return res.status(400).json({ error: 'Validation failed', details: errors });
  }
  try {
    const found = await query('SELECT id FROM service_requests WHERE id = ?', [id]);
    if (!found.length) return res.status(404).json({ error: 'Request not found' });
    const issue = await createRequestIssue({
      requestId: id, reporterId: req.user.id, reporterRole: 'admin', ...values
    });
    await writeAudit(req, 'issue.created', 'issue', issue.id, { requestId: id, category: values.category });
    return res.status(201).json({ issue });
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE' || error.errno === 1146) {
      return res.status(503).json({ error: 'Issue reporting is unavailable until the database migration has run.' });
    }
    return next(error);
  }
});

adminRouter.get('/issues', async (req, res, next) => {
  const status = String(req.query.status || '');
  const conditions = [];
  const params = [];
  if (ISSUE_STATUSES.includes(status)) {
    conditions.push('i.status = ?');
    params.push(status);
  }
  const limit = parseLimit(req.query.limit, 100);
  try {
    const rows = await query(
      `${ISSUE_SELECT} ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
       ORDER BY i.created_at DESC, i.id DESC LIMIT ?`,
      [...params, limit]
    );
    return res.json({ issues: rows.map(issueFromRow) });
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE' || error.errno === 1146) {
      return res.json({ issues: [] });
    }
    return next(error);
  }
});

adminRouter.patch('/issues/:id', dispatchOnly, async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Issue not found' });
  if (String(req.body?.status || '') !== 'resolved') {
    return res.status(400).json({
      error: 'Validation failed',
      details: { status: 'Only resolving an issue is supported here' }
    });
  }
  const resolutionNote = String(req.body?.resolutionNote || '').trim();
  if (!resolutionNote || resolutionNote.length > 2000) {
    return res.status(400).json({
      error: 'Validation failed',
      details: { resolutionNote: 'Add a resolution note of 1 to 2000 characters' }
    });
  }
  try {
    const outcome = await inTransaction(async (db) => {
      const [[issue]] = await db.execute('SELECT request_id, status FROM request_issues WHERE id = ? FOR UPDATE', [id]);
      if (!issue) return { status: 404, error: 'Issue not found' };
      if (issue.status === 'resolved') return { status: 409, error: 'This issue is already resolved.' };
      await db.execute(
        "UPDATE request_issues SET status = 'resolved', resolution_note = ?, resolved_by = ?, resolved_at = NOW() WHERE id = ?",
        [resolutionNote, req.user.id, id]
      );
      return { requestId: issue.request_id };
    });
    if (outcome?.error) return res.status(outcome.status).json({ error: outcome.error });
    await writeAudit(req, 'issue.resolved', 'issue', id, {
      requestId: outcome.requestId, resolutionNote
    });
    return res.json({ issue: await loadRequestIssue(id) });
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE' || error.errno === 1146) {
      return res.status(404).json({ error: 'Issue not found' });
    }
    return next(error);
  }
});
