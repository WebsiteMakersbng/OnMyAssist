import { Router } from 'express';
import { writeAudit } from '../audit.js';
import { requireAdminRole, requireRole } from '../middleware.js';
import { query } from '../db.js';
import { inTransaction, parsePageLimit, PAGE_MAX_LIMIT, requestReference } from '../requests.js';
import { commissionFor, driverShareFor, payoutColumns, platformCommissionPercent } from '../payout-core.js';

export const payoutsRouter = Router();
payoutsRouter.use(requireRole('admin'));
// AUD-038: payouts are finance-owned (super passes; readonly may read).
payoutsRouter.use(requireAdminRole('finance'));

const PAYOUT_METHODS = ['cash', 'upi', 'card', 'bank_transfer'];

function amountPaise(amount) {
  const match = /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(amount);
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0') || 0);
}

function parseMethodReference(body) {
  const rawMethod = body?.paymentMethod ?? body?.method;
  const method = typeof rawMethod === 'string' ? rawMethod.trim().toLowerCase() : '';
  const rawReference = body?.paymentReference ?? body?.reference;
  const reference = typeof rawReference === 'string' ? rawReference.trim() : '';
  return { method, reference };
}

// Cursor pagination (AUD-018) follows the same composite sort-key scheme as
// the request lists: `${paidSegment}|${voidSegment}|${requestId}` where
// paidSegment is 0 for jobs awaiting payout and 1 for recorded payouts, and
// voidSegment is 1 for voided payouts (0 when the column is unmigrated).
function parsePayoutCursor(raw) {
  const match = /^([01])\|([01])\|(\d+)$/.exec(String(raw ?? ''));
  if (!match) return null;
  const id = Number(match[3]);
  if (!Number.isInteger(id) || id < 1) return null;
  return { paid: Number(match[1]), voided: Number(match[2]), id };
}

function payoutCursorOf(job) {
  return `${job.amount == null ? 0 : 1}|${job.voidedAt ? 1 : 0}|${job.id}`;
}

payoutsRouter.get('/', async (req, res, next) => {
  const paginated = req.query.limit !== undefined || req.query.cursor !== undefined;
  const limit = parsePageLimit(req.query.limit);
  let cursor = null;
  if (req.query.cursor !== undefined) {
    cursor = parsePayoutCursor(req.query.cursor);
    if (!cursor) {
      return res.status(400).json({ error: 'Validation failed', details: { cursor: 'Send a valid pagination cursor.' } });
    }
  }
  try {
    const columns = await payoutColumns();
    const has = (column) => columns.has(column);
    const percent = platformCommissionPercent();
    const paidSegment = 'CASE WHEN p.request_id IS NULL THEN 0 ELSE 1 END';
    const voidSegment = has('voided_at') ? 'CASE WHEN p.voided_at IS NOT NULL THEN 1 ELSE 0 END' : '0';
    const conditions = ["r.status = 'completed'"];
    const params = [];
    if (cursor) {
      conditions.push(`((${paidSegment}), (${voidSegment}), -r.id) > (?, ?, ?)`);
      params.push(cursor.paid, cursor.voided, -cursor.id);
    }
    const fetchLimit = paginated ? limit + 1 : PAGE_MAX_LIMIT;
    const rows = await query(`SELECT r.id, r.service_name AS serviceName, u.display_name AS employeeName,
      c.display_name AS customerName, r.payment_method AS paymentMethod, r.payment_status AS paymentStatus,
      ${has('override_reason') ? 'p.override_reason AS overrideReason,' : 'NULL AS overrideReason,'}
      ${has('payment_method') ? 'p.payment_method AS payoutMethod,' : 'NULL AS payoutMethod,'}
      ${has('payment_reference') ? 'p.payment_reference AS payoutReference,' : 'NULL AS payoutReference,'}
      ${has('voided_at') ? 'p.voided_at AS voidedAt,' : 'NULL AS voidedAt,'}
      ${has('void_reason') ? 'p.void_reason AS voidReason,' : 'NULL AS voidReason,'}
      r.price_amount AS bookingTotal, p.amount, UNIX_TIMESTAMP(p.paid_at) AS paidAtSeconds,
      rb.display_name AS recordedByName, p.recorded_by AS recordedBy
      FROM service_requests r JOIN users u ON u.id = r.assigned_employee_id
      JOIN users c ON c.id = r.customer_id
      LEFT JOIN employee_payouts p ON p.request_id = r.id
      LEFT JOIN users rb ON rb.id = p.recorded_by
      WHERE ${conditions.join(' AND ')}
      ORDER BY ${paidSegment} ASC, ${voidSegment} ASC, r.id DESC LIMIT ?`,
    [...params, fetchLimit]);
    const mapped = rows.map(({ paidAtSeconds, ...job }) => ({
      ...job,
      paidAt: paidAtSeconds == null ? null : new Date(Number(paidAtSeconds) * 1000).toISOString(),
      reference: requestReference(job.id),
      commissionAmount: commissionFor(job.bookingTotal, percent),
      driverShareAmount: driverShareFor(job.bookingTotal, percent)
    }));
    const payouts = paginated ? mapped.slice(0, limit) : mapped;
    const body = { commissionPercent: percent, payouts };
    if (paginated) {
      body.nextCursor = mapped.length > limit && payouts.length ? payoutCursorOf(payouts.at(-1)) : null;
      body.limit = limit;
    }
    return res.json(body);
  } catch (error) {
    return next(error);
  }
});

payoutsRouter.post('/:id', async (req, res, next) => {
  const amount = String(req.body?.amount ?? '');
  const paise = amountPaise(amount);
  if (paise === null || paise <= 0) {
    return res.status(400).json({ error: 'Enter a positive amount with up to two decimal places.' });
  }
  const overrideReason = typeof req.body?.overrideReason === 'string' ? req.body.overrideReason.trim() : '';
  if (overrideReason.length > 255) {
    return res.status(400).json({ error: 'Keep the override reason under 255 characters.' });
  }
  const { method: payoutMethod, reference: payoutReference } = parseMethodReference(req.body);
  if (payoutMethod && !PAYOUT_METHODS.includes(payoutMethod)) {
    return res.status(400).json({ error: 'Choose a valid payout method.' });
  }
  if (payoutReference.length > 120) {
    return res.status(400).json({ error: 'Keep the payout reference under 120 characters.' });
  }
  if (!/^[1-9]\d*$/.test(req.params.id)) return res.sendStatus(404);
  const bookingId = Number(req.params.id);
  try {
    const columns = await payoutColumns();
    const has = (column) => columns.has(column);
    const outcome = await inTransaction(async (db) => {
      const [[booking]] = await db.execute(
        `SELECT id, status, payment_method, payment_status, price_amount, assigned_employee_id
         FROM service_requests WHERE id = ? FOR UPDATE`,
        [bookingId]
      );
      if (!booking) return { status: 404, error: 'Booking not found.' };
      if (booking.status !== 'completed' || !booking.assigned_employee_id) {
        return { status: 409, error: 'Payment requires a completed employee job.' };
      }
      // Paid covers captured online payment and staff-recorded offline
      // collection; both settle as payment_status 'paid' (AUD-005).
      if (booking.payment_status !== 'paid') {
        return { status: 409, error: 'Record the customer payment as collected before paying the employee.' };
      }
      if (paise > booking.price_amount * 100 && !overrideReason) {
        return { status: 400, error: `That amount is above the booking total of ${booking.price_amount}. Add an override reason to record it.` };
      }
      const [[existing]] = await db.execute(
        `SELECT request_id${has('voided_at') ? ', voided_at' : ''} FROM employee_payouts WHERE request_id = ? FOR UPDATE`,
        [bookingId]
      );
      if (existing && !existing.voided_at) {
        return { status: 409, error: 'Payment already recorded.' };
      }
      const extraColumns = [
        ...(has('override_reason') ? ['override_reason'] : []),
        ...(has('payment_method') ? ['payment_method'] : []),
        ...(has('payment_reference') ? ['payment_reference'] : [])
      ];
      const extraValues = [
        ...(has('override_reason') ? [overrideReason || null] : []),
        ...(has('payment_method') ? [payoutMethod || null] : []),
        ...(has('payment_reference') ? [payoutReference || null] : [])
      ];
      if (!existing) {
        await db.execute(
          `INSERT INTO employee_payouts (request_id, employee_id, recorded_by, amount${extraColumns.length ? `, ${extraColumns.join(', ')}` : ''})
           VALUES (?, ?, ?, ?${extraValues.length ? `, ${extraValues.map(() => '?').join(', ')}` : ''})`,
          [bookingId, booking.assigned_employee_id, req.user.id, amount, ...extraValues]
        );
      } else {
        // Re-record after a void (AUD-037): one row per booking, un-voided
        // with the corrected amount, method, and reference.
        const assignments = ['amount = ?', 'recorded_by = ?', 'paid_at = NOW()',
          ...(has('override_reason') ? ['override_reason = ?'] : []),
          ...(has('payment_method') ? ['payment_method = ?'] : []),
          ...(has('payment_reference') ? ['payment_reference = ?'] : []),
          ...(has('voided_at') ? ['voided_at = NULL'] : []),
          ...(has('void_reason') ? ['void_reason = NULL'] : [])];
        await db.execute(
          `UPDATE employee_payouts SET ${assignments.join(', ')} WHERE request_id = ?`,
          [amount, req.user.id, ...extraValues, bookingId]
        );
      }
      return null;
    });
    if (outcome) return res.status(outcome.status).json({ error: outcome.error });
    await writeAudit(req, 'payout.recorded', 'payout', bookingId, {
      amount, paymentMethod: payoutMethod || null, paymentReference: payoutReference || null
    });
    res.status(201).json({ ok: true });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Payment already recorded.' });
    next(error);
  }
});

// Soft-void a recorded payout (AUD-037). Voided rows stay visible in the
// admin list flagged as voided, never count toward totals, and do not block
// recording a correct payout for the same booking.
payoutsRouter.patch('/:id', async (req, res, next) => {
  if (!/^[1-9]\d*$/.test(req.params.id)) return res.sendStatus(404);
  if (req.body?.void !== true) {
    return res.status(400).json({ error: 'Send { void: true, reason } to void a payout.' });
  }
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (!reason || reason.length > 255) {
    return res.status(400).json({ error: 'Enter a void reason of 1 to 255 characters.' });
  }
  const bookingId = Number(req.params.id);
  try {
    const columns = await payoutColumns();
    if (!columns.has('voided_at') || !columns.has('void_reason')) {
      return res.status(503).json({ error: 'Payout voiding is unavailable until the database migration has run.' });
    }
    const outcome = await inTransaction(async (db) => {
      const [[existing]] = await db.execute(
        'SELECT request_id, voided_at FROM employee_payouts WHERE request_id = ? FOR UPDATE',
        [bookingId]
      );
      if (!existing) return { status: 404, error: 'Payout not found.' };
      if (existing.voided_at) return { status: 409, error: 'This payout is already voided.' };
      await db.execute(
        'UPDATE employee_payouts SET voided_at = NOW(), void_reason = ? WHERE request_id = ?',
        [reason, bookingId]
      );
      return null;
    });
    if (outcome) return res.status(outcome.status).json({ error: outcome.error });
    await writeAudit(req, 'payout.voided', 'payout', bookingId, { reason });
    return res.json({ ok: true });
  } catch (error) {
    return next(error);
  }
});
