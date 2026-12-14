import { localeBcp47, t } from './i18n.js';

export async function api(path, options = {}) {
  const { token, headers, ...rest } = options;
  const isFormData = typeof FormData !== 'undefined' && rest.body instanceof FormData;
  const response = await fetch(`/api${path}`, {
    ...rest,
    // The httpOnly session cookie rides along on every call (AUD-003);
    // the Bearer token stays as the in-memory fallback for this tab.
    credentials: 'include',
    headers: {
      ...(!isFormData ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers
    }
  });

  const text = await response.text();
  let data = null;

  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(t('api.errorUnreadable'));
    }
  }

  if (!response.ok) {
    const error = new Error(data?.error || t('profile.somethingWrong'));
    error.code = data?.code;
    error.details = data?.details || null;
    error.counts = data?.counts || null;
    error.status = response.status;
    error.driverBookingSettings = data?.driverBookingSettings;
    error.pickupCoverage = data?.pickupCoverage;
    error.pickupArea = data?.pickupArea;
    error.quote = data?.quote;
    error.ratePerKmPaise = data?.ratePerKmPaise;
    if (data?.paymentStatus) error.payment = data;
    if (data?.request) error.request = data.request;
    if (data?.job) error.job = data.job;
    throw error;
  }

  return data;
}

export function formatRate(amount) {
  return `₹${Number(amount).toLocaleString(localeBcp47())}`;
}

// AUD-061: date/time formatters follow the selected locale (oma.locale),
// falling back to en-IN formatting for en.
export function formatDateTime(value) {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleString(localeBcp47(), { timeZone: 'Asia/Kolkata' });
}

export function formatDate(value) {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleDateString(localeBcp47(), { timeZone: 'Asia/Kolkata' });
}

// 90 -> "1 hr 30 min", 60 -> "1 hr", 45 -> "45 min"
export function formatDuration(minutes) {
  const total = Number(minutes) || 0;
  const days = Math.floor(total / 1440);
  const hours = Math.floor((total % 1440) / 60);
  const rest = total % 60;
  const parts = [];
  if (days) parts.push(`${days} ${days === 1 ? t('duration.day') : t('duration.days')}`);
  if (hours) parts.push(`${hours} ${t('duration.hr')}`);
  if (rest || !parts.length) parts.push(`${rest} ${t('duration.min')}`);
  return parts.join(' ');
}

export function formatQuantity(quantity, unit) {
  return `${quantity} ${unit}${quantity === 1 ? '' : 's'}`;
}

export function bookingQuote({ bookingQuantity, rateUnit, rateAmount, durationMinutes }, rawQuantity) {
  const quantity = bookingQuantity ? Number(rawQuantity) : 1;
  if (bookingQuantity && (
    !Number.isInteger(quantity) || quantity < bookingQuantity.min || quantity > bookingQuantity.max
  )) return null;
  return {
    rateUnit,
    rateAmount,
    quantity,
    priceAmount: rateAmount * quantity,
    durationMinutes: bookingQuantity ? bookingQuantity.minutesPerUnit * quantity : durationMinutes
  };
}

// AUD-071: fixed payment-timing enum for the frozen service catalog.
// Legacy free-text values already stored (e.g. "Pay at booking") are
// preserved verbatim and shown as-is by paymentTimingLabel.
export const PAYMENT_TIMING_OPTIONS = [
  { value: 'before_trip', get label() { return t('paymentTiming.beforeTrip'); } },
  { value: 'after_trip', get label() { return t('paymentTiming.afterTrip'); } },
  { value: 'on_completion', get label() { return t('paymentTiming.onCompletion'); } }
];

export function paymentTimingLabel(value) {
  return PAYMENT_TIMING_OPTIONS.find((option) => option.value === value)?.label ?? value;
}

export const FIELD_TYPES = [
  { id: 'text', get label() { return t('fieldType.text'); } },
  { id: 'textarea', get label() { return t('fieldType.textarea'); } },
  { id: 'number', get label() { return t('fieldType.number'); } },
  { id: 'phone', get label() { return t('fieldType.phone'); } },
  { id: 'email', get label() { return t('fieldType.email'); } },
  { id: 'date', get label() { return t('fieldType.date'); } },
  { id: 'time', get label() { return t('fieldType.time'); } },
  { id: 'select', get label() { return t('fieldType.select'); } },
  { id: 'location', get label() { return t('fieldType.location'); } }
];
