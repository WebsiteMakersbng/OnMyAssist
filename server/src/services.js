import { publicCheckoutTerms, razorpayConfig, sandboxCheckoutEnabled } from './checkout-terms.js';
import { config } from './config.js';
// Shared rules for admin-defined services and the request forms customers fill in.

import { DRIVER_ASSIST_SLUG, driverBookingMode, driverBookingSettingsFromRow, serializeTripArea, serializeVehicleOptions } from './driver-booking.js';
import { BOOKING_PHONE_RE, isBookingPhone, tripPickupWindow } from '../../shared/driver-trip.mjs';

export { isBookingPhone };

export const FIELD_TYPES = [
  'text',
  'textarea',
  'number',
  'phone',
  'email',
  'date',
  'time',
  'select',
  'location'
];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = BOOKING_PHONE_RE;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;
const MINUTES_PER_UNIT = new Map([['hour', 60], ['day', 1440]]);

function parseJson(value, fallback) {
  if (value == null) return fallback;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

export function slugify(text) {
  return (
    String(text)
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 56) || 'service'
  );
}

function maximumBookingQuantity(minutesPerUnit, rateAmount) {
  // Both the duration and total must fit the unsigned columns in service_requests.
  return Math.min(Math.floor(65535 / minutesPerUnit), Math.floor(4294967295 / rateAmount));
}

export function serviceFromRow(row, { admin = false } = {}) {
  const minutesPerUnit = MINUTES_PER_UNIT.get(row.rate_unit);
  const mode = row.slug === DRIVER_ASSIST_SLUG ? driverBookingMode(row) : null;
  const checkout = mode === 'structured' && sandboxCheckoutEnabled();
  const service = {
    id: row.id,
    slug: row.slug,
    name: row.name,
    category: row.category,
    tagline: row.tagline,
    description: row.description,
    rateAmount: row.rate_amount,
    rateUnit: row.rate_unit,
    durationMinutes: row.duration_minutes,
    bookingQuantity: minutesPerUnit ? {
      minutesPerUnit,
      min: Math.max(1, Math.ceil(row.duration_minutes / minutesPerUnit)),
      max: checkout ? 24 : maximumBookingQuantity(minutesPerUnit, row.rate_amount)
    } : null,
    paymentTiming: row.payment_timing,
    imageUrl: row.image_url,
    includes: parseJson(row.includes, []),
    formFields: parseJson(row.form_fields, []).filter(({ key }) => row.slug !== DRIVER_ASSIST_SLUG || key !== 'transmission'),
    sortOrder: row.sort_order,
    isActive: Boolean(row.is_active),
    ...(row.slug === DRIVER_ASSIST_SLUG && {
      ...(admin && {
        driverBookingSettings: driverBookingSettingsFromRow(row, true),
        driverServiceRevision: row.driver_service_revision,
        // Booking/payment mode for the admin overview (AUD-020):
        // structured vs legacy form, plus the checkout key mode the
        // server would hand out ('live' only behind the owner flag).
        driverBookingMode: mode,
        checkoutMode: sandboxCheckoutEnabled() ? (razorpayConfig()?.mode ?? null) : null
      }),
      ...(!admin && mode && { driverBookingMode: mode }),
      ...(!admin && mode && mode !== 'unavailable' && { driverVehicleOptions: serializeVehicleOptions(row) }),
      ...(!admin && mode === 'legacy' && { driverTripArea: serializeTripArea(row) }),
      ...(!admin && mode === 'structured' && {
        driverBookingSettings: driverBookingSettingsFromRow(row),
        pickupCoverageReviewEnabled: config.pickupCoverageReviewEnabled === true,
        pickupPinCodeCoverageEnabled: config.pinCodeCoverageEnabled === true
      })
    })
  };
  return checkout && !admin ? { ...service, ...publicCheckoutTerms(service) } : service;
}

function cleanFields(raw, errors) {
  if (!Array.isArray(raw)) {
    errors.formFields = 'Fields must be a list';
    return [];
  }
  if (raw.length > 30) {
    errors.formFields = 'Keep it to 30 fields or fewer';
    return [];
  }

  const keys = new Set();
  const fields = [];

  raw.forEach((entry, index) => {
    const label = String(entry?.label || '').trim();
    const type = String(entry?.type || '').trim();
    const where = `Field ${index + 1}`;

    if (!label) {
      errors.formFields = `${where} needs a label`;
      return;
    }
    if (label.length > 120) {
      errors.formFields = `${where} label is too long`;
      return;
    }
    if (!FIELD_TYPES.includes(type)) {
      errors.formFields = `${where} has an unknown type`;
      return;
    }

    let key = slugify(entry?.key || label).replace(/-/g, '_');
    let suffix = 2;
    while (keys.has(key)) key = `${key}_${suffix++}`;
    keys.add(key);

    const field = { key, label, type, required: Boolean(entry?.required) };

    if (type === 'select') {
      const options = (Array.isArray(entry?.options) ? entry.options : [])
        .map((option) => String(option).trim())
        .filter(Boolean)
        .slice(0, 30);
      if (options.length === 0) {
        errors.formFields = `${where} (${label}) needs at least one option`;
        return;
      }
      field.options = [...new Set(options)];
    }

    fields.push(field);
  });

  return fields;
}

// AUD-071: payment timing is a fixed enum in the admin UI
// (before_trip | after_trip | on_completion). Validation stays
// permissive about legacy stored free text (e.g. "Pay at booking") so
// re-saving an untouched legacy value never corrupts existing data.
export const PAYMENT_TIMINGS = ['before_trip', 'after_trip', 'on_completion'];

// Validates the admin's service form. Returns { errors, values } in DB column terms.
export function validateService(body) {
  const errors = {};
  const name = String(body.name || '').trim();
  const category = String(body.category || '').trim() || 'General';
  const tagline = String(body.tagline || '').trim();
  const description = String(body.description || '').trim();
  const paymentTiming = String(body.paymentTiming || '').trim() || 'Pay at booking';
  const imageUrl = String(body.imageUrl || '').trim() || '/images/service-homehelp.jpg';
  const rateAmount = body.rateAmount === '' || body.rateAmount == null ? NaN : Number(body.rateAmount);
  const rateUnit = body.rateUnit ?? null;
  const durationMinutes = Number(body.durationMinutes);
  const includes = (Array.isArray(body.includes) ? body.includes : [])
    .map((item) => String(item).trim())
    .filter(Boolean)
    .slice(0, 12);

  if (name.length < 2) errors.name = 'Give the service a name';
  if (name.length > 120) errors.name = 'That name is too long';
  if (category.length > 64) errors.category = 'That category is too long';
  if (tagline.length > 255) errors.tagline = 'Keep the summary under 255 characters';
  if (description.length < 10) errors.description = 'Describe the service in at least 10 characters';
  if (description.length > 4000) errors.description = 'Keep the description under 4000 characters';
  if (paymentTiming.length > 64) errors.paymentTiming = 'That is too long';
  if (!imageUrl.startsWith('/images/') || imageUrl.length > 255) errors.imageUrl = 'Pick an image';
  if (!Number.isInteger(rateAmount) || rateAmount < 0 || rateAmount > 10_000_000) {
    errors.rateAmount = 'Enter a whole rupee amount';
  }
  if (rateUnit !== null && rateUnit !== 'session' && !MINUTES_PER_UNIT.has(rateUnit)) {
    errors.rateUnit = 'Choose a rate per hour or per day';
  }
  const minutesPerUnit = MINUTES_PER_UNIT.get(rateUnit);
  if (minutesPerUnit) {
    const max = maximumBookingQuantity(minutesPerUnit, rateAmount);
    if (!Number.isInteger(durationMinutes / minutesPerUnit) || durationMinutes < minutesPerUnit || durationMinutes > max * minutesPerUnit) {
      errors.durationMinutes = `Enter a valid minimum number of ${rateUnit}s`;
    }
  } else if (!Number.isInteger(durationMinutes) || durationMinutes < 5 || durationMinutes > 24 * 60) {
    errors.durationMinutes = 'Duration must be between 5 minutes and 24 hours';
  }

  const formFields = cleanFields(body.formFields ?? [], errors);

  return {
    errors,
    values: {
      name,
      category,
      tagline: tagline || description.slice(0, 120),
      description,
      payment_timing: paymentTiming,
      image_url: imageUrl,
      rate_amount: rateAmount,
      rate_unit: rateUnit,
      duration_minutes: durationMinutes,
      includes: JSON.stringify(includes),
      form_fields: JSON.stringify(formFields),
      is_active: body.isActive === false ? 0 : 1
    }
  };
}

export function quoteBooking(service, rawQuantity) {
  const { bookingQuantity, rateUnit, rateAmount } = service;
  const raw = rawQuantity ?? bookingQuantity?.min;
  const quantity = bookingQuantity && (typeof raw === 'number' || typeof raw === 'string') ? Number(raw) : 1;
  if (bookingQuantity && (
    (typeof raw !== 'number' && typeof raw !== 'string') ||
    !Number.isInteger(quantity) || quantity < bookingQuantity.min || quantity > bookingQuantity.max
  )) {
    return { error: `Enter a whole number of ${rateUnit}s from ${bookingQuantity.min} to ${bookingQuantity.max}` };
  }
  return {
    quote: {
      rateUnit,
      rateAmount,
      quantity,
      priceAmount: rateAmount * quantity,
      durationMinutes: bookingQuantity ? bookingQuantity.minutesPerUnit * quantity : service.durationMinutes
    }
  };
}

function checkAnswer(field, raw) {
  if (field.type === 'location') {
    const lat = Number(raw?.lat);
    const lng = Number(raw?.lng);
    const empty = raw == null || raw === '' || (raw?.lat === '' && raw?.lng === '');
    if (empty) return { empty: true };
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      return { error: 'Share your location or enter valid coordinates' };
    }
    const accuracy = Number(raw?.accuracy);
    const value = { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
    if (Number.isFinite(accuracy) && accuracy >= 0) value.accuracy = Math.round(accuracy);
    return { value };
  }

  const text = String(raw ?? '').trim();
  if (!text) return { empty: true };

  const limit = field.type === 'textarea' ? 2000 : 255;
  if (text.length > limit) return { error: `Keep it under ${limit} characters` };

  switch (field.type) {
    case 'number':
      if (!Number.isFinite(Number(text))) return { error: 'Enter a number' };
      return { value: Number(text) };
    case 'phone':
      if (!PHONE_RE.test(text)) return { error: 'Enter a valid phone number' };
      break;
    case 'email':
      if (!EMAIL_RE.test(text)) return { error: 'Enter a valid email address' };
      break;
    case 'date':
      if (!DATE_RE.test(text) || Number.isNaN(Date.parse(text))) return { error: 'Pick a date' };
      break;
    case 'time':
      if (!TIME_RE.test(text)) return { error: 'Pick a time' };
      break;
    case 'select':
      if (!field.options?.includes(text)) return { error: 'Choose one of the options' };
      break;
    default:
      break;
  }
  return { value: text };
}

// Checks a customer's answers against the service's field list.
export function validateAnswers(fields, answers, now = new Date()) {
  const errors = {};
  const values = [];
  const source = answers && typeof answers === 'object' ? answers : {};

  for (const field of fields) {
    const result = checkAnswer(field, source[field.key]);
    if (result.error) {
      errors[field.key] = result.error;
    } else if (result.empty) {
      if (field.required) errors[field.key] = `${field.label} is required`;
    } else {
      values.push({ key: field.key, label: field.label, type: field.type, value: result.value });
    }
  }

  // Legacy Driver Assist pickup answers store the date and time apart
  // (service_date + start_time). Mirror the structured pickup window's
  // lower bound in Hyderabad time: a combined pickup must be after the
  // current minute, and a date alone must not be before today.
  const pickupDate = values.find(({ key }) => key === 'service_date')?.value;
  const pickupTime = values.find(({ key }) => key === 'start_time')?.value;
  if (typeof pickupDate === 'string') {
    const window = tripPickupWindow(now);
    if (pickupDate < window.date) {
      errors.service_date = 'Choose a future pickup date.';
    } else if (typeof pickupTime === 'string' && `${pickupDate}T${pickupTime}` <= window.after) {
      errors.start_time = 'Choose a future pickup time.';
    }
  }

  return { errors, values };
}
