import { config } from '../src/config.js';
import { pool, query } from '../src/db.js';
import { driverBookingEnabled, driverBookingMode, DRIVER_ASSIST_SLUG } from '../src/driver-booking.js';
import { livePaymentsEnabled, razorpayConfig, sandboxCheckoutEnabled } from '../src/checkout-terms.js';
import { vapidConfigured } from '../src/notifications.js';
import { pinCodeCoverageEnabled, postalProofKey } from '../src/pickup-postal.js';

const env = process.env;
const blockers = [];
const notes = [];
const webhook = env.NOTIFY_WEBHOOK_URL?.trim();
const notificationInterval = Number(env.NOTIFY_WORKER_INTERVAL_MS ?? 30_000);
const commission = env.PLATFORM_COMMISSION_PERCENT?.trim();

if (config.env !== 'production') blockers.push('Set NODE_ENV=production.');
if (env.DEMO_SEED === 'true') blockers.push('Disable DEMO_SEED for launch.');
if (!driverBookingEnabled()) blockers.push('Enable structured Driver Assist booking after validating the catalog.');
if (pinCodeCoverageEnabled() && !postalProofKey()) {
  blockers.push('Set PICKUP_POSTAL_PROOF_SECRET to a base64 secret of at least 32 bytes before enabling PIN code coverage.');
}
if (config.otpEnabled && !webhook && !env.PHONE_OTP_WEBHOOK_URL?.trim()) {
  blockers.push('Configure an SMS gateway for phone OTP.');
}
if (!webhook && !env.PASSWORD_RESET_WEBHOOK_URL?.trim() && !env.SMTP_HOST?.trim()) {
  blockers.push('Configure password reset email delivery.');
}
if (!webhook && !env.PHONE_OTP_WEBHOOK_URL?.trim()) {
  blockers.push('Configure SMS delivery (NOTIFY_WEBHOOK_URL) for employee hiring codes and mobile password resets.');
}
if (!webhook && !env.SMTP_HOST?.trim()) blockers.push('Configure lifecycle notification delivery.');
if (!Number.isFinite(notificationInterval) || notificationInterval <= 0) {
  blockers.push('Set a positive NOTIFY_WORKER_INTERVAL_MS for offers, reminders and delivery.');
}
if (!webhook && !vapidConfigured()) blockers.push('Configure Web Push or a lifecycle gateway for driver offer alerts.');
if (!commission || !Number.isFinite(Number(commission)) || Number(commission) < 0 || Number(commission) > 100) {
  blockers.push('Set the approved PLATFORM_COMMISSION_PERCENT explicitly. Zero is valid.');
}
if (livePaymentsEnabled()) {
  if (!sandboxCheckoutEnabled()) blockers.push('Set DRIVER_ASSIST_CHECKOUT=sandbox to enable the existing hourly checkout.');
  if (razorpayConfig()?.mode !== 'live') blockers.push('Check the live Razorpay key, webhook secret and payment limit.');
} else if (sandboxCheckoutEnabled() && razorpayConfig()?.mode === 'test') {
  blockers.push('Razorpay test checkout would be visible. Use live checkout or remove test checkout credentials.');
} else {
  notes.push('Live Razorpay is disabled.');
}

try {
  const [service] = await query(
    'SELECT is_active, rate_amount, rate_unit, duration_minutes, driver_booking_settings FROM services WHERE slug = ?',
    [DRIVER_ASSIST_SLUG]
  );
  if (!service?.is_active) blockers.push('Driver Assist must be active in the service catalog.');
  if (service?.is_active && driverBookingEnabled() && driverBookingMode(service) !== 'structured') {
    blockers.push('Save valid Driver Assist settings with a description and distinct rate for each trip category.');
  }
  await query(`
    SELECT s.session_version, n.attempts, o.verified_expires_at, r.payment_deadline, l.request_id, p.employee_id,
      hj.revision, ha.expires_at, hd.id, hv.verified_at, hsa.payload_digest
    FROM sessions s, notifications n, phone_otps o, service_requests r,
      request_locations l, push_subscriptions p,
      hiring_jobs hj, hiring_applications ha, hiring_application_documents hd,
      hiring_contact_verifications hv, hiring_submission_attempts hsa
    LIMIT 0
  `);
} catch (error) {
  blockers.push(`Database or schema probe failed (${error.code || error.name}). Check connectivity and run db:setup on the intended database.`);
} finally {
  await pool.end();
}

for (const blocker of blockers) console.error(blocker);
for (const note of notes) console.log(note);
if (blockers.length) process.exitCode = 1;
else console.log('Configuration and schema probes passed. Verify actual provider delivery and payment behavior before launch.');
