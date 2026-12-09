import { createHmac, timingSafeEqual } from 'node:crypto';
import { razorpayTestConfig } from './checkout-terms.js';

export class ProviderError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

export function providerId(value, prefix) {
  return typeof value === 'string' && value.startsWith(prefix) &&
    /^[a-zA-Z0-9_]{1,64}$/.test(value) && value.length > prefix.length;
}

export function isCapturedPayment(payment) {
  return payment?.status === 'captured' && payment.captured !== false ||
    payment?.status === 'refunded' && payment.captured === true;
}

export function validSignature(body, signature, secret) {
  if (!secret || typeof signature !== 'string' || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac('sha256', secret).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}

async function call(path, order) {
  const config = razorpayTestConfig();
  if (!config) throw new ProviderError('test_checkout_unavailable');
  let response;
  let body;
  try {
    response = await fetch(`https://api.razorpay.com/v1${path}`, {
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
      headers: {
        Authorization: `Basic ${Buffer.from(`${config.key}:${config.secret}`).toString('base64')}`,
        ...(order && { 'Content-Type': 'application/json' })
      },
      ...(order && { method: 'POST', body: JSON.stringify(order) })
    });
    body = await response.json();
  } catch {
    throw new ProviderError('provider_unavailable');
  }
  if (response.ok) return body;
  const description = body?.error?.description ?? '';
  if (order && response.status === 400) {
    if (/duplicate request|same receipt/i.test(description)) throw new ProviderError('duplicate_receipt');
    if (/amount/i.test(description)) throw new ProviderError('provider_amount_rejected');
  }
  throw new ProviderError(response.status === 404 ? 'provider_reference_missing' : 'provider_unavailable');
}

async function items(path) {
  const result = await call(path);
  if (!Array.isArray(result?.items)) throw new ProviderError('provider_unavailable');
  return result.items;
}

async function allItems(path) {
  const results = [];
  for (let skip = 0; skip < 1000; skip += 100) {
    const page = await items(`${path}?count=100&skip=${skip}`);
    results.push(...page);
    if (page.length < 100) return results;
  }
  throw new ProviderError('provider_unavailable');
}

export const razorpay = {
  createOrder: (amount, receipt) => call('/orders', { amount, currency: 'INR', receipt, partial_payment: false }),
  ordersByReceipt: (receipt) => items(`/orders?receipt=${encodeURIComponent(receipt)}&count=2`),
  order: (id) => call(`/orders/${id}`),
  payments: (order) => items(`/orders/${order}/payments`),
  payment: (id) => call(`/payments/${id}`),
  refunds: (payment) => allItems(`/payments/${payment}/refunds`),
  refund: (id) => call(`/refunds/${id}`)
};
