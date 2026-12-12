import express from 'express';
import { razorpayTestConfig } from '../checkout-terms.js';
import { recordCollection } from '../driver-payment-state.js';
import { checkOnlinePayment, processRazorpayEvent, verifyStaffRefund } from '../driver-payments.js';
import { providerId, validSignature } from '../razorpay.js';
import { limitPerMinute } from '../rate-limit.js';
import { loadRequest } from '../requests.js';
import { requireAdminRole } from '../middleware.js';
import { notifyRefundState } from '../notifications.js';

export const WEBHOOK_PATH = '/api/payments/razorpay/webhook';

const paymentPath = /^\/api\/(?:admin|customer)\/requests\/[^/]+\/payment\//i;
const perIp = limitPerMinute(90, (req) => req.ip, 'Too many payment requests. Try again in a moment.');
export const isPaymentRequest = (req) => paymentPath.test(req.path);

export function limitPaymentRequests(req, res, next) {
  return isPaymentRequest(req) ? perIp(req, res, next) : next();
}

const perUser = limitPerMinute(30, (req) => `${req.user.role}:${req.user.id}`, 'Too many payment requests. Try again in a moment.');
const invalidWebhook = limitPerMinute(30, (req) => req.ip, 'Too many payment requests. Try again in a moment.');
const dispatch = { history: true, payments: true, dispatch: true };

export function mountRazorpayWebhook(app) {
  app.post(WEBHOOK_PATH, express.raw({ type: 'application/json', limit: '256kb', inflate: false }), async (req, res) => {
    const provider = razorpayTestConfig();
    if (!provider) return res.status(503).json({ error: 'Test payment verification is unavailable.' });
    if (!Buffer.isBuffer(req.body) || !validSignature(req.body, req.get('x-razorpay-signature'), provider.webhookSecret)) {
      return invalidWebhook(req, res, () => res.status(400).json({ error: 'Invalid webhook signature.' }));
    }
    let event;
    try {
      event = JSON.parse(req.body.toString('utf8'));
    } catch {
      return res.status(400).json({ error: 'Invalid webhook event.' });
    }
    try {
      await processRazorpayEvent(event);
      return res.sendStatus(204);
    } catch (error) {
      const payment = event?.payload?.payment?.entity;
      const refund = event?.payload?.refund?.entity;
      const ids = [providerId(payment?.order_id, 'order_') && payment.order_id,
        providerId(payment?.id, 'pay_') && payment.id, providerId(refund?.id, 'rfnd_') && refund.id].filter(Boolean);
      console.warn('Razorpay payment notification failed', ...ids, error.code || error.name);
      return res.status(503).json({ error: 'Payment verification is temporarily unavailable.' });
    }
  });
}

function action(router, endpoint, handler, ...guards) {
  router.post(`/requests/:id/payment/${endpoint}`, ...guards, perUser, async (req, res, next) => {
    if (!/^\d+$/.test(req.params.id) || Number(req.params.id) < 1 || Number(req.params.id) > 0xffffffff) {
      return res.status(404).json({ error: 'Booking not found.' });
    }
    try {
      const { httpStatus = 200, ...body } = await handler(req, Number(req.params.id));
      return res.set('Cache-Control', 'no-store').status(httpStatus).json(body);
    } catch (error) {
      return next(error);
    }
  });
}

export function mountCustomerPayments(router) {
  action(router, 'checkout', (req, id) => checkOnlinePayment(id, req.user.id, { checkout: true }));
  action(router, 'verify', (req, id) => checkOnlinePayment(id, req.user.id, { confirmation: req.body }));
}

// AUD-038: dispatch payment actions (verify/collection/refund) are
// finance-owned; super passes, readonly mutations are refused.
const financeOnly = requireAdminRole('finance');

export function mountDispatchPayments(router) {
  action(router, 'verify', async (req, id) => {
    const result = await checkOnlinePayment(id, null);
    if (result.httpStatus === 404) return result;
    try { await notifyRefundState(id); } catch { /* best-effort (AUD-004) */ }
    return { ...result, request: await loadRequest(id, dispatch) };
  }, financeOnly);
  action(router, 'collection', async (req, id) => {
    const reference = typeof req.body?.reference === 'string' ? req.body.reference.trim() : '';
    if (!reference || [...reference].length > 120) return { httpStatus: 400, error: 'Enter a collection reference of 1 to 120 characters.' };
    const recorded = await recordCollection(id, reference, req.user.id);
    if (recorded === null) return { httpStatus: 404, error: 'Booking not found.' };
    if (!recorded) return { httpStatus: 409, error: 'Collection is available for completed trips with offline payment due.' };
    return { request: await loadRequest(id, dispatch) };
  }, financeOnly);
  action(router, 'refund', async (req, id) => {
    const reference = typeof req.body?.reference === 'string' ? req.body.reference.trim() : '';
    if (!providerId(reference, 'rfnd_')) return { httpStatus: 400, error: 'Enter a Razorpay refund reference.' };
    const result = await verifyStaffRefund(id, reference, req.user.id);
    if (result.httpStatus) return result;
    try { await notifyRefundState(id); } catch { /* best-effort (AUD-004) */ }
    return { ...result, request: await loadRequest(id, dispatch) };
  }, financeOnly);
}
