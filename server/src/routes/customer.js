import { Router } from 'express';
import { query } from '../db.js';
import { requireRole } from '../middleware.js';
import { checkBooking, loadRequest, loadRequests } from '../requests.js';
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
    res.json({ services: rows.map(serviceFromRow) });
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
    const { failure, service, values, areaId } = await checkBooking(req.body);
    if (failure) return res.status(failure.status).json(failure.body);

    const result = await query(
      `INSERT INTO service_requests
        (service_id, customer_id, service_name, price_amount, duration_minutes, answers, area_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        service.id,
        req.user.id,
        service.name,
        service.rateAmount,
        service.durationMinutes,
        JSON.stringify(values),
        areaId
      ]
    );
    return res.status(201).json({ request: forCustomer(await loadRequest(result.insertId)) });
  } catch (error) {
    return next(error);
  }
});
