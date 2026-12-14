// Retention sweep (AUD-035) + job-end address stripping (AUD-072).
// Runs on the notification worker tick and is exported for tests.
// Windows are env-tunable; the defaults are starting points for
// owner/legal sign-off, not settled policy:
//   RETENTION_NOTIFICATION_DAYS (default 90)
//   RETENTION_ENQUIRY_DAYS      (default 365)
//   RETENTION_ASSIGNMENT_DAYS   (default 30)
import { query } from './db.js';
import { runHiringRetentionSweep } from './hiring.js';

function daysEnv(name, fallback) {
  const value = Number.parseInt(String(process.env[name] ?? ''), 10);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

function dbDateTime(date) {
  const pad = (part) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function parseJson(value, fallback) {
  if (value == null) return fallback;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

// Address-bearing fields removed from a stored booking (AUD-072).
export const TRIP_ADDRESS_KEYS = ['pickupAddress', 'destination', 'pickupApartment', 'pickupLandmark'];
export const ANSWER_ADDRESS_KEYS = ['pickup_address', 'pickup_apartment', 'pickup_landmark', 'destination'];

export function stripTripAddresses(snapshot, answers) {
  let changed = false;
  if (snapshot && typeof snapshot === 'object') {
    if (snapshot.trip && typeof snapshot.trip === 'object') {
      for (const key of TRIP_ADDRESS_KEYS) {
        if (key in snapshot.trip) {
          delete snapshot.trip[key];
          changed = true;
        }
      }
    }
    if ('pickupPin' in snapshot) {
      delete snapshot.pickupPin;
      changed = true;
    }
    if ('dropoffPin' in snapshot) {
      delete snapshot.dropoffPin;
      changed = true;
    }
  }
  let nextAnswers = answers;
  if (Array.isArray(answers)) {
    const filtered = answers.filter((entry) => !ANSWER_ADDRESS_KEYS.includes(entry?.key));
    if (filtered.length !== answers.length) changed = true;
    nextAnswers = filtered;
  }
  return { changed, snapshot, answers: nextAnswers };
}

export async function runRetentionSweep({ now = new Date() } = {}) {
  const counts = {
    sessions: 0,
    passwordResets: 0,
    phoneOtps: 0,
    notifications: 0,
    enquiriesAnonymised: 0,
    assignmentsStripped: 0,
    hiringVerifications: 0,
    hiringExpired: 0,
    hiringDocumentsPurged: 0,
    hiringApplicationsAnonymised: 0
  };
  const nowText = dbDateTime(now);
  const cutoff = (days) => dbDateTime(new Date(now.getTime() - days * 86_400_000));

  counts.sessions = (await query('DELETE FROM sessions WHERE expires_at < ?', [nowText])).affectedRows ?? 0;
  counts.passwordResets = (await query('DELETE FROM password_resets WHERE expires_at < ?', [nowText])).affectedRows ?? 0;
  counts.phoneOtps = (await query('DELETE FROM phone_otps WHERE expires_at < ?', [nowText])).affectedRows ?? 0;

  const notificationCutoff = cutoff(daysEnv('RETENTION_NOTIFICATION_DAYS', 90));
  counts.notifications = (await query(
    'DELETE FROM notifications WHERE created_at < ?', [notificationCutoff]
  )).affectedRows ?? 0;

  // Closed enquiries keep reference/status/counts; contact content goes.
  const enquiryCutoff = cutoff(daysEnv('RETENTION_ENQUIRY_DAYS', 365));
  counts.enquiriesAnonymised = (await query(
    `UPDATE enquiries SET email = NULL, phone = NULL, message = NULL
     WHERE status = 'closed' AND created_at < ?
       AND (email IS NOT NULL OR phone IS NOT NULL OR message IS NOT NULL)`,
    [enquiryCutoff]
  )).affectedRows ?? 0;

  // AUD-072 (stored-data part): pickup/destination addresses on
  // declined/cancelled assignments older than the window are stripped
  // from the booking snapshot and answers.
  const assignmentCutoff = cutoff(daysEnv('RETENTION_ASSIGNMENT_DAYS', 30));
  const stale = await query(
    `SELECT r.id, r.driver_booking_snapshot, r.answers
     FROM request_assignments ra JOIN service_requests r ON r.id = ra.request_id
     WHERE ra.status IN ('declined', 'cancelled') AND ra.assigned_at < ?
     GROUP BY r.id`,
    [assignmentCutoff]
  ).catch(() => []);
  for (const row of stale) {
    const snapshot = parseJson(row.driver_booking_snapshot, null);
    const answers = parseJson(row.answers, []);
    const stripped = stripTripAddresses(snapshot, answers);
    if (!stripped.changed) continue;
    await query(
      'UPDATE service_requests SET driver_booking_snapshot = ?, answers = ? WHERE id = ?',
      [
        stripped.snapshot ? JSON.stringify(stripped.snapshot) : null,
        JSON.stringify(stripped.answers),
        row.id
      ]
    );
    counts.assignmentsStripped += 1;
  }

  try {
    const hiringCounts = await runHiringRetentionSweep({ now });
    Object.assign(counts, hiringCounts);
  } catch (error) {
    if (error?.code !== 'ER_NO_SUCH_TABLE' && error?.errno !== 1146) throw error;
  }

  // Code-only log line: counts carry no personal data (AUD-035).
  console.info('retention sweep', counts);
  return counts;
}
