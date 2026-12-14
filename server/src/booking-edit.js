// Shared booking field-edit core (AUD-040 admin correction, AUD-006
// customer self-edit). Only the whitelisted fields below are read; the
// candidate booking is rebuilt from the stored answers and snapshot,
// edited, and re-validated through checkBooking against the CURRENT
// service and pricing, so an edit can never smuggle in terms the booking
// form would reject today. Completed/cancelled bookings refuse edits,
// and price-affecting edits (quantity/duration) refuse on paid bookings;
// unpaid bookings reprice from the fresh quote. Callers own the
// transaction (and any extra status guard, e.g. the customer route's
// pre-assignment rule) and the audit/notification side effects.
import { HOURLY_PRICING } from './checkout-terms.js';
import { driverBookingMode, driverBookingSettingsFromRow, favoriteIdsFromSnapshot } from './driver-booking.js';
import { checkBooking } from './requests.js';
import { serviceFromRow } from './services.js';

export const EDITABLE_FIELDS = [
  'scheduleAt', 'scheduleDate', 'scheduleTime', 'pickupAddress', 'pickupApartment',
  'pickupLandmark', 'destination', 'riderName', 'riderPhone', 'riderCity',
  'quantity', 'durationMinutes', 'customerNote'
];

export function storedJson(value, fallback) {
  if (value == null) return fallback;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

// Stored schedule instants are UTC ISO strings; the structured trip form
// works in Hyderabad wall time (UTC+05:30, no DST), so shift to split them.
export function istParts(iso) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return { date: '', time: '' };
  const shifted = new Date(ms + 19_800_000);
  return { date: shifted.toISOString().slice(0, 10), time: shifted.toISOString().slice(11, 16) };
}

export function answersObject(answers) {
  const object = {};
  for (const answer of Array.isArray(answers) ? answers : []) {
    if (answer && typeof answer.key === 'string') object[answer.key] = answer.value;
  }
  return object;
}

export function customerNoteOf(answers) {
  if (Array.isArray(answers)) {
    const note = answers.find((answer) => answer.key === 'customer_note')
      || answers.find((answer) => /note|instruction/.test(answer.key || ''));
    return note?.value ?? null;
  }
  if (answers && typeof answers === 'object') {
    if (answers.customer_note != null) return answers.customer_note;
    const key = Object.keys(answers).find((name) => /note|instruction/.test(name));
    return key ? answers[key] : null;
  }
  return null;
}

// Applies one edit inside the caller's transaction. `request` is the
// locked service_requests row; `body` is the raw request payload (only
// EDITABLE_FIELDS are read). Returns { failure } for checkBooking
// failures, { status, error, code? } for guard refusals, or the success
// summary the routes audit-log and notify from.
export async function applyBookingFieldEdit(db, request, body) {
  const has = (key) => Object.hasOwn(body, key) && body[key] !== undefined;
  if (['completed', 'cancelled'].includes(request.status)) {
    return { status: 409, error: `This booking is ${request.status} and cannot be edited.` };
  }
  const [[customer]] = await db.execute(
    'SELECT id, display_name, phone FROM users WHERE id = ?', [request.customer_id]
  );
  if (!request.service_id) return { status: 404, error: 'That service is no longer offered.' };
  const [[serviceRow]] = await db.execute('SELECT * FROM services WHERE id = ?', [request.service_id]);
  if (!serviceRow) return { status: 404, error: 'That service is no longer offered.' };

  const structured = driverBookingMode(serviceRow) === 'structured';
  const service = serviceFromRow(serviceRow);
  const snapshot = storedJson(request.driver_booking_snapshot, {}) || {};
  const storedQuote = storedJson(request.quote, null);
  const storedAnswers = storedJson(request.answers, []);
  const answers = answersObject(storedAnswers);
  const trip = snapshot.trip ?? {};
  const riderContact = trip.riderContact ?? null;
  const isContactRider = Boolean(riderContact?.city)
    || (structured && snapshot.choices?.rider?.id === 'add_contact');

  // Schedule: scheduleDate/scheduleTime are Hyderabad wall time (the
  // trip form's terms); scheduleAt is an ISO instant converted to match.
  const storedSchedule = trip.scheduleAt
    ? istParts(trip.scheduleAt)
    : (answers.service_date && answers.start_time
      ? { date: String(answers.service_date), time: String(answers.start_time) }
      : null);
  let scheduleParts = null;
  if (has('scheduleDate') || has('scheduleTime')) {
    scheduleParts = {
      date: has('scheduleDate') ? String(body.scheduleDate ?? '') : (storedSchedule?.date ?? ''),
      time: has('scheduleTime') ? String(body.scheduleTime ?? '') : (storedSchedule?.time ?? '')
    };
  } else if (has('scheduleAt')) {
    if (!Number.isFinite(Date.parse(body.scheduleAt))) {
      return { status: 400, error: 'Check the highlighted fields.', details: { scheduleAt: 'Pick a valid pickup time.' } };
    }
    scheduleParts = istParts(body.scheduleAt);
  }
  // Pickup time is frozen while favourite drivers hold the priority
  // window (spec 0016), so pending offers keep their terms.
  if (request.favorite_dispatch_state === 'priority' && scheduleParts) {
    const changed = !storedSchedule
      || storedSchedule.date !== scheduleParts.date || storedSchedule.time !== scheduleParts.time;
    if (changed) {
      return {
        status: 409,
        error: 'The pickup time cannot be changed while favourite drivers have first chance at this trip.'
      };
    }
  }
  if (structured && scheduleParts && snapshot.choices?.timing?.id !== 'schedule') {
    return {
      status: 400,
      error: 'Validation failed',
      details: { scheduleDate: 'This booking is set to pickup now, so it has no scheduled pickup time to edit.' }
    };
  }

  // Rider: editing the name/phone of a contact rider edits that contact;
  // on a self/no-rider booking it converts the rider to a contact, which
  // checkBooking then validates (city included) like a fresh booking.
  const riderName = has('riderName') ? body.riderName : riderContact?.name;
  const riderPhone = has('riderPhone') ? body.riderPhone : riderContact?.phone;
  const riderCity = has('riderCity') ? body.riderCity : riderContact?.city;
  const riderChanged = (has('riderName') || has('riderPhone'))
    && (String(riderName ?? '') !== String(riderContact?.name ?? '')
      || String(riderPhone ?? '') !== String(riderContact?.phone ?? ''));
  const convertToContact = riderChanged && !isContactRider;

  // Quantity/duration: durationMinutes converts through the service's
  // minutes-per-unit; checkBooking validates the result as a whole.
  let quantityValue;
  if (has('quantity')) {
    quantityValue = body.quantity;
  } else if (has('durationMinutes')) {
    if (!service.bookingQuantity) {
      return {
        status: 400,
        error: 'Validation failed',
        details: { durationMinutes: 'Duration cannot be edited for this service.' }
      };
    }
    quantityValue = Number(body.durationMinutes) / service.bookingQuantity.minutesPerUnit;
  }
  const storedQuantity = storedQuote?.quantity
    ?? (service.bookingQuantity ? request.duration_minutes / service.bookingQuantity.minutesPerUnit : null);
  const quantityChanged = quantityValue !== undefined
    && (storedQuantity == null || Number(quantityValue) !== Number(storedQuantity));

  if (has('pickupAddress')) answers.pickup_address = body.pickupAddress;
  if (has('pickupApartment')) answers.pickup_apartment = body.pickupApartment;
  if (has('pickupLandmark')) answers.pickup_landmark = body.pickupLandmark;
  if (has('destination')) answers.destination = body.destination;
  if (scheduleParts) {
    answers.service_date = scheduleParts.date;
    answers.start_time = scheduleParts.time;
  }
  if (convertToContact && !structured) answers.contact_phone = riderPhone;

  // Spec 0019: a PIN-mode booking keeps its saved routing through
  // edits. The locked row plus snapshot mode form the internal edit
  // context; the validator performs no new receipt or catalog match.
  const postalMode = snapshot.pickupCoverageMode === 'postal_code' || request.pickup_postal_code != null;
  const checkBody = {
    serviceId: request.service_id,
    answers,
    areaId: request.area_id,
    vehicle: {
      revision: service.driverVehicleOptions?.revision ?? serviceRow.driver_booking_revision,
      reviewedRateAmount: service.rateAmount ?? serviceRow.rate_amount,
      carTypeId: snapshot.vehicle?.carType?.id,
      transmissionId: snapshot.vehicle?.transmission?.id
    },
    ...(quantityValue !== undefined && { quantity: quantityValue }),
    ...(service.checkout && { pricingVersion: HOURLY_PRICING }),
    // Spec 0017: an exception booking keeps its typed pickup through
    // edits; the stored decision column carries the review outcome.
    ...(structured && !postalMode && request.pickup_area_text && request.pickup_coverage_state && {
      pickupAreaText: request.pickup_area_text
    })
  };
  const editContext = {
    mode: postalMode ? 'postal_code' : 'existing',
    pickupPostalCode: request.pickup_postal_code ?? null,
    pickupCoverageState: request.pickup_coverage_state ?? null,
    areaId: request.area_id ?? null
  };
  const riderInput = (isContactRider || convertToContact)
    ? { name: riderName, phone: riderPhone, city: riderCity }
    : null;
  const storedFavouriteIds = favoriteIdsFromSnapshot(snapshot);
  const storedFavouriteChoice = snapshot.choices?.driverPreference;
  if (structured) {
    const choices = {};
    for (const [group, choice] of Object.entries(snapshot.choices ?? {})) choices[group] = choice?.id;
    if (storedFavouriteChoice?.id === 'favorite') choices.driverPreference = 'on_demand';
    if (convertToContact) choices.rider = 'add_contact';
    const pickupApartment = has('pickupApartment') ? body.pickupApartment : trip.pickupApartment;
    const pickupLandmark = has('pickupLandmark') ? body.pickupLandmark : trip.pickupLandmark;
    checkBody.driverBooking = {
      revision: driverBookingSettingsFromRow(serviceRow).revision,
      choices,
      trip: {
        pickupAddress: has('pickupAddress') ? body.pickupAddress : trip.pickupAddress,
        ...(pickupApartment !== undefined && { pickupApartment }),
        ...(pickupLandmark !== undefined && { pickupLandmark }),
        destination: has('destination') ? body.destination : trip.destination,
        ...(trip.approxDistanceKm !== undefined && { approxDistanceKm: trip.approxDistanceKm }),
        ...(scheduleParts
          ? { schedule: scheduleParts }
          : (trip.scheduleAt ? { schedule: istParts(trip.scheduleAt) } : {})),
        ...(trip.returnAt ? { return: istParts(trip.returnAt) } : {}),
        ...(riderInput && { riderContact: riderInput })
      },
      ...(snapshot.pickupPin ? { pickupPin: snapshot.pickupPin } : {})
    };
  } else if (riderInput) {
    checkBody.rider = { kind: 'contact', ...riderInput };
  } else if (riderContact) {
    checkBody.rider = { kind: 'self' };
  }

  const checked = await checkBooking(checkBody, {
    db, booker: customer, submitting: false, allowPendingCoverage: true, editContext
  });
  if (checked.failure) return { failure: checked.failure };
  if (postalMode && checked.driverBookingSnapshot) {
    checked.driverBookingSnapshot.pickupCoverageMode = 'postal_code';
  }
  if (!structured && snapshot.choices?.tripArea) {
    checked.driverBookingSnapshot.choices = { tripArea: snapshot.choices.tripArea };
  }
  if (storedFavouriteChoice?.id === 'favorite' && storedFavouriteIds.length) {
    // A correction keeps the submitted selection even if its rating changed.
    checked.driverBookingSnapshot.choices ??= {};
    checked.driverBookingSnapshot.choices.driverPreference = storedFavouriteChoice;
    checked.driverBookingSnapshot.favoriteEmployeeIds = storedFavouriteIds;
  }

  if (quantityChanged && request.payment_status === 'paid') {
    return {
      status: 409,
      code: 'booking_paid_price_change',
      error: 'This booking is already paid, so its duration or quantity cannot be changed. Contact the customer about any price difference.'
    };
  }
  const reprice = quantityChanged;

  const values = [...checked.values];
  if (has('customerNote')) {
    const noteText = String(body.customerNote ?? '').trim();
    const foundIndex = values.findIndex((answer) => answer.key === 'customer_note'
      || /note|instruction/.test(answer.key || ''));
    if (noteText) {
      const entry = {
        key: foundIndex >= 0 ? values[foundIndex].key : 'customer_note',
        label: foundIndex >= 0 ? values[foundIndex].label : 'Customer note',
        type: foundIndex >= 0 ? values[foundIndex].type : 'textarea',
        value: noteText
      };
      if (foundIndex >= 0) values[foundIndex] = entry;
      else values.push(entry);
    } else if (foundIndex >= 0) {
      values.splice(foundIndex, 1);
    }
  }

  const summaryOf = (snap, ansList, quote) => ({
    scheduleAt: snap?.trip?.scheduleAt
      ?? (ansList.service_date ? `${ansList.service_date}T${ansList.start_time || ''}` : null),
    pickupAddress: snap?.trip?.pickupAddress ?? ansList.pickup_address ?? null,
    destination: snap?.trip?.destination ?? ansList.destination ?? null,
    riderName: snap?.trip?.riderContact?.name ?? null,
    riderPhone: snap?.trip?.riderContact?.phone ?? null,
    quantity: quote?.quantity ?? null,
    durationMinutes: quote?.durationMinutes ?? request.duration_minutes,
    priceAmount: quote?.priceAmount ?? request.price_amount,
    customerNote: customerNoteOf(ansList)
  });
  const beforeAll = summaryOf(snapshot, answersObject(storedAnswers), storedQuote
    ? { ...storedQuote, priceAmount: request.price_amount, durationMinutes: request.duration_minutes }
    : null);
  const afterAll = summaryOf(
    checked.driverBookingSnapshot,
    answersObject(values),
    reprice ? checked.quote : storedQuote
  );
  const changedKeys = [
    ...(scheduleParts ? ['scheduleAt'] : []),
    ...(has('pickupAddress') ? ['pickupAddress'] : []),
    ...(has('destination') ? ['destination'] : []),
    ...(has('riderName') ? ['riderName'] : []),
    ...(has('riderPhone') ? ['riderPhone'] : []),
    ...(quantityValue !== undefined ? ['quantity'] : []),
    ...(has('customerNote') ? ['customerNote'] : [])
  ];
  const before = Object.fromEntries(changedKeys.map((key) => [key, beforeAll[key] ?? (key === 'quantity' ? storedQuantity : null)]));
  const after = Object.fromEntries(changedKeys.map((key) => [key, afterAll[key] ?? (key === 'quantity' ? storedQuantity : null)]));

  if (reprice) {
    await db.execute(
      `UPDATE service_requests
       SET answers = ?, driver_booking_snapshot = ?, price_amount = ?, duration_minutes = ?, quote = ?
       WHERE id = ?`,
      [
        JSON.stringify(values), JSON.stringify(checked.driverBookingSnapshot),
        checked.quote.priceAmount, checked.quote.durationMinutes, JSON.stringify(checked.quote), request.id
      ]
    );
  } else {
    await db.execute(
      'UPDATE service_requests SET answers = ?, driver_booking_snapshot = ? WHERE id = ?',
      [JSON.stringify(values), JSON.stringify(checked.driverBookingSnapshot), request.id]
    );
  }
  return {
    repriced: reprice,
    before,
    after,
    changedFields: changedKeys,
    previousPriceAmount: request.price_amount,
    priceAmount: reprice ? checked.quote.priceAmount : request.price_amount,
    customerId: request.customer_id,
    employeeId: request.assigned_employee_id,
    status: request.status
  };
}

