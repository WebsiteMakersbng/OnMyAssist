import { randomUUID } from 'node:crypto';
import { payloadDigest, sqlUtcDate } from '../checkout-terms.js';
import { Router } from 'express';
import { query } from '../db.js';
import { DRIVER_ASSIST_SLUG } from '../driver-booking.js';
import { requireRole } from '../middleware.js';
import { checkBooking, inTransaction, loadRequest, loadRequests } from '../requests.js';
import { mountCustomerPayments } from './payments.js';
import { serviceFromRow } from '../services.js';
import { listTripContacts, removeTripContact, saveTripContact, updateTripContact } from '../trip-contacts.js';

// Customers see the employee's name and phone only once the job is accepted.
function forCustomer(request) {
  const { customer, ...rest } = request;
  const visible = ['accepted', 'in_progress', 'completed'].includes(request.status);
  return { ...rest, employee: visible ? request.employee : null };
}

export const customerRouter = Router();

customerRouter.use(requireRole('customer'));
mountCustomerPayments(customerRouter);

// The booking page sends the account that started an action. A write from another
// account in the same browser is refused before anything changes.
function accountGuard(required) {
  return (req, res, next) => {
    const header = req.get('X-Booking-Customer-Id');
    if (header === undefined) {
      return required
        ? res.status(400).json({ error: 'Send the booking account with this request.' })
        : next();
    }
    if (!/^\d+$/.test(header) || Number(header) !== req.user.id) {
      return res.status(403).json({ error: 'This booking belongs to another account.', code: 'booking_account_changed' });
    }
    return next();
  };
}

customerRouter.get('/trip-contacts', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    return res.json({ contacts: await listTripContacts(req.user.id) });
  } catch (error) {
    return next(error);
  }
});

customerRouter.post('/trip-contacts', accountGuard(true), async (req, res, next) => {
  try {
    const outcome = await saveTripContact(req.user.id, req.body);
    return res.status(outcome.status).set('Cache-Control', 'no-store').json(outcome.body);
  } catch (error) {
    return next(error);
  }
});

customerRouter.patch('/trip-contacts/:id', accountGuard(true), async (req, res, next) => {
  try {
    const outcome = await updateTripContact(req.user.id, req.params.id, req.body);
    return res.status(outcome.status).set('Cache-Control', 'no-store').json(outcome.body);
  } catch (error) {
    return next(error);
  }
});

customerRouter.delete('/trip-contacts/:id', accountGuard(true), async (req, res, next) => {
  try {
    const outcome = await removeTripContact(req.user.id, req.params.id);
    if (outcome.status === 204) return res.status(204).end();
    return res.status(outcome.status).json(outcome.body);
  } catch (error) {
    return next(error);
  }
});

customerRouter.get('/services', async (req, res, next) => {
  try {
    const rows = await query(
      'SELECT * FROM services WHERE slug = ? AND is_active = 1',
      [DRIVER_ASSIST_SLUG]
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
    const requests = await loadRequests('r.customer_id = ?', [req.user.id], { limit: null, payments: true });
    res.json({ requests: requests.map(forCustomer) });
  } catch (error) {
    next(error);
  }
});

customerRouter.post('/requests', accountGuard(false), async (req, res, next) => {
  const { submissionId, ...payload } = req.body ?? {};
  const hasSubmission = typeof submissionId === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(submissionId);
  const uuid = hasSubmission ? submissionId.toLowerCase() : null;
  const digest = uuid ? payloadDigest(payload) : null;
  const owner = req.user.id;

  async function existingSubmission(db) {
    if (!uuid) return null;
    const sql = 'SELECT id, submission_digest FROM service_requests WHERE customer_id = ? AND submission_uuid = ?';
    const [existing] = db ? (await db.execute(sql, [owner, uuid]))[0] : await query(sql, [owner, uuid]);
    return existing ?? null;
  }

  async function replyExisting(existing) {
    if (existing.submission_digest !== digest) return res.status(409).json({
      error: 'This submission was already used for a different booking.', code: 'booking_submission_conflict'
    });
    return res.json({ request: forCustomer(await loadRequest(existing.id, { payments: true })) });
  }

  try {
    let outcome;
    try {
      outcome = await inTransaction(async (db) => {
        const existing = await existingSubmission(db);
        if (existing) return { existing };
        const { failure, service, values, quote, areaId, driverBookingSnapshot, checkout, paymentMethod } =
          await checkBooking(payload, { db, booker: req.user });
        if (failure) return { failure };
        if (checkout && !uuid) return { failure: { status: 400, body: {
          error: 'A valid booking submission ID is required.'
        } } };

        const online = paymentMethod === 'online';
        const scheduled = online && driverBookingSnapshot.trip.scheduleAt;
        const [result] = await db.execute(
          `INSERT INTO service_requests
            (service_id, customer_id, service_name, price_amount, duration_minutes, quote, answers, area_id,
             driver_booking_snapshot, submission_uuid, submission_digest, payment_method, payment_status,
             payment_deadline, provider_receipt, next_payment_check_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
             IF(?, COALESCE(?, UTC_TIMESTAMP(6) + INTERVAL 30 MINUTE), NULL), ?,
             IF(?, UTC_TIMESTAMP(6) + INTERVAL 1 MINUTE, NULL))`,
          [
            service.id, owner, service.name, quote.priceAmount, quote.durationMinutes,
            JSON.stringify(quote), JSON.stringify(values), areaId, JSON.stringify(driverBookingSnapshot),
            checkout ? uuid : null, checkout ? digest : null, paymentMethod ?? null,
            online ? 'online_pending' : checkout ? 'offline_due' : null,
            online, scheduled ? sqlUtcDate(scheduled) : null, online ? randomUUID() : null, online
          ]
        );
        return { requestId: result.insertId };
      });
    } catch (error) {
      if (!uuid || !['ER_DUP_ENTRY', 'ER_LOCK_DEADLOCK'].includes(error.code)) throw error;
      const existing = await existingSubmission();
      if (!existing) throw error;
      return await replyExisting(existing);
    }

    if (outcome.existing) return await replyExisting(outcome.existing);
    if (outcome.failure) {
      const existing = await existingSubmission();
      if (existing) return await replyExisting(existing);
      return res.status(outcome.failure.status).json(outcome.failure.body);
    }
    return res.status(201).json({ request: forCustomer(await loadRequest(outcome.requestId, { payments: true })) });
  } catch (error) {
    return next(error);
  }
});
