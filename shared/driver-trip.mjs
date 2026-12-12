const hyderabad = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});

export function isTripDate(value) {
  if (typeof value !== 'string' || value.length !== 10 || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}

export function isTripTime(value) {
  return typeof value === 'string' && value.length === 5 && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function tripPickupWindow(now = new Date()) {
  const [date, time] = hyderabad.format(now).split(' ');
  const next = new Date(`${date.slice(0, 7)}-01T00:00:00Z`);
  next.setUTCMonth(next.getUTCMonth() + 2, 0);
  const lastDate = `${next.toISOString().slice(0, 7)}-${String(Math.min(Number(date.slice(8)), next.getUTCDate())).padStart(2, '0')}`;
  return { date, lastDate, after: `${date}T${time}`, through: `${lastDate}T${time}` };
}

export const structuredTripFields = new Set([
  'pickup_location', 'pickup_address', 'pickup_apartment', 'pickup_landmark',
  'destination', 'service_date', 'start_time'
]);

export function legacyBookingFields(fields) {
  const requiresPickupLocation = fields.some(({ key, required }) => key === 'pickup_location' && required);
  return fields.filter(({ key }) =>
    key !== 'pickup_apartment' && (key !== 'pickup_address' || !requiresPickupLocation)
  );
}

export const BOOKING_PHONE_RE = /^[0-9+\-\s()]{7,20}$/;
export const BOOKING_PHONE_ERROR = 'Enter a valid phone number with at least seven digits.';

export function isBookingPhone(value) {
  return BOOKING_PHONE_RE.test(value) && value.replace(/\D/g, '').length >= 7;
}

export const RIDER_NAME_MAX_LENGTH = 120;
export const RIDER_NAME_ERROR = 'Enter a rider name of 1 to 120 characters.';
export const RIDER_CITY_MAX_LENGTH = 120;
export const RIDER_CITY_ERROR = 'Enter a rider city of 1 to 120 characters without line breaks or control characters.';

const UNPRINTABLE = /[\p{Cc}\u2028\u2029]/u;

export function normalizeRiderName(value) {
  if (typeof value !== 'string' || UNPRINTABLE.test(value)) return;
  const name = value.trim();
  if (name && name.length <= RIDER_NAME_MAX_LENGTH) return name;
}

export function normalizeRiderPhone(value) {
  const phone = typeof value === 'string' ? value.trim() : '';
  return isBookingPhone(phone) ? phone : undefined;
}

export function phoneDigits(value) {
  return typeof value === 'string' ? value.replace(/\D/g, '') : '';
}

export function normalizeRiderCity(value) {
  if (typeof value !== 'string' || UNPRINTABLE.test(value)) return;
  const city = value.trim();
  if (city && city.length <= RIDER_CITY_MAX_LENGTH) return city;
}
