import { pool, query } from './db.js';
import { driverBookingConflict, validateDriverBooking } from './driver-booking.js';
import { structuredTripFields } from '../../shared/driver-trip.mjs';
import { validateDriverTrip } from './driver-trip.js';
import { isBookingPhone, quoteBooking, serviceFromRow, validateAnswers } from './services.js';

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
         c.display_name AS customer_name, c.username AS customer_username,
         e.display_name AS employee_name, e.phone AS employee_phone`;

const REQUEST_TABLES = `FROM service_requests r
  JOIN users c ON c.id = r.customer_id
  LEFT JOIN areas a ON a.id = r.area_id
  LEFT JOIN users e ON e.id = r.assigned_employee_id`;

export function requestFromRow(row) {
  return {
    id: row.id,
    reference: `REQ-${String(row.id).padStart(5, '0')}`,
    serviceId: row.service_id,
    serviceName: row.service_name,
    priceAmount: row.price_amount,
    durationMinutes: row.duration_minutes,
    quote: parseJson(row.quote, null),
    answers: parseJson(row.answers, []),
    driverBookingSnapshot: parseJson(row.driver_booking_snapshot, null),
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    area: row.area_id ? { id: row.area_id, name: row.area_name } : null,
    customer: { id: row.customer_id, displayName: row.customer_name, username: row.customer_username },
    employee: row.assigned_employee_id
      ? { id: row.assigned_employee_id, displayName: row.employee_name, phone: row.employee_phone }
      : null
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
    respondedAt: row.responded_at
  };
}

// Loads requests with their area, customer, current employee and, optionally, assignment history.
export async function loadRequests(where = '', params = [], { history = false, limit = 200 } = {}) {
  const rows = await query(
    `SELECT ${REQUEST_COLUMNS} ${REQUEST_TABLES} ${where ? `WHERE ${where}` : ''}
     ORDER BY r.created_at DESC, r.id DESC ${limit === null ? '' : `LIMIT ${Number(limit)}`}`,
    params
  );
  const requests = rows.map(requestFromRow);
  if (!history || requests.length === 0) return requests;

  const ids = requests.map((request) => request.id);
  const historyFilter = limit === null
    ? (where ? `WHERE ra.request_id IN (SELECT id FROM service_requests r WHERE ${where})` : '')
    : `WHERE ra.request_id IN (${ids.map(() => '?').join(',')})`;
  const assignmentRows = await query(
    `SELECT ra.*, u.display_name AS employee_name
     FROM request_assignments ra JOIN users u ON u.id = ra.employee_id
     ${historyFilter}
     ORDER BY ra.assigned_at ASC, ra.id ASC`,
    limit === null ? params : ids
  );
  const byRequest = new Map(ids.map((id) => [id, []]));
  for (const row of assignmentRows) byRequest.get(row.request_id)?.push(assignmentFromRow(row));
  return requests.map((request) => ({ ...request, assignments: byRequest.get(request.id) }));
}

export async function loadRequest(id, options) {
  const [request] = await loadRequests('r.id = ?', [id], { ...options, limit: 1 });
  return request || null;
}

export async function loadEmployeeAssignments(employeeId) {
  const rows = await query(
    `SELECT ${REQUEST_COLUMNS}, ra.id AS assignment_id, ra.status AS assignment_status, ra.note,
            ra.assigned_at, ra.responded_at
     ${REQUEST_TABLES} JOIN request_assignments ra ON ra.request_id = r.id
     WHERE ra.employee_id = ?
       AND (ra.status IN ('pending', 'accepted') OR ra.assigned_at > NOW() - INTERVAL 30 DAY)
     ORDER BY ra.assigned_at DESC, ra.id DESC LIMIT 100`,
    [employeeId]
  );
  const groups = { pending: [], active: [], history: [] };
  for (const row of rows) {
    const { employee, ...request } = requestFromRow(row);
    const current = employee?.id === employeeId;
    const pending = current && row.assignment_status === 'pending' && request.status === 'assigned';
    const active = current && row.assignment_status === 'accepted' &&
      ['accepted', 'in_progress'].includes(request.status);
    if (request.driverBookingSnapshot?.pricing) {
      request.answers = request.answers.filter(({ key }) => key !== 'contact_phone');
      if (!active && request.driverBookingSnapshot.trip) {
        delete request.driverBookingSnapshot.trip.riderContact;
      }
    }
    groups[pending ? 'pending' : active ? 'active' : 'history'].push({
      id: row.assignment_id,
      status: row.assignment_status,
      note: row.note,
      assignedAt: row.assigned_at,
      respondedAt: row.responded_at,
      request
    });
  }
  return groups;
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
export async function checkBooking(body, { db, booker } = {}) {
  const fail = (status, error, details) => ({ failure: { status, body: { error, details } } });
  const select = (sql, params) => db ? db.execute(sql, params).then(([rows]) => rows) : query(sql, params);
  const serviceId = Number(body?.serviceId);
  if (!Number.isInteger(serviceId) || serviceId <= 0) return fail(400, 'Choose a service first.');

  const lock = db ? ' LOCK IN SHARE MODE' : '';
  const [row] = await select(`SELECT * FROM services WHERE id = ? AND is_active = 1${lock}`, [serviceId]);
  if (!row) return fail(404, 'That service is no longer offered.');

  const service = serviceFromRow(row);
  const mode = service.driverBookingMode;
  if (mode === 'unavailable') return { failure: { status: 503, body: unavailable } };
  const structured = mode === 'structured';
  const booking = body.driverBooking;
  if (mode && (structured ? booking === undefined : booking !== undefined)) {
    return {
      failure: {
        status: 409,
        body: { error: 'Reload to use the current Driver Assist booking form.', code: 'booking_client_outdated' }
      }
    };
  }

  const { quote, error: quoteError } = quoteBooking(service, body.quantity);
  let ratePerKmPaise;
  let driverBookingSnapshot = null;
  let fields = service.formFields;
  if (structured) {
    if (!booking || typeof booking !== 'object' || Array.isArray(booking) || !Number.isInteger(booking.revision)) {
      return fail(400, 'Check the highlighted fields.', { 'driverBooking.revision': 'Refresh the booking options.' });
    }
    const { driverBookingSettings: settings } = service;
    ratePerKmPaise = settings.tripArea.choices.find(({ id }) => id === booking.choices?.tripArea)?.ratePerKmPaise;
    const checkQuote = booker || body.quote !== undefined;
    const checkRate = booker || body.ratePerKmPaise !== undefined;
    if ((checkQuote && !validReviewedQuote(body.quote)) || (checkRate && (
      !Number.isInteger(body.ratePerKmPaise) || body.ratePerKmPaise < 1 || body.ratePerKmPaise > 1_000_000_000
    ))) {
      return fail(400, 'Review the hourly subtotal and distance rate before sending.');
    }
    const staleQuote = checkQuote && (quote
      ? Object.entries(quote).some(([key, value]) => body.quote[key] !== value)
      : Number(body.quantity) === body.quote.quantity);
    const staleRate = checkRate && ratePerKmPaise !== undefined && body.ratePerKmPaise !== ratePerKmPaise;
    if (booking.revision !== settings.revision || staleQuote || staleRate) {
      return { failure: driverBookingConflict(settings, quote, ratePerKmPaise) };
    }
    fields = [
      ...fields.filter(({ key }) => !structuredTripFields.has(key) && key !== 'contact_phone'),
      { key: 'contact_phone', label: 'Contact phone', type: 'phone', required: true }
    ];
  }

  const { errors, values } = validateAnswers(fields, body.answers);
  if (structured) {
    const phone = values.find(({ key }) => key === 'contact_phone')?.value;
    if (typeof body.answers?.contact_phone !== 'string' || !phone || !isBookingPhone(phone)) {
      errors.contact_phone = 'Enter a valid booking phone number with at least seven digits.';
    }
    const { errors: bookingErrors, snapshot } = validateDriverBooking(service.driverBookingSettings, booking);
    Object.assign(errors, bookingErrors);
    driverBookingSnapshot = {
      ...snapshot,
      trip: validateDriverTrip(booking.trip, snapshot.choices, booker, phone, errors),
      pricing: { ratePerKmPaise, status: 'dispatch_confirmation_pending' }
    };
  }
  if (quoteError) errors.bookingQuantity = quoteError;

  const areas = await select('SELECT id FROM areas');
  const areaId = Number(body.areaId) || null;
  if (areas.length && !areas.some((area) => area.id === areaId)) errors.areaId = 'Choose your area';
  if (Object.keys(errors).length) return fail(400, 'Check the highlighted fields.', errors);
  if (!structured && body.quote != null && Object.entries(quote).some(([key, value]) => body.quote[key] !== value)) {
    return fail(409, 'The booking price or duration changed. Refresh to review the updated quote before sending.');
  }

  return { service, values, quote, ratePerKmPaise, areaId: areas.length ? areaId : null, driverBookingSnapshot };
}

// Runs fn(connection) inside a transaction.
export async function inTransaction(fn) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await fn(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
