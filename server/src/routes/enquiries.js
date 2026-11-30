import { Router } from 'express';
import { query } from '../db.js';

export const enquiriesRouter = Router();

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

enquiriesRouter.post('/', async (req, res, next) => {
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

    res.status(201).json({
      ok: true,
      reference: `ENQ-${String(result.insertId).padStart(5, '0')}`
    });
  } catch (error) {
    next(error);
  }
});
