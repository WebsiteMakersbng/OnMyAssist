import { isBookingPhone } from './driver-trip.mjs';

export const ACCOUNT_NAME_MAX_LENGTH = 120;
export const ACCOUNT_EMAIL_MAX_LENGTH = 190;
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 64;

const UNPRINTABLE = /[\p{Cc}\u2028\u2029]/u;
const LOGIN_EMAIL_RE = /^[^@\s]+@[^@\s.]+(?:\.[^@\s.]+)+$/;

export function normalizeLoginEmail(value) {
  if (typeof value !== 'string' || UNPRINTABLE.test(value)) return '';
  const email = value.trim().toLowerCase();
  return email.length <= ACCOUNT_EMAIL_MAX_LENGTH && LOGIN_EMAIL_RE.test(email) ? email : '';
}

export function normalizeLoginMobile(value) {
  if (typeof value !== 'string') return '';
  const mobile = value.trim();
  return isBookingPhone(mobile) ? mobile : '';
}

// Customer account mobiles must be 10-digit Indian mobiles (leading digit
// 6-9), with an optional +91, 91, or 0 prefix and spaces or dashes (AUD-031).
// Sign-in lookup keeps the looser booking-phone rule above so legacy profile
// numbers still resolve; only new account values are held to this rule.
const INDIAN_MOBILE_RE = /^(?:\+91|91|0)?[\s-]?([6-9]\d{4})[\s-]?\d{5}$/;

export const INDIAN_MOBILE_ERROR = 'Enter a valid 10-digit Indian mobile number.';

export function indianMobileDigits(value) {
  if (typeof value !== 'string') return '';
  const match = INDIAN_MOBILE_RE.exec(value.trim());
  if (!match) return '';
  const core = match[0].replace(/\D/g, '').replace(/^(?:91|0)(?=\d{10}$)/, '');
  return core.length === 10 && core === `${match[1]}${core.slice(5)}` ? core : '';
}

export function isIndianMobile(value) {
  return indianMobileDigits(value) !== '';
}

// Trimmed original when valid, so stored formatting matches what was typed.
export function normalizeCustomerMobile(value) {
  if (typeof value !== 'string') return '';
  const mobile = value.trim();
  return isIndianMobile(mobile) ? mobile : '';
}

export function normalizeCustomerName(value) {
  if (typeof value !== 'string' || UNPRINTABLE.test(value)) return '';
  const name = value.trim();
  return name.length <= ACCOUNT_NAME_MAX_LENGTH ? name : '';
}

// Field rules for the popup create form, shared so the client and server never drift.
export function customerCreateErrors(input) {
  const body = input || {};
  const details = {};

  const name = normalizeCustomerName(body.name);
  if (!name) details.name = `Enter your full name of 1 to ${ACCOUNT_NAME_MAX_LENGTH} characters.`;

  const mobile = normalizeCustomerMobile(body.mobile);
  if (!mobile) details.mobile = INDIAN_MOBILE_ERROR;

  const typedEmail = typeof body.email === 'string' ? body.email.trim() : '';
  const email = typedEmail ? normalizeLoginEmail(typedEmail) : '';
  if (typedEmail && !email) details.email = 'Enter a valid email address or leave it blank.';

  const password = typeof body.password === 'string' ? body.password : '';
  if (password.length < PASSWORD_MIN_LENGTH || password.length > PASSWORD_MAX_LENGTH) {
    details.password = `Use a password of ${PASSWORD_MIN_LENGTH} to ${PASSWORD_MAX_LENGTH} characters.`;
  }

  return { details, values: { name, mobile, email: email || null, password } };
}
