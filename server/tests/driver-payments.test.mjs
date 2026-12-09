// Durable regression coverage for Driver Assist price and payment (spec 0007).
//
//   cd server && npm test
//
// The suite builds its own database from server/sql/schema.sql and seeds only
// fixtures, so it never touches the developer's local database. Point it at any
// disposable MySQL 8+ server with the OMA_TEST_DB_* variables (defaults below).
// Razorpay API calls run against an in-memory stand-in installed below.

import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { once } from 'node:events';
import { after, before, describe, it } from 'node:test';
import mysql from 'mysql2/promise';

const TEST_DB = {
  host: process.env.OMA_TEST_DB_HOST || '127.0.0.1',
  port: Number(process.env.OMA_TEST_DB_PORT || 3399),
  user: process.env.OMA_TEST_DB_USER || 'root',
  password: process.env.OMA_TEST_DB_PASSWORD || 'oma-test',
  database: `onmyassist_test_${randomUUID().replaceAll('-', '')}`
};

// The app reads DB_* at import time. Set them before the first dynamic import
// so server/.env can never redirect the suite at a real database.
for (const [key, value] of Object.entries({
  DB_HOST: TEST_DB.host,
  DB_PORT: String(TEST_DB.port),
  DB_USER: TEST_DB.user,
  DB_PASSWORD: TEST_DB.password,
  DB_NAME: TEST_DB.database,
  DB_POOL_SIZE: '10',
  DRIVER_ASSIST_STRUCTURED_BOOKING: 'true',
  DRIVER_ASSIST_CHECKOUT: 'sandbox',
  RAZORPAY_TEST_KEY_ID: 'rzp_test_omafixture',
  RAZORPAY_TEST_KEY_SECRET: 'suite-razorpay-secret',
  RAZORPAY_WEBHOOK_SECRET: 'suite-webhook-secret',
  RAZORPAY_TEST_MAX_AMOUNT_PAISE: '500000',
  NODE_ENV: 'test'
})) process.env[key] = value;

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.join(here, '..');
const load = (file) => import(pathToFileURL(path.join(serverRoot, 'src', file)));

// A minimal Razorpay API stand-in: order create and lookup, order payments,
// payment refunds. Asserts the auth header and the INR, no partial payment
// contract on every create.
const provider = { orders: new Map(), payments: new Map(), refunds: new Map() };
let createCalls = 0;
let holdCreate;
let releaseCreate;
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, options = {}) => {
  const url = new URL(input);
  if (url.origin !== 'https://api.razorpay.com') return realFetch(input, options);
  assert.equal(options.headers.Authorization,
    'Basic ' + Buffer.from('rzp_test_omafixture:suite-razorpay-secret').toString('base64'));
  const [, , entity, id, sub] = url.pathname.split('/');
  const collection = (items) => Response.json({ items, count: items.length });
  if (entity === 'orders' && options.method === 'POST') {
    const saved = JSON.parse(options.body);
    assert.equal(saved.currency, 'INR');
    assert.equal(saved.partial_payment, false);
    createCalls += 1;
    if (holdCreate) {
      releaseCreate();
      await holdCreate;
    }
    if ([...provider.orders.values()].some((order) => order.receipt === saved.receipt)) {
      return Response.json(
        { error: { description: 'Duplicate request. This request has already been processed.' } },
        { status: 400 }
      );
    }
    const order = { ...saved, id: 'order_suite' + createCalls };
    provider.orders.set(order.id, order);
    return Response.json(order);
  }
  if (entity === 'orders' && !id) {
    return collection([...provider.orders.values()].filter(({ receipt }) => receipt === url.searchParams.get('receipt')));
  }
  if (entity === 'orders' && sub === 'payments') {
    return collection([...provider.payments.values()].filter(({ order_id }) => order_id === id));
  }
  if (entity === 'payments' && sub === 'refunds') {
    return collection([...provider.refunds.values()].filter(({ payment_id }) => payment_id === id));
  }
  const found = { orders: provider.orders, payments: provider.payments, refunds: provider.refunds }[entity]?.get(id);
  return found ? Response.json(found) : Response.json({}, { status: 404 });
};

const [{ createApp }, { pool, query }, { hashPassword }, { driverBookingSettingsFromRow }, { closeDuePayments }] =
  await Promise.all([
    load('app.js'), load('db.js'), load('auth.js'), load('driver-booking.js'), load('driver-payment-state.js')
  ]);

let app, origin, admin, customer, other, employeeId, areaId, serviceId;

async function createSchema() {
  const bootstrap = await mysql.createConnection({
    host: TEST_DB.host, port: TEST_DB.port, user: TEST_DB.user, password: TEST_DB.password,
    multipleStatements: true
  });
  try {
    await bootstrap.query(`CREATE DATABASE \`${TEST_DB.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await bootstrap.changeUser({ database: TEST_DB.database });
    await bootstrap.query(await readFile(path.join(serverRoot, 'sql', 'schema.sql'), 'utf8'));
  } finally {
    await bootstrap.end();
  }
}

async function seed() {
  await query("INSERT INTO areas (name) VALUES ('Suite Area')");
  areaId = (await query('SELECT id FROM areas LIMIT 1'))[0].id;
  for (const { username, password, role } of [
    { username: 'admin', password: 'admin123', role: 'admin' },
    { username: 'customer', password: 'customer123', role: 'customer' },
    { username: 'customer2', password: 'customer123', role: 'customer' },
    { username: 'employee', password: 'employee123', role: 'employee' }
  ]) {
    await query('INSERT INTO users (username, password_hash, role, display_name) VALUES (?, ?, ?, ?)',
      [username, await hashPassword(password), role, `Suite ${role}`]);
  }
  await query(
    `INSERT INTO services
      (slug, name, category, tagline, description, rate_amount, rate_unit, duration_minutes,
       payment_timing, image_url, includes, form_fields, sort_order)
     VALUES ('driver-assist', 'Driver Assist', 'Drivers', 'A checked driver for your own car.',
       'A checked driver for your own car, billed by the hour.', 349, 'hour', 120,
       'Pay at booking', '/images/service-driver.jpg', ?, ?, 1)`,
    [JSON.stringify(['Licence checked']), JSON.stringify([
      { key: 'contact_phone', label: 'Booking contact phone', type: 'phone', required: true }
    ])]
  );
  serviceId = (await query('SELECT id FROM services LIMIT 1'))[0].id;
  employeeId = (await query("SELECT id FROM users WHERE username = 'employee'"))[0].id;
  await query('INSERT IGNORE INTO employee_services (employee_id, service_id, is_online) VALUES (?, ?, 1)',
    [employeeId, serviceId]);
}

// Give the fresh service row structured settings with synthetic rates, the way
// the admin save path would.
async function seedSettings() {
  const [row] = await query('SELECT * FROM services WHERE id = ?', [serviceId]);
  const settings = driverBookingSettingsFromRow(row, true);
  delete settings.revision;
  delete settings.vehicleOptions;
  settings.tripArea.choices.forEach((choice, index) => Object.assign(choice, {
    description: 'Suite category ' + index, ratePerKmPaise: 2100 + index * 100
  }));
  await query('UPDATE services SET driver_booking_settings = ? WHERE id = ?', [JSON.stringify(settings), serviceId]);
}

async function request(pathName, status, { token, method = 'GET', body } = {}) {
  const response = await fetch(`${origin}/api${pathName}`, {
    method,
    headers: {
      ...(token && { authorization: `Bearer ${token}` }),
      ...(body !== undefined && { 'content-type': 'application/json' })
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await response.text();
  assert.equal(response.status, status, `${method} ${pathName} → ${response.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

const login = async (username, password, role) =>
  (await request('/auth/login', 200, { method: 'POST', body: { username, password, role } })).token;

const publicDriver = async () => (await request('/services', 200)).services[0];

function bookingPayload(service, { paymentMethod, submissionId, quantity = 2 } = {}) {
  return {
    serviceId: service.id,
    areaId,
    quantity,
    answers: { contact_phone: '9000012345' },
    vehicle: {
      revision: service.driverVehicleOptions.revision,
      carTypeId: 'sedan',
      transmissionId: 'manual',
      reviewedRateAmount: service.rateAmount
    },
    driverBooking: {
      revision: service.driverBookingSettings.revision,
      choices: {
        timing: 'pickup_now', tripType: 'one_way', rider: 'for_me',
        tripArea: 'in_city', driverPreference: 'on_demand'
      },
      trip: { pickupAddress: 'Suite Pickup', destination: 'Suite Destination' }
    },
    ...(service.checkout && {
      pricingVersion: service.checkout.pricingVersion,
      checkoutTerms: service.checkout.terms
    }),
    ...(paymentMethod && { paymentMethod }),
    ...(submissionId && { submissionId })
  };
}

const submit = (body, status, token = customer) =>
  request('/customer/requests', status, { method: 'POST', token, body });

// Reviews the payload against the server and embeds the verified quote, the
// way the booking client does before Book now.
const reviewed = async (service, options) => {
  const body = bookingPayload(service, options);
  const { quote } = await request('/booking/check', 200, { method: 'POST', body });
  return { ...body, quote };
};

const pay = (id, action, status, { token = customer, body = {} } = {}) =>
  request(`/customer/requests/${id}/payment/${action}`, status, { method: 'POST', token, body });

const staffPay = (id, action, status, body = {}) =>
  request(`/admin/requests/${id}/payment/${action}`, status, { method: 'POST', token: admin, body });

const patchStatus = (id, httpStatus, status) =>
  request(`/admin/requests/${id}`, httpStatus, { method: 'PATCH', token: admin, body: { status } });

const assign = (id, status) =>
  request(`/admin/requests/${id}/assign`, status, {
    method: 'POST', token: admin, body: { employeeId, assignmentId: null }
  });

const capture = (order, status = 'captured', overrides = {}) => {
  const payment = {
    id: 'pay_' + order.id.slice(6), order_id: order.id, status, amount: order.amount,
    currency: 'INR', captured: ['captured', 'refunded'].includes(status),
    created_at: Math.floor(Date.now() / 1000), ...overrides
  };
  provider.payments.set(payment.id, payment);
  return payment;
};

// Webhook notifications must be signed over the exact bytes on the wire, so
// this posts its own raw request instead of going through request().
const notify = async (event, entity, name = 'payment', expected = 204) => {
  const body = JSON.stringify({ event, payload: { [name]: { entity } } });
  const signature = createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET).update(body).digest('hex');
  const response = await fetch(`${origin}/api/payments/razorpay/webhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-razorpay-signature': signature },
    body
  });
  assert.equal(response.status, expected, `webhook ${event} → ${response.status} ${await response.text()}`);
  return response;
};

const confirm = (order, payment) => ({
  razorpay_order_id: order.id, razorpay_payment_id: payment.id,
  razorpay_signature: createHmac('sha256', process.env.RAZORPAY_TEST_KEY_SECRET)
    .update(`${order.id}|${payment.id}`).digest('hex')
});

const capturedAttempts = async (id) =>
  (await query(
    'SELECT COUNT(*) AS total FROM driver_payment_attempts WHERE request_id = ? AND capture_verified_at IS NOT NULL', [id]
  ))[0].total;

describe('Driver Assist price and payment (spec 0007)', () => {
  before(async () => {
    await createSchema();
    await seed();
    await seedSettings();
    app = createApp().listen(0, '127.0.0.1');
    await once(app, 'listening');
    origin = `http://127.0.0.1:${app.address().port}`;
    admin = await login('admin', 'admin123', 'admin');
    customer = await login('customer', 'customer123', 'customer');
    other = await login('customer2', 'customer123', 'customer');
  });

  after(async () => {
    if (app) {
      app.closeAllConnections();
      await new Promise((resolve) => app.close(resolve));
    }
    await pool.end();
  });

  describe('checkout terms and hourly quote (AC-1, AC-7)', () => {
    it('advertises hourly_v1 with both methods and the 24 hour cap', async () => {
      const service = await publicDriver();
      assert.equal(service.checkout.pricingVersion, 'hourly_v1');
      assert.deepEqual(service.checkout.methods, ['offline', 'online']);
      assert.equal(service.bookingQuantity.max, 24);
      // Checkout surfaces carry no distance rates.
      assert.equal(Object.hasOwn(service.driverBookingSettings.tripArea.choices[0], 'ratePerKmPaise'), false);
    });

    it('requires the pricing version and current checkout terms', async () => {
      const service = await publicDriver();
      const outdated = { ...bookingPayload(service, { paymentMethod: 'offline' }) };
      delete outdated.pricingVersion;
      assert.equal((await submit(outdated, 409)).code, 'booking_client_outdated');
      const oldTerms = await reviewed(service, { paymentMethod: 'offline' });
      oldTerms.checkoutTerms = 'stale';
      assert.equal((await submit(oldTerms, 409)).code, 'driver_booking_review_required');
    });

    it('enforces whole hours from the minimum through 24', async () => {
      const service = await publicDriver();
      const check = async (quantity) => request('/booking/check', 200, {
        method: 'POST', body: bookingPayload(service, { paymentMethod: 'offline', quantity })
      });
      await request('/booking/check', 400, {
        method: 'POST', body: { ...bookingPayload(service, { quantity: 2 }), quantity: 1 }
      });
      await request('/booking/check', 400, {
        method: 'POST', body: { ...bookingPayload(service, { quantity: 2 }), quantity: 1.5 }
      });
      await request('/booking/check', 400, {
        method: 'POST', body: { ...bookingPayload(service, { quantity: 2 }), quantity: 25 }
      });
      const minimum = await check(2);
      assert.equal(minimum.quote.priceAmount, 698);
      assert.deepEqual(minimum.checkout.methods, ['offline', 'online']);
      const maximum = await check(24);
      assert.equal(maximum.quote.priceAmount, 8376);
      assert.deepEqual(maximum.checkout.methods, ['offline'],
        'online stays unavailable above the configured provider maximum');
    });
  });

  describe('offline bookings and collection (AC-2, AC-6)', () => {
    let offline;

    it('creates one booking for repeated submissions of the same payload', async () => {
      const service = await publicDriver();
      const body = await reviewed(service, { paymentMethod: 'offline', submissionId: randomUUID() });
      const [first, second] = await Promise.all([
        submit(body, 201),
        submit(Object.fromEntries(Object.entries(body).reverse()), 200)
      ]);
      assert.equal(second.request.id, first.request.id);
      assert.equal(first.request.paymentStatus, 'offline_due');
      assert.equal(first.request.driverBookingSnapshot.pricing, undefined);
      offline = first.request;
    });

    it('rejects a reused submission UUID with a different payload', async () => {
      const service = await publicDriver();
      const body = await reviewed(service, { paymentMethod: 'offline', submissionId: randomUUID() });
      await submit(body, 201);
      const conflict = await submit({ ...body, quantity: 3 }, 409);
      assert.equal(conflict.code, 'booking_submission_conflict');
    });

    it('records collection once, only after completion', async () => {
      await staffPay(offline.id, 'collection', 409, { reference: 'RC-1' });
      await assign(offline.id, 200);
      await patchStatus(offline.id, 200, 'completed');
      const paid = (await staffPay(offline.id, 'collection', 200, { reference: '  RC-1  ' })).request;
      assert.equal(paid.paymentStatus, 'paid');
      const repeat = (await staffPay(offline.id, 'collection', 200, { reference: 'RC-1' })).request;
      assert.deepEqual(repeat.paymentDetails.staff, paid.paymentDetails.staff);
      await staffPay(offline.id, 'collection', 409, { reference: 'RC-2' });
    });

    it('keeps provider and staff payment details out of customer reads', async () => {
      const list = await request('/customer/requests', 200, { token: customer });
      const mine = list.requests.find(({ id }) => id === offline.id);
      assert.equal(mine.paymentStatus, 'paid');
      assert.equal(Object.hasOwn(mine, 'paymentDetails'), false);
    });
  });

  describe('online checkout (AC-3, AC-6)', () => {
    let online, order, captured;

    it('holds dispatch until a capture is verified', async () => {
      const service = await publicDriver();
      online = (await submit(await reviewed(service, {
        paymentMethod: 'online', submissionId: randomUUID()
      }), 201)).request;
      assert.equal(online.paymentStatus, 'online_pending');
      await assign(online.id, 409);
      await patchStatus(online.id, 409, 'completed');
      await pay(online.id, 'verify', 404, { token: other });
    });

    it('reuses one provider order across checkout calls and concurrent claims', async () => {
      let resume;
      holdCreate = new Promise((resolve) => { resume = resolve; });
      const firstCheckout = pay(online.id, 'checkout', 200);
      await new Promise((resolve) => { releaseCreate = resolve; });
      const concurrent = await pay(online.id, 'checkout', 200);
      assert.equal(concurrent.processing, true);
      assert.equal(concurrent.orderId, undefined);
      resume();
      const opened = await firstCheckout;
      holdCreate = null;
      assert.equal(opened.retryAvailable, true);
      assert.equal(opened.amountPaise, online.priceAmount * 100);
      assert.match(opened.keyId, /^rzp_test_/);
      assert.equal((await pay(online.id, 'checkout', 200)).orderId, opened.orderId);
      assert.equal(createCalls, 1);
      order = provider.orders.get(opened.orderId);
    });

    it('rejects invalid confirmations and marks paid on a signed capture', async () => {
      await pay(online.id, 'verify', 400, { body: { razorpay_signature: 'nope' } });
      captured = capture(order);
      const result = await pay(online.id, 'verify', 200, { body: confirm(order, captured) });
      assert.equal(result.paymentStatus, 'paid');
      assert.equal(await capturedAttempts(online.id), 1);
      const assigned = (await assign(online.id, 200)).request;
      assert.equal(assigned.paymentDetails.capturedPaymentId, captured.id);
      const token = await login('employee', 'employee123', 'employee');
      const { pending } = await request('/employee/assignments', 200, { token });
      const offer = pending.find(({ request }) => request.id === online.id).request;
      assert.equal(offer.paymentStatus, 'paid');
      assert.equal(offer.paymentMethod, 'online');
      assert.equal(offer.paymentDetails, undefined);
    });

    it('acknowledges replayed events after the durable state settles', async () => {
      await notify('payment.captured', captured);
      await notify('payment.captured', captured);
      assert.equal((await pay(online.id, 'verify', 200)).paymentStatus, 'paid');
    });
  });

  describe('cancellation, deadlines, and late captures (AC-4)', () => {
    let cancelled, cancelledOrder, expired, expiredOrder;

    before(async () => {
      const service = await publicDriver();
      for (const name of ['cancelled', 'expired']) {
        const booking = (await submit(await reviewed(service, {
          paymentMethod: 'online', submissionId: randomUUID()
        }), 201)).request;
        const opened = await pay(booking.id, 'checkout', 200);
        if (name === 'cancelled') {
          cancelled = booking;
          cancelledOrder = provider.orders.get(opened.orderId);
        } else {
          expired = booking;
          expiredOrder = provider.orders.get(opened.orderId);
        }
      }
    });

    it('cancels an unpaid online booking and closes checkout', async () => {
      const closed = (await patchStatus(cancelled.id, 200, 'cancelled')).request;
      assert.equal(closed.paymentStatus, 'closed_unpaid');
      await pay(cancelled.id, 'checkout', 409);
    });

    it('records a late capture for a closed booking as refund due', async () => {
      await notify('payment.captured', capture(cancelledOrder));
      assert.equal((await pay(cancelled.id, 'verify', 200)).paymentStatus, 'refund_due');
      assert.equal(await capturedAttempts(cancelled.id), 1);
    });

    it('closes overdue pending bookings through the deadline sweep', async () => {
      await query(
        'UPDATE service_requests SET payment_deadline = UTC_TIMESTAMP(6) - INTERVAL 1 SECOND WHERE id = ?',
        [expired.id]
      );
      await closeDuePayments();
      assert.equal((await pay(expired.id, 'checkout', 409)).paymentStatus, 'closed_unpaid');
    });

    it('owes a full refund when a swept booking was paid at the deadline', async () => {
      await notify('payment.captured', capture(expiredOrder));
      assert.equal((await pay(expired.id, 'verify', 200)).paymentStatus, 'refund_due');
    });
  });

  describe('refunds (AC-5)', () => {
    let paid, paidOrder, paidPayment;

    before(async () => {
      const service = await publicDriver();
      paid = (await submit(await reviewed(service, {
        paymentMethod: 'online', submissionId: randomUUID()
      }), 201)).request;
      const opened = await pay(paid.id, 'checkout', 200);
      paidOrder = provider.orders.get(opened.orderId);
      paidPayment = capture(paidOrder);
      await pay(paid.id, 'verify', 200, { body: confirm(paidOrder, paidPayment) });
    });

    it('marks refunded after a processed refund event', async () => {
      const refund = {
        id: 'rfnd_suite_full', payment_id: paidPayment.id, amount: paidPayment.amount,
        status: 'processed', created_at: Math.floor(Date.now() / 1000)
      };
      provider.refunds.set(refund.id, refund);
      await notify('refund.processed', refund, 'refund');
      assert.equal((await pay(paid.id, 'verify', 200)).paymentStatus, 'refunded');
      await assign(paid.id, 409);
    });

    it('records one staff refund reference idempotently', async () => {
      const recorded = (await staffPay(paid.id, 'refund', 200, { reference: 'rfnd_suite_full' })).request;
      assert.equal(recorded.paymentStatus, 'refunded');
      const repeat = (await staffPay(paid.id, 'refund', 200, { reference: 'rfnd_suite_full' })).request;
      assert.deepEqual(repeat.paymentDetails.staff, recorded.paymentDetails.staff);
      assert.equal((await staffPay(paid.id, 'refund', 400, { reference: 'rfnd_missing' })).request, undefined);
    });

    it('replaces a failed refund only after the provider confirms the failure', async () => {
      const service = await publicDriver();
      const booking = (await submit(await reviewed(service, {
        paymentMethod: 'online', submissionId: randomUUID()
      }), 201)).request;
      const opened = await pay(booking.id, 'checkout', 200);
      const order = provider.orders.get(opened.orderId);
      const payment = capture(order);
      await pay(booking.id, 'verify', 200, { body: confirm(order, payment) });
      const first = {
        id: 'rfnd_suite_first', payment_id: payment.id, amount: payment.amount,
        status: 'pending', created_at: Math.floor(Date.now() / 1000)
      };
      provider.refunds.set(first.id, first);
      await notify('refund.created', first, 'refund');
      const recorded = (await staffPay(booking.id, 'refund', 200, { reference: first.id })).request;
      assert.equal(recorded.paymentStatus, 'refund_pending');
      // A second refund while the first is still pending is held for dispatch.
      const rival = { ...first, id: 'rfnd_suite_rival', status: 'processed' };
      provider.refunds.set(rival.id, rival);
      await notify('refund.processed', rival, 'refund');
      assert.equal((await pay(booking.id, 'verify', 200)).paymentStatus, 'refund_pending');
      // Once the provider confirms the first refund failed, the processed
      // replacement takes over and the conflict stays visible to dispatch.
      provider.refunds.set(first.id, { ...first, status: 'failed' });
      await notify('refund.failed', provider.refunds.get(first.id), 'refund');
      const final = (await staffPay(booking.id, 'refund', 200, { reference: rival.id })).request;
      assert.equal(final.paymentStatus, 'refunded');
      assert.equal(final.paymentDetails.exceptionCode, 'conflicting_refund');
      assert.equal(final.paymentDetails.refundAudit[0].reference, first.id);
      // The superseded refund can no longer regress the processed replacement.
      await notify('refund.created', provider.refunds.get(first.id), 'refund');
      assert.equal((await pay(booking.id, 'verify', 200)).paymentStatus, 'refunded');
    });
  });

  describe('configuration and flag changes (AC-7)', () => {
    it('keeps offline available and rejects live provider keys', async () => {
      process.env.RAZORPAY_TEST_KEY_ID = 'rzp_live_omafixture';
      try {
        const service = await publicDriver();
        assert.deepEqual(service.checkout.methods, ['offline']);
        const body = bookingPayload(service, { paymentMethod: 'online' });
        const check = await fetch(`${origin}/api/booking/check`, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
        });
        assert.equal(check.status, 400);
        assert.match(JSON.stringify(await check.json()), /offline/);
      } finally {
        process.env.RAZORPAY_TEST_KEY_ID = 'rzp_test_omafixture';
      }
    });

    it('keeps earlier submissions working when checkout is disabled', async () => {
      const service = await publicDriver();
      const body = await reviewed(service, { paymentMethod: 'offline', submissionId: randomUUID() });
      const first = (await submit(body, 201)).request;
      const fresh = await reviewed(service, { paymentMethod: 'offline', submissionId: randomUUID() });
      process.env.DRIVER_ASSIST_CHECKOUT = '';
      try {
        assert.equal((await submit(body, 200)).request.id, first.id);
        assert.equal((await submit(fresh, 409)).code, 'booking_checkout_changed');
      } finally {
        process.env.DRIVER_ASSIST_CHECKOUT = 'sandbox';
      }
    });

    it('rejects webhook notifications with a bad signature', async () => {
      const response = await fetch(`${origin}/api/payments/razorpay/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-razorpay-signature': 'bad' },
        body: '{}'
      });
      assert.equal(response.status, 400);
    });
  });
});
