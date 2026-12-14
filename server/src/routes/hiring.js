import { Router, raw } from 'express';
import {
  checkHiringVerification,
  getOpenHiringJob,
  listOpenHiringJobs,
  parseHiringCursor,
  parseHiringId,
  parseHiringLimit,
  sendHiringVerification,
  submitHiringApplication
} from '../hiring.js';
import { limitPerMinute } from '../rate-limit.js';
import { indianMobileDigits, normalizeLoginEmail } from '../../../shared/account.mjs';
import { HIRING_MAX_FILE_BYTES, HIRING_MAX_REQUEST_BYTES } from '../../../shared/hiring.mjs';

export const hiringRouter = Router();

const TOO_MANY_ATTEMPTS = 'Too many attempts. Try again in a moment.';
const ipRateLimit = Number(process.env.HIRING_RATE_LIMIT);
const PER_IP_MAX = Number.isInteger(ipRateLimit) && ipRateLimit > 0 ? ipRateLimit : 120;

function contactKey(req) {
  if (req.body?.channel === 'mobile') return indianMobileDigits(req.body.destination) || req.ip;
  if (req.body?.channel === 'email') return normalizeLoginEmail(req.body.destination) || req.ip;
  return req.ip;
}

const sendIpLimit = limitPerMinute(PER_IP_MAX, (req) => req.ip, TOO_MANY_ATTEMPTS);
const sendContactLimit = limitPerMinute(10, contactKey, TOO_MANY_ATTEMPTS);
const checkIpLimit = limitPerMinute(PER_IP_MAX, (req) => req.ip, TOO_MANY_ATTEMPTS);
const checkContactLimit = limitPerMinute(15, contactKey, TOO_MANY_ATTEMPTS);
const submitIpLimit = limitPerMinute(PER_IP_MAX, (req) => req.ip, TOO_MANY_ATTEMPTS);

hiringRouter.get('/jobs', async (req, res, next) => {
  try {
    const { limit, invalid: limitInvalid } = parseHiringLimit(req.query.limit, 25, 100);
    const { cursor, invalid: cursorInvalid } = parseHiringCursor(req.query.cursor);
    if (limitInvalid || cursorInvalid) {
      return res.status(400).json({ error: 'Validation failed', details: { cursor: 'Send valid pagination parameters.' } });
    }
    const result = await listOpenHiringJobs({ limit, cursor });
    return res.set('Cache-Control', 'no-store').json(result);
  } catch (error) {
    return next(error);
  }
});

hiringRouter.get('/jobs/:id', async (req, res, next) => {
  try {
    const jobId = parseHiringId(req.params.id);
    if (!jobId) return res.status(404).json({ error: 'Job not found.' });
    const job = await getOpenHiringJob(jobId);
    if (!job) return res.status(404).json({ error: 'Job not found.' });
    return res.set('Cache-Control', 'no-store').json({ job });
  } catch (error) {
    return next(error);
  }
});

hiringRouter.post('/verification/send', sendIpLimit, sendContactLimit, async (req, res, next) => {
  try {
    const outcome = await sendHiringVerification(req.body || {});
    return res.status(outcome.status).json(outcome.body);
  } catch (error) {
    return next(error);
  }
});

hiringRouter.post('/verification/check', checkIpLimit, checkContactLimit, async (req, res, next) => {
  try {
    const outcome = await checkHiringVerification(req.body || {});
    return res.status(outcome.status).json(outcome.body);
  } catch (error) {
    return next(error);
  }
});

function precheckMultipartSize(req, res, next) {
  const contentType = String(req.headers['content-type'] || '');
  if (!contentType.toLowerCase().startsWith('multipart/form-data')) {
    return res.status(400).json({ error: 'Submit the application as multipart form data.' });
  }
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > HIRING_MAX_REQUEST_BYTES) {
    return res.status(413).json({ error: 'Uploaded files exceed the allowed size limit.' });
  }
  return next();
}

const RESERVED_FORM_KEYS = new Set(['jobId', 'revision', 'attemptKey', 'name', 'mobile', 'email', 'answers']);

hiringRouter.post(
  '/applications',
  submitIpLimit,
  precheckMultipartSize,
  raw({ type: 'multipart/form-data', limit: HIRING_MAX_REQUEST_BYTES }),
  async (req, res, next) => {
    try {
      if (!Buffer.isBuffer(req.body)) {
        return res.status(400).json({ error: 'Submit the application as multipart form data.' });
      }
      let formData;
      try {
        formData = await new Request('http://localhost/api/hiring/applications', {
          method: 'POST',
          headers: { 'content-type': req.headers['content-type'] },
          body: req.body
        }).formData();
      } catch {
        return res.status(400).json({ error: 'Invalid multipart form data.' });
      }

      const files = {};
      for (const [key, value] of formData.entries()) {
        if (value && typeof value === 'object' && typeof value.arrayBuffer === 'function') {
          const fieldId = key.startsWith('file_') ? key.slice(5) : (RESERVED_FORM_KEYS.has(key) ? '' : key);
          if (!fieldId) continue;
          if (value.size > HIRING_MAX_FILE_BYTES) {
            return res.status(413).json({
              error: 'Each uploaded file must be 5 MiB or smaller.',
              details: { [fieldId]: 'File must be 5 MiB or smaller.' }
            });
          }
          files[fieldId] = {
            filename: value.name || 'document',
            buffer: Buffer.from(await value.arrayBuffer())
          };
        }
      }

      const textField = (key) => {
        const val = formData.get(key);
        return typeof val === 'string' ? val : '';
      };

      const outcome = await submitHiringApplication({
        jobId: textField('jobId'),
        revision: textField('revision'),
        attemptKey: textField('attemptKey'),
        name: textField('name'),
        mobile: textField('mobile'),
        email: textField('email'),
        answers: textField('answers') || '{}',
        files
      });
      return res.status(outcome.status).json(outcome.body);
    } catch (error) {
      return next(error);
    }
  }
);
