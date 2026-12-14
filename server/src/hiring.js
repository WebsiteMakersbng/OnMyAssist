import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import path from 'node:path';
import sharp from 'sharp';
import { hashPassword, hashToken, sqlDateTime } from './auth.js';
import { writeAudit } from './audit.js';
import { query } from './db.js';
import { enqueueNotification, renderNotification } from './notifications.js';
import { inTransaction, utcDateTime } from './requests.js';
import {
  INDIAN_MOBILE_ERROR,
  indianMobileDigits,
  normalizeLoginEmail
} from '../../shared/account.mjs';
import { phoneDigits } from '../../shared/driver-trip.mjs';
import {
  HIRING_APPLICATION_STATES,
  HIRING_DOCUMENT_RETENTION_DAYS,
  HIRING_JOB_STATUSES,
  HIRING_MAX_COMBINED_BYTES,
  HIRING_MAX_FILE_BYTES,
  HIRING_PENDING_EXPIRY_DAYS,
  HIRING_PERSONAL_RETENTION_MONTHS,
  HIRING_WAITING_MESSAGE,
  validateHiringFieldsDefinition,
  validateHiringSubmissionValues
} from '../../shared/hiring.mjs';

const CODE_TTL_MS = 10 * 60 * 1000;
const VERIFIED_PROOF_TTL_MS = 30 * 60 * 1000;
const CODE_MAX_ATTEMPTS = 5;
const CODE_MAX_SENDS = 5;
const ATTEMPT_KEY_RE = /^[A-Za-z0-9_-]{16,64}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MOBILE_USERNAME_RE = '^[0-9+\\-\\s()]{7,20}$';
const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');
const DAY_MS = 86_400_000;

let hiringVerificationHook = null;
export function setHiringVerificationDeliveryHook(hook) {
  hiringVerificationHook = typeof hook === 'function' ? hook : null;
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

export function parseHiringId(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value))) return null;
  const id = Number(value);
  return Number.isInteger(id) && id > 0 && id <= 4294967295 ? id : null;
}

export function parseHiringLimit(raw, fallback = 25, max = 100) {
  if (raw === undefined || raw === null || raw === '') return { limit: fallback, invalid: false };
  if (typeof raw !== 'string' && typeof raw !== 'number') return { limit: fallback, invalid: true };
  if (!/^\d+$/.test(String(raw).trim())) return { limit: fallback, invalid: true };
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > max) return { limit: fallback, invalid: true };
  return { limit: n, invalid: false };
}

export function parseHiringCursor(raw) {
  if (raw === undefined || raw === null || raw === '') return { cursor: null, invalid: false };
  const id = parseHiringId(String(raw).trim());
  return id ? { cursor: id, invalid: false } : { cursor: null, invalid: true };
}

export function addDays(date, days) {
  return new Date(date.getTime() + days * DAY_MS);
}

export function subtractCalendarMonths(date, months) {
  const target = new Date(date.getTime());
  const day = target.getUTCDate();
  target.setUTCDate(1);
  target.setUTCMonth(target.getUTCMonth() - months);
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target;
}

function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex');
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) out[key] = canonicalize(value[key]);
    }
    return out;
  }
  return value;
}

export function canonicalSubmissionDigest({ jobId, revision, name, mobileDigits, emailNormalized, answers, files }) {
  const fileEntries = Object.entries(files || {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([fieldId, file]) => ({
      fieldId,
      submittedName: String(file.submittedName || ''),
      sha256: String(file.sha256 || '')
    }));
  const payload = canonicalize({
    jobId,
    revision,
    name: String(name || ''),
    mobileDigits: String(mobileDigits || ''),
    emailNormalized: String(emailNormalized || ''),
    answers: answers || {},
    files: fileEntries
  });
  return sha256Hex(JSON.stringify(payload));
}

export function sanitizeFilename(rawName, mediaType) {
  const extByMime = {
    'application/pdf': '.pdf',
    'image/jpeg': '.jpg',
    'image/png': '.png'
  };
  const fallbackExt = extByMime[mediaType] || '.bin';
  const base = path.basename(String(rawName || 'document').replaceAll('\\', '/'));
  const cleaned = base
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^\.+/, '')
    .replace(/_+/g, '_')
    .slice(0, 100);
  const stem = cleaned.replace(/\.[^.]+$/, '') || 'document';
  const currentExt = path.extname(cleaned).toLowerCase();
  const validExt = mediaType === 'image/jpeg'
    ? (['.jpg', '.jpeg'].includes(currentExt) ? currentExt : '.jpg')
    : fallbackExt;
  return `${stem.slice(0, 100 - validExt.length)}${validExt}`;
}

export async function inspectUploadedFile(bytes, rawFilename) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
    return { error: 'Uploaded file cannot be empty.' };
  }
  if (bytes.length > HIRING_MAX_FILE_BYTES) {
    return { error: 'File must be 5 MiB or smaller.', tooLarge: true };
  }

  let mediaType = null;
  if (bytes.length >= 5 && bytes.subarray(0, 5).toString('ascii') === '%PDF-') {
    mediaType = 'application/pdf';
  } else if (bytes.length >= 8 && bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    try {
      const meta = await sharp(bytes, { limitInputPixels: 100_000_000 }).metadata();
      if (meta.format === 'png' && (meta.pages ?? 1) === 1) mediaType = 'image/png';
    } catch {
      mediaType = null;
    }
  } else if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    try {
      const meta = await sharp(bytes, { limitInputPixels: 100_000_000 }).metadata();
      if (meta.format === 'jpeg' && (meta.pages ?? 1) === 1) mediaType = 'image/jpeg';
    } catch {
      mediaType = null;
    }
  }

  if (!mediaType) {
    return { error: 'Upload a valid PDF, JPEG, or PNG file.' };
  }

  return {
    mediaType,
    safeFilename: sanitizeFilename(rawFilename, mediaType),
    byteCount: bytes.length,
    sha256Digest: sha256Hex(bytes)
  };
}

function publicJobFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    serviceId: row.service_id,
    serviceName: row.service_name ?? null,
    serviceCategory: row.service_category ?? null,
    revision: row.revision,
    fields: parseJson(row.fields, [])
  };
}

function adminJobFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    status: row.status,
    serviceId: row.service_id,
    serviceName: row.service_name ?? null,
    serviceActive: row.service_is_active == null ? null : Boolean(row.service_is_active),
    revision: row.revision,
    fields: parseJson(row.fields, []),
    demoKey: row.demo_key ?? null,
    pendingCount: row.pending_count != null ? Number(row.pending_count) : undefined,
    createdAt: utcDateTime(row.created_at),
    updatedAt: utcDateTime(row.updated_at)
  };
}

function emailStatusFromRow(row) {
  if (row.state !== 'approved' || row.approval_notification_id == null) return null;
  if (!row.notif_id) {
    return {
      status: 'expired',
      label: 'Delivery history expired',
      notificationId: row.approval_notification_id
    };
  }
  const statusMap = {
    queued: { status: 'queued', label: 'Queued' },
    sent: { status: 'accepted_by_provider', label: 'Accepted by provider (inbox delivery not confirmed)' },
    failed: { status: 'failed', label: 'Failed' },
    skipped: { status: 'skipped', label: 'Skipped' }
  };
  const mapped = statusMap[row.notif_status] || { status: row.notif_status, label: row.notif_status };
  return {
    ...mapped,
    rawStatus: row.notif_status,
    notificationId: row.notif_id,
    attempts: Number(row.notif_attempts || 0),
    error: row.notif_error ?? null,
    sentAt: utcDateTime(row.notif_sent_at)
  };
}

function applicationSummaryFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    jobId: row.job_id,
    submittedRevision: row.submitted_revision,
    jobTitle: row.job_title_snapshot,
    originalServiceId: row.original_service_id,
    originalServiceLabel: row.original_service_label,
    applicantName: row.applicant_name ?? null,
    mobile: row.mobile_display ?? null,
    email: row.email_normalized ?? null,
    state: row.state,
    submittedAt: utcDateTime(row.submitted_at),
    expiresAt: utcDateTime(row.expires_at),
    closedAt: utcDateTime(row.closed_at),
    reviewerId: row.reviewer_id ?? null,
    reviewerName: row.reviewer_name ?? null,
    approvedServiceId: row.approved_service_id ?? null,
    approvedServiceLabel: row.approved_service_label ?? null,
    employeeId: row.employee_id ?? null,
    documentsPurgedAt: utcDateTime(row.documents_purged_at),
    personalDataPurgedAt: utcDateTime(row.personal_data_purged_at),
    emailStatus: emailStatusFromRow(row)
  };
}

/* ---------- Public endpoints logic ---------- */

export async function listOpenHiringJobs({ limit = 25, cursor = null } = {}) {
  const params = [];
  let where = "j.status = 'open'";
  if (cursor) {
    where += ' AND j.id > ?';
    params.push(cursor);
  }
  const rows = await query(
    `SELECT j.*, s.name AS service_name, s.category AS service_category
     FROM hiring_jobs j
     JOIN services s ON s.id = j.service_id
     WHERE ${where}
     ORDER BY j.id ASC
     LIMIT ?`,
    [...params, limit + 1]
  );
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  return {
    jobs: page.map(publicJobFromRow),
    nextCursor: hasMore && page.length ? page.at(-1).id : null,
    limit
  };
}

export async function getOpenHiringJob(jobId) {
  const rows = await query(
    `SELECT j.*, s.name AS service_name, s.category AS service_category
     FROM hiring_jobs j
     JOIN services s ON s.id = j.service_id
     WHERE j.id = ? AND j.status = 'open'`,
    [jobId]
  );
  return publicJobFromRow(rows[0]);
}

function normalizeVerificationInput(body = {}) {
  const details = {};
  const jobId = parseHiringId(body.jobId);
  if (!jobId) details.jobId = 'Choose an open job.';

  const attemptKey = typeof body.attemptKey === 'string' ? body.attemptKey.trim() : '';
  if (!ATTEMPT_KEY_RE.test(attemptKey)) details.attemptKey = 'Refresh the form and try again.';

  const channel = typeof body.channel === 'string' ? body.channel.trim() : '';
  if (channel !== 'mobile' && channel !== 'email') details.channel = 'Choose mobile or email verification.';

  const rawDest = typeof body.destination === 'string' ? body.destination.trim() : '';
  let normalizedDest = '';
  if (channel === 'mobile') {
    normalizedDest = indianMobileDigits(rawDest);
    if (!normalizedDest) details.destination = INDIAN_MOBILE_ERROR;
  } else if (channel === 'email') {
    normalizedDest = normalizeLoginEmail(rawDest);
    if (!normalizedDest) details.destination = 'Enter a valid email address.';
  } else if (!rawDest) {
    details.destination = 'Enter a contact destination.';
  }

  return { details, jobId, attemptKey, channel, destination: normalizedDest };
}

export async function sendHiringVerification(body, { now = new Date() } = {}) {
  const { details, jobId, attemptKey, channel, destination } = normalizeVerificationInput(body);
  if (Object.keys(details).length) {
    return { status: 400, body: { error: 'Validation failed', details } };
  }

  const job = await getOpenHiringJob(jobId);
  if (!job) {
    return { status: 404, body: { error: 'That job is closed or unavailable.' } };
  }

  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const codeHash = hashToken(`${jobId}:${attemptKey}:${channel}:${destination}:${code}`);
  const nowText = sqlDateTime(now);
  const expiresText = sqlDateTime(new Date(now.getTime() + CODE_TTL_MS));
  const recentWindowText = sqlDateTime(new Date(now.getTime() - CODE_TTL_MS));

  const outcome = await inTransaction(async (db) => {
    const [[existing]] = await db.execute(
      'SELECT id, send_count, last_sent_at FROM hiring_contact_verifications WHERE job_id = ? AND attempt_key = ? AND channel = ? FOR UPDATE',
      [jobId, attemptKey, channel]
    );
    if (existing) {
      const lastSentText = existing.last_sent_at instanceof Date
        ? sqlDateTime(existing.last_sent_at)
        : String(existing.last_sent_at || '').replace('T', ' ').slice(0, 23);
      const withinWindow = lastSentText > recentWindowText;
      const nextSendCount = withinWindow ? Number(existing.send_count || 0) + 1 : 1;
      if (nextSendCount > CODE_MAX_SENDS) {
        return { rateLimited: true };
      }
      await db.execute(
        `UPDATE hiring_contact_verifications
         SET destination = ?, code_hash = ?, expires_at = ?, attempts = 0,
             verified_at = NULL, consumed_at = NULL, send_count = ?, last_sent_at = ?
         WHERE id = ?`,
        [destination, codeHash, expiresText, nextSendCount, nowText, existing.id]
      );
    } else {
      await db.execute(
        `INSERT INTO hiring_contact_verifications
           (job_id, attempt_key, channel, destination, code_hash, expires_at, attempts, send_count, last_sent_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, 1, ?, ?)`,
        [jobId, attemptKey, channel, destination, codeHash, expiresText, nowText, nowText]
      );
    }
    return { ok: true };
  });

  if (outcome.rateLimited) {
    return { status: 429, body: { error: 'Too many verification codes requested. Try again in a moment.' } };
  }

  if (hiringVerificationHook) {
    await hiringVerificationHook({ jobId, attemptKey, channel, destination, code, jobTitle: job.title });
  } else {
    await enqueueNotification({
      userId: null,
      type: 'hiring_verification',
      channel: channel === 'mobile' ? 'sms' : 'email',
      destination,
      data: { code, jobTitle: job.title }
    });
  }

  return { status: 200, body: { ok: true, message: 'Verification code sent.' } };
}

export async function checkHiringVerification(body, { now = new Date() } = {}) {
  const { details, jobId, attemptKey, channel, destination } = normalizeVerificationInput(body);
  const code = typeof body?.code === 'string' ? body.code.trim() : String(body?.code ?? '').trim();
  if (!/^\d{6}$/.test(code)) details.code = 'Enter the 6-digit verification code.';
  if (Object.keys(details).length) {
    return { status: 400, body: { error: 'Validation failed', details } };
  }

  const nowText = sqlDateTime(now);
  const proofExpiresText = sqlDateTime(new Date(now.getTime() + VERIFIED_PROOF_TTL_MS));
  const expectedHash = hashToken(`${jobId}:${attemptKey}:${channel}:${destination}:${code}`);
  const INVALID_CODE = { status: 400, body: { error: 'That verification code is invalid or has expired.' } };

  const outcome = await inTransaction(async (db) => {
    const [[row]] = await db.execute(
      `SELECT id, destination, code_hash, expires_at, attempts, consumed_at, verified_at
       FROM hiring_contact_verifications
       WHERE job_id = ? AND attempt_key = ? AND channel = ? FOR UPDATE`,
      [jobId, attemptKey, channel]
    );
    if (!row || row.consumed_at != null || row.destination !== destination) {
      return INVALID_CODE;
    }
    const expiresText = row.expires_at instanceof Date
      ? sqlDateTime(row.expires_at)
      : String(row.expires_at || '').replace('T', ' ').slice(0, 23);
    if (!(expiresText > nowText) || Number(row.attempts) >= CODE_MAX_ATTEMPTS) {
      return INVALID_CODE;
    }
    if (row.code_hash !== expectedHash) {
      await db.execute('UPDATE hiring_contact_verifications SET attempts = attempts + 1 WHERE id = ?', [row.id]);
      return INVALID_CODE;
    }
    await db.execute(
      'UPDATE hiring_contact_verifications SET verified_at = ?, expires_at = ? WHERE id = ?',
      [nowText, proofExpiresText, row.id]
    );
    return { status: 200, body: { ok: true, verified: true, channel, destination } };
  });

  return outcome;
}

async function inHiringTransaction(fn, maxAttempts = 4) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await inTransaction(fn);
    } catch (error) {
      const retryable = error?.code === 'ER_LOCK_DEADLOCK' || error?.errno === 1213;
      if (!retryable || attempt >= maxAttempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 15));
    }
  }
}

export async function submitHiringApplication({
  jobId: rawJobId,
  revision: rawRevision,
  attemptKey: rawAttemptKey,
  name: rawName,
  mobile: rawMobile,
  email: rawEmail,
  answers: rawAnswers,
  files: rawFiles
}, { now = new Date() } = {}) {
  const jobId = parseHiringId(rawJobId);
  const revision = parseHiringId(rawRevision);
  const attemptKey = typeof rawAttemptKey === 'string' ? rawAttemptKey.trim() : '';

  if (!jobId || !revision || !ATTEMPT_KEY_RE.test(attemptKey)) {
    return {
      status: 400,
      body: {
        error: 'Validation failed',
        details: {
          ...(!jobId ? { jobId: 'Choose an open job.' } : {}),
          ...(!revision ? { revision: 'Reload the job form and try again.' } : {}),
          ...(!ATTEMPT_KEY_RE.test(attemptKey) ? { attemptKey: 'Refresh the form and try again.' } : {})
        }
      }
    };
  }

  // Compute raw file size limits and SHA-256 digests before opening DB tx.
  const filesMap = rawFiles && typeof rawFiles === 'object' ? rawFiles : {};
  let combinedBytes = 0;
  const preInspectedFiles = {};
  for (const [fieldId, entry] of Object.entries(filesMap)) {
    if (!entry) continue;
    const bytes = entry.buffer;
    if (!Buffer.isBuffer(bytes)) continue;
    if (bytes.length > HIRING_MAX_FILE_BYTES) {
      return {
        status: 413,
        body: {
          error: 'Each uploaded file must be 5 MiB or smaller.',
          details: { [fieldId]: 'File must be 5 MiB or smaller.' }
        }
      };
    }
    combinedBytes += bytes.length;
    if (combinedBytes > HIRING_MAX_COMBINED_BYTES) {
      return {
        status: 413,
        body: {
          error: 'Uploaded files exceed the 10 MiB combined limit.',
          details: { [fieldId]: 'Uploaded files exceed the 10 MiB combined limit.' }
        }
      };
    }
    preInspectedFiles[fieldId] = {
      buffer: bytes,
      size: bytes.length,
      submittedName: String(entry.filename || 'document'),
      sha256: sha256Hex(bytes)
    };
  }

  const parsedAnswers = typeof rawAnswers === 'string'
    ? parseJson(rawAnswers, null)
    : (rawAnswers && typeof rawAnswers === 'object' ? rawAnswers : {});
  if (!parsedAnswers || typeof parsedAnswers !== 'object' || Array.isArray(parsedAnswers)) {
    return { status: 400, body: { error: 'Validation failed', details: { answers: 'Send valid form answers.' } } };
  }

  const normalizedMobileDigits = indianMobileDigits(rawMobile);
  const normalizedEmail = normalizeLoginEmail(rawEmail);
  const payloadDigest = canonicalSubmissionDigest({
    jobId,
    revision,
    name: typeof rawName === 'string' ? rawName.trim() : '',
    mobileDigits: normalizedMobileDigits,
    emailNormalized: normalizedEmail,
    answers: parsedAnswers,
    files: preInspectedFiles
  });

  const nowText = sqlDateTime(now);
  const expiresText = sqlDateTime(addDays(now, HIRING_PENDING_EXPIRY_DAYS));

  // Pre-inspect file contents (magic bytes + sharp) only when we need to validate a fresh submission,
  // or inspect after replay check! Doing replay check first guarantees replays never break even if
  // job closed or proofs expired.
  const preOutcome = await inHiringTransaction(async (db) => {
    const [[existingAttempt]] = await db.execute(
      'SELECT payload_digest, response_status, response_body FROM hiring_submission_attempts WHERE job_id = ? AND attempt_key = ? FOR UPDATE',
      [jobId, attemptKey]
    );
    if (existingAttempt) {
      if (existingAttempt.payload_digest === payloadDigest) {
        return {
          done: true,
          status: Number(existingAttempt.response_status) || 201,
          body: parseJson(existingAttempt.response_body, { ok: true, message: HIRING_WAITING_MESSAGE })
        };
      }
      return {
        done: true,
        status: 409,
        body: {
          error: 'This submission attempt key was already used with different details. Start a fresh application attempt.',
          code: 'hiring_attempt_conflict'
        }
      };
    }

    const [[jobRow]] = await db.execute(
      `SELECT j.*, s.name AS service_name, s.category AS service_category
       FROM hiring_jobs j
       JOIN services s ON s.id = j.service_id
       WHERE j.id = ? LOCK IN SHARE MODE`,
      [jobId]
    );
    if (!jobRow) {
      return { done: true, status: 404, body: { error: 'Job not found.' } };
    }
    if (jobRow.status !== 'open') {
      return {
        done: true,
        status: 409,
        body: { error: 'This job is closed and no longer accepts applications.', code: 'hiring_job_closed' }
      };
    }

    const jobFields = parseJson(jobRow.fields, []);
    const validation = validateHiringSubmissionValues(
      jobFields,
      { name: rawName, mobile: rawMobile, email: rawEmail },
      parsedAnswers,
      preInspectedFiles
    );

    if (revision !== Number(jobRow.revision)) {
      return {
        done: true,
        status: 409,
        body: {
          error: 'This application form changed while you were filling it out. Review the updated fields before submitting again.',
          code: 'hiring_form_changed',
          job: publicJobFromRow(jobRow),
          details: validation.details
        }
      };
    }

    if (validation.sizeExceeded) {
      return {
        done: true,
        status: 413,
        body: {
          error: 'Uploaded files exceed the allowed size limit (5 MiB per file, 10 MiB combined).',
          details: validation.details
        }
      };
    }

    if (Object.keys(validation.details).length > 0) {
      return {
        done: true,
        status: 400,
        body: { error: 'Validation failed', details: validation.details }
      };
    }

    // Check file contents inside or before insert — let's inspect all referenced document fields now.
    const documentFields = jobFields.filter((field) => field.type === 'document' && preInspectedFiles[field.id]);
    const inspectedDocs = [];
    for (const field of documentFields) {
      const file = preInspectedFiles[field.id];
      const inspected = await inspectUploadedFile(file.buffer, file.submittedName);
      if (inspected.error) {
        return {
          done: true,
          status: inspected.tooLarge ? 413 : 400,
          body: { error: 'Validation failed', details: { [field.id]: inspected.error } }
        };
      }
      inspectedDocs.push({
        fieldId: field.id,
        fieldLabel: field.label,
        buffer: file.buffer,
        ...inspected
      });
    }

    // Reject files uploaded for unknown / non-document fields? Wait: ignore stray or validate?
    // Checking combinedBytes already bounded them; only document fields in the current form are saved.

    // Verify both mobile and email proofs belong to this attempt, match normalized destinations,
    // are unconsumed, and are unexpired.
    const [verifications] = await db.execute(
      `SELECT id, channel, destination, verified_at, consumed_at, expires_at
       FROM hiring_contact_verifications
       WHERE job_id = ? AND attempt_key = ? AND channel IN ('mobile', 'email')
       FOR UPDATE`,
      [jobId, attemptKey]
    );
    const byChannel = new Map(verifications.map((row) => [row.channel, row]));
    const verifErrors = {};
    for (const [channel, expectedDest] of [
      ['mobile', validation.contact.mobileDigits],
      ['email', validation.contact.email]
    ]) {
      const proof = byChannel.get(channel);
      const proofExpires = proof?.expires_at instanceof Date
        ? sqlDateTime(proof.expires_at)
        : String(proof?.expires_at || '').replace('T', ' ').slice(0, 23);
      if (
        !proof ||
        proof.verified_at == null ||
        proof.consumed_at != null ||
        proof.destination !== expectedDest ||
        !(proofExpires > nowText)
      ) {
        verifErrors[channel] = `Verify your ${channel === 'mobile' ? 'mobile number' : 'email address'} before submitting.`;
      }
    }
    if (Object.keys(verifErrors).length > 0) {
      return {
        done: true,
        status: 400,
        body: {
          error: 'Verify both your mobile number and email address before submitting.',
          code: 'hiring_verification_required',
          details: verifErrors
        }
      };
    }

    let applicationId = null;
    for (let insertAttempt = 0; insertAttempt < 2; insertAttempt += 1) {
      await db.query('SAVEPOINT hiring_app_insert');
      try {
        const [inserted] = await db.execute(
          `INSERT INTO hiring_applications
             (job_id, submitted_revision, job_title_snapshot, original_service_id, original_service_label,
              fields_snapshot, applicant_name, mobile_digits, mobile_display, email_normalized,
              answers, state, submitted_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
          [
            jobRow.id,
            jobRow.revision,
            jobRow.title,
            jobRow.service_id,
            jobRow.service_name,
            JSON.stringify(jobFields),
            validation.contact.name,
            validation.contact.mobileDigits,
            validation.contact.mobileDisplay,
            validation.contact.email,
            JSON.stringify(validation.answers),
            nowText,
            expiresText
          ]
        );
        applicationId = inserted.insertId;
        for (const doc of inspectedDocs) {
          await db.execute(
            `INSERT INTO hiring_application_documents
               (id, application_id, field_id, field_label, safe_filename, media_type, byte_count, sha256_digest, contents, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              randomUUID(),
              applicationId,
              doc.fieldId,
              doc.fieldLabel,
              doc.safeFilename,
              doc.mediaType,
              doc.byteCount,
              doc.sha256Digest,
              doc.buffer,
              nowText
            ]
          );
        }
        break;
      } catch (error) {
        if (
          error?.code === 'ER_DUP_ENTRY' &&
          (error.message.includes('uq_hiring_app_pending_mobile') || error.message.includes('uq_hiring_app_pending_email'))
        ) {
          await db.query('ROLLBACK TO SAVEPOINT hiring_app_insert');
          const [conflicts] = await db.execute(
            `SELECT id, expires_at FROM hiring_applications
             WHERE job_id = ? AND state = 'pending' AND (mobile_digits = ? OR email_normalized = ?)
             ORDER BY id ASC FOR UPDATE`,
            [jobId, validation.contact.mobileDigits, validation.contact.email]
          );
          if (!conflicts.length) throw error;
          let expiredAny = false;
          for (const conflict of conflicts) {
            const cExp = conflict.expires_at instanceof Date
              ? sqlDateTime(conflict.expires_at)
              : String(conflict.expires_at || '').replace('T', ' ').slice(0, 23);
            if (cExp <= nowText) {
              await db.execute(
                "UPDATE hiring_applications SET state = 'expired', closed_at = expires_at WHERE id = ?",
                [conflict.id]
              );
              expiredAny = true;
            }
          }
          if (expiredAny && insertAttempt === 0) continue;
          const activePending = conflicts.find((c) => {
            const cExp = c.expires_at instanceof Date
              ? sqlDateTime(c.expires_at)
              : String(c.expires_at || '').replace('T', ' ').slice(0, 23);
            return cExp > nowText;
          });
          if (!activePending) throw error;
          applicationId = activePending.id;
          break;
        }
        throw error;
      }
    }

    await db.execute(
      `UPDATE hiring_contact_verifications
       SET consumed_at = ?
       WHERE job_id = ? AND attempt_key = ? AND channel IN ('mobile', 'email')`,
      [nowText, jobId, attemptKey]
    );

    const responseBody = { ok: true, message: HIRING_WAITING_MESSAGE };
    await db.execute(
      `INSERT INTO hiring_submission_attempts
         (job_id, attempt_key, payload_digest, application_id, response_status, response_body, created_at)
       VALUES (?, ?, ?, ?, 201, ?, ?)`,
      [jobId, attemptKey, payloadDigest, applicationId, JSON.stringify(responseBody), nowText]
    );

    return { done: true, status: 201, body: responseBody };
  });

  return { status: preOutcome.status, body: preOutcome.body };
}

/* ---------- Admin endpoints logic ---------- */

export async function listAdminHiringJobs({ limit = 25, cursor = null } = {}) {
  const params = [];
  let where = '1=1';
  if (cursor) {
    where += ' AND j.id < ?';
    params.push(cursor);
  }
  const rows = await query(
    `SELECT j.*, s.name AS service_name, s.is_active AS service_is_active,
       (SELECT COUNT(*) FROM hiring_applications a WHERE a.job_id = j.id AND a.state = 'pending') AS pending_count
     FROM hiring_jobs j
     JOIN services s ON s.id = j.service_id
     WHERE ${where}
     ORDER BY j.id DESC
     LIMIT ?`,
    [...params, limit + 1]
  );
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  return {
    jobs: page.map(adminJobFromRow),
    nextCursor: hasMore && page.length ? page.at(-1).id : null,
    limit
  };
}

async function validateJobPayload(body, { creating, currentFields = [] } = {}) {
  const details = {};
  const title = typeof body?.title === 'string' ? body.title.trim() : '';
  if (title.length < 2 || title.length > 160) {
    details.title = 'Enter a job title of 2 to 160 characters.';
  }
  const description = typeof body?.description === 'string' ? body.description.trim() : '';
  if (description.length < 5 || description.length > 4000) {
    details.description = 'Enter a job description of 5 to 4000 characters.';
  }
  const serviceId = parseHiringId(body?.serviceId);
  if (!serviceId) {
    details.serviceId = 'Choose a service for this job.';
  } else {
    const svc = await query('SELECT id FROM services WHERE id = ?', [serviceId]);
    if (!svc.length) details.serviceId = 'The selected service no longer exists.';
  }

  let status = 'closed';
  if (!creating && body?.status !== undefined) {
    const rawStatus = String(body.status).trim();
    if (!HIRING_JOB_STATUSES.includes(rawStatus)) details.status = 'Choose open or closed.';
    else status = rawStatus;
  }

  let revision;
  if (!creating) {
    revision = parseHiringId(body?.revision);
    if (!revision) details.revision = 'Reload the job before saving changes.';
  }

  const fieldsInput = body?.fields !== undefined ? body.fields : currentFields;
  const fieldCheck = validateHiringFieldsDefinition(fieldsInput, {
    assignId: () => `f_${randomBytes(6).toString('hex')}`
  });
  Object.assign(details, fieldCheck.errors);

  return {
    details,
    values: { title, description, serviceId, status, revision, fields: fieldCheck.fields }
  };
}

export async function createAdminHiringJob(body, req) {
  const { details, values } = await validateJobPayload(body, { creating: true });
  if (Object.keys(details).length) {
    return { status: 400, body: { error: 'Validation failed', details } };
  }
  const result = await query(
    `INSERT INTO hiring_jobs (title, description, status, service_id, revision, fields)
     VALUES (?, ?, 'closed', ?, 1, ?)`,
    [values.title, values.description, values.serviceId, JSON.stringify(values.fields)]
  );
  const jobId = result.insertId;
  await writeAudit(req, 'hiring.job_created', 'hiring_job', jobId, {
    serviceId: values.serviceId,
    status: 'closed'
  });
  const [saved] = await query(
    `SELECT j.*, s.name AS service_name, s.is_active AS service_is_active, 0 AS pending_count
     FROM hiring_jobs j JOIN services s ON s.id = j.service_id WHERE j.id = ?`,
    [jobId]
  );
  return { status: 201, body: { job: adminJobFromRow(saved) } };
}

export async function updateAdminHiringJob(jobId, body, req) {
  const outcome = await inTransaction(async (db) => {
    const [[current]] = await db.execute('SELECT * FROM hiring_jobs WHERE id = ? FOR UPDATE', [jobId]);
    if (!current) return { status: 404, body: { error: 'Job not found.' } };

    const reqRevision = parseHiringId(body?.revision);
    if (!reqRevision) {
      return { status: 400, body: { error: 'Validation failed', details: { revision: 'Send the current revision.' } } };
    }
    if (reqRevision !== Number(current.revision)) {
      return {
        status: 409,
        body: {
          error: 'This job changed since you opened it. Reload the current job before reapplying your edits.',
          code: 'hiring_job_conflict'
        }
      };
    }

    const currentFields = parseJson(current.fields, []);
    const mergedBody = {
      title: body.title !== undefined ? body.title : current.title,
      description: body.description !== undefined ? body.description : current.description,
      serviceId: body.serviceId !== undefined ? body.serviceId : current.service_id,
      status: body.status !== undefined ? body.status : current.status,
      fields: body.fields !== undefined ? body.fields : currentFields,
      revision: reqRevision
    };
    const { details, values } = await validateJobPayload(mergedBody, { creating: false, currentFields });
    if (Object.keys(details).length) {
      return { status: 400, body: { error: 'Validation failed', details } };
    }

    await db.execute(
      `UPDATE hiring_jobs
       SET title = ?, description = ?, status = ?, service_id = ?, fields = ?, revision = revision + 1
       WHERE id = ?`,
      [values.title, values.description, values.status, values.serviceId, JSON.stringify(values.fields), jobId]
    );
    const [[saved]] = await db.execute(
      `SELECT j.*, s.name AS service_name, s.is_active AS service_is_active,
         (SELECT COUNT(*) FROM hiring_applications a WHERE a.job_id = j.id AND a.state = 'pending') AS pending_count
       FROM hiring_jobs j JOIN services s ON s.id = j.service_id WHERE j.id = ?`,
      [jobId]
    );
    return { status: 200, body: { job: adminJobFromRow(saved) }, values };
  });

  if (outcome.status === 200) {
    await writeAudit(req, 'hiring.job_updated', 'hiring_job', jobId, {
      status: outcome.values.status,
      serviceId: outcome.values.serviceId,
      revision: outcome.body.job.revision
    });
  }
  return { status: outcome.status, body: outcome.body };
}

export async function expirePendingHiringApplications(dbOrQuery = query, now = new Date()) {
  const exec = typeof dbOrQuery === 'function' ? dbOrQuery : (sql, params) => dbOrQuery.execute(sql, params);
  const nowText = sqlDateTime(now);
  const res = await exec(
    `UPDATE hiring_applications
     SET state = 'expired', closed_at = expires_at
     WHERE state = 'pending' AND expires_at <= ?`,
    [nowText]
  );
  const resultObj = Array.isArray(res) ? res[0] : res;
  return resultObj?.affectedRows ?? 0;
}

export async function listAdminHiringApplications({ jobId = null, state = '', limit = 25, cursor = null, now = new Date() } = {}) {
  await expirePendingHiringApplications(query, now);
  const conditions = [];
  const params = [];
  if (jobId) {
    conditions.push('a.job_id = ?');
    params.push(jobId);
  }
  if (state && HIRING_APPLICATION_STATES.includes(state)) {
    conditions.push('a.state = ?');
    params.push(state);
  }
  if (cursor) {
    conditions.push('a.id < ?');
    params.push(cursor);
  }
  const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = await query(
    `SELECT a.*, r.display_name AS reviewer_name,
       s.name AS approved_service_label,
       n.id AS notif_id, n.status AS notif_status, n.attempts AS notif_attempts,
       n.error AS notif_error, n.sent_at AS notif_sent_at
     FROM hiring_applications a
     LEFT JOIN users r ON r.id = a.reviewer_id
     LEFT JOIN services s ON s.id = a.approved_service_id
     LEFT JOIN notifications n ON n.id = a.approval_notification_id
     ${whereSql}
     ORDER BY a.id DESC
     LIMIT ?`,
    [...params, limit + 1]
  );
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  return {
    applications: page.map(applicationSummaryFromRow),
    nextCursor: hasMore && page.length ? page.at(-1).id : null,
    limit
  };
}

export async function getAdminHiringApplication(appId, { now = new Date() } = {}) {
  await expirePendingHiringApplications(query, now);
  const rows = await query(
    `SELECT a.*, r.display_name AS reviewer_name,
       s.name AS approved_service_label,
       orig.is_active AS original_service_active,
       n.id AS notif_id, n.status AS notif_status, n.attempts AS notif_attempts,
       n.error AS notif_error, n.sent_at AS notif_sent_at
     FROM hiring_applications a
     LEFT JOIN users r ON r.id = a.reviewer_id
     LEFT JOIN services s ON s.id = a.approved_service_id
     LEFT JOIN services orig ON orig.id = a.original_service_id
     LEFT JOIN notifications n ON n.id = a.approval_notification_id
     WHERE a.id = ?`,
    [appId]
  );
  const row = rows[0];
  if (!row) return null;
  const docs = await query(
    `SELECT id, field_id, field_label, safe_filename, media_type, byte_count, created_at
     FROM hiring_application_documents
     WHERE application_id = ?
     ORDER BY created_at ASC, id ASC`,
    [appId]
  );
  return {
    ...applicationSummaryFromRow(row),
    originalServiceAvailable: Boolean(row.original_service_id && row.original_service_active),
    fieldsSnapshot: parseJson(row.fields_snapshot, []),
    answers: parseJson(row.answers, null),
    documents: docs.map((doc) => ({
      id: doc.id,
      fieldId: doc.field_id,
      fieldLabel: doc.field_label,
      safeFilename: doc.safe_filename,
      mediaType: doc.media_type,
      byteCount: Number(doc.byte_count),
      createdAt: utcDateTime(doc.created_at)
    }))
  };
}

export async function getAdminHiringDocument(appId, documentId, req) {
  if (!UUID_RE.test(String(documentId || ''))) return null;
  const rows = await query(
    `SELECT d.id, d.field_id, d.safe_filename, d.media_type, d.byte_count, d.contents
     FROM hiring_application_documents d
     WHERE d.id = ? AND d.application_id = ?`,
    [documentId, appId]
  );
  const doc = rows[0];
  if (!doc) return null;
  await writeAudit(req, 'hiring.document_downloaded', 'hiring_application', appId, {
    documentId: doc.id,
    fieldId: doc.field_id
  });
  return doc;
}

export async function decideHiringApplication(appId, body, reviewer, req, { now = new Date() } = {}) {
  const decision = typeof body?.decision === 'string' ? body.decision.trim() : '';
  if (decision !== 'approve' && decision !== 'reject') {
    return { status: 400, body: { error: 'Validation failed', details: { decision: 'Choose approve or reject.' } } };
  }
  const replacementServiceId = body?.serviceId != null && body.serviceId !== '' ? parseHiringId(body.serviceId) : null;
  if (body?.serviceId != null && body.serviceId !== '' && !replacementServiceId) {
    return { status: 400, body: { error: 'Validation failed', details: { serviceId: 'Choose an active service.' } } };
  }

  const nowText = sqlDateTime(now);
  const randomPasswordHash = decision === 'approve'
    ? await hashPassword(randomBytes(32).toString('hex'))
    : null;

  const outcome = await inHiringTransaction(async (db) => {
    const [[app]] = await db.execute('SELECT * FROM hiring_applications WHERE id = ? FOR UPDATE', [appId]);
    if (!app) return { status: 404, body: { error: 'Application not found.' } };

    const expiresText = app.expires_at instanceof Date
      ? sqlDateTime(app.expires_at)
      : String(app.expires_at || '').replace('T', ' ').slice(0, 23);

    if (app.state === 'pending' && nowText >= expiresText) {
      await db.execute(
        "UPDATE hiring_applications SET state = 'expired', closed_at = expires_at WHERE id = ?",
        [appId]
      );
      return { status: 409, body: { error: 'This application expired after 180 days pending.' } };
    }

    if (app.state === 'approved') {
      if (decision === 'approve') return { status: 200, repeated: true };
      return { status: 409, body: { error: 'This application has already been approved.' } };
    }
    if (app.state === 'rejected') {
      if (decision === 'reject') return { status: 200, repeated: true };
      return { status: 409, body: { error: 'This application has already been rejected.' } };
    }
    if (app.state === 'expired') {
      return { status: 409, body: { error: 'This application has expired and can no longer be reviewed.' } };
    }

    if (decision === 'reject') {
      await db.execute(
        "UPDATE hiring_applications SET state = 'rejected', closed_at = ?, reviewer_id = ? WHERE id = ?",
        [nowText, reviewer.id, appId]
      );
      return { status: 200, action: 'rejected' };
    }

    // Approval: verify original service availability or active replacement.
    let finalService = null;
    if (app.original_service_id) {
      const [[orig]] = await db.execute('SELECT id, name, is_active FROM services WHERE id = ? FOR UPDATE', [app.original_service_id]);
      if (orig && orig.is_active) finalService = orig;
    }
    if (!finalService) {
      if (!replacementServiceId) {
        return {
          status: 409,
          body: {
            error: 'The service on this application is unavailable. Choose an active replacement service before approving.',
            code: 'service_unavailable'
          }
        };
      }
      const [[replacement]] = await db.execute('SELECT id, name, is_active FROM services WHERE id = ? FOR UPDATE', [replacementServiceId]);
      if (!replacement || !replacement.is_active) {
        return {
          status: 409,
          body: {
            error: 'The selected replacement service is unavailable. Choose an active service.',
            code: 'service_unavailable'
          }
        };
      }
      finalService = replacement;
    }

    // Reserve both contacts against existing users under locks.
    const mobileTen = app.mobile_digits;
    const mobileWithPrefix = `91${mobileTen}`;
    const emailNorm = app.email_normalized;
    const [directConflicts] = await db.execute(
      `SELECT id FROM users
       WHERE login_mobile IN (?, ?) OR login_email = ? OR email = ? OR username IN (?, ?, ?)
       LIMIT 1 FOR UPDATE`,
      [mobileTen, mobileWithPrefix, emailNorm, emailNorm, mobileTen, mobileWithPrefix, emailNorm]
    );
    if (directConflicts.length) {
      return {
        status: 409,
        body: {
          error: 'An existing account already uses this applicant’s mobile number or email. Reject the duplicate or manage the existing employee instead.',
          code: 'contact_conflict'
        }
      };
    }
    const [legacyPhoneUsers] = await db.execute(
      `SELECT id, username FROM users WHERE username REGEXP ? FOR UPDATE`,
      [MOBILE_USERNAME_RE]
    );
    if (legacyPhoneUsers.some((row) => indianMobileDigits(row.username) === mobileTen || phoneDigits(row.username) === mobileTen)) {
      return {
        status: 409,
        body: {
          error: 'An existing account already uses this applicant’s mobile number or email. Reject the duplicate or manage the existing employee instead.',
          code: 'contact_conflict'
        }
      };
    }

    let employeeId = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const username = `emp_${app.id}_${randomBytes(4).toString('hex')}`;
      await db.query('SAVEPOINT hiring_user_insert');
      try {
        const [userResult] = await db.execute(
          `INSERT INTO users
             (username, password_hash, role, display_name, phone, is_active,
              login_mobile, login_email, email, phone_verified, must_change_password)
           VALUES (?, ?, 'employee', ?, ?, 1, ?, ?, ?, 1, 0)`,
          [username, randomPasswordHash, app.applicant_name, app.mobile_display, mobileTen, emailNorm, emailNorm]
        );
        employeeId = userResult.insertId;
        break;
      } catch (error) {
        await db.query('ROLLBACK TO SAVEPOINT hiring_user_insert');
        if (error?.code === 'ER_DUP_ENTRY') {
          if (error.message.includes('uniq_users_username')) continue;
          return {
            status: 409,
            body: {
              error: 'An existing account already uses this applicant’s mobile number or email. Reject the duplicate or manage the existing employee instead.',
              code: 'contact_conflict'
            }
          };
        }
        throw error;
      }
    }
    if (!employeeId) throw new Error('Could not allocate unique employee username');

    await db.execute(
      'INSERT INTO employee_services (employee_id, service_id, is_online) VALUES (?, ?, 0)',
      [employeeId, finalService.id]
    );

    const rendered = renderNotification('hiring_approved', {
      name: app.applicant_name,
      jobTitle: app.job_title_snapshot,
      serviceName: finalService.name
    });
    const [notifResult] = await db.execute(
      `INSERT INTO notifications
         (user_id, request_id, type, channel, destination, subject, body, status, error, attempts, created_at)
       VALUES (?, NULL, 'hiring_approved', 'email', ?, ?, ?, 'queued', NULL, 0, ?)`,
      [employeeId, emailNorm, rendered.subject, rendered.body, nowText]
    );
    const notificationId = notifResult.insertId;

    await db.execute(
      `UPDATE hiring_applications
       SET state = 'approved', closed_at = ?, reviewer_id = ?, approved_service_id = ?,
           employee_id = ?, approval_notification_id = ?
       WHERE id = ?`,
      [nowText, reviewer.id, finalService.id, employeeId, notificationId, appId]
    );

    return {
      status: 200,
      action: 'approved',
      employeeId,
      approvedServiceId: finalService.id,
      notificationId
    };
  });

  if (outcome.status !== 200) return outcome;

  if (outcome.action === 'rejected') {
    await writeAudit(req, 'hiring.application_rejected', 'hiring_application', appId, {
      decision: 'reject'
    });
  } else if (outcome.action === 'approved') {
    await writeAudit(req, 'hiring.application_approved', 'hiring_application', appId, {
      decision: 'approve',
      employeeId: outcome.employeeId,
      approvedServiceId: outcome.approvedServiceId,
      notificationId: outcome.notificationId
    });
  }

  const application = await getAdminHiringApplication(appId, { now });
  return {
    status: 200,
    body: {
      application,
      employeeId: application.employeeId,
      emailStatus: application.emailStatus
    }
  };
}

/* ---------- Retention sweep helpers (AC-7) ---------- */

export async function runHiringRetentionSweep({ now = new Date() } = {}) {
  const counts = {
    hiringVerifications: 0,
    hiringExpired: 0,
    hiringDocumentsPurged: 0,
    hiringApplicationsAnonymised: 0
  };
  const nowText = sqlDateTime(now);
  const docCutoffText = sqlDateTime(addDays(now, -HIRING_DOCUMENT_RETENTION_DAYS));
  const personalCutoffText = sqlDateTime(subtractCalendarMonths(now, HIRING_PERSONAL_RETENTION_MONTHS));

  counts.hiringVerifications = (await query(
    'DELETE FROM hiring_contact_verifications WHERE expires_at < ?',
    [nowText]
  )).affectedRows ?? 0;

  counts.hiringExpired = await expirePendingHiringApplications(query, now);

  // 90 days after closure (approved, rejected, or expired): delete documents and metadata.
  const docsToPurge = await query(
    `SELECT id FROM hiring_applications
     WHERE state IN ('approved', 'rejected', 'expired')
       AND documents_purged_at IS NULL
       AND closed_at IS NOT NULL
       AND closed_at <= ?`,
    [docCutoffText]
  );
  for (const row of docsToPurge) {
    await inTransaction(async (db) => {
      await db.execute('DELETE FROM hiring_application_documents WHERE application_id = ?', [row.id]);
      await db.execute(
        'UPDATE hiring_applications SET documents_purged_at = ? WHERE id = ? AND documents_purged_at IS NULL',
        [nowText, row.id]
      );
    });
    counts.hiringDocumentsPurged += 1;
  }

  // 12 calendar months after closure: remove name, contacts, answers, and submission digests.
  const appsToPurge = await query(
    `SELECT id FROM hiring_applications
     WHERE state IN ('approved', 'rejected', 'expired')
       AND personal_data_purged_at IS NULL
       AND closed_at IS NOT NULL
       AND closed_at <= ?`,
    [personalCutoffText]
  );
  for (const row of appsToPurge) {
    await inTransaction(async (db) => {
      await db.execute('DELETE FROM hiring_application_documents WHERE application_id = ?', [row.id]);
      await db.execute('DELETE FROM hiring_submission_attempts WHERE application_id = ?', [row.id]);
      await db.execute(
        `UPDATE hiring_applications
         SET applicant_name = NULL,
             mobile_digits = NULL,
             mobile_display = NULL,
             email_normalized = NULL,
             answers = NULL,
             documents_purged_at = COALESCE(documents_purged_at, ?),
             personal_data_purged_at = ?
         WHERE id = ? AND personal_data_purged_at IS NULL`,
        [nowText, nowText, row.id]
      );
    });
    counts.hiringApplicationsAnonymised += 1;
  }

  return counts;
}
