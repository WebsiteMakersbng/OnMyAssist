import {
  isTripDate,
  isTripTime,
  normalizeRiderCity,
  normalizeRiderName,
  normalizeRiderPhone,
  RIDER_CITY_ERROR,
  RIDER_NAME_ERROR,
  tripPickupWindow
} from '../../shared/driver-trip.mjs';
import { isBookingPhone } from './services.js';

export function validateDriverTrip(input, choices, booker, phone, errors, now = new Date()) {
  const window = tripPickupWindow(now);
  const trip = {};
  const error = (key, message) => { errors[`driverBooking.trip.${key}`] = message; };

  function text(key, value, limit, label) {
    const trimmed = typeof value === 'string' ? value.trim() : '';
    if (!trimmed || trimmed.length > limit) error(key, `Enter ${label} of 1 to ${limit} characters.`);
    return trimmed;
  }

  function optionalText(key, value, limit, message) {
    if (value === undefined || value === '') return undefined;
    if (typeof value !== 'string') {
      error(key, message);
      return undefined;
    }
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    if (trimmed.length > limit) {
      error(key, message);
      return undefined;
    }
    return trimmed;
  }

  function localDateTime(key, value) {
    if (!isTripDate(value?.date)) error(`${key}.date`, 'Pick a valid date.');
    if (!isTripTime(value?.time)) error(`${key}.time`, 'Enter a valid time.');
    if (!errors[`driverBooking.trip.${key}.date`] && !errors[`driverBooking.trip.${key}.time`]) {
      return `${value.date}T${value.time}`;
    }
  }

  // The form times are in Hyderabad, which uses UTC+05:30.
  const utc = (local) => new Date(`${local}:00+05:30`).toISOString();
  trip.pickupAddress = text('pickupAddress', input?.pickupAddress, 500, 'a pickup address');
  const pickupApartment = optionalText(
    'pickupApartment', input?.pickupApartment, 255,
    'Enter an apartment / home name and floor of 1 to 255 characters.'
  );
  if (pickupApartment !== undefined) trip.pickupApartment = pickupApartment;
  const pickupLandmark = optionalText(
    'pickupLandmark', input?.pickupLandmark, 255,
    'Enter a landmark of 1 to 255 characters.'
  );
  if (pickupLandmark !== undefined) trip.pickupLandmark = pickupLandmark;
  if (choices.tripType?.id === 'one_way') {
    trip.destination = text('destination', input?.destination, 500, 'a destination');
  } else {
    // Older bookings can still carry a destination when they are edited.
    const destination = optionalText('destination', input?.destination, 500, 'Enter a destination of 1 to 500 characters.');
    if (destination !== undefined) trip.destination = destination;
  }

  // Optional approximate distance (AUD-027): a display-only estimate aid,
  // snapshotted with the trip. The charged distance is always the actual.
  const rawDistance = input?.approxDistanceKm;
  if (rawDistance !== undefined && rawDistance !== '') {
    const km = typeof rawDistance === 'number'
      ? rawDistance
      : typeof rawDistance === 'string' && rawDistance.trim() !== '' ? Number(rawDistance) : NaN;
    if (!Number.isFinite(km) || km <= 0 || km > 10000) {
      error('approxDistanceKm', 'Enter an approximate distance above 0 and up to 10,000 km, or leave it blank.');
    } else {
      trip.approxDistanceKm = Math.round(km * 100) / 100;
    }
  }

  let pickup;
  if (choices.timing?.id === 'schedule') {
    pickup = localDateTime('schedule', input?.schedule);
    if (pickup) {
      if (pickup <= window.after || pickup > window.through) {
        error('schedule.time', 'Choose a future pickup time within one calendar month.');
      } else trip.scheduleAt = utc(pickup);
    }
  }

  const returnInput = input?.return;
  const empty = (value) => value === undefined || value === '';
  if (choices.tripType?.id === 'round_trip' && returnInput !== undefined && (
    !returnInput || typeof returnInput !== 'object' || Array.isArray(returnInput) ||
    !empty(returnInput.date) || !empty(returnInput.time)
  )) {
    const back = localDateTime('return', returnInput);
    if (back) {
      if (back <= (pickup ?? window.after)) error('return.time', 'Choose a return time after pickup.');
      else trip.returnAt = utc(back);
    }
  }

  if (choices.rider?.id === 'add_contact') {
    const name = normalizeRiderName(input?.riderContact?.name) ?? '';
    if (!name) error('riderContact.name', RIDER_NAME_ERROR);
    const rawPhone = input?.riderContact?.phone;
    const riderPhone = normalizeRiderPhone(rawPhone) ?? '';
    if (!isBookingPhone(typeof rawPhone === 'string' ? rawPhone.trim() : '')) {
      error('riderContact.phone', 'Enter a valid phone number with at least seven digits.');
    }
    const city = normalizeRiderCity(input?.riderContact?.city);
    if (!city) error('riderContact.city', RIDER_CITY_ERROR);
    trip.riderContact = { name, phone: riderPhone, city };
  } else if (booker && choices.rider?.id === 'for_me') {
    trip.riderContact = { name: booker.display_name, phone };
  }
  return trip;
}

// The basic Driver Assist form sends the rider choice on its own. Self uses the
// authenticated booker's name and the answered booking phone, so a city sent for
// self has no effect.
export function validateBookingRider(rider, booker, bookingPhone, errors) {
  if (rider === undefined) return undefined;
  if (!rider || typeof rider !== 'object' || Array.isArray(rider)) {
    errors.rider = 'Choose who will ride.';
    return undefined;
  }
  const { kind } = rider;
  if (kind === 'self') {
    return { name: booker?.display_name ?? '', phone: bookingPhone };
  }
  if (kind !== 'contact') {
    errors.rider = 'Choose who will ride.';
    return undefined;
  }
  const name = normalizeRiderName(rider.name) ?? '';
  if (!name) errors['rider.name'] = RIDER_NAME_ERROR;
  const rawPhone = rider.phone;
  const phone = normalizeRiderPhone(rawPhone) ?? '';
  if (!isBookingPhone(typeof rawPhone === 'string' ? rawPhone.trim() : '')) {
    errors['rider.phone'] = 'Enter a valid phone number with at least seven digits.';
  }
  const city = normalizeRiderCity(rider.city);
  if (!city) errors['rider.city'] = RIDER_CITY_ERROR;
  return { name, phone, city };
}
