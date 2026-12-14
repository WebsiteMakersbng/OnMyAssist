import { query } from './db.js';
import { inTransaction } from './requests.js';
import { razorpayTestConfig, sqlUtcDate, utcDate } from './checkout-terms.js';
import { isCapturedPayment, providerId } from './razorpay.js';
import { bookingNotification } from './notifications.js';
import {
  finishFavoriteDispatchTx, hasFavoriteDispatchColumns, startFavoriteDispatchTx
} from './favorite-dispatch.js';
import { coverageBlocksDispatch } from './pickup-coverage.js';

const DAY_MS = 86_400_000;
const knownAttempts = ['created', 'authorized', 'failed', 'captured', 'refunded'];
const knownRefunds = ['pending', 'processed', 'failed'];

export const checkoutHeld = (booking) => booking.payment_exception_code &&
  !['provider_unavailable', 'provider_reference_missing', 'provider_amount_outside_limit', 'test_checkout_unavailable']
    .includes(booking.payment_exception_code);
// Spec 0017: pending or declined pickup coverage blocks every dispatch
// path regardless of payment; approved and ordinary bookings follow the
// payment rule alone.
export const dispatchAllowed = (booking) => !coverageBlocksDispatch(booking)
  && (booking.payment_method !== 'online' || booking.payment_status === 'paid');

export function paymentView(booking, { processing = false, verified = false } = {}) {
  const provider = razorpayTestConfig();
  return {
    status: booking.status,
    paymentMethod: booking.payment_method,
    paymentStatus: booking.payment_status,
    paymentDeadline: utcDate(booking.payment_deadline),
    processing,
    retryAvailable: Boolean(verified && !processing && !booking.payment_exception_code &&
      booking.payment_status === 'online_pending' && provider &&
      (booking.provider_order_id || booking.price_amount * 100 <= provider.maxAmount))
  };
}

export async function lockedPayment(id, owner, work) {
  return inTransaction(async (db) => {
    const [[row]] = await db.execute(
      `SELECT * FROM service_requests WHERE id = ?${owner == null ? '' : ' AND customer_id = ?'} FOR UPDATE`,
      owner == null ? [id] : [id, owner]
    );
    if (!row) return null;
    const [[{ now }]] = await db.query('SELECT UTC_TIMESTAMP(6) AS now');
    return work(db, row, now);
  });
}

export async function updatePayment(db, booking, changes) {
  const fields = Object.entries(changes).filter(([key, value]) => booking[key] !== value);
  if (fields.length) {
    await db.execute(
      `UPDATE service_requests SET ${fields.map(([key]) => `${key} = ?`).join(', ')} WHERE id = ?`,
      [...fields.map(([, value]) => value), booking.id]
    );
    Object.assign(booking, Object.fromEntries(fields));
  }
}

export async function cancelPayment(db, booking, staffId = null) {
  const [[{ now }]] = await db.query('SELECT UTC_TIMESTAMP(6) AS now');
  const status = {
    offline_due: 'closed_unpaid',
    online_pending: 'closed_unpaid',
    paid: booking.payment_method === 'online' ? 'refund_due' : 'paid'
  }[booking.payment_status];
  await updatePayment(db, booking, {
    status: 'cancelled',
    ...(booking.payment_method && {
      payment_closed_at: booking.payment_closed_at ?? now,
      ...(staffId && booking.status !== 'cancelled' && { cancelled_by: staffId }),
      ...(status && { payment_status: status }),
      ...(booking.payment_status === 'online_pending' && { next_payment_check_at: now })
    })
  });
  // Cancellation ends any favourite dispatch window (spec 0016).
  await finishFavoriteDispatchTx(db, booking).catch(() => {});
}

export async function enforceDeadline(db, booking, now) {
  if (booking.payment_status === 'online_pending' && booking.payment_deadline <= now) {
    await cancelPayment(db, booking);
  }
}

export async function schedulePaymentCheck(db, booking, now, { failed = false } = {}) {
  const closedWindow = booking.payment_method === 'online' && booking.payment_status === 'closed_unpaid' &&
    (booking.provider_order_id || booking.order_claim_token) &&
    Date.parse(utcDate(now)) < Date.parse(utcDate(booking.payment_closed_at)) + 7 * DAY_MS;
  const delay = failed && (closedWindow || ['online_pending', 'paid', 'refund_due', 'refund_pending'].includes(booking.payment_status))
    ? 5
    : booking.payment_status === 'online_pending' || booking.payment_status === 'refund_pending'
      ? 1
      : closedWindow ? 15 : null;
  if (!failed && ['paid', 'refund_due'].includes(booking.payment_status) &&
    booking.payment_exception_code && !checkoutHeld(booking) && booking.next_payment_check_at > now) return;
  const next = delay ? sqlUtcDate(new Date(Date.parse(utcDate(now)) + delay * 60_000).toISOString()) : null;
  await updatePayment(db, booking, { next_payment_check_at: next });
}

async function flag(db, booking, code) {
  if (!checkoutHeld(booking)) await updatePayment(db, booking, { payment_exception_code: code });
  if (booking.payment_exception_code === code) console.warn('Driver Assist payment exception', booking.id, booking.provider_order_id, booking.captured_payment_id, code);
}

export async function paymentFailure(id, owner, error) {
  return lockedPayment(id, owner, async (db, booking, now) => {
    await enforceDeadline(db, booking, now);
    if (error.claimToken && error.claimToken !== booking.order_claim_token) {
      return paymentView(booking, { processing: booking.payment_status === 'online_pending' });
    }
    await flag(db, booking, error.code);
    await schedulePaymentCheck(db, booking, now, { failed: true });
    return { httpStatus: 503, ...paymentView(booking, { processing: booking.payment_status === 'online_pending' }),
      error: {
        provider_amount_rejected: 'Razorpay rejected the booking amount. Dispatch can review the payment.',
        provider_amount_outside_limit: 'This booking exceeds the current online payment limit. Dispatch can review the payment.'
      }[error.code] ?? 'Payment status is temporarily unavailable. Refresh to try again.' };
  });
}

async function applyAttempt(db, booking, payment, now) {
  const valid = providerId(payment?.id, 'pay_') && knownAttempts.includes(payment.status) &&
    Number.isSafeInteger(payment.amount) && payment.amount >= 0 &&
    typeof payment.currency === 'string' && /^[A-Z]{3}$/.test(payment.currency) &&
    Number.isSafeInteger(payment.created_at) && payment.created_at > 0 && payment.created_at <= 253402300799;
  if (!valid || payment.order_id !== booking.provider_order_id ||
    (payment.status === 'captured' && payment.captured === false)) {
    await flag(db, booking, 'payment_reference_mismatch');
    return;
  }

  const [[existing]] = await db.execute('SELECT * FROM driver_payment_attempts WHERE payment_id = ? FOR UPDATE', [payment.id]);
  if (existing && (existing.request_id !== booking.id || existing.amount_paise !== payment.amount ||
    existing.currency !== payment.currency)) {
    await flag(db, booking, 'payment_reference_mismatch');
    return;
  }
  const captures = isCapturedPayment(payment);
  const matching = payment.amount === booking.price_amount * 100 && payment.currency === 'INR';
  const verifiedAt = matching && captures ? now : null;

  if (!existing) {
    await db.execute(
      `INSERT INTO driver_payment_attempts
       (payment_id, request_id, amount_paise, currency, status, provider_created_at, capture_verified_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [payment.id, booking.id, payment.amount, payment.currency, payment.status,
        sqlUtcDate(new Date(payment.created_at * 1000).toISOString()), verifiedAt]
    );
  } else {
    let status = payment.status;
    if (existing.status === 'refunded' || (existing.status === 'captured' && status !== 'refunded') ||
      status === 'created') status = existing.status;
    if (status !== existing.status || (!existing.capture_verified_at && verifiedAt)) {
      await db.execute(
        `UPDATE driver_payment_attempts SET status = ?, capture_verified_at = COALESCE(capture_verified_at, ?)
         WHERE payment_id = ?`,
        [status, verifiedAt, payment.id]
      );
    }
  }
  if (!matching) {
    await flag(db, booking, 'payment_amount_currency_mismatch');
    return;
  }
  if (!captures) return;
  if (booking.captured_payment_id) {
    if (booking.captured_payment_id !== payment.id) await flag(db, booking, 'captured_payment_mismatch');
    return;
  }

  const open = booking.payment_status === 'online_pending' && booking.status !== 'cancelled' &&
    booking.payment_deadline > now && payment.status !== 'refunded';
  if (!open && booking.payment_status === 'online_pending') await cancelPayment(db, booking);
  await updatePayment(db, booking, {
    captured_payment_id: payment.id,
    payment_status: open ? 'paid' : 'refund_due'
  });
}

export function priorList(value) {
  return typeof value === 'string' ? JSON.parse(value) : value ?? [];
}

async function applyRefund(db, booking, refund) {
  const current = booking.provider_refund_id;
  const superseded = priorList(booking.superseded_refund_ids);
  if (superseded.includes(refund?.id)) return;
  if (!providerId(refund?.id, 'rfnd_') || !booking.captured_payment_id ||
    refund.payment_id !== booking.captured_payment_id || refund.amount !== booking.price_amount * 100 ||
    !knownRefunds.includes(refund.status)) {
    await flag(db, booking, 'refund_reference_or_amount_mismatch');
    return;
  }
  if (current === refund.id && (
    booking.provider_refund_status === 'processed' ||
    booking.provider_refund_status === 'failed' && refund.status === 'pending'
  )) return;
  if (current && current !== refund.id && booking.provider_refund_status !== 'failed') {
    await flag(db, booking, 'conflicting_refund');
    return;
  }

  if (!['completed', 'cancelled'].includes(booking.status)) {
    await cancelPayment(db, booking);
    await db.execute(
      `UPDATE request_assignments SET status = 'cancelled', responded_at = NOW()
       WHERE request_id = ? AND status IN ('pending', 'accepted')`,
      [booking.id]
    );
  }
  await updatePayment(db, booking, {
    provider_refund_id: refund.id,
    provider_refund_status: refund.status,
    provider_refund_amount_paise: refund.amount,
    payment_status: { pending: 'refund_pending', processed: 'refunded', failed: 'refund_due' }[refund.status],
    ...(current && current !== refund.id && { superseded_refund_ids: JSON.stringify([...superseded, current]) })
  });
}

export async function reconcilePayment(id, owner, evidence = {}) {
  return lockedPayment(id, owner, async (db, booking, now) => {
    await enforceDeadline(db, booking, now);
    if (booking.payment_method !== 'online') return { booking, view: paymentView(booking) };
    const { payments = [], refunds = [], verified, recoveredOrderId, expectedException, storeRefund } = evidence;
    if (recoveredOrderId && recoveredOrderId !== booking.provider_order_id) {
      return { booking, view: paymentView(booking, { processing: true }) };
    }
    if (verified && !checkoutHeld(booking) && booking.payment_exception_code === expectedException) {
      await updatePayment(db, booking, { payment_exception_code: null });
    }
    const wasOnlinePending = booking.payment_status === 'online_pending';
    for (const payment of payments) await applyAttempt(db, booking, payment, now);
    // Settle evidence for the current refund before considering a replacement.
    for (const refund of [...refunds].sort((a, b) =>
      Number(b?.id === booking.provider_refund_id) - Number(a?.id === booking.provider_refund_id) ||
      (a?.created_at ?? 0) - (b?.created_at ?? 0))) {
      await applyRefund(db, booking, refund);
    }

    let staffConflict = false;
    if (storeRefund && (booking.staff_refund_id !== storeRefund.reference)) {
      const oldId = booking.staff_refund_id;
      const priorFailed = oldId && priorList(booking.superseded_refund_ids).includes(oldId);
      if (booking.provider_refund_id !== storeRefund.reference || (oldId && !priorFailed)) {
        staffConflict = true;
      } else {
        const audit = priorList(booking.refund_audit);
        if (oldId) audit.push({
          reference: oldId, userId: booking.payment_staff_user_id, at: utcDate(booking.payment_staff_at)
        });
        await updatePayment(db, booking, {
          staff_refund_id: storeRefund.reference,
          payment_staff_action: 'refund',
          payment_staff_reference: storeRefund.reference,
          payment_staff_user_id: storeRefund.userId,
          payment_staff_at: now,
          refund_audit: JSON.stringify(audit)
        });
      }
    }
    // A verified online payment makes a waiting favourite booking
    // dispatchable: start its priority window now, under this lock,
    // with the deadline taken from the database clock at this moment
    // (spec 0016). Retries see payment_status 'paid' already and the
    // state check inside keeps the window from restarting.
    let favoriteStart = null;
    if (wasOnlinePending && booking.payment_status === 'paid' && booking.status !== 'cancelled'
      && await hasFavoriteDispatchColumns()) {
      favoriteStart = await startFavoriteDispatchTx(db, booking);
    }
    const open = booking.payment_status === 'online_pending';
    const [[unresolved]] = open && booking.provider_order_id ? await db.execute(
      `SELECT payment_id FROM driver_payment_attempts
       WHERE request_id = ? AND status IN ('created', 'authorized') LIMIT 1`,
      [id]
    ) : [[]];
    const processing = open && Boolean(unresolved || booking.payment_exception_code ||
      (!booking.provider_order_id && booking.order_claim_expires_at > now));
    await schedulePaymentCheck(db, booking, now);
    return { booking, staffConflict, favoriteStart, view: paymentView(booking, { processing, verified }) };
  });
}

// One collection update, shared by the staff endpoint and the driver
// completing an offline job (AUD-043) inside its own transaction.
export async function applyCollection(db, booking, reference, staffId, now) {
  if (booking.payment_method !== 'offline' || booking.status !== 'completed') return false;
  if (booking.payment_status === 'paid') return booking.payment_staff_reference === reference;
  if (booking.payment_status !== 'offline_due') return false;
  await updatePayment(db, booking, {
    payment_status: 'paid',
    payment_staff_action: 'collection',
    payment_staff_reference: reference,
    payment_staff_user_id: staffId,
    payment_staff_at: now
  });
  return true;
}

export async function recordCollection(id, reference, staffId) {
  return lockedPayment(id, null, (db, booking, now) => applyCollection(db, booking, reference, staffId, now));
}

export async function closeDuePayments() {
  const rows = await query(
    `SELECT id FROM service_requests WHERE payment_status = 'online_pending' AND payment_deadline <= UTC_TIMESTAMP(6)
     ORDER BY payment_deadline, id LIMIT 100`
  );
  for (const { id } of rows) {
    await lockedPayment(id, null, enforceDeadline);
    // Deadline expiry cancels the booking; tell the customer (AUD-004).
    try { await bookingNotification(id, 'booking_cancelled', { dedupe: true }); } catch { /* best-effort */ }
  }
}
