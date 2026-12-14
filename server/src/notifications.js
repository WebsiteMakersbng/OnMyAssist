// Transactional notification outbox (AUD-004). Lifecycle events enqueue a
// row here instead of depending on an open dashboard tab; a drain worker
// sends queued rows through the best configured provider and records the
// outcome. Enqueueing never fails the caller: every public helper swallows
// errors (logging only the error code) so an unmigrated database or a
// provider outage cannot break booking, dispatch, or payment requests.
//
// Sender resolution order per row:
//   (a) an injected sender (tests, via setNotificationSender)
//   (b) a generic HTTPS webhook (NOTIFY_WEBHOOK_URL, plus the legacy
//       PASSWORD_RESET_WEBHOOK_URL / PHONE_OTP_WEBHOOK_URL for those types)
//   (c) SMTP email via nodemailer when SMTP_HOST is set (email rows only)
//   (d) console output outside production (local development only)
import { hasUsersColumn, sqlDateTime } from './auth.js';
import { config } from './config.js';
import { query } from './db.js';

export const NOTIFICATION_MAX_ATTEMPTS = 3;
export const NOTIFICATION_TYPES = [
  'booking_created', 'booking_updated', 'offer_sent', 'offer_accepted', 'offer_expired', 'job_started', 'job_completed',
  'job_arrived', 'job_cancel_requested',
  'booking_cancelled', 'payment_pending', 'payment_deadline_reminder', 'refund_due',
  'refund_issued', 'enquiry_received', 'enquiry_reply', 'password_reset', 'phone_otp',
  'hiring_verification', 'hiring_approved'
];
export const NOTIFICATION_CHANNELS = ['email', 'sms', 'whatsapp'];
// Security codes must always be delivered; preferences never skip them.
const SECURITY_TYPES = new Set(['password_reset', 'phone_otp', 'hiring_verification']);

function requestReference(id) {
  return `REQ-${String(id).padStart(5, '0')}`;
}

function storedPrefs(value) {
  let parsed = value;
  if (typeof value === 'string') {
    try { parsed = JSON.parse(value); } catch { parsed = null; }
  }
  const out = { types: {}, channels: {} };
  if (parsed && typeof parsed === 'object') {
    for (const key of Object.keys(parsed.types || {})) {
      if (typeof parsed.types[key] === 'boolean') out.types[key] = parsed.types[key];
    }
    for (const key of Object.keys(parsed.channels || {})) {
      if (typeof parsed.channels[key] === 'boolean') out.channels[key] = parsed.channels[key];
    }
  }
  return out;
}

// Fully resolved preferences: every known type/channel defaults on unless
// the stored JSON explicitly switched it off.
export function parseNotifyPrefs(value) {
  const stored = storedPrefs(value);
  const types = Object.fromEntries(NOTIFICATION_TYPES.map((type) => [type, stored.types[type] !== false]));
  const channels = Object.fromEntries(NOTIFICATION_CHANNELS.map((channel) => [channel, stored.channels[channel] !== false]));
  return { types, channels };
}

export function storedNotifyPrefs(value) {
  return storedPrefs(value);
}

function prefsAllow(resolved, type, channel) {
  if (SECURITY_TYPES.has(type)) return true;
  if (resolved.types[type] === false) return false;
  if (resolved.channels[channel] === false) return false;
  return true;
}

function formatAmount(amount) {
  if (amount == null || amount === '') return '';
  const value = Number(amount);
  if (!Number.isFinite(value)) return String(amount);
  return `Rs. ${value.toLocaleString('en-IN')}`;
}

function formatDeadline(value) {
  if (!value) return '';
  const text = String(value).trim().replace(' ', 'T');
  const date = value instanceof Date
    ? value
    : new Date(/[zZ]$|[+-]\d{2}:\d{2}$/.test(text) ? text : `${text}Z`);
  if (!Number.isFinite(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    hourCycle: 'h23', timeZone: 'Asia/Kolkata', timeZoneName: 'short'
  }).format(date);
}

export function renderNotification(type, data = {}) {
  if (data.subject || data.body) {
    return { subject: data.subject || 'OnMyAssist notification', body: data.body || data.subject || '' };
  }
  const ref = data.reference || (data.requestId != null ? requestReference(data.requestId) : '');
  const amount = formatAmount(data.amount);
  const deadline = formatDeadline(data.deadline);
  const lines = [];
  const add = (...parts) => { const line = parts.filter(Boolean).join(' '); if (line) lines.push(line); };
  let subject = 'OnMyAssist notification';
  switch (type) {
    case 'booking_created':
      subject = `Booking ${ref} received`.trim();
      add(`Your booking ${ref} has been received.`.trim());
      add(data.serviceName && `Service: ${data.serviceName}.`, amount && `Amount: ${amount}.`);
      add('We will notify you when a driver is assigned.');
      break;
    case 'booking_updated':
      subject = `Booking ${ref} updated`.trim();
      add(`Your booking ${ref} has been updated by our team.`.trim());
      add(Array.isArray(data.fields) && data.fields.length ? `Updated: ${data.fields.join(', ')}.` : '');
      add('Open your dashboard to see the current details.');
      break;
    case 'offer_sent':
      subject = `New job offer ${ref}`.trim();
      add(`You have a new job offer for booking ${ref}.`.trim());
      add(amount && `Booking amount: ${amount}.`, deadline && `Payment deadline: ${deadline}.`);
      add('Open your driver dashboard to accept or decline.');
      break;
    case 'offer_expired':
      subject = `Job offer expired ${ref}`.trim();
      add(`Your job offer for booking ${ref} has expired without a response.`.trim());
      add('The booking has returned to the dispatch queue for another driver.');
      break;
    case 'offer_accepted':
      subject = `Driver assigned for ${ref}`.trim();
      add(`A driver has accepted booking ${ref} and is assigned to your trip.`.trim());
      add('You can see driver details in your dashboard once the trip is accepted.');
      break;
    case 'job_started':
      subject = `Your trip ${ref} has started`.trim();
      add(`Your driver has started booking ${ref}.`.trim());
      break;
    case 'job_arrived':
      subject = `Your driver has arrived for ${ref}`.trim();
      add(`Your driver has arrived for booking ${ref}.`.trim());
      break;
    case 'job_cancel_requested':
      subject = `Driver requested cancellation for ${ref}`.trim();
      add(`A driver requested cancellation for booking ${ref}.`.trim());
      add(data.detail || '');
      add('Open the admin dashboard to review this booking.');
      break;
    case 'job_completed':
      subject = `Booking ${ref} completed`.trim();
      add(`Booking ${ref} has been completed. Thank you for using OnMyAssist.`.trim());
      break;
    case 'booking_cancelled':
      subject = `Booking ${ref} cancelled`.trim();
      add(`Booking ${ref} has been cancelled.`.trim());
      add(amount && `Amount: ${amount}.`);
      add(data.refundDue ? 'A refund is due and will be processed to your original payment method.' : '');
      break;
    case 'payment_pending':
      subject = `Payment due for ${ref}`.trim();
      add(`Payment is pending for booking ${ref}.`.trim());
      add(amount && `Amount due: ${amount}.`, deadline && `Please pay by ${deadline}.`);
      add('Open your dashboard to complete payment before the deadline.');
      break;
    case 'payment_deadline_reminder':
      subject = `Reminder: payment due for ${ref}`.trim();
      add(`This is a reminder that payment for booking ${ref} is approaching its deadline.`.trim());
      add(amount && `Amount due: ${amount}.`, deadline && `Please pay by ${deadline}.`);
      add('Open your dashboard to complete payment.');
      break;
    case 'refund_due':
      subject = `Refund due for ${ref}`.trim();
      add(`A refund is due for booking ${ref}.`.trim());
      add(amount && `Refund amount: ${amount}.`);
      add('We will notify you once the refund is issued.');
      break;
    case 'refund_issued':
      subject = `Refund issued for ${ref}`.trim();
      add(`Your refund for booking ${ref} has been issued.`.trim());
      add(amount && `Refund amount: ${amount}.`);
      break;
    case 'enquiry_received':
      subject = 'We received your enquiry';
      add(`Thank you${data.name ? ` ${data.name}` : ''} — we received your enquiry${data.reference ? ` (${data.reference})` : ''}.`);
      add('Our team will reply within the working day.');
      break;
    case 'enquiry_reply':
      subject = data.reference ? `Reply to your enquiry ${data.reference}` : 'Reply to your enquiry';
      add(`Hello${data.name ? ` ${data.name}` : ''}, thank you for your enquiry${data.reference ? ` (${data.reference})` : ''}.`);
      add(data.message || '');
      add('Reply to this message if you would like to continue the conversation.');
      break;
    case 'password_reset':
      subject = 'Your password reset code';
      add('Use this code to reset your OnMyAssist password:');
      add(data.token || '');
      add('It expires shortly. If you did not request this, ignore this message.');
      break;
    case 'phone_otp':
      subject = 'Your OnMyAssist verification code';
      add('Your verification code is:');
      add(data.code || '');
      add('It expires shortly. Never share this code with anyone.');
      break;
    case 'hiring_verification':
      subject = 'Your OnMyAssist application verification code';
      add(data.jobTitle ? `Your verification code for ${data.jobTitle} is:` : 'Your application verification code is:');
      add(data.code || '');
      add('It expires shortly. Never share this code with anyone.');
      break;
    case 'hiring_approved': {
      subject = 'Your OnMyAssist driver application is approved';
      add(`Hello${data.name ? ` ${data.name}` : ''}, your application${data.jobTitle ? ` for ${data.jobTitle}` : ''} has been approved${data.serviceName ? ` for ${data.serviceName}` : ''}.`);
      const origin = config.corsOrigins.find((value) => /^https?:\/\//i.test(value) && URL.canParse(value));
      const path = '/login?role=employee';
      add(`Visit the Driver sign in page (${origin ? new URL(path, origin).href : path}), select Forgot password?, and enter your verified mobile number or email address to set your first password.`);
      break;
    }
    default:
      subject = ref ? `Update on booking ${ref}` : subject;
      add(data.message || 'You have an update from OnMyAssist.');
      break;
  }
  return { subject: subject.slice(0, 255), body: lines.join('\n') };
}

let injectedSender = null;
export function setNotificationSender(sender) {
  injectedSender = typeof sender === 'function' ? sender : null;
}

function webhookUrlFor(type, channel) {
  if (process.env.NOTIFY_WEBHOOK_URL) return process.env.NOTIFY_WEBHOOK_URL;
  if (channel === 'sms' && (type === 'password_reset' || type === 'hiring_verification') && process.env.PHONE_OTP_WEBHOOK_URL) {
    return process.env.PHONE_OTP_WEBHOOK_URL;
  }
  if (type === 'password_reset') return process.env.PASSWORD_RESET_WEBHOOK_URL || null;
  if (type === 'phone_otp') return process.env.PHONE_OTP_WEBHOOK_URL || null;
  return null;
}

async function sendViaWebhook(row, url) {
  const headers = { 'content-type': 'application/json' };
  if (url === process.env.NOTIFY_WEBHOOK_URL && process.env.NOTIFY_WEBHOOK_SECRET) {
    headers['x-notify-secret'] = process.env.NOTIFY_WEBHOOK_SECRET;
  }
  const response = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      id: row.id, type: row.type, channel: row.channel, destination: row.destination,
      subject: row.subject, body: row.body, userId: row.user_id, requestId: row.request_id
    }),
    signal: AbortSignal.timeout(10_000)
  });
  if (!response.ok) throw new Error(`webhook_${response.status}`);
}

async function sendViaSmtp(row) {
  const nodemailer = await import('nodemailer').catch(() => null);
  if (!nodemailer) throw new Error('nodemailer_unavailable');
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true',
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || '' } : undefined
  });
  await transport.sendMail({
    from: process.env.SMTP_FROM || 'OnMyAssist <no-reply@onmyassist.local>',
    to: row.destination,
    subject: row.subject,
    text: row.body
  });
}

export function vapidConfigured(env = process.env) {
  return Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_SUBJECT);
}

// Web Push for offer_sent rows (AUD-075): best-effort fan-out to the
// driver's subscriptions. Dead subscriptions (404/410) are deleted.
// Failures never fail the outbox row's own delivery path.
async function sendWebPush(row) {
  if (row.type !== 'offer_sent' || !row.user_id || !vapidConfigured()) return;
  try {
    const { hasPushSubscriptionsTable } = await import('./availability.js');
    if (!(await hasPushSubscriptionsTable().catch(() => false))) return;
    const subscriptions = await query(
      'SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE employee_id = ?',
      [row.user_id]
    ).catch(() => []);
    if (!subscriptions.length) return;
    const webPush = (await import('web-push').catch(() => null))?.default;
    if (!webPush) return;
    webPush.setVapidDetails(process.env.VAPID_SUBJECT, process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
    const payload = JSON.stringify({
      title: row.subject || 'New job offer',
      body: row.body || 'You have a new job offer.',
      url: '/dashboard/employee/offers'
    });
    for (const subscription of subscriptions) {
      try {
        await webPush.sendNotification({
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.p256dh, auth: subscription.auth }
        }, payload);
      } catch (error) {
        if (error?.statusCode === 404 || error?.statusCode === 410) {
          await query('DELETE FROM push_subscriptions WHERE id = ?', [subscription.id]).catch(() => {});
        }
      }
    }
  } catch {
    // Push is additive; the outbox row still delivers via its own channel.
  }
}

async function sendRow(row) {
  await sendWebPush(row);
  if (injectedSender) {
    return injectedSender({
      id: row.id, type: row.type, channel: row.channel, destination: row.destination,
      subject: row.subject, body: row.body, userId: row.user_id, requestId: row.request_id
    });
  }
  const webhook = webhookUrlFor(row.type, row.channel);
  if (webhook) return sendViaWebhook(row, webhook);
  if (row.channel === 'email' && process.env.SMTP_HOST) return sendViaSmtp(row);
  if (config.env !== 'production') {
    if (SECURITY_TYPES.has(row.type)) {
      console.log(`[notify] ${row.channel} type=${row.type} subject=${row.subject}`);
    } else {
      console.log(`[notify] ${row.channel} to=${row.destination} subject=${row.subject} body=${String(row.body || '').slice(0, 300)}`);
    }
    return undefined;
  }
  throw new Error('no_provider_configured');
}

function warn(operation, error) {
  console.warn(`Notification ${operation} failed`, error?.code || error?.name || 'Error');
}

async function loadUserForNotify(userId) {
  const hasPrefs = await hasUsersColumn('notify_prefs').catch(() => false);
  const rows = await query(
    `SELECT id, email, login_email, phone, login_mobile${hasPrefs ? ', notify_prefs' : ''}
     FROM users WHERE id = ?`,
    [userId]
  ).catch(() => []);
  return rows[0] || null;
}

async function insertNotification(row) {
  const result = await query(
    `INSERT INTO notifications
       (user_id, request_id, type, channel, destination, subject, body, status, error, attempts, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [row.userId ?? null, row.requestId ?? null, row.type, row.channel, row.destination,
      row.subject, row.body, row.status, row.error, row.attempts, sqlDateTime()]
  );
  return result.insertId;
}

function normalizeChannel(channel, destination, user) {
  if (channel) {
    const value = String(channel).trim().toLowerCase();
    if (value === 'whatsapp-ready') return 'whatsapp';
    if (NOTIFICATION_CHANNELS.includes(value)) return value;
  }
  if (destination && String(destination).includes('@')) return 'email';
  if (destination) return 'sms';
  if (user && (user.email || user.login_email)) return 'email';
  if (user && (user.phone || user.login_mobile)) return 'sms';
  return 'email';
}

// Writes one outbox row (or a skipped/failed terminal row). Never throws:
// returns { id, status } on a migrated database, null otherwise.
export async function enqueueNotification({ userId = null, type, channel, destination, data = {} } = {}) {
  try {
    if (!type) return null;
    const payload = data && typeof data === 'object' ? data : {};
    const requestId = payload.requestId ?? payload.request_id ?? null;
    const user = userId != null ? await loadUserForNotify(userId) : null;
    let dest = destination || payload.destination || null;
    if (!dest && user) dest = (user.email || user.login_email || user.phone || user.login_mobile || null);
    let resolvedChannel = normalizeChannel(channel || payload.channel, dest, user);
    if (!dest && user) {
      dest = resolvedChannel === 'email'
        ? (user.email || user.login_email || null)
        : (user.phone || user.login_mobile || null);
    }
    const { subject, body } = renderNotification(type, payload);
    // Channel opt-out fallback: when the resolved channel is switched
    // off but the type is on (and the caller did not pick the channel),
    // deliver on another allowed channel the user has a destination
    // for instead of dropping the message — a payment deadline
    // reminder must not vanish just because email is off while SMS
    // is on. An explicit caller channel is always respected.
    if (user && !channel && !payload.channel && !SECURITY_TYPES.has(type)) {
      const resolved = parseNotifyPrefs(user.notify_prefs);
      if (resolved.types[type] !== false && resolved.channels[resolvedChannel] === false) {
        const destByChannel = {
          email: user.email || user.login_email || null,
          sms: user.phone || user.login_mobile || null,
          whatsapp: user.phone || user.login_mobile || null
        };
        const fallback = ['sms', 'whatsapp', 'email']
          .find((candidate) => candidate !== resolvedChannel
            && resolved.channels[candidate] !== false && destByChannel[candidate]);
        if (fallback) {
          resolvedChannel = fallback;
          dest = destByChannel[fallback];
        }
      }
    }
    if (user && !prefsAllow(parseNotifyPrefs(user.notify_prefs), type, resolvedChannel)) {
      const id = await insertNotification({
        userId, requestId, type, channel: resolvedChannel, destination: dest, subject, body,
        status: 'skipped', error: `opted_out:${type}:${resolvedChannel}`, attempts: 0
      });
      return { id, status: 'skipped' };
    }
    if (!dest) {
      const id = await insertNotification({
        userId, requestId, type, channel: resolvedChannel, destination: null, subject, body,
        status: 'failed', error: 'no_destination', attempts: NOTIFICATION_MAX_ATTEMPTS
      });
      return { id, status: 'failed' };
    }
    const id = await insertNotification({
      userId, requestId, type, channel: resolvedChannel, destination: dest, subject, body,
      status: 'queued', error: null, attempts: 0
    });
    return { id, status: 'queued' };
  } catch (error) {
    warn('enqueue', error);
    return null;
  }
}

// Enqueues only when no non-skipped row of this type exists for the request.
export async function enqueueOnce(args) {
  try {
    const requestId = args?.data?.requestId ?? args?.data?.request_id ?? args?.requestId ?? null;
    if (requestId != null) {
      const rows = await query(
        "SELECT id FROM notifications WHERE request_id = ? AND type = ? AND status <> 'skipped' LIMIT 1",
        [requestId, args.type]
      ).catch(() => []);
      if (rows.length) return null;
    }
    return await enqueueNotification(args);
  } catch (error) {
    warn('enqueueOnce', error);
    return null;
  }
}

// Resolves the customer (or an explicit user) for a booking and enqueues
// with the standard booking fields filled in. Never throws.
export async function bookingNotification(requestId, type, { userId, channel, destination, data = {}, dedupe = false } = {}) {
  try {
    const rows = await query(
      `SELECT id, customer_id, service_name, price_amount, payment_deadline, payment_status
       FROM service_requests WHERE id = ?`,
      [requestId]
    ).catch(() => []);
    if (!rows[0]) return null;
    const row = rows[0];
    const merged = {
      requestId: row.id,
      reference: requestReference(row.id),
      serviceName: row.service_name,
      amount: row.price_amount,
      deadline: row.payment_deadline,
      refundDue: row.payment_status === 'refund_due',
      ...data
    };
    const args = { userId: userId ?? row.customer_id, type, channel, destination, data: merged };
    return dedupe ? await enqueueOnce(args) : await enqueueNotification(args);
  } catch (error) {
    warn('bookingNotification', error);
    return null;
  }
}

// Notifies the customer about a refund-state transition, once per type.
export async function notifyRefundState(requestId) {
  try {
    const rows = await query(
      'SELECT payment_status FROM service_requests WHERE id = ?', [requestId]
    ).catch(() => []);
    const status = rows[0]?.payment_status;
    if (status === 'refund_due') return bookingNotification(requestId, 'refund_due', { dedupe: true });
    if (status === 'refunded') return bookingNotification(requestId, 'refund_issued', { dedupe: true });
    return null;
  } catch (error) {
    warn('notifyRefundState', error);
    return null;
  }
}

let draining = false;

// Sends queued rows (and failed rows still under the attempt cap) oldest
// first. Marks each row sent/failed with its attempt count and error.
// Safe on an unmigrated database: returns zeroes instead of throwing.
export async function drainNotifications({ limit = 20 } = {}) {
  const summary = { processed: 0, sent: 0, failed: 0 };
  if (draining) return summary;
  draining = true;
  try {
    const rows = await query(
      `SELECT * FROM notifications
       WHERE status = 'queued' OR (status = 'failed' AND attempts < ?)
       ORDER BY created_at ASC, id ASC LIMIT ?`,
      [NOTIFICATION_MAX_ATTEMPTS, Number(limit) || 20]
    );
    for (const row of rows) {
      summary.processed += 1;
      const attempts = Number(row.attempts || 0) + 1;
      try {
        await sendRow(row);
        await query(
          "UPDATE notifications SET status = 'sent', attempts = ?, error = NULL, sent_at = ? WHERE id = ?",
          [attempts, sqlDateTime(), row.id]
        );
        summary.sent += 1;
      } catch (error) {
        const message = String(error?.message || error?.code || 'send_failed').slice(0, 255);
        await query(
          "UPDATE notifications SET status = 'failed', attempts = ?, error = ? WHERE id = ?",
          [attempts, message, row.id]
        ).catch(() => {});
        summary.failed += 1;
      }
    }
    return summary;
  } catch (error) {
    warn('drain', error);
    return summary;
  } finally {
    draining = false;
  }
}

function reminderLeadHours() {
  const value = Number(process.env.NOTIFY_PAYMENT_REMINDER_LEAD_HOURS);
  return Number.isFinite(value) && value > 0 ? value : 24;
}

// Enqueues one deadline reminder per online booking whose payment deadline
// falls inside the lead window. Dedupe is by existing outbox row: any prior
// reminder row for the booking (queued, sent, failed, or skipped) blocks a
// second one, so repeated scans stay idempotent.
export async function scanPaymentReminders() {
  try {
    const now = new Date();
    const until = sqlDateTime(new Date(now.getTime() + reminderLeadHours() * 3_600_000));
    const rows = await query(
      `SELECT id, customer_id, price_amount, payment_deadline FROM service_requests
       WHERE payment_method = 'online' AND payment_status = 'online_pending' AND status <> 'cancelled'
         AND payment_deadline IS NOT NULL AND payment_deadline > ? AND payment_deadline <= ?
       ORDER BY payment_deadline ASC, id ASC LIMIT 100`,
      [sqlDateTime(now), until]
    ).catch(() => []);
    let enqueued = 0;
    for (const row of rows) {
      const existing = await query(
        'SELECT id FROM notifications WHERE request_id = ? AND type = ? LIMIT 1',
        [row.id, 'payment_deadline_reminder']
      ).catch(() => []);
      if (existing.length) continue;
      const result = await enqueueNotification({
        userId: row.customer_id,
        type: 'payment_deadline_reminder',
        data: {
          requestId: row.id, reference: requestReference(row.id),
          amount: row.price_amount, deadline: row.payment_deadline
        }
      });
      if (result) enqueued += 1;
    }
    return enqueued;
  } catch (error) {
    warn('scanPaymentReminders', error);
    return 0;
  }
}

// In-process drain loop started by server/src/index.js. NOTIFY_WORKER_INTERVAL_MS
// (default 30000) controls the cadence; 0 or invalid disables the worker.
let workerRunning = false;
export function startNotificationWorker() {
  const raw = process.env.NOTIFY_WORKER_INTERVAL_MS;
  const intervalMs = raw === undefined ? 30_000 : Number(raw);
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) return () => {};
  const tick = async () => {
    if (workerRunning) return;
    workerRunning = true;
    try {
      // Offer expiry (AUD-039) runs on the same tick; the lazy import
      // keeps offers.js free of a load-time cycle with this module.
      try {
        const { expireStaleOffers } = await import('./offers.js');
        await expireStaleOffers();
        // Favourite dispatch starts and window expiries (spec 0016)
        // ride the same tick; list reads also sweep.
        const { sweepFavoriteDispatch } = await import('./favorite-dispatch.js');
        await sweepFavoriteDispatch();
      } catch {
        // Best-effort sweep; list reads also expire stale offers.
      }
      try {
        // AUD-035 retention sweep on the same tick (lazy import avoids a
        // load-time cycle; failures never block the drain).
        const { runRetentionSweep } = await import('./retention.js');
        await runRetentionSweep();
      } catch {
        // Best-effort; the next tick retries.
      }
      await scanPaymentReminders();
      await drainNotifications();
    } catch (error) {
      warn('worker', error);
    } finally {
      workerRunning = false;
    }
  };
  const timer = setInterval(() => { tick().catch(() => {}); }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
