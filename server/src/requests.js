import { checkoutMethods, HOURLY_PRICING, sandboxCheckoutEnabled, utcDate } from './checkout-terms.js';
import { pool, query } from './db.js';
import { DRIVER_ASSIST_SLUG, driverBookingConflict, validateDriverBooking } from './driver-booking.js';
import {
  BOOKING_PHONE_ERROR,
  normalizeRiderPhone,
  phoneDigits,
  structuredTripFields
} from '../../shared/driver-trip.mjs';
import { validateBookingRider, validateDriverTrip } from './driver-trip.js';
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

export function requestReference(id) {
  return `REQ-${String(id).padStart(5, '0')}`;
}

export function requestFromRow(row, { payments = false, dispatch = false } = {}) {
  return {
    id: row.id,
    reference: requestReference(row.id),
    serviceId: row.service_id,
    serviceName: row.service_name,
    priceAmount: row.price_amount,
    durationMinutes: row.duration_minutes,
    quote: parseJson(row.quote, null),
    answers: parseJson(row.answers, []),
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
export async function loadRequests(where = '', params = [], { history = false, limit = 200, payments = false, dispatch = false } = {}) {
  const rows = await query(
    `SELECT ${REQUEST_COLUMNS} ${REQUEST_TABLES} ${where ? `WHERE ${where}` : ''}
     ORDER BY r.created_at DESC, r.id DESC ${limit === null ? '' : `LIMIT ${Number(limit)}`}`,
    params
  );
  const requests = rows.map((row) => requestFromRow(row, { payments, dispatch }));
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
       AND (
         NOT (r.assigned_employee_id <=> ra.employee_id AND ra.status = 'pending' AND r.status = 'assigned')
         OR EXISTS (SELECT 1 FROM employee_services es WHERE es.employee_id = ra.employee_id AND es.service_id = r.service_id)
       )
     ORDER BY ra.assigned_at DESC, ra.id DESC LIMIT 100`,
    [employeeId]
  );
  const groups = { pending: [], active: [], history: [] };
  for (const row of rows) {
    const current = row.assigned_employee_id === employeeId;
    const pending = current && row.assignment_status === 'pending' && row.status === 'assigned';
    const active = current && row.assignment_status === 'accepted' &&
      ['accepted', 'in_progress'].includes(row.status);
    const { employee, ...request } = requestFromRow(row, { payments: pending || active });
    if (request.driverBookingSnapshot?.trip) {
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
export async function checkBooking(body, { db, booker, submitting = Boolean(db) } = {}) {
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
  const useAccountPhoneRules = Boolean(booker && hasExplicitRider && !hasLegacyContactPhone);

  let driverBookingSnapshot;
  let fields = service.formFields;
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
    if (!useAccountPhoneRules) {
      fields = [...fields, { key: 'contact_phone', label: 'Contact phone', type: 'phone', required: true }];
    }
  } else if (useAccountPhoneRules) {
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
    const phone = accountPhone ?? normalizeRiderPhone(body.selfPhone);
    if (!phone) errors.selfPhone = BOOKING_PHONE_ERROR;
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
    if (useAccountPhoneRules) {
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
  } else if (body.rider !== undefined) {
    let phone;
    if (useAccountPhoneRules) {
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
  if (quoteError) errors.bookingQuantity = quoteError;
  if (checkout && (submitting || body.paymentMethod !== undefined)) {
    if (!['online', 'offline'].includes(body.paymentMethod)) errors.paymentMethod = 'Choose how to pay.';
    else if (methods && !methods.includes(body.paymentMethod)) {
      errors.paymentMethod = 'Online payment is unavailable for this booking. You can pay offline after the trip.';
    }
  }

  const areas = await select('SELECT id FROM areas');
  const areaId = Number(body.areaId) || null;
  if (areas.length && !areas.some((area) => area.id === areaId)) errors.areaId = 'Choose your area';
  if (Object.keys(errors).length) return fail(400, 'Check the highlighted fields.', errors);
  if (!structured && body.quote != null && Object.entries(quote).some(([key, value]) => body.quote[key] !== value)) {
    return fail(409, 'The booking price or duration changed. Refresh to review the updated quote before sending.');
  }

  return {
    service, values, quote, ratePerKmPaise, areaId: areas.length ? areaId : null, driverBookingSnapshot,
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

// Runs fn(connection) inside a transaction.
export async function inTransaction(fn) {
  for (let attempt = 1; ; attempt += 1) {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const result = await fn(connection);
      await connection.commit();
      return result;
    } catch (error) {
      if (isCheckRead(error) && attempt < CHECKREAD_MAX_ATTEMPTS) {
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
