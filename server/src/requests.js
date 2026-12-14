import { checkoutMethods, HOURLY_PRICING, sandboxCheckoutEnabled, utcDate } from './checkout-terms.js';
import { config } from './config.js';
import { pool, query } from './db.js';
import { DRIVER_ASSIST_SLUG, driverBookingConflict, favoriteIdsFromSnapshot, validateDriverBooking } from './driver-booking.js';
import {
  legacyBookingFields,
  normalizeRiderPhone,
  phoneDigits,
  structuredTripFields
} from '../../shared/driver-trip.mjs';
import { validateBookingRider, validateDriverTrip } from './driver-trip.js';
import { INDIAN_MOBILE_ERROR, isIndianMobile } from '../../shared/account.mjs';
import { isBookingPhone, quoteBooking, serviceFromRow, validateAnswers } from './services.js';
import { hasAssignmentColumn } from './availability.js';
import { hasFavoriteDispatchColumns, hasFavoritePriorityColumn } from './favorite-dispatch.js';
import { hasRatingsTable, ratingFromRow } from './user-depth.js';
import { bookingFavourites } from './booking-favourites.js';
import { resolvePickupArea, validatePickupAreaText } from '../../shared/pickup-area.mjs';
import { pickupCoverageReviewEnabled } from './pickup-coverage.js';
import {
  pinCodeCoverageEnabled, pinCoverageReadyFor, validPostalPoint, verifyPostalProof
} from './pickup-postal.js';

function parseJson(value, fallback) {
  if (value == null) return fallback;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

const REQUEST_COLUMNS = `r.*, a.name AS area_name,
         c.display_name AS customer_name, c.username AS customer_username, c.phone AS customer_phone,
         e.display_name AS employee_name, e.phone AS employee_phone,
         (SELECT au.display_name FROM request_assignments la
           JOIN users au ON au.id = la.assigned_by
           WHERE la.request_id = r.id ORDER BY la.id DESC LIMIT 1) AS assigned_by_name`;

const REQUEST_TABLES = `FROM service_requests r
  JOIN users c ON c.id = r.customer_id
  LEFT JOIN areas a ON a.id = r.area_id
  LEFT JOIN users e ON e.id = r.assigned_employee_id`;

export function requestReference(id) {
  return `REQ-${String(id).padStart(5, '0')}`;
}

// DATETIME(6) values come back as wall-clock strings (dateStrings); the
// offer expiry is stored in UTC, so it is rendered back with a Z suffix
// for an unambiguous instant on the client (AUD-039).
export function utcDateTime(value) {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  const text = String(value);
  if (text.includes('T')) return text;
  return `${text.replace(' ', 'T')}Z`;
}

// Cached information_schema probe for the Batch 6 offer-expiry column so
// unmigrated databases keep serving assignments with expiresAt null (the
// payoutColumns pattern). assignmentFromRow reads `ra.*`, which simply
// lacks the column on old databases.
let assignmentColumnsProbe = null;
export function assignmentColumns() {
  if (!assignmentColumnsProbe) {
    assignmentColumnsProbe = (async () => {
      const rows = await query(
        `SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'request_assignments' AND COLUMN_NAME = 'expires_at'`,
        [config.db.database]
      );
      return new Set(rows.map((row) => row.name));
    })().catch((error) => {
      assignmentColumnsProbe = null;
      throw error;
    });
  }
  return assignmentColumnsProbe;
}

export async function hasAssignmentExpiresAt() {
  try {
    return (await assignmentColumns()).has('expires_at');
  } catch {
    return false;
  }
}

// App-created bookings store answers as a labeled list. Legacy/imported
// rows may hold a plain object; normalize both shapes for dashboard code.
const ANSWER_LABELS = {
  contact_phone: 'Contact phone',
  service_date: 'Date',
  start_time: 'Start time',
  pickup_location: 'Pickup location',
  pickup_address: 'Pickup / street address',
  pickup_apartment: 'Apartment / home name and floor',
  pickup_landmark: 'Landmark',
  destination: 'Destination',
  transmission: 'Your car',
  customer_note: 'Note'
};

function answersForClient(raw) {
  const parsed = parseJson(raw, []);
  if (Array.isArray(parsed)) return parsed;
  if (parsed && typeof parsed === 'object') {
    return Object.entries(parsed).map(([key, value]) => ({
      key, label: ANSWER_LABELS[key] ?? key, type: key === 'pickup_location' ? 'location' : 'text', value
    }));
  }
  return [];
}

export function requestFromRow(row, { payments = false, dispatch = false, tripOtp = false } = {}) {
  return {
    id: row.id,
    reference: requestReference(row.id),
    serviceId: row.service_id,
    serviceName: row.service_name,
    priceAmount: row.price_amount,
    durationMinutes: row.duration_minutes,
    quote: parseJson(row.quote, null),
    answers: answersForClient(row.answers),
    driverBookingSnapshot: parseJson(row.driver_booking_snapshot, null),
    ...(payments && row.payment_method && {
      paymentMethod: row.payment_method,
      paymentStatus: row.payment_status,
      paymentDeadline: utcDate(row.payment_deadline),
      ...(dispatch && { paymentDetails: {
        orderId: row.provider_order_id,
        capturedPaymentId: row.captured_payment_id,
        exceptionCode: row.payment_exception_code,
        refundId: row.provider_refund_id,
        refundStatus: row.provider_refund_status,
        refundAmountPaise: row.provider_refund_amount_paise,
        refundAudit: parseJson(row.refund_audit, []),
        cancelledBy: row.cancelled_by,
        closedAt: utcDate(row.payment_closed_at),
        staff: row.payment_staff_action && {
          action: row.payment_staff_action, userId: row.payment_staff_user_id,
          at: utcDate(row.payment_staff_at), reference: row.payment_staff_reference
        }
      } })
    }),
    status: row.status,
    // Driver preference phase (spec 0016); null on ordinary and older
    // bookings and on unmigrated databases without the columns.
    favoriteDispatchState: row.favorite_dispatch_state ?? null,
    ...(dispatch && ('favorite_dispatch_state' in row) && {
      favoriteDispatch: {
        state: row.favorite_dispatch_state ?? null,
        expiresAt: utcDateTime(row.favorite_dispatch_expires_at ?? null),
        openedAt: utcDateTime(row.favorite_dispatch_opened_at ?? null),
        selected: []
      }
    }),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    area: row.area_id ? { id: row.area_id, name: row.area_name } : null,
    areaName: row.area_name ?? row.pickup_area_text ?? row.pickup_postal_code ?? null,
    // Typed pickup (spec 0017): stored text and coverage decision.
    // Null/absent on ordinary and older bookings and unmigrated DBs.
    pickupAreaText: row.pickup_area_text ?? null,
    // Verified PIN code saved at submission (spec 0019); null on
    // ordinary, typed, and older bookings.
    pickupPostalCode: row.pickup_postal_code ?? null,
    pickupCoverageState: row.pickup_coverage_state ?? null,
    pickupCoverage: row.pickup_coverage_state ?? null,
    // Trip OTP plaintext (AUD-052): only the customer payload opts in, and
    // the customer route strips it outside accepted/in-progress states.
    ...(tripOtp && { tripOtp: row.trip_otp_code ?? null }),
    customer: { id: row.customer_id, displayName: row.customer_name, username: row.customer_username },
    employee: row.assigned_employee_id
      ? { id: row.assigned_employee_id, displayName: row.employee_name, phone: row.employee_phone }
      : null,
    // Attribution (AUD-019) rides dispatch (admin) payloads only, so the
    // customer view never learns which staff member assigned the driver.
    ...(dispatch && { assignedByName: row.assigned_by_name ?? null })
  };
}

function assignmentFromRow(row) {
  return {
    id: row.id,
    requestId: row.request_id,
    employee: { id: row.employee_id, displayName: row.employee_name },
    status: row.status,
    note: row.note,
    assignedAt: row.assigned_at,
    respondedAt: row.responded_at,
    assignedByName: row.assigned_by_name ?? null,
    // Absent on unmigrated databases (no expires_at column yet).
    expiresAt: utcDateTime(row.expires_at ?? null),
    isFavoritePriority: Boolean(row.is_favorite_priority),
    // Batch 8 assignment timestamps; null on unmigrated databases.
    arrivedAt: utcDateTime(row.arrived_at ?? null),
    startedAt: utcDateTime(row.started_at ?? null),
    completedAt: utcDateTime(row.completed_at ?? null)
  };
}

// Cursor pagination (AUD-018). The cursor is the sort key of the last row
// of the previous page: `${created_at}|${id}` in database datetime text
// (YYYY-MM-DD HH:MM:SS), matching ORDER BY created_at DESC, id DESC. Page
// size defaults to 100 and never exceeds 200.
export const PAGE_DEFAULT_LIMIT = 100;
export const PAGE_MAX_LIMIT = 200;

export function parsePageLimit(raw) {
  const value = Number.parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(value) || value < 1) return PAGE_DEFAULT_LIMIT;
  return Math.min(value, PAGE_MAX_LIMIT);
}

export function createdAtDbText(value) {
  if (value == null) return '';
  if (value instanceof Date) {
    const pad = (part) => String(part).padStart(2, '0');
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())} `
      + `${pad(value.getHours())}:${pad(value.getMinutes())}:${pad(value.getSeconds())}`;
  }
  return String(value).replace('T', ' ').replace(/Z$/, '').slice(0, 19);
}

export function requestCursor(request) {
  return `${createdAtDbText(request.createdAt)}|${request.id}`;
}

export function parseRequestCursor(raw) {
  const match = /^(\d{4}-\d{2}-\d{2})[ T]([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.\d+)?Z?\|(\d+)$/
    .exec(String(raw ?? ''));
  if (!match) return null;
  const [, date, hour, minute, second, idText] = match;
  const parsed = new Date(`${date}T${hour}:${minute}:${second}Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return null;
  const id = Number(idText);
  if (!Number.isInteger(id) || id < 1) return null;
  return { createdAt: `${date} ${hour}:${minute}:${second}`, id };
}

// Query-shape decision shared by the list endpoints (AUD-018): pagination
// params (limit and/or cursor) opt into the { requests, nextCursor, limit }
// shape; without them callers keep the legacy shape (still capped).
export function parseRequestPage(rawQuery = {}) {
  const paginated = rawQuery.limit !== undefined || rawQuery.cursor !== undefined;
  const limit = parsePageLimit(rawQuery.limit);
  let cursor = null;
  if (rawQuery.cursor !== undefined) {
    cursor = parseRequestCursor(rawQuery.cursor);
    if (!cursor) return { paginated, limit, cursor: null, invalid: true };
  }
  return { paginated, limit, cursor, invalid: false };
}

// Delta-sync watermark (AUD-018): a database datetime at second precision
// (`YYYY-MM-DD HH:MM:SS`, the format DATE_FORMAT(NOW(), ...) returns and
// the `since` param echoes back). `service_requests.updated_at` is a
// TIMESTAMP ... ON UPDATE CURRENT_TIMESTAMP, so every row change bumps it;
// the admin delta filter also matches fresh assignment activity for rows
// whose request row was untouched. Inclusive (>=) on purpose: updated_at
// has one-second resolution, so a row changed in the watermark's own
// second can be resent once — merges are by id, so that is harmless.
export function parseSince(raw) {
  if (raw === undefined || raw === null || raw === '') return { since: null, invalid: false };
  const match = /^(\d{4}-\d{2}-\d{2})[ T]([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.\d+)?Z?$/
    .exec(String(raw));
  if (!match) return { since: null, invalid: true };
  const [, date, hour, minute, second] = match;
  const parsed = new Date(`${date}T${hour}:${minute}:${second}Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    return { since: null, invalid: true };
  }
  return { since: `${date} ${hour}:${minute}:${second}`, invalid: false };
}

// Loads requests with their area, customer, current employee and, optionally, assignment history.
export async function loadRequests(where = '', params = [], { history = false, limit = 200, payments = false, dispatch = false, cursor = null, tripOtp = false } = {}) {
  let effectiveWhere = where;
  const effectiveParams = [...params];
  if (cursor) {
    const cursorCondition = '(r.created_at, r.id) < (?, ?)';
    effectiveWhere = effectiveWhere ? `${effectiveWhere} AND ${cursorCondition}` : cursorCondition;
    effectiveParams.push(cursor.createdAt, cursor.id);
  }
  const rows = await query(
    `SELECT ${REQUEST_COLUMNS} ${REQUEST_TABLES} ${effectiveWhere ? `WHERE ${effectiveWhere}` : ''}
     ORDER BY r.created_at DESC, r.id DESC ${limit === null ? '' : `LIMIT ${Number(limit)}`}`,
    effectiveParams
  );
  const requests = rows.map((row) => requestFromRow(row, { payments, dispatch, tripOtp }));
  if (!history || requests.length === 0) return requests;

  const ids = requests.map((request) => request.id);
  const historyFilter = limit === null
    ? (effectiveWhere ? `WHERE ra.request_id IN (SELECT id FROM service_requests r WHERE ${effectiveWhere})` : '')
    : `WHERE ra.request_id IN (${ids.map(() => '?').join(',')})`;
  const assignmentRows = await query(
    `SELECT ra.*, u.display_name AS employee_name, au.display_name AS assigned_by_name
     FROM request_assignments ra JOIN users u ON u.id = ra.employee_id
     LEFT JOIN users au ON au.id = ra.assigned_by
     ${historyFilter}
     ORDER BY ra.assigned_at ASC, ra.id ASC`,
    limit === null ? effectiveParams : ids
  );
  const byRequest = new Map(ids.map((id) => [id, []]));
  for (const row of assignmentRows) byRequest.get(row.request_id)?.push(assignmentFromRow(row));
  const withHistory = requests.map((request) => ({ ...request, assignments: byRequest.get(request.id) }));
  if (!dispatch) return withHistory;
  // Dispatch favourite status (spec 0016): the selected drivers, the
  // offer each one received, and the outcome it reached. A selected
  // driver with no priority assignment row was skipped at dispatch.
  const selectedIds = new Set();
  for (const request of withHistory) {
    for (const id of favoriteIdsFromSnapshot(request.driverBookingSnapshot)) selectedIds.add(id);
  }
  const names = new Map();
  if (selectedIds.size) {
    try {
      const nameRows = await query(
        `SELECT id, display_name FROM users WHERE id IN (${[...selectedIds].map(() => '?').join(',')})`,
        [...selectedIds]
      );
      for (const row of nameRows) names.set(row.id, row.display_name);
    } catch {
      // Names are display only; outcomes still ride the payload.
    }
  }
  const outcomeOf = (assignment) => {
    if (!assignment) return 'not_offered';
    if (assignment.status === 'pending') return 'pending';
    if (assignment.status === 'accepted') return 'accepted';
    if (assignment.status === 'declined') return 'declined';
    return assignment.note === 'Offer expired' ? 'expired' : 'cancelled';
  };
  for (const request of withHistory) {
    if (!request.favoriteDispatch) continue;
    request.favoriteDispatch.selected = favoriteIdsFromSnapshot(request.driverBookingSnapshot).map((employeeId) => {
      const assignment = (request.assignments ?? []).find((entry) =>
        entry.isFavoritePriority && entry.employee.id === employeeId);
      return {
        employeeId,
        displayName: assignment?.employee?.displayName ?? names.get(employeeId) ?? null,
        outcome: outcomeOf(assignment),
        assignmentId: assignment?.id ?? null
      };
    });
  }
  return withHistory;
}

export async function loadRequest(id, options) {
  const [request] = await loadRequests('r.id = ?', [id], { ...options, limit: 1 });
  return request || null;
}

export function parseAssignmentCursor(raw) {
  const match = /^(\d{4}-\d{2}-\d{2})[ T]([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.\d+)?Z?\|(\d+)$/
    .exec(String(raw ?? ''));
  if (!match) return null;
  const [, date, hour, minute, second, idText] = match;
  const parsed = new Date(`${date}T${hour}:${minute}:${second}Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return null;
  const id = Number(idText);
  if (!Number.isInteger(id) || id < 1) return null;
  return { assignedAt: `${date} ${hour}:${minute}:${second}`, id };
}

// History window in days (AUD-047): default 30 as before; 0 means all time.
export function parseHistoryDays(raw) {
  if (raw === undefined || raw === null || raw === '') return 30;
  const value = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(value) || value < 0) return 30;
  return Math.min(value, 3660);
}

function scheduleMsOf(request) {
  const at = request?.driverBookingSnapshot?.trip?.scheduleAt;
  const ms = at ? Date.parse(at) : NaN;
  return Number.isFinite(ms) ? ms : null;
}

export async function loadEmployeeAssignments(employeeId, { limit = 100, cursor = null, historyDays = 30 } = {}) {
  const [hasExpires, hasArrived, hasStarted, hasCompleted, hasRatings, hasFavState, hasFavPriority] = await Promise.all([
    hasAssignmentExpiresAt(),
    hasAssignmentColumn('arrived_at'),
    hasAssignmentColumn('started_at'),
    hasAssignmentColumn('completed_at'),
    hasRatingsTable().catch(() => false),
    hasFavoriteDispatchColumns(),
    hasFavoritePriorityColumn()
  ]);
  const extraColumns = [
    hasExpires ? 'ra.expires_at AS offer_expires_at' : 'NULL AS offer_expires_at',
    hasArrived ? 'ra.arrived_at AS arrived_at' : 'NULL AS arrived_at',
    hasStarted ? 'ra.started_at AS started_at' : 'NULL AS started_at',
    hasCompleted ? 'ra.completed_at AS completed_at' : 'NULL AS completed_at'
  ].join(', ');
  // Customer rating given for the trip (AUD-044); null on unmigrated DBs.
  const ratingColumns = hasRatings
    ? 'rt.id AS rating_id, rt.stars AS rating_stars, rt.tags AS rating_tags, rt.note AS rating_note, rt.created_at AS rating_created_at'
    : 'NULL AS rating_id, NULL AS rating_stars, NULL AS rating_tags, NULL AS rating_note, NULL AS rating_created_at';
  const ratingsJoin = hasRatings ? 'LEFT JOIN ratings rt ON rt.request_id = r.id' : '';
  const selectColumns = `${REQUEST_COLUMNS}, ra.id AS assignment_id, ra.status AS assignment_status,
    ra.note, ra.assigned_at, ra.responded_at, ${hasFavPriority ? 'ra.is_favorite_priority AS is_favorite_priority,' : '0 AS is_favorite_priority,'} ${extraColumns}, ${ratingColumns}`;
  const serviceGuard = `(
         NOT (r.assigned_employee_id <=> ra.employee_id AND ra.status = 'pending' AND r.status = 'assigned')
         OR EXISTS (SELECT 1 FROM employee_services es WHERE es.employee_id = ra.employee_id AND es.service_id = r.service_id)
       )`;
  const isCurrentPending = `(r.assigned_employee_id <=> ra.employee_id AND ra.status = 'pending' AND r.status = 'assigned')`;
  const isCurrentActive = `(r.assigned_employee_id <=> ra.employee_id AND ra.status = 'accepted' AND r.status IN ('accepted', 'in_progress'))`;
  // Priority offers (spec 0016): the booking stays 'new' with no
  // assignee, so live priority rows need their own current-offer test.
  // An overdue window reads as expired even before the sweep runs.
  const isPriorityPending = hasFavState && hasFavPriority
    ? `(ra.is_favorite_priority = 1 AND ra.status = 'pending' AND r.favorite_dispatch_state = 'priority'
       AND r.favorite_dispatch_expires_at > UTC_TIMESTAMP(6))`
    : '0';

  const openRows = await query(
    `SELECT ${selectColumns}
     ${REQUEST_TABLES} JOIN request_assignments ra ON ra.request_id = r.id ${ratingsJoin}
     WHERE ra.employee_id = ? AND (${isCurrentPending} OR ${isCurrentActive} OR ${isPriorityPending}) AND ${serviceGuard}
     ORDER BY ra.assigned_at DESC, ra.id DESC LIMIT 200`,
    [employeeId]
  );

  const historyConditions = [
    'ra.employee_id = ?',
    `NOT ${isCurrentPending}`,
    `NOT ${isCurrentActive}`,
    `NOT ${isPriorityPending}`,
    serviceGuard
  ];
  const historyParams = [employeeId];
  if (historyDays > 0) {
    // historyDays is a clamped integer from parseHistoryDays, safe to inline.
    historyConditions.push(`ra.assigned_at > NOW() - INTERVAL ${historyDays} DAY`);
  }
  if (cursor) {
    historyConditions.push('(ra.assigned_at, ra.id) < (?, ?)');
    historyParams.push(cursor.assignedAt, cursor.id);
  }
  const pageSize = Math.min(Math.max(Number(limit) || 100, 1), PAGE_MAX_LIMIT);
  const historyRows = await query(
    `SELECT ${selectColumns}
     ${REQUEST_TABLES} JOIN request_assignments ra ON ra.request_id = r.id ${ratingsJoin}
     WHERE ${historyConditions.join(' AND ')}
     ORDER BY ra.assigned_at DESC, ra.id DESC LIMIT ${pageSize + 1}`,
    historyParams
  );

  const [lifetimeRow] = await query(
    `SELECT
       COALESCE(SUM(CASE WHEN ra.status = 'accepted' AND r.status = 'completed' THEN 1 ELSE 0 END), 0) AS completed,
       COALESCE(SUM(CASE WHEN ra.status = 'declined' THEN 1 ELSE 0 END), 0) AS declined,
       COALESCE(SUM(CASE WHEN ra.status = 'accepted' THEN 1 ELSE 0 END), 0) AS accepted
     FROM request_assignments ra JOIN service_requests r ON r.id = ra.request_id
     WHERE ra.employee_id = ?`,
    [employeeId]
  );
  const completedCount = Number(lifetimeRow?.completed ?? 0);
  const declinedCount = Number(lifetimeRow?.declined ?? 0);
  const acceptedCount = Number(lifetimeRow?.accepted ?? 0);
  const responses = acceptedCount + declinedCount;
  const lifetime = {
    completedCount,
    declinedCount,
    acceptedCount,
    acceptanceRate: responses ? Math.round((acceptedCount / responses) * 10000) / 10000 : null
  };

  function toItem(row) {
    const current = row.assigned_employee_id === employeeId;
    const priorityPending = Boolean(row.is_favorite_priority) && row.assignment_status === 'pending'
      && row.favorite_dispatch_state === 'priority';
    const pending = (current && row.assignment_status === 'pending' && row.status === 'assigned') || priorityPending;
    const active = current && row.assignment_status === 'accepted' &&
      ['accepted', 'in_progress'].includes(row.status);
    const { employee, ...request } = requestFromRow(row, { payments: pending || active });
    // The customer's selected favourite list never reaches driver
    // payloads (spec 0016); a driver sees only their own offer.
    if (request.driverBookingSnapshot) {
      delete request.driverBookingSnapshot.favoriteEmployeeIds;
      delete request.driverBookingSnapshot.favoriteEmployeeId;
    }
    if (request.driverBookingSnapshot?.trip) {
      request.answers = request.answers.filter(({ key }) => key !== 'contact_phone');
      if (!active) delete request.driverBookingSnapshot.trip.riderContact;
    }
    // AUD-072: declined/cancelled history carries no trip addresses at
    // any age (service, date and status remain for the history card).
    const declinedOrCancelled = !pending && !active
      && (row.assignment_status === 'declined' || row.assignment_status === 'cancelled' || row.status === 'cancelled');
    if (declinedOrCancelled) {
      const trip = request.driverBookingSnapshot?.trip;
      if (trip) {
        delete trip.pickupAddress;
        delete trip.destination;
        delete trip.pickupApartment;
        delete trip.pickupLandmark;
      }
      if (request.driverBookingSnapshot) {
        delete request.driverBookingSnapshot.pickupPin;
        delete request.driverBookingSnapshot.dropoffPin;
      }
      request.answers = request.answers.filter(
        ({ key }) => !['pickup_address', 'pickup_apartment', 'pickup_landmark', 'destination'].includes(key)
      );
    }
    // Booker phone (AUD-012): the assigned driver only, on active jobs.
    request.bookerPhone = active ? (row.customer_phone ?? null) : null;
    if (active) request.customer = { ...request.customer, phone: row.customer_phone ?? null };
    return {
      group: pending ? 'pending' : active ? 'active' : 'history',
      item: {
        id: row.assignment_id,
        status: row.assignment_status,
        note: row.note,
        assignedAt: row.assigned_at,
        respondedAt: row.responded_at,
        expiresAt: utcDateTime(row.offer_expires_at ?? null),
        isFavoritePriority: Boolean(row.is_favorite_priority),
        arrivedAt: utcDateTime(row.arrived_at ?? null),
        startedAt: utcDateTime(row.started_at ?? null),
        completedAt: utcDateTime(row.completed_at ?? null),
        tripOtpRequired: Boolean(row.trip_otp_hash),
        // The customer's rating for this trip, when one was given (AUD-044).
        myRating: row.rating_id ? ratingFromRow({
          stars: row.rating_stars, tags: row.rating_tags,
          note: row.rating_note, created_at: row.rating_created_at
        }) : null,
        request
      }
    };
  }

  const groups = { pending: [], active: [], history: [] };
  for (const row of openRows) {
    const { group, item } = toItem(row);
    groups[group].push(item);
  }
  // Current jobs and offers sort by pickup schedule ascending (AUD-049).
  // Offers without a pickup schedule keep their query order (newest-first)
  // after the scheduled ones; equal schedules fall back to assignedAt/id.
  groups.pending.sort((a, b) => {
    const aRaw = scheduleMsOf(a.request);
    const bRaw = scheduleMsOf(b.request);
    if (aRaw === null && bRaw === null) return 0;
    const aMs = aRaw ?? Number.POSITIVE_INFINITY;
    const bMs = bRaw ?? Number.POSITIVE_INFINITY;
    if (aMs !== bMs) return aMs - bMs;
    return new Date(a.assignedAt).getTime() - new Date(b.assignedAt).getTime() || a.id - b.id;
  });
  groups.active.sort((a, b) => {
    const aMs = scheduleMsOf(a.request) ?? Number.POSITIVE_INFINITY;
    const bMs = scheduleMsOf(b.request) ?? Number.POSITIVE_INFINITY;
    if (aMs !== bMs) return aMs - bMs;
    return new Date(a.assignedAt).getTime() - new Date(b.assignedAt).getTime() || a.id - b.id;
  });

  const historyVisible = historyRows.slice(0, pageSize);
  for (const row of historyVisible) groups.history.push(toItem(row).item);
  const lastVisible = historyVisible.at(-1);
  const nextCursor = historyRows.length > pageSize && lastVisible
    ? `${createdAtDbText(lastVisible.assigned_at)}|${lastVisible.assignment_id}`
    : null;

  return { ...groups, nextCursor, limit: pageSize, historyDays, lifetime };
}

const unavailable = {
  error: 'Driver Assist booking is temporarily unavailable',
  code: 'driver_booking_unconfigured'
};

function validReviewedQuote(quote) {
  return quote?.rateUnit === 'hour' && Object.keys(quote).length === 5 &&
    ['rateAmount', 'quantity', 'priceAmount', 'durationMinutes'].every((key) =>
      Number.isSafeInteger(quote[key]) && quote[key] > 0
    ) &&
    quote.priceAmount === quote.rateAmount * quote.quantity &&
    quote.durationMinutes === quote.quantity * 60;
}

// Submission passes its transaction so the same checks use the locked service terms.
export async function checkBooking(body, { db, booker, submitting = Boolean(db), allowPendingCoverage = false, editContext = null } = {}) {
  const fail = (status, error, details) => ({ failure: { status, body: { error, details } } });
  const select = (sql, params) => db ? db.execute(sql, params).then(([rows]) => rows) : query(sql, params);
  const serviceId = Number(body?.serviceId);
  if (!Number.isInteger(serviceId) || serviceId <= 0) return fail(400, 'Choose a service first.');

  const lock = db ? ' LOCK IN SHARE MODE' : '';
  const [row] = await select(
    `SELECT * FROM services WHERE id = ? AND slug = ? AND is_active = 1${lock}`,
    [serviceId, DRIVER_ASSIST_SLUG]
  );
  if (!row) return fail(404, 'That service is no longer offered.');

  const service = serviceFromRow(row);
  const mode = service.driverBookingMode;
  const structured = mode === 'structured';
  const checkout = service.checkout;
  const pinMode = pinCodeCoverageEnabled() && !editContext;
  if (pinMode && !(await pinCoverageReadyFor(row))) {
    return { failure: { status: 503, body: {
      error: 'Pickup PIN code coverage is not ready. Try again later or choose another pickup.',
      code: 'pickup_pin_coverage_not_ready'
    } } };
  }
  if (!pinMode && !editContext && (Object.hasOwn(body, 'pickupPostalProof') || body.reviewedPickupCoverage !== undefined)) {
    return { failure: { status: 409, body: {
      error: 'Pickup coverage settings changed. Review the pickup again before saving.',
      code: 'pickup_coverage_changed'
    } } };
  }
  if (mode === 'unavailable' && (sandboxCheckoutEnabled() || body.pricingVersion === undefined)) {
    return { failure: { status: 503, body: unavailable } };
  }
  if (checkout && body.pricingVersion == null) {
    return { failure: { status: 409, body: {
      error: 'Reload to use the current Driver Assist booking form.', code: 'booking_client_outdated'
    } } };
  }
  if ((checkout && body.pricingVersion !== HOURLY_PRICING) || (!checkout && body.pricingVersion !== undefined)) {
    return { failure: { status: 409, body: {
      error: 'Driver Assist checkout changed. Review the current terms.',
      code: 'booking_checkout_changed', service
    } } };
  }
  // Typed pickup area (spec 0017): structured Driver Assist only.
  // Resolved here so favourite handling below already knows whether
  // the booking enters general dispatch (pending) or keeps routing.
  const hasTypedPickup = body.pickupAreaText !== undefined;
  const hasReviewedPickup = body.reviewedPickupArea !== undefined;
  let pickupArea = null;
  let pickupAreaText = null;
  let pickupCoverageState = null;
  let pickupError = null;
  let catalogAreas = [];
  // PIN-code coverage (spec 0019) replaces the typed-name and area-id
  // coverage checks for new structured bookings while enabled. The
  // code comes only from the signed receipt bound to the submitted
  // point; name and id fields are ignored for coverage. Shared field
  // edits pass an internal context (never accepted from public
  // routes) so saved routing is reused with no receipt or catalog
  // match.
  const editPin = editContext?.mode === 'postal_code';
  let pickupCoverage = null;
  let verifiedPostalCode = null;
  if (editPin) {
    pickupCoverage = {
      postalCode: editContext.pickupPostalCode ?? null,
      status: editContext.pickupCoverageState === 'pending' ? 'pending' : 'matched',
      areaId: editContext.areaId ?? null,
      label: null
    };
    verifiedPostalCode = pickupCoverage.postalCode;
    if (pickupCoverage.status === 'pending') pickupCoverageState = 'pending';
  } else if (pinMode && body.driverBooking && typeof body.driverBooking === 'object' && !Array.isArray(body.driverBooking)) {
    const pinSettings = service.driverBookingSettings;
    const pinInput = body.driverBooking.pickupPin;
    const point = validPostalPoint(pinInput) ? { lat: pinInput.lat, lng: pinInput.lng } : null;
    const addressText = typeof body.driverBooking.trip?.pickupAddress === 'string'
      ? body.driverBooking.trip.pickupAddress.trim() : '';
    const addressLabel = addressText && addressText.length <= 500 ? addressText : null;
    const suppliedProof = body.pickupPostalProof !== undefined && body.pickupPostalProof !== null && body.pickupPostalProof !== '';
    if (suppliedProof) {
      const verdict = point
        ? verifyPostalProof(body.pickupPostalProof, { serviceId, lat: point.lat, lng: point.lng })
        : { ok: false };
      if (!verdict.ok) {
        return { failure: { status: 409, body: {
          error: 'Your pickup location could not be verified. Choose the pickup on Location again.',
          code: 'pickup_postal_proof_invalid',
          pickupCoverage: { postalCode: null, status: 'pending', areaId: null, label: addressLabel }
        } } };
      }
      verifiedPostalCode = verdict.postalCode;
    }
    // No point with a required pin keeps the keyed pin validation
    // below; every other outcome resolves coverage here.
    if (point || pinSettings?.mapPickup?.pinRequired !== true) {
      let mapped = null;
      if (verifiedPostalCode) {
        const lock = db ? ' LOCK IN SHARE MODE' : '';
        const [mapping] = await select(
          `SELECT ap.area_id, a.name AS area_name FROM area_postal_codes ap
           JOIN areas a ON a.id = ap.area_id WHERE ap.postal_code = ?${lock}`,
          [verifiedPostalCode]
        );
        mapped = mapping ?? null;
      }
      const reviewChoice = body.requestPickupCoverageReview === true;
      const pendingCoverage = {
        postalCode: verifiedPostalCode,
        status: 'pending',
        areaId: null,
        label: verifiedPostalCode ?? addressLabel
      };
      if (verifiedPostalCode && mapped) {
        pickupCoverage = { postalCode: verifiedPostalCode, status: 'matched', areaId: mapped.area_id, label: mapped.area_name };
      } else if (pickupCoverageReviewEnabled() && reviewChoice) {
        pickupCoverage = pendingCoverage;
        pickupCoverageState = 'pending';
      } else if (pickupCoverageReviewEnabled()) {
        return { failure: { status: 422, body: {
          error: verifiedPostalCode
            ? 'This PIN code is outside supported coverage. Correct your pickup on Location or request staff review.'
            : 'We could not verify a PIN code for this pickup. Correct your pickup on Location or request staff review.',
          code: 'pickup_staff_review_required',
          pickupCoverage: pendingCoverage
        } } };
      } else if (verifiedPostalCode) {
        return { failure: { status: 422, body: {
          error: 'This PIN code is outside supported coverage. Adjust the pickup on Location.',
          code: 'pickup_postal_code_unsupported',
          pickupCoverage: pendingCoverage
        } } };
      } else {
        return { failure: { status: 422, body: {
          error: 'We could not verify a PIN code for this pickup. Adjust the pickup on Location.',
          code: 'pickup_postal_code_required',
          pickupCoverage: pendingCoverage
        } } };
      }
      if (submitting && pickupCoverage) {
        const reviewed = body.reviewedPickupCoverage;
        const reviewedCode = typeof reviewed?.postalCode === 'string' ? reviewed.postalCode.trim() : reviewed?.postalCode;
        const validShape = reviewed && typeof reviewed === 'object' && !Array.isArray(reviewed)
          && (reviewedCode === null || (typeof reviewedCode === 'string' && /^[1-9][0-9]{5}$/.test(reviewedCode)))
          && ((reviewed.status === 'matched' && Number.isInteger(reviewed.areaId) && reviewed.areaId > 0)
            || (reviewed.status === 'pending' && reviewed.areaId === null));
        if (!validShape || reviewedCode !== pickupCoverage.postalCode
          || reviewed.status !== pickupCoverage.status || reviewed.areaId !== pickupCoverage.areaId) {
          return { failure: { status: 409, body: {
            error: 'Your pickup coverage changed. Review it again before saving.',
            code: 'pickup_coverage_changed',
            pickupCoverage
          } } };
        }
      }
    }
  }
  const typedActive = !pinMode && !editPin;
  if (typedActive && (hasTypedPickup || hasReviewedPickup) && !structured) {
    return fail(400, 'Check the highlighted fields.', { pickupAreaText: 'Enter a supported area for this booking.' });
  }
  if (typedActive && hasTypedPickup) {
    const checkedText = validatePickupAreaText(body.pickupAreaText);
    if (!checkedText.ok) {
      pickupError = checkedText.error;
    } else {
      pickupAreaText = checkedText.text;
      catalogAreas = await select('SELECT id, name FROM areas ORDER BY name ASC');
      pickupArea = resolvePickupArea(catalogAreas, pickupAreaText);
      const changed = () => ({ failure: { status: 409, body: {
        error: 'Your pickup area changed. Review it again before saving.',
        code: 'pickup_area_changed', pickupArea
      } } });
      if (hasReviewedPickup) {
        const reviewed = body.reviewedPickupArea;
        const validShape = reviewed && typeof reviewed === 'object' && !Array.isArray(reviewed)
          && ((reviewed.status === 'matched' && Number.isInteger(reviewed.areaId) && reviewed.areaId > 0)
            || (reviewed.status === 'pending' && reviewed.areaId === null));
        if (!validShape) pickupError = 'Review your pickup area again.';
        else if (reviewed.status !== pickupArea.status || reviewed.areaId !== pickupArea.areaId) return changed();
      } else if (submitting) {
        pickupError = 'Review your pickup area before sending.';
      }
      if (!pickupError && body.areaId !== undefined && body.areaId !== null
        && Number(body.areaId) !== pickupArea.areaId) return changed();
      if (!pickupError && pickupArea.status === 'pending' && !allowPendingCoverage
        && !pickupCoverageReviewEnabled()) {
        return { failure: { status: 503, body: {
          error: 'Pickup coverage review is unavailable. Enter a supported area or try again later.',
          code: 'pickup_coverage_review_unavailable'
        } } };
      }
      if (!pickupError && pickupArea.status === 'pending') pickupCoverageState = 'pending';
    }
  } else if (typedActive && hasReviewedPickup) {
    pickupError = 'Enter your pickup area.';
  }

  const booking = body.driverBooking;
  if (body.vehicle === undefined || (structured ? booking === undefined : booking !== undefined)) {
    return {
      failure: {
        status: 409,
        body: { error: 'Reload to use the current Driver Assist booking form.', code: 'booking_client_outdated' }
      }
    };
  }

  const { quote, error: quoteError } = checkout && !Number.isInteger(body.quantity)
    ? { error: 'Enter a whole number of hours.' }
    : quoteBooking(service, body.quantity);
  const methods = checkout && quote ? checkoutMethods(quote.priceAmount) : undefined;
  let ratePerKmPaise;
  const { driverVehicleOptions, rateAmount } = service;
  const { revision, reviewedRateAmount, carTypeId, transmissionId } = body.vehicle ?? {};
  const vehicleErrors = {};
  for (const [key, value] of Object.entries({ revision, reviewedRateAmount })) {
    if (!Number.isSafeInteger(value) || value < 1) vehicleErrors[`vehicle.${key}`] = 'Refresh and review the booking terms.';
  }
  if (Object.keys(vehicleErrors).length) return fail(400, 'Check the highlighted fields.', vehicleErrors);
  for (const [key, value] of Object.entries({ carTypeId, transmissionId })) {
    if (typeof value !== 'string' || !value.trim()) vehicleErrors[`vehicle.${key}`] = 'Select an available choice.';
  }
  if (!structured && Object.keys(vehicleErrors).length) return fail(400, 'Check the highlighted fields.', vehicleErrors);

  const currentVehicleTerms = { driverVehicleOptions, rateAmount, quote: quote ?? null, ...(checkout && { checkout }) };
  const currentTerms = checkout && body.checkoutTerms === checkout.terms;
  const staleVehicle = (!currentTerms && revision !== driverVehicleOptions.revision) || reviewedRateAmount !== rateAmount;
  const vehicleConflict = {
    failure: {
      status: 409,
      body: {
        error: 'Driver Assist vehicle options or the hourly rate changed. Review the current terms.',
        code: 'driver_vehicle_terms_changed',
        ...currentVehicleTerms
      }
    }
  };
  const hasExplicitRider = structured || body.rider !== undefined;
  const hasLegacyContactPhone = Boolean(
    body.answers && typeof body.answers === 'object' && !Array.isArray(body.answers) &&
    Object.hasOwn(body.answers, 'contact_phone')
  );
  // Modern rider payloads follow the new phone rules with or without an
  // account; only the account lookup needs a booker. Guests keep the self
  // phone requirement (the public route refuses selfPhone without a session).
  const riderRules = hasExplicitRider && !hasLegacyContactPhone;
  const useAccountPhoneRules = Boolean(booker && riderRules);

  let driverBookingSnapshot;
  let fields = mode === 'legacy' ? legacyBookingFields(service.formFields) : service.formFields;
  if (structured) {
    if (!booking || typeof booking !== 'object' || Array.isArray(booking) || !Number.isInteger(booking.revision)) {
      if (staleVehicle) return vehicleConflict;
      return fail(400, 'Check the highlighted fields.', { 'driverBooking.revision': 'Refresh the booking options.' });
    }
    const { driverBookingSettings: settings } = service;
    ratePerKmPaise = settings.tripArea.choices.find(({ id }) => id === booking.choices?.tripArea)?.ratePerKmPaise;
    const checkQuote = submitting || body.quote !== undefined;
    const checkRate = !checkout && (submitting || body.ratePerKmPaise !== undefined);
    const validQuote = validReviewedQuote(body.quote);
    const validRate = Number.isInteger(body.ratePerKmPaise) && body.ratePerKmPaise >= 1 && body.ratePerKmPaise <= 1_000_000_000;
    const invalidReview = (checkQuote && !validQuote) || (checkRate && !validRate);
    const staleQuote = checkQuote && validQuote && (quote
      ? Object.entries(quote).some(([key, value]) => body.quote[key] !== value)
      : Number(body.quantity) === body.quote.quantity);
    const staleRate = checkRate && validRate && ratePerKmPaise !== undefined && body.ratePerKmPaise !== ratePerKmPaise;
    if ((!invalidReview || staleVehicle) && ((!currentTerms && booking.revision !== settings.revision) ||
      (checkout && body.checkoutTerms != null && !currentTerms) || staleQuote || staleRate)) {
      const failure = driverBookingConflict(settings, quote, ratePerKmPaise);
      Object.assign(failure.body, currentVehicleTerms);
      if (checkout) delete failure.body.ratePerKmPaise;
      return { failure };
    }
    if (staleVehicle) return vehicleConflict;
    if (invalidReview) {
      return fail(400, checkout ? 'Review the booking total before sending.' : 'Review the hourly subtotal and distance rate before sending.');
    }
    fields = fields.filter(({ key }) => !structuredTripFields.has(key) && key !== 'contact_phone');
    if (!riderRules) {
      fields = [...fields, { key: 'contact_phone', label: 'Contact phone', type: 'phone', required: true }];
    }
  } else if (riderRules) {
    fields = fields.filter(({ key }) => key !== 'contact_phone');
  }

  if (staleVehicle) return vehicleConflict;
  const vehicle = {};
  for (const [key, choices] of Object.entries({
    carType: driverVehicleOptions.carTypes,
    transmission: driverVehicleOptions.transmissions
  })) {
    const choice = choices.find(({ id }) => id === body.vehicle[`${key}Id`]);
    if (choice) vehicle[key] = { id: choice.id, label: choice.label };
    else vehicleErrors[`vehicle.${key}Id`] ??= 'Select an available choice.';
  }
  if (!structured && Object.keys(vehicleErrors).length) return fail(400, 'Check the highlighted fields.', vehicleErrors);

  const { errors, values } = validateAnswers(fields, body.answers);
  Object.assign(errors, vehicleErrors);
  const accountPhone = useAccountPhoneRules ? normalizeRiderPhone(booker.phone) : undefined;
  const resolveSelfPhone = () => {
    // A stored account phone keeps working as before (legacy numbers
    // included); a number typed at booking must be an Indian mobile (AUD-031).
    const supplied = isIndianMobile(body.selfPhone) ? normalizeRiderPhone(body.selfPhone) : undefined;
    const phone = accountPhone ?? supplied;
    if (!phone) errors.selfPhone = INDIAN_MOBILE_ERROR;
    return phone ?? '';
  };
  const appendBackupPhone = (riderPhone) => {
    if (accountPhone && riderPhone && phoneDigits(accountPhone) !== phoneDigits(riderPhone)) {
      values.push({ key: 'contact_phone', label: 'Contact phone', type: 'phone', value: accountPhone });
    }
  };

  driverBookingSnapshot = { vehicle };
  if (structured) {
    const { errors: bookingErrors, snapshot } = validateDriverBooking(service.driverBookingSettings, booking);
    Object.assign(errors, bookingErrors);
    let phone;
    if (riderRules) {
      if (snapshot.choices.rider?.id === 'for_me') phone = resolveSelfPhone();
    } else {
      phone = values.find(({ key }) => key === 'contact_phone')?.value;
      if (typeof body.answers?.contact_phone !== 'string' || !phone || !isBookingPhone(phone)) {
        errors.contact_phone = 'Enter a valid booking phone number with at least seven digits.';
      }
    }
    const trip = validateDriverTrip(booking.trip, snapshot.choices, booker, phone, errors);
    if (useAccountPhoneRules && snapshot.choices.rider?.id === 'add_contact') {
      appendBackupPhone(trip.riderContact?.phone);
    }
    driverBookingSnapshot = {
      ...snapshot,
      vehicle,
      trip,
      ...(!checkout && { pricing: { ratePerKmPaise, status: 'dispatch_confirmation_pending' } })
    };
    // PIN-mode bookings carry their mode in the snapshot so a pending
    // request without a code stays distinguishable from older ones.
    if (pinMode || editPin) driverBookingSnapshot.pickupCoverageMode = 'postal_code';
    const favouriteIds = snapshot.choices.driverPreference?.id === 'favorite'
      ? favoriteIdsFromSnapshot(snapshot)
      : [];
    if (snapshot.choices.driverPreference?.id === 'favorite' && favouriteIds.length
      && pickupArea?.status !== 'pending' && pickupCoverage?.status !== 'pending') {
      const refuse = (message) => {
        errors['driverBooking.favoriteEmployeeIds'] = message;
        errors['driverBooking.favoriteEmployeeId'] = message;
      };
      if (!booker?.id) {
        refuse('Sign in to book favourite drivers.');
      } else {
        try {
          const favouriteRows = await bookingFavourites(booker.id, select);
          const eligible = new Set(favouriteRows.map((row) => Number(row.employeeId)));
          if (favouriteIds.some((id) => !eligible.has(id))) {
            refuse('A selected driver is no longer available in your five star list. Choose again or use on demand.');
          }
        } catch (error) {
          if (error.code !== 'ER_NO_SUCH_TABLE' && error.errno !== 1146) throw error;
          refuse('Favorite drivers are currently unavailable. Choose the on demand option.');
        }
      }
    }
    // Specs 0017/0019: a pending coverage exception enters general
    // dispatch directly, so any favourite selection is dropped.
    if ((pickupArea?.status === 'pending' || pickupCoverage?.status === 'pending')
      && driverBookingSnapshot.choices?.driverPreference) {
      delete driverBookingSnapshot.favoriteEmployeeIds;
      delete driverBookingSnapshot.favoriteEmployeeId;
      const onDemand = service.driverBookingSettings.driverPreference.choices
        .find(({ id }) => id === 'on_demand');
      if (onDemand) {
        driverBookingSnapshot.choices.driverPreference = { id: onDemand.id, label: onDemand.label };
      }
    }
  } else if (body.rider !== undefined) {
    let phone;
    if (riderRules) {
      if (body.rider?.kind === 'self') phone = resolveSelfPhone();
    } else {
      phone = values.find(({ key }) => key === 'contact_phone')?.value;
    }
    const riderContact = validateBookingRider(body.rider, booker, phone, errors);
    if (useAccountPhoneRules && body.rider?.kind === 'contact') {
      appendBackupPhone(riderContact?.phone);
    }
    if (riderContact) driverBookingSnapshot = { vehicle, trip: { riderContact } };
  }
  if (mode === 'legacy' && body.tripCategoryId !== undefined) {
    const category = service.driverTripArea.choices.find(({ id }) => id === body.tripCategoryId);
    if (!category) errors['driverBooking.tripArea'] = 'Select an available choice.';
    else driverBookingSnapshot.choices = { tripArea: { id: category.id, label: category.label } };
  }
  if (quoteError) errors.bookingQuantity = quoteError;
  if (checkout && (submitting || body.paymentMethod !== undefined)) {
    if (!['online', 'offline'].includes(body.paymentMethod)) errors.paymentMethod = 'Choose how to pay.';
    else if (methods && !methods.includes(body.paymentMethod)) {
      errors.paymentMethod = 'Online payment is unavailable for this booking. You can pay offline after the trip.';
    }
  }

  if (!catalogAreas.length) catalogAreas = await select('SELECT id, name FROM areas ORDER BY name ASC');
  const areaId = pinMode || editPin
    ? pickupCoverage?.areaId ?? null
    : pickupArea
      ? pickupArea.areaId
      : catalogAreas.find((area) => area.id === Number(body.areaId))?.id ?? null;
  if (pickupError) errors.pickupAreaText = pickupError;
  if (mode !== 'legacy' && catalogAreas.length && areaId === null && !pickupArea && !pickupError && !pinMode && !editPin) errors.areaId = 'Choose your area';
  if (Object.keys(errors).length) return fail(400, 'Check the highlighted fields.', errors);
  if (!structured && body.quote != null && Object.entries(quote).some(([key, value]) => body.quote[key] !== value)) {
    return fail(409, 'The booking price or duration changed. Refresh to review the updated quote before sending.');
  }

  return {
    service, values, quote, ratePerKmPaise, areaId, driverBookingSnapshot,
    pickupArea, pickupAreaText,
    pickupCoverage, pickupPostalCode: verifiedPostalCode,
    pinMode: Boolean(pinMode || editPin),
    pickupCoverageState: pickupCoverageState ?? null,
    ...(checkout && { checkout: { ...checkout, methods }, paymentMethod: body.paymentMethod })
  };
}

// MariaDB snapshot isolation aborts a transaction with ER_CHECKREAD when a
// row it read has since been changed and committed by a concurrent
// transaction. The work is database only inside every caller, so restarting
// the transaction on a fresh snapshot is safe; other errors (including
// ER_LOCK_DEADLOCK and ER_DUP_ENTRY) keep their existing handling.
const CHECKREAD_MAX_ATTEMPTS = 5;

function isCheckRead(error) {
  return error?.code === 'ER_CHECKREAD' || error?.errno === 1020;
}

export function isLockContention(error) {
  return error?.code === 'ER_LOCK_DEADLOCK' || error?.errno === 1213 ||
    error?.code === 'ER_LOCK_WAIT_TIMEOUT' || error?.errno === 1205;
}

// Runs fn(connection) inside a transaction. Options: repeatableRead
// issues SET TRANSACTION ISOLATION LEVEL REPEATABLE READ on the
// checked-out connection before beginning (spec 0019 submission
// locks); deadlockRetries restarts the whole transaction that many
// times on a deadlock or lock timeout.
export async function inTransaction(fn, { repeatableRead = false, deadlockRetries = 0 } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    const connection = await pool.getConnection();
    try {
      if (repeatableRead) {
        await connection.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      }
      await connection.beginTransaction();
      const result = await fn(connection);
      await connection.commit();
      return result;
    } catch (error) {
      const retryCheckRead = isCheckRead(error) && attempt < CHECKREAD_MAX_ATTEMPTS;
      const retryDeadlock = isLockContention(error) && attempt <= deadlockRetries;
      if (retryCheckRead || retryDeadlock) {
        await connection.rollback().catch(() => {});
      } else {
        await connection.rollback();
        throw error;
      }
    } finally {
      connection.release();
    }
    await new Promise((resolve) => setTimeout(resolve, attempt * 10));
  }
}
