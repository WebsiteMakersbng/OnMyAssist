import { Router } from 'express';
import { query } from '../db.js';
import { requireRole } from '../middleware.js';
import { checkBooking, inTransaction, loadRequest, loadRequests } from '../requests.js';
import { serviceFromRow } from '../services.js';

// Customers see the employee's name and phone only once the job is accepted.
function forCustomer(request) {
  const { customer, ...rest } = request;
  const visible = ['accepted', 'in_progress', 'completed'].includes(request.status);
  return { ...rest, employee: visible ? request.employee : null };
}

export const customerRouter = Router();

customerRouter.use(requireRole('customer'));

customerRouter.get('/services', async (req, res, next) => {
  try {
    const rows = await query(
      'SELECT * FROM services WHERE is_active = 1 ORDER BY sort_order ASC, id ASC'
    );
    res.set('Cache-Control', 'no-store').json({ services: rows.map((row) => serviceFromRow(row)) });
  } catch (error) {
    next(error);
  }
});

customerRouter.get('/areas', async (req, res, next) => {
  try {
    const areas = await query('SELECT id, name FROM areas ORDER BY name ASC');
    res.json({ areas });
  } catch (error) {
    next(error);
  }
});

customerRouter.get('/requests', async (req, res, next) => {
  try {
    const requests = await loadRequests('r.customer_id = ?', [req.user.id], { limit: 100 });
    res.json({ requests: requests.map(forCustomer) });
  } catch (error) {
    next(error);
  }
});

customerRouter.post('/requests', async (req, res, next) => {
  try {
    const outcome = await inTransaction(async (db) => {
      const { failure, service, values, quote, areaId, driverBookingSnapshot } = await checkBooking(req.body, {
        db, booker: req.user
      });
      if (failure) return { failure };
      const [result] = await db.execute(
        `INSERT INTO service_requests
          (service_id, customer_id, service_name, price_amount, duration_minutes, quote, answers, area_id, driver_booking_snapshot)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          service.id,
          req.user.id,
          service.name,
          quote.priceAmount,
          quote.durationMinutes,
          JSON.stringify(quote),
          JSON.stringify(values),
          areaId,
          driverBookingSnapshot && JSON.stringify(driverBookingSnapshot)
        ]
      );
      return { requestId: result.insertId };
    });
    if (outcome.failure) return res.status(outcome.failure.status).json(outcome.failure.body);
    return res.status(201).json({ request: forCustomer(await loadRequest(outcome.requestId)) });
  } catch (error) {
    return next(error);
  }
});
