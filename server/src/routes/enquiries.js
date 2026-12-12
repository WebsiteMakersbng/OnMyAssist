import { Router } from 'express';
import { query } from '../db.js';
import { limitPerMinute } from '../rate-limit.js';
import { enqueueNotification } from '../notifications.js';

export const enquiriesRouter = Router();
const enquiryLimiter = limitPerMinute(5, (req) => req.ip, 'Too many enquiries. Try again in a moment.');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validate(body) {
  const errors = {};
  const name = String(body.name || '').trim();
  const email = String(body.email || '').trim();
  const phone = String(body.phone || '').trim();
  const message = String(body.message || '').trim();
  const serviceSlug = String(body.serviceSlug || '').trim();

  if (name.length < 2) errors.name = 'Tell us your name';
  if (name.length > 120) errors.name = 'That name is too long';
  if (!EMAIL_RE.test(email)) errors.email = 'Enter a valid email address';
  if (phone && !/^[0-9+\-\s()]{7,20}$/.test(phone)) errors.phone = 'Enter a valid phone number';
  if (message.length < 10) errors.message = 'Add a little more detail, at least 10 characters';
  if (message.length > 2000) errors.message = 'Please keep it under 2000 characters';
  if (serviceSlug.length > 64) errors.serviceSlug = 'Unknown service';

  return { errors, values: { name, email, phone, message, serviceSlug } };
}

enquiriesRouter.post('/', enquiryLimiter, async (req, res, next) => {
  // Honeypot: humans never see the website field. Pretend success, store nothing.
  const honeypot = typeof req.body?.website === 'string' ? req.body.website.trim() : '';
  if (honeypot) return res.status(201).json({ ok: true, reference: 'ENQ-00000' });

  const { errors, values } = validate(req.body || {});

  if (Object.keys(errors).length > 0) {
    return res.status(400).json({ error: 'Validation failed', details: errors });
  }

  try {
    const result = await query(
      `INSERT INTO enquiries (name, email, phone, service_slug, message)
       VALUES (?, ?, ?, ?, ?)`,
      [
        values.name,
        values.email,
        values.phone || null,
        values.serviceSlug || null,
        values.message
      ]
    );

    const reference = `ENQ-${String(result.insertId).padStart(5, '0')}`;
    // Acknowledgement to the submitted address, even without an account
    // (AUD-004). Best-effort: never fail the enquiry on notification errors.
    try {
      await enqueueNotification({
        userId: null, type: 'enquiry_received', channel: 'email', destination: values.email,
        data: { enquiryId: result.insertId, reference, name: values.name }
      });
    } catch {
      // The enquiry is stored; the acknowledgement row is best-effort.
    }

    res.status(201).json({
      ok: true,
      reference
    });
  } catch (error) {
    next(error);
  }
});
