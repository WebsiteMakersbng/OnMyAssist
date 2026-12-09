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

  const mobile = normalizeLoginMobile(body.mobile);
  if (!mobile) details.mobile = 'Enter a mobile number with at least seven digits.';

  const typedEmail = typeof body.email === 'string' ? body.email.trim() : '';
  const email = typedEmail ? normalizeLoginEmail(typedEmail) : '';
  if (typedEmail && !email) details.email = 'Enter a valid email address or leave it blank.';

  const password = typeof body.password === 'string' ? body.password : '';
  if (password.length < PASSWORD_MIN_LENGTH || password.length > PASSWORD_MAX_LENGTH) {
    details.password = `Use a password of ${PASSWORD_MIN_LENGTH} to ${PASSWORD_MAX_LENGTH} characters.`;
  }

  return { details, values: { name, mobile, email: email || null, password } };
}
