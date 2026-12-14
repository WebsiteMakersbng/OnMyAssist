import { randomBytes, randomInt } from 'node:crypto';
import { Router } from 'express';
import {
  SESSION_COOKIE_NAME, SESSION_TTL_MS, bumpSessionVersion, createSession, destroySession,
  hashPassword, hashToken, hasUsersColumn, purgeUserSessions, randomToken, sqlDateTime, verifyPassword
} from '../auth.js';
import { config } from '../config.js';
import {
  INDIAN_MOBILE_ERROR, customerCreateErrors, indianMobileDigits, isIndianMobile,
  normalizeCustomerName, normalizeLoginEmail, normalizeLoginMobile,
  PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH
} from '../../../shared/account.mjs';
import { phoneDigits } from '../../../shared/driver-trip.mjs';
import { pool, query } from '../db.js';
import { limitFailedPerMinute, limitPerMinute } from '../rate-limit.js';
import {
  NOTIFICATION_CHANNELS, NOTIFICATION_TYPES, enqueueNotification, parseNotifyPrefs, storedNotifyPrefs
} from '../notifications.js';
import { DUMMY_PASSWORD_HASH, isCommonPassword } from '../password-policy.js';
import { tokenFrom, userForToken } from '../middleware.js';
import { inTransaction } from '../requests.js';

export const authRouter = Router();

const ROLES = ['customer', 'employee', 'admin'];
const IDENTIFIER_TYPES = ['username', 'mobile', 'email'];
const IDENTIFIER_MAX_LENGTH = 190;
const USERNAME_ATTEMPTS = 5;
const MOBILE_USERNAME = '^[0-9+\\-\\s()]{7,20}$';
const RESET_TTL_MS = 30 * 60 * 1000;
const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;
// Seeded demo accounts sign in straight to their dashboard (owner demo decision).
const DEMO_LOGIN_USERNAMES = new Set(['customer', 'priya', 'arjun', 'admin', 'employee', 'ravi', 'sana', 'vikram', 'kavya']);

function publicUser(row) {
  return {
    id: row.id,
    username: row.username,
    role: row.role,
    displayName: row.display_name,
    phone: row.phone ?? null,
    email: row.email ?? row.login_email ?? null,
    mustChangePassword: Boolean(row.must_change_password) && !DEMO_LOGIN_USERNAMES.has(row.username),
    phoneVerified: Boolean(row.phone_verified),
    notifyPrefs: parseNotifyPrefs(row.notify_prefs),
    // Batch 8 driver onboarding (AUD-010); absent on unmigrated databases.
    licenceNumber: row.licence_number ?? null,
    verificationStatus: row.verification_status ?? 'pending',
    verifiedAt: row.verified_at ?? null,
    // AUD-038: admins only; null on unmigrated databases means super.
    adminRole: row.role === 'admin' ? (row.admin_role ?? row.adminRole ?? 'super') : null
  };
}

function generatedUsername() {
  return `customer_${randomBytes(16).toString('hex')}`;
}

function invalidSignIn(res) {
  return res.status(401).json({ error: 'Invalid username or password.' });
}

// Browsers authenticate with this httpOnly cookie; the JSON token stays for
// API clients and the existing Bearer callers (AUD-003).
function setSessionCookie(res, token) {
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.env === 'production',
    path: '/',
    maxAge: SESSION_TTL_MS
  });
}

function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.env === 'production',
    path: '/'
  });
}

const TOO_MANY_ATTEMPTS = 'Too many attempts. Try again in a moment.';
const loginKeyOf = (req) => `${req.ip}|${String(req.body?.identifier ?? req.body?.username ?? '').trim().toLowerCase()}`;
const loginAttempts = limitPerMinute(20, loginKeyOf, TOO_MANY_ATTEMPTS);
const loginFailedKey = limitFailedPerMinute(10, loginKeyOf, TOO_MANY_ATTEMPTS);
const loginFailedIp = limitFailedPerMinute(30, (req) => req.ip, TOO_MANY_ATTEMPTS);
const registerKeyOf = (req) => `${req.ip}|${String(req.body?.mobile ?? req.body?.email ?? '').trim().toLowerCase()}`;
const registerAttemptsIp = limitPerMinute(30, (req) => req.ip, TOO_MANY_ATTEMPTS);
const registerAttemptsKey = limitPerMinute(10, registerKeyOf, TOO_MANY_ATTEMPTS);
const forgotKeyOf = (req) => `${req.ip}|${String(req.body?.identifier ?? '').trim().toLowerCase()}`;
const forgotAttempts = limitPerMinute(10, forgotKeyOf, TOO_MANY_ATTEMPTS);
const resetAttempts = limitPerMinute(10, (req) => req.ip, TOO_MANY_ATTEMPTS);
const accountAttempts = limitPerMinute(20, (req) => req.ip, TOO_MANY_ATTEMPTS);
const otpKeyOf = (req) => `${req.ip}|${String(req.body?.mobile ?? '').trim().toLowerCase()}`;
const otpRequestAttempts = limitPerMinute(5, otpKeyOf, TOO_MANY_ATTEMPTS);
const otpVerifyAttempts = limitPerMinute(10, otpKeyOf, TOO_MANY_ATTEMPTS);

// One generic answer for a created account and for an identifier that is
// already taken (AUD-032): status, shape, and message never confirm that an
// account exists. No session is issued here; sign-in mints it as usual.
const REGISTER_ACCEPTED_MESSAGE = 'If that mobile number and email are available, an account has been created. Sign in with your mobile number or email to continue.';

function registerAccepted(res) {
  return res.status(201).json({ message: REGISTER_ACCEPTED_MESSAGE });
}

// A mobile or email is reserved when it already signs in an account or is a legacy username.
async function reservedLoginField(values) {
  if (values.mobile) {
    const digits = phoneDigits(values.mobile);
    const rows = await query(
      'SELECT username, login_mobile FROM users WHERE login_mobile = ? OR username REGEXP ?',
      [digits, MOBILE_USERNAME]
    );
    if (rows.some((row) => row.login_mobile === digits || phoneDigits(row.username) === digits)) return 'mobile';
  }
  if (values.email) {
    const hasEmail = await hasUsersColumn('email').catch(() => false);
    const rows = await query(
      hasEmail
        ? 'SELECT id FROM users WHERE login_email = ? OR email = ? OR username = ?'
        : 'SELECT id FROM users WHERE login_email = ? OR username = ?',
      hasEmail ? [values.email, values.email, values.email] : [values.email, values.email]
    );
    if (rows.length) return 'email';
  }
  return null;
}

function duplicateField(error) {
  if (!error || error.code !== 'ER_DUP_ENTRY') return null;
  if (error.message.includes('uniq_users_login_mobile')) return 'mobile';
  if (error.message.includes('uniq_users_login_email')) return 'email';
  if (error.message.includes('uniq_users_email')) return 'email';
  return null;
}

async function findLoginRecord({ role, identifier, identifierType, username }) {
  if (identifier) {
    if (role === 'employee') {
      if (identifierType === 'email') {
        const email = normalizeLoginEmail(identifier);
        if (!email) return null;
        const rows = await query("SELECT * FROM users WHERE role = 'employee' AND login_email = ?", [email]);
        return rows[0];
      }
      if (identifierType === 'mobile') {
        const mobile = indianMobileDigits(identifier) || (normalizeLoginMobile(identifier) ? phoneDigits(identifier) : '');
        if (!mobile) return null;
        const rows = await query("SELECT * FROM users WHERE role = 'employee' AND login_mobile = ?", [mobile]);
        return rows[0];
      }
      if (identifierType === 'username') {
        const rows = await query('SELECT * FROM users WHERE username = ?', [identifier]);
        return rows[0];
      }
      // Untyped Driver sign-in resolves login contacts only (spec 0015):
      // never a staff username or display name, so a matching username on
      // another account cannot shadow the contact.
      const email = normalizeLoginEmail(identifier);
      if (email) {
        const rows = await query("SELECT * FROM users WHERE role = 'employee' AND login_email = ?", [email]);
        return rows[0];
      }
      const mobile = indianMobileDigits(identifier);
      if (mobile) {
        const rows = await query("SELECT * FROM users WHERE role = 'employee' AND login_mobile = ?", [mobile]);
        return rows[0];
      }
      return null;
    }
    // A username still wins, exactly as before, with no fallback to a login key.
    const rows = await query('SELECT * FROM users WHERE username = ?', [identifier]);
    if (rows[0]) return rows[0];
    if (role !== 'customer') return null;
    const email = normalizeLoginEmail(identifier);
    const mobile = email ? '' : normalizeLoginMobile(identifier);
    if (email) {
      const customer = await query("SELECT * FROM users WHERE role = 'customer' AND login_email = ?", [email]);
      return customer[0];
    }
    if (mobile) {
      const customer = await query("SELECT * FROM users WHERE role = 'customer' AND login_mobile = ?", [phoneDigits(mobile)]);
      return customer[0];
    }
    return null;
  }
  const rows = await query('SELECT * FROM users WHERE username = ?', [username]);
  return rows[0];
}

function newPasswordError(password) {
  if (typeof password !== 'string' || password.length < PASSWORD_MIN_LENGTH || password.length > PASSWORD_MAX_LENGTH) {
    return `Use a password of ${PASSWORD_MIN_LENGTH} to ${PASSWORD_MAX_LENGTH} characters.`;
  }
  if (isCommonPassword(password)) return 'That password is too common. Choose a less common password.';
  return null;
}

// Delivery hooks (AUD-007/AUD-031). Batch 3 delivers through the
// notification outbox (AUD-004): these functions enqueue password_reset /
// phone_otp rows and the drain worker sends them via the configured
// provider (webhook, SMTP, or console outside production). Tests may still
// inject a capturing hook, which takes over delivery entirely. Secrets are
// never returned in API responses; outside production with no provider
// configured the secret is also logged locally so dev flows can complete.
let passwordResetHook = null;
export function setPasswordResetDeliveryHook(hook) {
  passwordResetHook = hook;
}

export async function deliverPasswordReset(user, token, { channel = 'email', destination } = {}) {
  const targetChannel = channel === 'sms' ? 'sms' : 'email';
  const targetDest = destination
    || (targetChannel === 'sms' ? (user.login_mobile || user.phone || undefined) : (user.email || user.login_email || undefined));
  if (passwordResetHook) return passwordResetHook(user, token, { channel: targetChannel, destination: targetDest });
  try {
    await enqueueNotification({
      userId: user.id, type: 'password_reset', channel: targetChannel,
      destination: targetDest,
      data: { token, username: user.username }
    });
  } catch {
    // enqueueNotification never throws; this guard keeps the hook total.
  }
  const hasProvider = process.env.NOTIFY_WEBHOOK_URL || (targetChannel === 'sms'
    ? process.env.PHONE_OTP_WEBHOOK_URL || process.env.PASSWORD_RESET_WEBHOOK_URL
    : process.env.PASSWORD_RESET_WEBHOOK_URL || process.env.SMTP_HOST);
  if (!hasProvider) {
    if (config.env !== 'production') {
      console.log(`[password-reset] user=${user.username} channel=${targetChannel} token=${token} (dev delivery; configure NOTIFY_WEBHOOK_URL or SMTP_HOST)`);
    } else {
      console.error('Password reset requested but no delivery provider is configured.');
    }
  }
}

let phoneOtpHook = null;
export function setPhoneOtpDeliveryHook(hook) {
  phoneOtpHook = hook;
}

export async function deliverPhoneOtp(mobileDigits, code) {
  if (phoneOtpHook) return phoneOtpHook(mobileDigits, code);
  try {
    await enqueueNotification({
      userId: null, type: 'phone_otp', channel: 'sms', destination: mobileDigits,
      data: { code, mobile: mobileDigits }
    });
  } catch {
    // enqueueNotification never throws; this guard keeps the hook total.
  }
  if (!process.env.NOTIFY_WEBHOOK_URL && !process.env.PHONE_OTP_WEBHOOK_URL) {
    if (config.env !== 'production') {
      console.log(`[phone-otp] mobile=${mobileDigits} code=${code} (dev delivery; configure NOTIFY_WEBHOOK_URL or PHONE_OTP_WEBHOOK_URL)`);
    } else {
      console.error('Phone OTP requested but no delivery provider is configured.');
    }
  }
}

const FORGOT_MESSAGE = 'If an account exists for that identifier, a password reset code has been sent.';
const RESET_INVALID = 'That reset code is invalid or has expired.';

async function findResetAccount(identifier) {
  const byUsername = await query('SELECT * FROM users WHERE username = ?', [identifier]);
  if (byUsername[0]) return byUsername[0];
  const email = normalizeLoginEmail(identifier);
  if (email) {
    const hasEmail = await hasUsersColumn('email').catch(() => false);
    const rows = await query(
      hasEmail
        ? 'SELECT * FROM users WHERE login_email = ? OR email = ? LIMIT 1'
        : 'SELECT * FROM users WHERE login_email = ? LIMIT 1',
      hasEmail ? [email, email] : [email]
    );
    if (rows[0]) return rows[0];
  }
  if (normalizeLoginMobile(identifier)) {
    const rows = await query('SELECT * FROM users WHERE login_mobile = ? LIMIT 1', [phoneDigits(identifier)]);
    if (rows[0]) return rows[0];
  }
  return null;
}

async function findEmployeeResetTarget(identifier, identifierType) {
  if (identifierType === 'mobile') {
    const mobile = indianMobileDigits(identifier);
    if (!mobile) return null;
    const rows = await query("SELECT * FROM users WHERE role = 'employee' AND login_mobile = ? LIMIT 1", [mobile]);
    if (!rows[0] || !rows[0].login_mobile) return null;
    return { user: rows[0], channel: 'sms', destination: rows[0].login_mobile };
  }
  if (identifierType === 'email') {
    const email = normalizeLoginEmail(identifier);
    if (!email) return null;
    const rows = await query("SELECT * FROM users WHERE role = 'employee' AND login_email = ? LIMIT 1", [email]);
    if (!rows[0] || !rows[0].login_email) return null;
    return { user: rows[0], channel: 'email', destination: rows[0].login_email };
  }
  const rows = await query("SELECT * FROM users WHERE role = 'employee' AND username = ? LIMIT 1", [identifier]);
  if (!rows[0]) return null;
  return { user: rows[0], channel: 'email', destination: rows[0].email || rows[0].login_email || undefined };
}

authRouter.post('/login', loginAttempts, loginFailedKey, loginFailedIp, async (req, res, next) => {
  const body = req.body || {};
  const role = String(body.role || '').trim();
  const identifier = body.identifier == null ? '' : String(body.identifier).trim();
  const identifierType = body.identifierType == null ? undefined : String(body.identifierType).trim();
  const username = body.username == null ? '' : String(body.username).trim();
  const password = String(body.password || '');

  const errors = {};
  if (!ROLES.includes(role)) errors.role = 'Choose a role';
  if (body.identifier !== undefined && body.username !== undefined) errors.identifier = 'Send one sign in value';
  if (body.identifier !== undefined) {
    if (!identifier) errors.identifier = role === 'employee' && identifierType === 'username'
      ? 'Enter your username'
      : role === 'employee' && identifierType === undefined
        ? 'Enter your email or mobile number'
        : 'Enter your mobile, email, or username';
    else if (identifier.length > IDENTIFIER_MAX_LENGTH) errors.identifier = 'That sign in value is too long';
    else if (role !== 'customer' && role !== 'employee') errors.identifier = 'Sign in with your username';
    else if (role === 'employee' && identifierType !== undefined && !IDENTIFIER_TYPES.includes(identifierType)) {
      errors.identifierType = 'Choose username, mobile, or email';
    }
  } else if (!username) errors.username = 'Enter your username';
  else if (username.length > 64) errors.username = 'That username is too long';
  if (!password) errors.password = 'Enter your password';
  else if (password.length > PASSWORD_MAX_LENGTH) errors.password = 'That password is too long';

  if (Object.keys(errors).length > 0) {
    return res.status(400).json({ error: 'Validation failed', details: errors });
  }

  try {
    const record = await findLoginRecord({ role, identifier, identifierType, username });

    if (!record) {
      // Constant work on a miss, so timing cannot reveal unknown identifiers.
      await verifyPassword(password, DUMMY_PASSWORD_HASH);
      return invalidSignIn(res);
    }
    if (!(await verifyPassword(password, record.password_hash))) {
      return invalidSignIn(res);
    }

    // Role guard before account status (spec 0015 AC-3): credentials from
    // another role always get the generic 401, never the 403 office message.
    if (record.role !== role) {
      return invalidSignIn(res);
    }

    if (!record.is_active) {
      return res.status(403).json({ error: 'This account is switched off. Contact the office.' });
    }

    const token = await createSession(record.id, record.session_version ?? 1);
    setSessionCookie(res, token);
    return res.json({ token, user: publicUser(record) });
  } catch (error) {
    return next(error);
  }
});

authRouter.post('/register', registerAttemptsIp, registerAttemptsKey, async (req, res, next) => {
  try {
    const body = req.body || {};
    const { details, values } = customerCreateErrors(body);
    if (!details.password && isCommonPassword(values.password)) {
      details.password = 'That password is too common. Choose a less common password.';
    }

    // Mobile verification is not required to register (scope 13): signup
    // accepts a valid mobile with no token, even when OTP_ENABLED=true. A
    // presented token is still single-use and bound to this mobile, and is
    // consumed below to mark the account phone_verified (AUD-031).
    let verifiedOtpId = null;
    if (typeof body.verifiedMobileToken === 'string' && body.verifiedMobileToken) {
      const rows = await query(
        `SELECT id FROM phone_otps WHERE mobile = ? AND verified_token_hash = ?
         AND verified_expires_at > ? LIMIT 1`,
        [indianMobileDigits(values.mobile), hashToken(body.verifiedMobileToken), sqlDateTime()]
      ).catch(() => []);
      if (rows[0]) verifiedOtpId = rows[0].id;
    }
    if (Object.keys(details).length) return res.status(400).json({ error: 'Validation failed', details });

    // Hash before the duplicate check so a taken identifier pays the same
    // scrypt cost as a created account (AUD-032 timing parity).
    const passwordHash = await hashPassword(values.password);

    const reserved = await reservedLoginField(
      { mobile: values.mobile, email: values.email }
    );
    if (reserved) return registerAccepted(res);

    const [hasEmailColumn, hasPhoneVerifiedColumn] = await Promise.all([
      hasUsersColumn('email').catch(() => false),
      hasUsersColumn('phone_verified').catch(() => false)
    ]);
    const extraColumns = [
      ...(hasEmailColumn ? ['email'] : []),
      ...(hasPhoneVerifiedColumn && verifiedOtpId ? ['phone_verified'] : [])
    ];
    const extraValues = [
      ...(hasEmailColumn ? [values.email] : []),
      ...(hasPhoneVerifiedColumn && verifiedOtpId ? [1] : [])
    ];
    for (let attempt = 0; attempt < USERNAME_ATTEMPTS; attempt += 1) {
      try {
        await pool.execute(
          `INSERT INTO users (username, password_hash, role, display_name, phone, login_mobile, login_email${extraColumns.length ? `, ${extraColumns.join(', ')}` : ''})
           VALUES (?, ?, 'customer', ?, ?, ?, ?${extraValues.length ? `, ${extraValues.map(() => '?').join(', ')}` : ''})`,
          [generatedUsername(), passwordHash, values.name, values.mobile, phoneDigits(values.mobile), values.email, ...extraValues]
        );
        if (verifiedOtpId) {
          await query('UPDATE phone_otps SET verified_token_hash = NULL WHERE id = ?', [verifiedOtpId]).catch(() => {});
        }
        return registerAccepted(res);
      } catch (error) {
        const field = duplicateField(error);
        if (field) return registerAccepted(res);
        if (error.code !== 'ER_DUP_ENTRY') throw error;
      }
    }
    return res.status(500).json({ error: 'Server error' });
  } catch (error) {
    return next(error);
  }
});

authRouter.get('/me', async (req, res, next) => {
  try {
    const record = await userForToken(tokenFrom(req));
    if (!record) return res.status(401).json({ error: 'Sign in again.' });
    return res.json({ user: publicUser(record) });
  } catch (error) {
    return next(error);
  }
});

authRouter.patch('/me', accountAttempts, async (req, res, next) => {
  try {
    const user = await userForToken(tokenFrom(req));
    if (!user) return res.status(401).json({ error: 'Sign in again.' });
    const body = req.body || {};
    const has = (key) => Object.hasOwn(body, key);
    const details = {};
    const sets = [];
    const params = [];

    const [hasEmailColumn, hasPhoneVerifiedColumn] = await Promise.all([
      hasUsersColumn('email').catch(() => false),
      hasUsersColumn('phone_verified').catch(() => false)
    ]);

    let nextPhoneDigits = null;
    if (has('displayName')) {
      const name = normalizeCustomerName(body.displayName);
      if (!name) details.displayName = 'Enter your full name of 1 to 120 characters.';
      else { sets.push('display_name = ?'); params.push(name); }
    }

    if (has('phone')) {
      if (typeof body.phone !== 'string') {
        details.phone = INDIAN_MOBILE_ERROR;
      } else if (!body.phone.trim()) {
        sets.push('phone = NULL');
        if (user.role === 'customer') sets.push('login_mobile = NULL');
      } else {
        const phone = body.phone.trim();
        const digits = phoneDigits(phone);
        const unchanged = digits !== '' && digits === phoneDigits(user.phone || '');
        if (!unchanged && !isIndianMobile(phone)) {
          details.phone = INDIAN_MOBILE_ERROR;
        } else {
          sets.push('phone = ?');
          params.push(phone);
          if (!unchanged) nextPhoneDigits = digits;
        }
      }
    }

    // Driver self-service (AUD-010 remainder): licence number only, validated
    // exactly like the admin employee path (admin.js validateEmployee).
    // Verification status/timestamps stay office-only and are rejected.
    let nextLicence;
    if (has('licenceNumber')) {
      if (user.role !== 'employee') {
        details.licenceNumber = 'Only drivers can update a licence number.';
      } else {
        const licenceNumber = String(body.licenceNumber || '').trim();
        if (licenceNumber.length > 64) details.licenceNumber = 'Enter a licence number of up to 64 characters';
        else nextLicence = licenceNumber || null;
      }
    }
    for (const field of ['verificationStatus', 'verifiedAt', 'verification_status', 'verified_at']) {
      if (has(field)) details[field] = 'Only the office can change verification status.';
    }

    let nextEmail;
    if (has('email')) {
      const typed = typeof body.email === 'string' ? body.email.trim() : null;
      if (typed === null) {
        details.email = 'Enter a valid email address or leave it blank.';
      } else if (!typed) {
        nextEmail = null;
      } else {
        nextEmail = normalizeLoginEmail(typed);
        if (!nextEmail) details.email = 'Enter a valid email address or leave it blank.';
      }
    }

    if (!details.email && nextEmail !== undefined && nextEmail !== null) {
      const rows = await query(
        hasEmailColumn
          ? 'SELECT id FROM users WHERE id <> ? AND (email = ? OR login_email = ?) LIMIT 1'
          : 'SELECT id FROM users WHERE id <> ? AND login_email = ? LIMIT 1',
        hasEmailColumn ? [user.id, nextEmail, nextEmail] : [user.id, nextEmail]
      );
      if (rows.length) details.email = 'That email is already in use.';
    }
    if (!details.phone && nextPhoneDigits && user.role === 'customer') {
      const rows = await query(
        'SELECT id FROM users WHERE id <> ? AND login_mobile = ? LIMIT 1',
        [user.id, nextPhoneDigits]
      );
      if (rows.length) details.phone = 'That mobile number is already in use.';
    }
    if (Object.keys(details).length) return res.status(400).json({ error: 'Validation failed', details });

    if (nextPhoneDigits && user.role === 'customer') {
      sets.push('login_mobile = ?');
      params.push(nextPhoneDigits);
      if (hasPhoneVerifiedColumn) sets.push('phone_verified = 0');
    }
    if (nextEmail !== undefined) {
      if (hasEmailColumn) { sets.push('email = ?'); params.push(nextEmail); }
      if (user.role === 'customer') { sets.push('login_email = ?'); params.push(nextEmail); }
    }
    if (nextLicence !== undefined && await hasUsersColumn('licence_number').catch(() => false)) {
      sets.push('licence_number = ?');
      params.push(nextLicence);
    }

    if (sets.length) {
      await query(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, [...params, user.id]);
    }
    const [record] = await query('SELECT * FROM users WHERE id = ?', [user.id]);
    return res.json({ user: publicUser(record) });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({ error: 'Validation failed', details: { email: 'That email is already in use.', phone: 'That mobile number is already in use.' } });
    }
    return next(error);
  }
});

// Per-type / per-channel notification preferences (AUD-004). The body is
// the sparse override map ({ types: { booking_created: false }, channels:
// { sms: false } }, optionally wrapped in { prefs }); stored in
// users.notify_prefs and merged over the current overrides. The response
// carries the fully resolved map (absent means on).
authRouter.patch('/me/notifications', accountAttempts, async (req, res, next) => {
  try {
    const user = await userForToken(tokenFrom(req));
    if (!user) return res.status(401).json({ error: 'Sign in again.' });
    if (!(await hasUsersColumn('notify_prefs').catch(() => false))) {
      return res.status(503).json({ error: 'Notification preferences are not available yet.' });
    }
    const incoming = req.body?.prefs ?? req.body ?? {};
    const details = {};
    if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
      details.prefs = 'Send notification preferences.';
    }
    const merged = storedNotifyPrefs(user.notify_prefs);
    for (const group of ['types', 'channels']) {
      const values = incoming?.[group];
      if (values === undefined) continue;
      if (!values || typeof values !== 'object' || Array.isArray(values)) {
        details[group] = 'Send true or false values.';
        continue;
      }
      const known = group === 'types' ? NOTIFICATION_TYPES : NOTIFICATION_CHANNELS;
      for (const [key, value] of Object.entries(values)) {
        if (!known.includes(key)) details[group] = `Unknown ${group.slice(0, -1)}: ${key}`;
        else if (typeof value !== 'boolean') details[group] = 'Send true or false values.';
        else merged[group][key] = value;
      }
    }
    if (Object.keys(details).length) return res.status(400).json({ error: 'Validation failed', details });
    await query('UPDATE users SET notify_prefs = ? WHERE id = ?', [JSON.stringify(merged), user.id]);
    return res.json({ prefs: parseNotifyPrefs(merged) });
  } catch (error) {
    return next(error);
  }
});

async function passwordHashOf(userId) {
  const rows = await query('SELECT password_hash FROM users WHERE id = ?', [userId]);
  return rows[0]?.password_hash || '';
}

authRouter.post('/change-password', accountAttempts, async (req, res, next) => {
  try {
    const user = await userForToken(tokenFrom(req));
    if (!user) return res.status(401).json({ error: 'Sign in again.' });
    const body = req.body || {};
    const details = {};
    const newError = newPasswordError(body.newPassword);
    if (newError) details.newPassword = newError;
    if (typeof body.currentPassword !== 'string' || !body.currentPassword) {
      details.currentPassword = 'Enter your current password.';
    }
    if (Object.keys(details).length) return res.status(400).json({ error: 'Validation failed', details });

    if (!(await verifyPassword(body.currentPassword, await passwordHashOf(user.id)))) {
      return res.status(400).json({
        error: 'Validation failed',
        details: { currentPassword: 'That current password is incorrect.' }
      });
    }

    await query('UPDATE users SET password_hash = ? WHERE id = ?', [await hashPassword(body.newPassword), user.id]);
    if (await hasUsersColumn('must_change_password').catch(() => false)) {
      await query('UPDATE users SET must_change_password = 0 WHERE id = ?', [user.id]);
    }
    const version = await bumpSessionVersion(user.id);
    const token = await createSession(user.id, version);
    setSessionCookie(res, token);
    const [record] = await query('SELECT * FROM users WHERE id = ?', [user.id]);
    return res.json({ token, user: publicUser(record) });
  } catch (error) {
    return next(error);
  }
});

authRouter.post('/forgot-password', forgotAttempts, async (req, res, next) => {
  try {
    const body = req.body || {};
    const identifier = typeof body.identifier === 'string' ? body.identifier.trim() : '';
    const role = body.role == null ? '' : String(body.role).trim();
    const identifierType = body.identifierType == null ? '' : String(body.identifierType).trim();

    let target = null;
    if (identifier) {
      if (role === 'employee') {
        if (!identifierType || IDENTIFIER_TYPES.includes(identifierType)) {
          target = await findEmployeeResetTarget(identifier, identifierType || 'username');
        }
      } else {
        const user = await findResetAccount(identifier);
        if (user) target = { user, channel: 'email', destination: user.email || user.login_email || undefined };
      }
    }

    if (target?.user && target.user.is_active) {
      const token = randomToken();
      const now = new Date();
      await query('DELETE FROM password_resets WHERE user_id = ? AND used_at IS NULL', [target.user.id]);
      await query(
        'INSERT INTO password_resets (user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?)',
        [target.user.id, hashToken(token), sqlDateTime(new Date(now.getTime() + RESET_TTL_MS)), sqlDateTime(now)]
      );
      await deliverPasswordReset(target.user, token, { channel: target.channel, destination: target.destination });
    }
    // One generic answer whether or not the account exists (AUD-007).
    return res.json({ ok: true, message: FORGOT_MESSAGE });
  } catch (error) {
    return next(error);
  }
});

authRouter.post('/reset-password', resetAttempts, async (req, res, next) => {
  try {
    const body = req.body || {};
    const details = {};
    const newError = newPasswordError(body.newPassword);
    if (newError) details.newPassword = newError;
    if (typeof body.token !== 'string' || !body.token) details.token = 'Enter the reset code.';
    if (Object.keys(details).length) return res.status(400).json({ error: 'Validation failed', details });

    const rows = await query(
      `SELECT id, user_id FROM password_resets
       WHERE token_hash = ? AND used_at IS NULL AND expires_at > ? LIMIT 1`,
      [hashToken(body.token), sqlDateTime()]
    );
    const reset = rows[0];
    if (!reset) return res.status(400).json({ error: RESET_INVALID });

    const [passwordHash, hasForcedChange, hasSessionVersion] = await Promise.all([
      hashPassword(body.newPassword),
      hasUsersColumn('must_change_password').catch(() => false),
      hasUsersColumn('session_version').catch(() => false)
    ]);
    const changed = await inTransaction(async (db) => {
      const now = sqlDateTime();
      const [used] = await db.execute(
        'UPDATE password_resets SET used_at = ? WHERE id = ? AND used_at IS NULL AND expires_at > ?',
        [now, reset.id, now]
      );
      if (!used.affectedRows) return false;

      const updates = ['password_hash = ?'];
      if (hasForcedChange) updates.push('must_change_password = 0');
      if (hasSessionVersion) updates.push('session_version = session_version + 1');
      await db.execute(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`, [passwordHash, reset.user_id]);
      return true;
    });
    if (!changed) return res.status(400).json({ error: RESET_INVALID });
    await purgeUserSessions(reset.user_id);
    return res.json({ ok: true });
  } catch (error) {
    return next(error);
  }
});

authRouter.post('/close-account', accountAttempts, async (req, res, next) => {
  try {
    const user = await userForToken(tokenFrom(req));
    if (!user) return res.status(401).json({ error: 'Sign in again.' });
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!password || !(await verifyPassword(password, await passwordHashOf(user.id)))) {
      return res.status(400).json({
        error: 'Validation failed',
        details: { password: 'Enter your current password to close the account.' }
      });
    }
    await query('UPDATE users SET is_active = 0 WHERE id = ?', [user.id]);
    await bumpSessionVersion(user.id);
    clearSessionCookie(res);
    return res.json({ ok: true });
  } catch (error) {
    return next(error);
  }
});

authRouter.post('/phone-otp/request', otpRequestAttempts, async (req, res, next) => {
  try {
    const digits = indianMobileDigits(req.body?.mobile);
    if (!digits) {
      return res.status(400).json({ error: 'Validation failed', details: { mobile: INDIAN_MOBILE_ERROR } });
    }
    const code = String(randomInt(0, 1000000)).padStart(6, '0');
    const now = new Date();
    await query(
      'UPDATE phone_otps SET consumed_at = ? WHERE mobile = ? AND consumed_at IS NULL',
      [sqlDateTime(now), digits]
    );
    await query(
      'INSERT INTO phone_otps (mobile, code_hash, expires_at, created_at) VALUES (?, ?, ?, ?)',
      [digits, hashToken(`${digits}:${code}`), sqlDateTime(new Date(now.getTime() + OTP_TTL_MS)), sqlDateTime(now)]
    );
    await deliverPhoneOtp(digits, code);
    return res.json({ ok: true, otpEnabled: config.otpEnabled });
  } catch (error) {
    return next(error);
  }
});

authRouter.post('/phone-otp/verify', otpVerifyAttempts, async (req, res, next) => {
  try {
    const digits = indianMobileDigits(req.body?.mobile);
    if (!digits) {
      return res.status(400).json({ error: 'Validation failed', details: { mobile: INDIAN_MOBILE_ERROR } });
    }
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : String(req.body?.code ?? '').trim();
    if (!/^\d{6}$/.test(code)) {
      return res.status(400).json({ error: 'Validation failed', details: { code: 'Enter the 6-digit code.' } });
    }
    const rows = await query(
      'SELECT id, code_hash, attempts, expires_at FROM phone_otps WHERE mobile = ? AND consumed_at IS NULL ORDER BY id DESC LIMIT 1',
      [digits]
    );
    const otp = rows[0];
    const nowText = sqlDateTime();
    const expiresText = otp?.expires_at instanceof Date
      ? sqlDateTime(otp.expires_at)
      : String(otp?.expires_at ?? '').replace('T', ' ').slice(0, 19);
    if (!otp || !(expiresText > nowText) || Number(otp.attempts) >= OTP_MAX_ATTEMPTS) {
      return res.status(400).json({ error: 'That code is invalid or has expired.' });
    }
    if (otp.code_hash !== hashToken(`${digits}:${code}`)) {
      await query('UPDATE phone_otps SET attempts = attempts + 1 WHERE id = ?', [otp.id]);
      return res.status(400).json({ error: 'That code is invalid or has expired.' });
    }
    const verifiedToken = randomToken();
    const now = new Date();
    await query(
      'UPDATE phone_otps SET consumed_at = ?, verified_token_hash = ?, verified_expires_at = ? WHERE id = ?',
      [sqlDateTime(now), hashToken(verifiedToken), sqlDateTime(new Date(now.getTime() + OTP_TTL_MS)), otp.id]
    );
    const authed = await userForToken(tokenFrom(req)).catch(() => null);
    if (authed && (await hasUsersColumn('phone_verified').catch(() => false))) {
      await query('UPDATE users SET phone_verified = 1 WHERE id = ?', [authed.id]).catch(() => {});
    }
    return res.json({ ok: true, verifiedMobileToken: verifiedToken, phoneVerified: true });
  } catch (error) {
    return next(error);
  }
});

authRouter.post('/logout', async (req, res, next) => {
  try {
    await destroySession(tokenFrom(req));
  } catch (error) {
    return next(error);
  }
  clearSessionCookie(res);
  return res.json({ ok: true });
});
