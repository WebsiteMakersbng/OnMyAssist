import { Router } from 'express';
import { query } from '../db.js';
import { checkBooking } from '../requests.js';
import { serviceFromRow } from '../services.js';

export const publicRouter = Router();

publicRouter.get('/services', async (req, res, next) => {
  try {
    const rows = await query(
      'SELECT * FROM services WHERE is_active = 1 ORDER BY sort_order ASC, id ASC'
    );

    res.set('Cache-Control', 'no-store').json({
      services: rows.map((row) => {
        const { sortOrder, isActive, ...service } = serviceFromRow(row);
        return service;
      })
    });
  } catch (error) {
    next(error);
  }
});

publicRouter.get('/areas', async (req, res, next) => {
  try {
    const areas = await query('SELECT id, name FROM areas ORDER BY name ASC');
    res.json({ areas });
  } catch (error) {
    next(error);
  }
});

// Lets the booking page report form mistakes before asking the visitor to sign in.
// Nothing is saved here; POST /api/customer/requests creates the request.
publicRouter.post('/booking/check', async (req, res, next) => {
  try {
    const { failure, quote, ratePerKmPaise } = await checkBooking(req.body);
    if (failure) return res.status(failure.status).json(failure.body);
    return res.json({ ok: true, quote, ratePerKmPaise });
  } catch (error) {
    return next(error);
  }
});
