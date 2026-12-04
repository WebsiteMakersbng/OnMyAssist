import { isTripDate, isTripTime, tripPickupWindow } from '../../shared/driver-trip.mjs';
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
  trip.destination = text('destination', input?.destination, 500, 'a destination');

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
    const name = text('riderContact.name', input?.riderContact?.name, 120, 'a rider name');
    const rawPhone = input?.riderContact?.phone;
    const riderPhone = typeof rawPhone === 'string' ? rawPhone.trim() : '';
    if (!isBookingPhone(riderPhone)) error('riderContact.phone', 'Enter a valid phone number with at least seven digits.');
    trip.riderContact = { name, phone: riderPhone };
  } else if (booker) {
    trip.riderContact = { name: booker.display_name, phone };
  }
  return trip;
}
