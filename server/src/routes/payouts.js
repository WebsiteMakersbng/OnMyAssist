import { Router } from 'express';
import { requireRole } from '../middleware.js';
import { query } from '../db.js';
import { requestReference } from '../requests.js';

export const payoutsRouter = Router();
payoutsRouter.use(requireRole('admin'));

payoutsRouter.get('/', async (req, res) => {
  const payouts = await query(`SELECT r.id, r.service_name AS serviceName, u.display_name AS employeeName,
    c.display_name AS customerName,
    r.price_amount AS bookingTotal, p.amount, p.paid_at AS paidAt
    FROM service_requests r JOIN users u ON u.id = r.assigned_employee_id
    JOIN users c ON c.id = r.customer_id
    LEFT JOIN employee_payouts p ON p.request_id = r.id
    WHERE r.status = 'completed' ORDER BY p.request_id IS NULL DESC, r.id DESC`);
  res.json({ payouts: payouts.map((job) => ({ ...job, reference: requestReference(job.id) })) });
});

payoutsRouter.post('/:id', async (req, res, next) => {
  const amount = String(req.body?.amount ?? '');
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(amount) || Number(amount) <= 0) {
    return res.status(400).json({ error: 'Enter a positive amount with up to two decimal places.' });
  }
  if (!/^[1-9]\d*$/.test(req.params.id)) return res.sendStatus(404);
  try {
    const result = await query(`INSERT INTO employee_payouts (request_id, employee_id, recorded_by, amount)
      SELECT id, assigned_employee_id, ?, ? FROM service_requests
      WHERE id = ? AND status = 'completed' AND assigned_employee_id IS NOT NULL`, [req.user.id, amount, req.params.id]);
    if (!result.affectedRows) return res.status(409).json({ error: 'Payment requires a completed employee job.' });
    res.status(201).json({ ok: true });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Payment already recorded.' });
    next(error);
  }
});
