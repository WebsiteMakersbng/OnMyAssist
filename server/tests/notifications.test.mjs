// Durable regression coverage for Batch 3 transactional notifications
// (AUD-004): outbox enqueue/drain, sender resolution (injected + webhook),
// preference opt-outs, retry cap, lifecycle hooks, password-reset delivery
// through the outbox, and payment-deadline reminder dedupe.
//
//   cd server && OMA_TEST_DB_PASSWORD= npm run test -- tests/notifications.test.mjs
//
// The suite builds its own database from server/sql/schema.sql and seeds only
// fixtures. No real provider is contacted: senders are injected or pointed
// at a local stub HTTP server.

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { once } from 'node:events';
import { after, before, describe, it } from 'node:test';
import mysql from 'mysql2/promise';

const TEST_DB = {
  host: process.env.OMA_TEST_DB_HOST || '127.0.0.1',
  port: Number(process.env.OMA_TEST_DB_PORT || 3399),
  user: process.env.OMA_TEST_DB_USER || 'root',
  // ?? keeps an explicitly empty password (passwordless local test instance).
  password: process.env.OMA_TEST_DB_PASSWORD ?? 'oma-test',
  database: `onmyassist_test_${randomUUID().replaceAll('-', '')}`
};

for (const [key, value] of Object.entries({
  DB_HOST: TEST_DB.host,
  DB_PORT: String(TEST_DB.port),
  DB_USER: TEST_DB.user,
  DB_PASSWORD: TEST_DB.password,
  DB_NAME: TEST_DB.database,
  DB_POOL_SIZE: '10',
  DRIVER_ASSIST_STRUCTURED_BOOKING: 'false',
  NODE_ENV: 'test'
})) process.env[key] = value;
delete process.env.OTP_ENABLED;
delete process.env.NOTIFY_WEBHOOK_URL;
delete process.env.NOTIFY_WEBHOOK_SECRET;
delete process.env.PASSWORD_RESET_WEBHOOK_URL;
delete process.env.PHONE_OTP_WEBHOOK_URL;
delete process.env.SMTP_HOST;

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.join(here, '..');
const load = (file) => import(pathToFileURL(path.join(serverRoot, 'src', file)));

const [{ createApp }, { pool, query }, { hashPassword, hashToken, sqlDateTime }, notifications, authRoutes] =
  await Promise.all([
    load('app.js'), load('db.js'), load('auth.js'), load('notifications.js'), load('routes/auth.js')
  ]);

// Batch 2 hooks stay cleared so deliveries flow through the outbox.
authRoutes.setPasswordResetDeliveryHook(null);
authRoutes.setPhoneOtpDeliveryHook(null);

const FIXTURE_PASSWORD = 'fixture-pass-1';
let app, origin, databaseCreated, serviceId, areaId;
let customerId, employeeId, adminToken, customerToken, employeeToken;

async function createSchema() {
  const bootstrap = await mysql.createConnection({
    host: TEST_DB.host, port: TEST_DB.port, user: TEST_DB.user, password: TEST_DB.password,
    multipleStatements: true
  });
  try {
    await bootstrap.query(
      `CREATE DATABASE \`${TEST_DB.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
    databaseCreated = true;
    await bootstrap.changeUser({ database: TEST_DB.database });
    await bootstrap.query(await readFile(path.join(serverRoot, 'sql', 'schema.sql'), 'utf8'));
  } finally {
    await bootstrap.end();
  }
}

async function seedUser({ username, password = FIXTURE_PASSWORD, role = 'customer', displayName, phone = null, loginMobile = null, loginEmail = null, email = null }) {
  const result = await query(
    `INSERT INTO users (username, password_hash, role, display_name, phone, login_mobile, login_email, email)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [username, await hashPassword(password), role, displayName, phone, loginMobile, loginEmail, email]
  );
  return result.insertId;
}

async function seedBooking({ customer, status = 'new', paymentMethod = null, paymentStatus = null, deadline = null, price = 698 }) {
  const result = await query(
    `INSERT INTO service_requests
       (service_id, customer_id, service_name, price_amount, duration_minutes, quote, answers,
        payment_method, payment_status, payment_deadline, status)
     VALUES (?, ?, 'Driver Assist', ?, 120, ?, ?, ?, ?, ?, ?)`,
    [serviceId, customer, price,
      JSON.stringify({ rateAmount: 349, quantity: 2, priceAmount: price, durationMinutes: 120, rateUnit: 'hour' }),
      JSON.stringify([]), paymentMethod, paymentStatus, deadline, status]
  );
  return result.insertId;
}

async function raw(pathName, { token, method = 'GET', body } = {}) {
  const response = await fetch(`${origin}/api${pathName}`, {
    method,
    headers: {
      ...(token && { authorization: `Bearer ${token}` }),
      ...(body !== undefined && { 'content-type': 'application/json' })
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await response.text();
  return { status: response.status, data: text ? JSON.parse(text) : null };
}

async function login(pathName, body) {
  const result = await raw('/auth/login', { method: 'POST', body });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data.token;
}

const notificationsFor = (where, params) =>
  query(`SELECT * FROM notifications WHERE ${where} ORDER BY id ASC`, params);

describe('Batch 3 notifications outbox (AUD-004)', () => {
  before(async () => {
    await createSchema();
    const area = await query("INSERT INTO areas (name) VALUES ('Banjara Hills')");
    areaId = area.insertId;
    const service = await query(
      `INSERT INTO services
         (slug, name, category, tagline, description, rate_amount, rate_unit, duration_minutes,
          payment_timing, image_url, includes, form_fields, sort_order)
       VALUES ('driver-assist', 'Driver Assist', 'Drivers', 'tag', 'desc', 349, 'hour', 120,
          'Pay at booking', '/images/service-driver.jpg', ?, ?, 1)`,
      [JSON.stringify(['Checked']),
        JSON.stringify([{ key: 'pickup_address', label: 'Pickup address', type: 'textarea', required: true }])]
    );
    serviceId = service.insertId;

    customerId = await seedUser({
      username: 'notify-customer', displayName: 'Notify Customer',
      phone: '+91 90000 88881', loginMobile: '919000088881',
      loginEmail: 'notify-customer@example.com', email: 'notify-customer@example.com'
    });
    employeeId = await seedUser({
      username: 'notify-driver', role: 'employee', displayName: 'Notify Driver',
      phone: '+91 90000 88882', loginMobile: '919000088882', email: 'notify-driver@example.com'
    });
    await query('INSERT INTO employee_services (employee_id, service_id, is_online) VALUES (?, ?, 1)', [employeeId, serviceId]);
    await seedUser({ username: 'notify-admin', password: 'admin-pass-1', role: 'admin', displayName: 'Notify Admin' });

    app = createApp().listen(0, '127.0.0.1');
    await once(app, 'listening');
    origin = `http://127.0.0.1:${app.address().port}`;

    customerToken = await login('/auth/login', { role: 'customer', identifier: 'notify-customer@example.com', password: FIXTURE_PASSWORD });
    employeeToken = await login('/auth/login', { role: 'employee', username: 'notify-driver', password: FIXTURE_PASSWORD });
    adminToken = await login('/auth/login', { role: 'admin', username: 'notify-admin', password: 'admin-pass-1' });
  });

  after(async () => {
    notifications.setNotificationSender(null);
    delete process.env.NOTIFY_WEBHOOK_URL;
    delete process.env.NOTIFY_WEBHOOK_SECRET;
    if (app) {
      app.closeAllConnections();
      await new Promise((resolve) => app.close(resolve));
    }
    await pool.end();
    if (databaseCreated) {
      const db = await mysql.createConnection({
        host: TEST_DB.host, port: TEST_DB.port, user: TEST_DB.user, password: TEST_DB.password
      });
      try {
        await db.query(`DROP DATABASE \`${TEST_DB.database}\``);
      } finally {
        await db.end();
      }
    }
  });

  it('enqueue + drain with injected sender marks the row sent with rendered booking body', async () => {
    const requestId = await seedBooking({ customer: customerId });
    const delivered = [];
    notifications.setNotificationSender(async (row) => { delivered.push(row); });
    try {
      const enqueued = await notifications.enqueueNotification({
        userId: customerId, type: 'booking_created',
        data: { requestId, reference: `REQ-${String(requestId).padStart(5, '0')}`, serviceName: 'Driver Assist', amount: 698 }
      });
      assert.equal(enqueued.status, 'queued');
      const queued = await notificationsFor('request_id = ? AND type = ?', [requestId, 'booking_created']);
      assert.equal(queued.length, 1);
      assert.equal(queued[0].channel, 'email');
      assert.equal(queued[0].destination, 'notify-customer@example.com');

      await notifications.drainNotifications();
      const [row] = await notificationsFor('id = ?', [queued[0].id]);
      assert.equal(row.status, 'sent');
      assert.equal(Number(row.attempts), 1);
      assert.ok(row.sent_at, 'sent_at recorded');
      const sent = delivered.find((item) => item.id === row.id);
      assert.ok(sent, 'injected sender received the row');
      assert.match(sent.body, new RegExp(`REQ-${String(requestId).padStart(5, '0')}`));
      assert.match(sent.body, /698/);
    } finally {
      notifications.setNotificationSender(null);
    }
  });

  it('webhook sender posts JSON with the configured secret to a local stub', async () => {
    const requestId = await seedBooking({ customer: customerId, paymentMethod: 'online', paymentStatus: 'online_pending' });
    const received = [];
    const stub = createServer((req, res) => {
      let data = '';
      req.on('data', (chunk) => { data += chunk; });
      req.on('end', () => {
        received.push({ headers: req.headers, body: JSON.parse(data || '{}') });
        res.writeHead(204);
        res.end();
      });
    });
    stub.listen(0, '127.0.0.1');
    await once(stub, 'listening');
    process.env.NOTIFY_WEBHOOK_URL = `http://127.0.0.1:${stub.address().port}/hook`;
    process.env.NOTIFY_WEBHOOK_SECRET = 'test-webhook-secret';
    try {
      await notifications.enqueueNotification({
        userId: customerId, type: 'payment_pending',
        data: { requestId, reference: `REQ-${String(requestId).padStart(5, '0')}`, amount: 698, deadline: sqlDateTime(new Date(Date.now() + 1800_000)) }
      });
      await notifications.drainNotifications();
      assert.equal(received.length, 1);
      assert.equal(received[0].headers['x-notify-secret'], 'test-webhook-secret');
      assert.equal(received[0].body.type, 'payment_pending');
      assert.equal(received[0].body.channel, 'email');
      assert.equal(received[0].body.destination, 'notify-customer@example.com');
      assert.match(received[0].body.body, /698/);
      const [row] = await notificationsFor('request_id = ? AND type = ?', [requestId, 'payment_pending']);
      assert.equal(row.status, 'sent');
    } finally {
      delete process.env.NOTIFY_WEBHOOK_URL;
      delete process.env.NOTIFY_WEBHOOK_SECRET;
      stub.closeAllConnections?.();
      await new Promise((resolve) => stub.close(resolve));
    }
  });

  it('preference opt-out writes a skipped row and the drain never sends it', async () => {
    await query('UPDATE users SET notify_prefs = ? WHERE id = ?', [
      JSON.stringify({ types: { job_completed: false } }), customerId
    ]);
    const delivered = [];
    notifications.setNotificationSender(async (row) => { delivered.push(row); });
    try {
      const requestId = await seedBooking({ customer: customerId, status: 'completed' });
      const enqueued = await notifications.enqueueNotification({ userId: customerId, type: 'job_completed', data: { requestId } });
      assert.equal(enqueued.status, 'skipped');
      await notifications.drainNotifications();
      const [row] = await notificationsFor('request_id = ? AND type = ?', [requestId, 'job_completed']);
      assert.equal(row.status, 'skipped');
      assert.match(row.error, /opted_out:job_completed/);
      assert.equal(delivered.some((item) => item.id === row.id), false);
    } finally {
      notifications.setNotificationSender(null);
      await query('UPDATE users SET notify_prefs = NULL WHERE id = ?', [customerId]);
    }
  });

  it('failed sends retry up to the cap of 3 attempts and then stop', async () => {
    const requestId = await seedBooking({ customer: customerId });
    let calls = 0;
    notifications.setNotificationSender(async (row) => {
      if (row.requestId === requestId) {
        calls += 1;
        throw new Error('provider_down');
      }
    });
    try {
      await notifications.enqueueNotification({ userId: customerId, type: 'booking_created', data: { requestId } });
      for (let drain = 0; drain < 5; drain += 1) await notifications.drainNotifications();
      assert.equal(calls, 3, 'sender attempted exactly the capped retries');
      const [row] = await notificationsFor('request_id = ? AND type = ?', [requestId, 'booking_created']);
      assert.equal(row.status, 'failed');
      assert.equal(Number(row.attempts), 3);
      assert.match(row.error, /provider_down/);
    } finally {
      notifications.setNotificationSender(null);
    }
  });

  it('PATCH /auth/me/notifications toggles persist and gate later enqueues', async () => {
    const unauthenticated = await raw('/auth/me/notifications', { method: 'PATCH', body: { prefs: { types: { job_started: false } } } });
    assert.equal(unauthenticated.status, 401);

    const unknown = await raw('/auth/me/notifications', {
      method: 'PATCH', token: customerToken, body: { prefs: { types: { not_a_type: false } } }
    });
    assert.equal(unknown.status, 400);

    const patched = await raw('/auth/me/notifications', {
      method: 'PATCH', token: customerToken, body: { prefs: { types: { job_started: false }, channels: { sms: false } } }
    });
    assert.equal(patched.status, 200, JSON.stringify(patched.data));
    assert.equal(patched.data.prefs.types.job_started, false);
    assert.equal(patched.data.prefs.types.booking_created, true, 'other types stay on by default');
    assert.equal(patched.data.prefs.channels.sms, false);
    assert.equal(patched.data.prefs.channels.email, true);

    const me = await raw('/auth/me', { token: customerToken });
    assert.equal(me.data.user.notifyPrefs.types.job_started, false, 'resolved prefs ride /auth/me');

    const requestId = await seedBooking({ customer: customerId, status: 'in_progress' });
    const enqueued = await notifications.enqueueNotification({ userId: customerId, type: 'job_started', data: { requestId } });
    assert.equal(enqueued.status, 'skipped');

    const restored = await raw('/auth/me/notifications', {
      method: 'PATCH', token: customerToken, body: { prefs: { types: { job_started: true }, channels: { sms: true } } }
    });
    assert.equal(restored.data.prefs.types.job_started, true);
  });

  it('booking creation enqueues a queued customer notification row', async () => {
    const services = await raw('/customer/services', { token: customerToken });
    assert.equal(services.status, 200, JSON.stringify(services.data));
    const service = services.data.services.find((item) => item.slug === 'driver-assist');
    const booked = await raw('/customer/requests', {
      method: 'POST', token: customerToken,
      body: {
        serviceId: service.id,
        areaId,
        quantity: 2,
        answers: { pickup_address: 'Road No 12' },
        vehicle: {
          revision: service.driverVehicleOptions.revision,
          carTypeId: 'hatchback',
          transmissionId: 'manual',
          reviewedRateAmount: service.rateAmount
        },
        rider: { kind: 'contact', name: 'Notify Rider', phone: '98765 88881', city: 'Hyderabad' }
      }
    });
    assert.equal(booked.status, 201, JSON.stringify(booked.data));
    const rows = await notificationsFor('request_id = ? AND type = ?', [booked.data.request.id, 'booking_created']);
    assert.equal(rows.length, 1, 'booking_created row written by the route hook');
    assert.equal(Number(rows[0].user_id), customerId);
    assert.equal(rows[0].status, 'queued');
    assert.match(rows[0].body, new RegExp(booked.data.request.reference));
  });

  it('assign enqueues offer_sent to the driver; accept enqueues offer_accepted to the customer', async () => {
    const requestId = await seedBooking({ customer: customerId });
    const assigned = await raw(`/admin/requests/${requestId}/assign`, {
      method: 'POST', token: adminToken, body: { employeeId }
    });
    assert.equal(assigned.status, 200, JSON.stringify(assigned.data));
    const offers = await notificationsFor('request_id = ? AND type = ?', [requestId, 'offer_sent']);
    assert.equal(offers.length, 1);
    assert.equal(Number(offers[0].user_id), employeeId);
    assert.equal(offers[0].destination, 'notify-driver@example.com');

    const [assignment] = await query(
      "SELECT id FROM request_assignments WHERE request_id = ? AND employee_id = ? AND status = 'pending'",
      [requestId, employeeId]
    );
    assert.ok(assignment, 'pending assignment exists');
    const accepted = await raw(`/employee/assignments/${assignment.id}/accept`, {
      method: 'POST', token: employeeToken, body: {}
    });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
    const accepts = await notificationsFor('request_id = ? AND type = ?', [requestId, 'offer_accepted']);
    assert.equal(accepts.length, 1);
    assert.equal(Number(accepts[0].user_id), customerId);
  });

  it('password-reset delivery enqueues an email row carrying the token; response stays generic', async () => {
    const delivered = [];
    notifications.setNotificationSender(async (row) => { delivered.push(row); });
    try {
      const forgot = await raw('/auth/forgot-password', {
        method: 'POST', body: { identifier: 'notify-customer@example.com' }
      });
      assert.equal(forgot.status, 200);
      assert.equal(forgot.data.token, undefined, 'token never rides the response');
      const pending = await notificationsFor("user_id = ? AND type = 'password_reset'", [customerId]);
      assert.ok(pending.length >= 1, 'password_reset outbox row enqueued');
      const row = pending[pending.length - 1];
      assert.equal(row.channel, 'email');
      assert.equal(row.destination, 'notify-customer@example.com');

      await notifications.drainNotifications();
      const sent = delivered.find((item) => item.id === row.id);
      assert.ok(sent, 'drain delivered the reset row through the injected sender');
      const token = sent.body.match(/[0-9a-f]{64}/)?.[0];
      assert.ok(token, 'delivered body carries the reset token');
      const [stored] = await query('SELECT token_hash FROM password_resets WHERE user_id = ? ORDER BY id DESC LIMIT 1', [customerId]);
      assert.equal(stored.token_hash, hashToken(token), 'outbox token matches the stored reset hash');
    } finally {
      notifications.setNotificationSender(null);
    }
  });

  it('enquiry acknowledgement enqueues to the submitted email without an account', async () => {
    const created = await raw('/enquiries', {
      method: 'POST',
      body: { name: 'Notify Enquirer', email: 'enquirer@example.com', phone: '9876548882', message: 'Please call me about a driver booking.' }
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    assert.match(created.data.reference, /^ENQ-/);
    const rows = await notificationsFor("type = 'enquiry_received' AND destination = ?", ['enquirer@example.com']);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].user_id, null);
    assert.match(rows[0].body, new RegExp(created.data.reference));
  });

  it('payment reminder scan enqueues exactly one reminder per booking across repeated scans', async () => {
    const preview = notifications.renderNotification('payment_deadline_reminder', { deadline: '2026-12-11 12:00:00' });
    assert.match(preview.body, /17:30 (?:IST|GMT\+5:30)/);
    const requestId = await seedBooking({
      customer: customerId, paymentMethod: 'online', paymentStatus: 'online_pending',
      deadline: sqlDateTime(new Date(Date.now() + 3600_000))
    });
    await notifications.scanPaymentReminders();
    await notifications.scanPaymentReminders();
    const rows = await notificationsFor('request_id = ? AND type = ?', [requestId, 'payment_deadline_reminder']);
    assert.equal(rows.length, 1, 'two scans produce one reminder (deduped by outbox row)');
    assert.equal(Number(rows[0].user_id), customerId);
    assert.match(rows[0].body, /698/);
  });

  it('payment reminder falls back to sms when the email channel is off, once only', async () => {
    await query('UPDATE users SET notify_prefs = ? WHERE id = ?', [
      JSON.stringify({ channels: { email: false } }), customerId
    ]);
    try {
      const requestId = await seedBooking({
        customer: customerId, paymentMethod: 'online', paymentStatus: 'online_pending',
        deadline: sqlDateTime(new Date(Date.now() + 3600_000))
      });
      await notifications.scanPaymentReminders();
      await notifications.scanPaymentReminders();
      const rows = await notificationsFor('request_id = ? AND type = ?', [requestId, 'payment_deadline_reminder']);
      assert.equal(rows.length, 1, 'repeated scans still enqueue exactly one reminder');
      assert.equal(rows[0].status, 'queued', 'reminder is queued for delivery, not skipped');
      assert.equal(rows[0].channel, 'sms', 'email opt-out falls back to the allowed sms channel');
      assert.equal(rows[0].destination, '+91 90000 88881');
    } finally {
      await query('UPDATE users SET notify_prefs = NULL WHERE id = ?', [customerId]);
    }
  });
});
