import { randomUUID } from 'node:crypto';
import { razorpayTestConfig } from './checkout-terms.js';
import { query } from './db.js';
import {
  checkoutHeld, closeDuePayments, enforceDeadline, lockedPayment, paymentFailure, paymentView, priorList,
  reconcilePayment, schedulePaymentCheck, updatePayment
} from './driver-payment-state.js';
import { isCapturedPayment, ProviderError, providerId, razorpay, validSignature } from './razorpay.js';
import { notifyRefundState } from './notifications.js';
import { notifyFavoriteOffers } from './favorite-dispatch.js';

const closed = (row) => row.status === 'cancelled' || row.payment_status === 'closed_unpaid';
const open = (row) => row.payment_status === 'online_pending' && !closed(row);
const amount = (row) => row.price_amount * 100;
const problem = (httpStatus, error) => ({ httpStatus, error });

async function claimOrder(id, owner, create) {
  return lockedPayment(id, owner, async (db, row, now) => {
    await enforceDeadline(db, row, now);
    if (row.payment_method !== 'online' || row.provider_order_id || checkoutHeld(row) ||
      (!row.order_claim_token && (!create || !open(row)))) return { row };
    if (row.order_claim_expires_at > now) return { row, processing: true };

    const takeover = Boolean(row.order_claim_token);
    const token = randomUUID();
    const [[{ expires }]] = await db.query('SELECT UTC_TIMESTAMP(6) + INTERVAL 30 SECOND AS expires');
    await updatePayment(db, row, { order_claim_token: token, order_claim_expires_at: expires });
    return { row, token, takeover, mayCreate: create && open(row) };
  });
}

function validateOrder(order, booking) {
  if (!providerId(order?.id, 'order_') || order.receipt !== booking.provider_receipt ||
    order.amount !== amount(booking) || order.currency !== 'INR' || order.partial_payment === true) {
    throw new ProviderError('order_mismatch');
  }
  return order;
}

async function findOrder(booking) {
  const orders = await razorpay.ordersByReceipt(booking.provider_receipt);
  if (orders.length > 1) throw new ProviderError('ambiguous_order');
  return orders.length ? validateOrder(orders[0], booking) : null;
}

async function resolveOrder(id, owner, create) {
  const claim = await claimOrder(id, owner, create);
  if (!claim?.token) return claim;
  const { row, token, takeover, mayCreate } = claim;
  let order;
  try {
    if (takeover) order = await findOrder(row);
    if (!order && mayCreate) {
      // Recheck after receipt lookup so a slow call cannot start checkout after closure.
      const permitted = await lockedPayment(id, owner, async (db, current, now) => {
        await enforceDeadline(db, current, now);
        return open(current) && current.order_claim_token === token &&
          current.order_claim_expires_at > now && !checkoutHeld(current);
      });
      if (permitted) {
        const provider = razorpayTestConfig();
        if (!provider) throw new ProviderError('test_checkout_unavailable');
        if (amount(row) > provider.maxAmount) throw new ProviderError('provider_amount_outside_limit');
        try {
          order = await validateOrder(await razorpay.createOrder(amount(row), row.provider_receipt), row);
        } catch (error) {
          if (error.code !== 'duplicate_receipt') throw error;
          order = await findOrder(row);
          if (!order) return { row, processing: true };
        }
      }
    }
  } catch (error) {
    if (error instanceof ProviderError) error.claimToken = token;
    throw error;
  }

  try {
    return await lockedPayment(id, owner, async (db, current, now) => {
      await enforceDeadline(db, current, now);
      if (current.order_claim_token !== token) return { row: current, processing: true };
      await updatePayment(db, current, order
        ? { provider_order_id: order.id, order_claim_token: null, order_claim_expires_at: null }
        : { order_claim_expires_at: null });
      return { row: current };
    });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      const conflict = new ProviderError('order_mismatch');
      conflict.claimToken = token;
      throw conflict;
    }
    throw error;
  }
}

async function refundsFor(booking) {
  if (!booking.captured_payment_id) return [];
  const current = booking.provider_refund_id;
  const refunds = await razorpay.refunds(booking.captured_payment_id);
  if (current && !refunds.some(({ id }) => id === current)) {
    const refund = await razorpay.refund(current);
    if (refund?.id !== current) throw new ProviderError('refund_reference_or_amount_mismatch');
    refunds.push(refund);
  }
  return refunds;
}

async function refundsInPaymentEvidence(booking, payments) {
  const evidenced = payments.find((payment) => isCapturedPayment(payment) &&
    providerId(payment.id, 'pay_') && payment.order_id === booking.provider_order_id &&
    payment.amount === amount(booking) && payment.currency === 'INR' &&
    (payment.status === 'refunded' || payment.amount_refunded > 0));
  if (!evidenced) return [];
  const refunds = await razorpay.refunds(evidenced.id);
  if (!refunds.length) throw new ProviderError('provider_unavailable');
  return refunds;
}

export async function checkOnlinePayment(id, owner, { checkout = false, confirmation, sweep = false } = {}) {
  try {
    const existing = await lockedPayment(id, owner, async (db, row, now) => {
      await enforceDeadline(db, row, now);
      return row;
    });
    if (!existing) return problem(404, 'Booking not found.');
    if (checkout && (existing.payment_method !== 'online' || closed(existing))) {
      return { httpStatus: 409, ...paymentView(existing), error: 'This booking cannot take an online payment.' };
    }

    let payments = [];
    if (confirmation && Object.keys(confirmation).length) {
      const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = confirmation;
      if (Object.keys(confirmation).length !== 3 || !providerId(paymentId, 'pay_') || !orderId ||
        orderId !== existing.provider_order_id || !/^[a-f0-9]{64}$/i.test(signature ?? '')) {
        return problem(400, 'Invalid payment confirmation.');
      }
      const provider = razorpayTestConfig();
      if (!provider) throw new ProviderError('test_checkout_unavailable');
      if (!validSignature(`${existing.provider_order_id}|${paymentId}`, signature, provider.secret)) {
        return problem(400, 'Invalid payment confirmation.');
      }
      let payment;
      try {
        payment = await razorpay.payment(paymentId);
      } catch (error) {
        if (!(error instanceof ProviderError) || error.code !== 'provider_reference_missing') throw error;
      }
      if (payment?.id !== paymentId || payment?.order_id !== existing.provider_order_id) {
        await paymentFailure(id, owner, new ProviderError('payment_reference_mismatch'));
        return problem(400, 'Invalid payment reference.');
      }
      payments = [payment];
    }
    if (existing.payment_method !== 'online') return paymentView(existing);
    if (checkout && !open(existing)) return paymentView(existing);

    const mayReconcileOrder = ['online_pending', 'closed_unpaid'].includes(existing.payment_status) && !existing.captured_payment_id;
    let row = existing;
    if (mayReconcileOrder && !row.provider_order_id) {
      if (checkout && !razorpayTestConfig()) throw new ProviderError('test_checkout_unavailable');
      const resolved = await resolveOrder(id, owner, checkout);
      if (!resolved) return problem(404, 'Booking not found.');
      if (resolved.processing) {
        if (sweep) await lockedPayment(id, owner, (db, row, now) => schedulePaymentCheck(db, row, now));
        return { ...paymentView(resolved.row, { processing: open(resolved.row) }),
          ...(checkout && closed(resolved.row) && problem(409, 'This booking cannot take an online payment.')) };
      }
      row = resolved.row;
    }
    if (mayReconcileOrder && row.provider_order_id && !payments.some((payment) =>
      isCapturedPayment(payment) || ['created', 'authorized'].includes(payment.status))) {
      payments = [...payments, ...await razorpay.payments(row.provider_order_id)];
    }
    const refunds = ['refund_due', 'refund_pending', 'paid'].includes(row.payment_status)
      ? await refundsFor(row)
      : await refundsInPaymentEvidence(row, payments);

    const reconciled = await reconcilePayment(id, owner, {
      payments, refunds, verified: true, expectedException: row.payment_exception_code,
      recoveredOrderId: row.provider_order_id
    });
    if (!reconciled) return problem(404, 'Booking not found.');
    const { view, booking } = reconciled;
    try { await notifyRefundState(id); } catch { /* best-effort (AUD-004) */ }
    // Favourite priority offers started by this payment (spec 0016):
    // notify after the reconcile transaction commits.
    if (reconciled.favoriteStart?.recipients?.length) {
      await notifyFavoriteOffers(id, reconciled.favoriteStart.recipients);
    }
    if (checkout && closed(booking)) {
      return { httpStatus: 409, ...view, error: 'This booking cannot take an online payment.' };
    }
    if (!checkout || !view.retryAvailable || !booking.provider_order_id) return view;
    return {
      ...view, keyId: razorpayTestConfig().key, orderId: booking.provider_order_id,
      amountPaise: amount(booking), currency: 'INR'
    };
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    const failure = await paymentFailure(id, owner, error);
    if (checkout && failure?.status === 'cancelled') {
      return { ...failure, httpStatus: 409, error: 'This booking cannot take an online payment.' };
    }
    return failure ?? problem(404, 'Booking not found.');
  }
}

async function bookingForOrder(orderId) {
  const [existing] = await query('SELECT * FROM service_requests WHERE provider_order_id = ?', [orderId]);
  if (existing) return existing;
  let order;
  try {
    order = await razorpay.order(orderId);
  } catch (error) {
    if (error instanceof ProviderError && error.code === 'provider_reference_missing') return null;
    throw error;
  }
  if (typeof order?.receipt !== 'string' || order.id !== orderId) return null;
  const [byReceipt] = await query('SELECT id FROM service_requests WHERE provider_receipt = ?', [order.receipt]);
  if (!byReceipt) return null;
  try {
    const result = await resolveOrder(byReceipt.id, null, false);
    if (result?.row.provider_order_id !== orderId) throw new ProviderError('provider_unavailable');
    return result.row;
  } catch (error) {
    if (error instanceof ProviderError) await paymentFailure(byReceipt.id, null, error);
    throw error;
  }
}

async function currentRefund(booking, incoming) {
  if (!booking.provider_refund_id || booking.provider_refund_id === incoming.id ||
    booking.provider_refund_status !== 'pending') return [];
  const refund = await razorpay.refund(booking.provider_refund_id);
  if (refund?.id !== booking.provider_refund_id) throw new ProviderError('refund_reference_or_amount_mismatch');
  return [refund];
}

export async function processRazorpayEvent(event) {
  if (['payment.authorized', 'payment.captured', 'payment.failed', 'order.paid'].includes(event?.event)) {
    const payment = event.payload?.payment?.entity;
    if (!providerId(payment?.order_id, 'order_')) return;
    const booking = await bookingForOrder(payment.order_id);
    if (booking) {
      try {
        const refunds = await refundsInPaymentEvidence(booking, [payment]);
        const reconciled = await reconcilePayment(booking.id, null, { payments: [payment], refunds });
        try { await notifyRefundState(booking.id); } catch { /* best-effort (AUD-004) */ }
        if (reconciled?.favoriteStart?.recipients?.length) {
          await notifyFavoriteOffers(booking.id, reconciled.favoriteStart.recipients);
        }
      } catch (error) {
        if (error instanceof ProviderError) await paymentFailure(booking.id, null, error);
        throw error;
      }
    }
    return;
  }
  if (!['refund.created', 'refund.processed', 'refund.failed'].includes(event?.event)) return;
  const refund = event.payload?.refund?.entity;
  if (!providerId(refund?.payment_id, 'pay_')) return;
  const [known] = await query('SELECT * FROM service_requests WHERE captured_payment_id = ?', [refund.payment_id]);
  let booking = known;
  let payments = [];
  if (!booking) {
    const payment = await razorpay.payment(refund.payment_id);
    if (payment?.id !== refund.payment_id || !providerId(payment.order_id, 'order_')) throw new ProviderError('provider_unavailable');
    booking = await bookingForOrder(payment.order_id);
    payments = [payment];
  }
  if (!booking || priorList(booking.superseded_refund_ids).includes(refund.id)) return;
  try {
    if (payments.some((payment) => ['created', 'authorized'].includes(payment.status))) {
      throw new ProviderError('provider_unavailable');
    }
    const earlier = await currentRefund(booking, refund);
    await reconcilePayment(booking.id, null, { payments, refunds: [...earlier, refund] });
    try { await notifyRefundState(booking.id); } catch { /* best-effort (AUD-004) */ }
  } catch (error) {
    if (error instanceof ProviderError) await paymentFailure(booking.id, null, error);
    throw error;
  }
}

export async function verifyStaffRefund(id, reference, staffId) {
  const [row] = await query('SELECT * FROM service_requests WHERE id = ?', [id]);
  if (!row) return problem(404, 'Booking not found.');
  if (row.staff_refund_id === reference) return {};
  const oldRecord = priorList(row.refund_audit).find((record) => record.reference === reference);
  if (oldRecord) return { staff: { action: 'refund', ...oldRecord } };
  if (row.payment_method !== 'online' || !row.captured_payment_id ||
    !['refund_due', 'refund_pending', 'refunded'].includes(row.payment_status)) {
    return problem(409, 'This booking is not awaiting an online refund.');
  }
  try {
    const refund = await razorpay.refund(reference);
    if (refund?.id !== reference || refund.payment_id !== row.captured_payment_id || refund.amount !== amount(row)) {
      await paymentFailure(id, null, new ProviderError('refund_reference_or_amount_mismatch'));
      return problem(409, 'This refund reference does not match the booking.');
    }
    const earlier = await currentRefund(row, refund);
    const result = await reconcilePayment(id, null, {
      refunds: [...earlier, refund], storeRefund: { reference, userId: staffId }
    });
    if (result?.staffConflict) return problem(409, 'This refund does not match the captured payment or the current refund.');
    return result ? {} : problem(404, 'Booking not found.');
  } catch (error) {
    if (error.code === 'provider_reference_missing' && error instanceof ProviderError) {
      return problem(400, 'Razorpay could not find that refund reference.');
    }
    if (error.code === 'ER_DUP_ENTRY') return problem(409, 'This refund reference is already recorded.');
    if (!(error instanceof ProviderError)) throw error;
    return await paymentFailure(id, null, error);
  }
}

export function startPaymentSweep() {
  let closing = false;
  let checking = false;

  async function closeDeadlines() {
    if (closing) return;
    closing = true;
    try {
      await closeDuePayments();
    } catch (error) {
      console.warn('Driver Assist deadline sweep failed', error.code || error.name);
    } finally {
      closing = false;
    }
  }

  async function checkDue() {
    if (checking) return;
    checking = true;
    try {
      const due = await query(
        `SELECT id FROM service_requests WHERE next_payment_check_at <= UTC_TIMESTAMP(6)
         ORDER BY next_payment_check_at, id LIMIT 20`
      );
      for (let offset = 0; offset < due.length; offset += 5) {
        await Promise.all(due.slice(offset, offset + 5).map(async ({ id }) => {
          try {
            await checkOnlinePayment(id, null, { sweep: true });
          } catch (error) {
            console.warn('Driver Assist reconciliation failed', id, error.code || error.name);
            await lockedPayment(id, null, (db, row, now) => schedulePaymentCheck(db, row, now, { failed: true }));
          }
        }));
      }
    } catch (error) {
      console.warn('Driver Assist payment sweep failed', error.code || error.name);
    } finally {
      checking = false;
    }
  }

  const tick = async () => {
    await closeDeadlines();
    await checkDue();
  };
  const timer = setInterval(tick, 60_000);
  timer.unref();
  return () => clearInterval(timer);
}
