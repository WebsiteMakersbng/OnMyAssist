// Durable coverage for Batch 10 (AUD-038 sub-roles, AUD-035 retention,
// AUD-072 job-end PII).
//
//   cd server && OMA_TEST_DB_PASSWORD= npm run test -- tests/retention-roles.test.mjs
//
// Builds its own disposable database from server/sql/schema.sql (same
// OMA_TEST_DB_* conventions as admin-ops.test.mjs) and never touches
// the developer's local database. Never run setup/migrations here.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { once } from 'node:events';
import { after, before, describe, it } from 'node:test';
import mysql from 'mysql2/promise';

const TEST_DB = {
  host: process.env.OMA_TEST_DB_HOST || '127.0.0.1',
  port: Number(process.env.OMA_TEST_DB_PORT || 3399),
  user: process.env.OMA_TEST_DB_USER || 'root',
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
  NODE_ENV: 'test'
})) process.env[key] = value;
// Shortened retention windows for the sweep assertions.
process.env.RETENTION_NOTIFICATION_DAYS = '30';
process.env.RETENTION_ENQUIRY_DAYS = '30';
process.env.RETENTION_ASSIGNMENT_DAYS = '30';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.join(here, '..');
const load = (file) => import(pathToFileURL(path.join(serverRoot, 'src', file)));

const [{ createApp }, { pool, query }, { hashPassword }, { runRetentionSweep }] = await Promise.all([
  load('app.js'), load('db.js'), load('auth.js'), load('retention.js')
]);

let app, origin, databaseCreated, serviceId;
let superToken, legacyToken, dispatchToken, financeToken, readonlyToken;
let employeeToken, customerToken, employeeId, customerId;
const FIXTURE_PASSWORD = 'fixture-pass-1';
const DAY_MS = 86_400_000;

function dbTime(daysAgo) {
  const date = new Date(Date.now() - daysAgo * DAY_MS);
  const pad = (part) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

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

async function seedUser({ username, role, displayName, phone, adminRole = null }) {
  const result = await query(
    `INSERT INTO users (username, password_hash, role, display_name, phone, login_email, login_mobile, admin_role)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [username, await hashPassword(FIXTURE_PASSWORD), role, displayName, phone,
      `${username}@example.com`, phone ? phone.replace(/[^0-9]/g, '') : null, adminRole]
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

async function login(role, username) {
  const body = role === 'customer'
    ? { role, identifier: username, password: FIXTURE_PASSWORD }
    : { role, username, password: FIXTURE_PASSWORD };
  const signed = await raw('/auth/login', { method: 'POST', body });
  assert.equal(signed.status, 200, JSON.stringify(signed.data));
  return signed.data;
}

async function seed() {
  const service = await query(
    `INSERT INTO services (slug, name, category, tagline, description, rate_amount, rate_unit,
       payment_timing, image_url, includes, sort_order)
     VALUES ('driver-assist', 'Driver Assist', 'Drivers', 'tag', 'desc', 349, 'hour',
       'Pay at booking', '/images/service-driver.jpg', ?, 1)`,
    [JSON.stringify(['Checked'])]
  );
  serviceId = service.insertId;
  await seedUser({ username: 'b10-super', role: 'admin', displayName: 'Super Admin', phone: '+91 90000 10001', adminRole: 'super' });
  await seedUser({ username: 'b10-legacy', role: 'admin', displayName: 'Legacy Admin', phone: '+91 90000 10002', adminRole: null });
  await seedUser({ username: 'b10-dispatch', role: 'admin', displayName: 'Dispatch Admin', phone: '+91 90000 10003', adminRole: 'dispatch' });
  await seedUser({ username: 'b10-finance', role: 'admin', displayName: 'Finance Admin', phone: '+91 90000 10004', adminRole: 'finance' });
  await seedUser({ username: 'b10-readonly', role: 'admin', displayName: 'Readonly Admin', phone: '+91 90000 10005', adminRole: 'readonly' });
  employeeId = await seedUser({ username: 'b10-driver', role: 'employee', displayName: 'Batch10 Driver', phone: '+91 90000 11111' });
  customerId = await seedUser({ username: 'b10-customer', role: 'customer', displayName: 'Batch10 Customer', phone: '+91 90000 12222' });
  await query('INSERT INTO employee_services (employee_id, service_id, is_online) VALUES (?, ?, 1)', [employeeId, serviceId]);
}

const TRIP_SNAPSHOT = {
  trip: {
    scheduleAt: '2026-12-20T10:00:00.000Z',
    pickupAddress: '1 Secret Street',
    destination: '2 Hidden Road',
    riderContact: { name: 'Rider', phone: '9000000000' }
  },
  pickupPin: { lat: 17.4, lng: 78.4 }
};
const TRIP_ANSWERS = [
  { key: 'pickup_address', label: 'Pickup', value: '1 Secret Street' },
  { key: 'destination', label: 'Destination', value: '2 Hidden Road' },
  { key: 'car_model', label: 'Car', value: 'Sedan' }
];

async function makeRequest({ status = 'new', employee = null, snapshot = null, answers = [], createdDaysAgo = 0 }) {
  const result = await query(
    `INSERT INTO service_requests
       (service_id, customer_id, service_name, price_amount, duration_minutes, answers,
        driver_booking_snapshot, payment_method, payment_status, assigned_employee_id, status, created_at)
     VALUES (?, ?, 'Driver Assist', 1000, 120, ?, ?, 'offline', 'offline_due', ?, ?, ?)`,
    [serviceId, customerId, JSON.stringify(answers),
      snapshot ? JSON.stringify(snapshot) : null, employee, status,
      createdDaysAgo ? dbTime(createdDaysAgo) : dbTime(0)]
  );
  return result.insertId;
}

async function makeAssignment(requestId, status, daysAgo) {
  const result = await query(
    `INSERT INTO request_assignments (request_id, employee_id, status, assigned_at, responded_at)
     VALUES (?, ?, ?, ?, ?)`,
    [requestId, employeeId, status, dbTime(daysAgo), dbTime(daysAgo)]
  );
  return result.insertId;
}

let oldDeclinedRequestId, recentDeclinedRequestId, completedRequestId, acceptedRequestId;
let oldEnquiryId, recentEnquiryId, freshEnquiryId;

describe('Batch 10 retention, sub-roles and job-end PII', () => {
  before(async () => {
    await createSchema();
    await seed();
    app = createApp().listen(0, '127.0.0.1');
    await once(app, 'listening');
    origin = `http://127.0.0.1:${app.address().port}`;
    superToken = (await login('admin', 'b10-super')).token;
    legacyToken = (await login('admin', 'b10-legacy')).token;
    dispatchToken = (await login('admin', 'b10-dispatch')).token;
    financeToken = (await login('admin', 'b10-finance')).token;
    readonlyToken = (await login('admin', 'b10-readonly')).token;
    employeeToken = (await login('employee', 'b10-driver')).token;
    customerToken = (await login('customer', 'b10-customer')).token;

    oldDeclinedRequestId = await makeRequest({ snapshot: TRIP_SNAPSHOT, answers: TRIP_ANSWERS, createdDaysAgo: 40 });
    await makeAssignment(oldDeclinedRequestId, 'declined', 40);
    recentDeclinedRequestId = await makeRequest({ snapshot: TRIP_SNAPSHOT, answers: TRIP_ANSWERS, createdDaysAgo: 1 });
    await makeAssignment(recentDeclinedRequestId, 'declined', 1);
    completedRequestId = await makeRequest({ status: 'completed', employee: employeeId, createdDaysAgo: 2 });
    acceptedRequestId = await makeRequest({ status: 'accepted', employee: employeeId, createdDaysAgo: 1 });

    oldEnquiryId = (await query(
      `INSERT INTO enquiries (name, email, phone, message, status, created_at) VALUES (?, ?, ?, ?, 'closed', ?)`,
      ['Old Closed', 'old@example.com', '9876500001', 'old message', dbTime(40)]
    )).insertId;
    recentEnquiryId = (await query(
      `INSERT INTO enquiries (name, email, phone, message, status, created_at) VALUES (?, ?, ?, ?, 'closed', ?)`,
      ['Recent Closed', 'recent@example.com', '9876500002', 'recent message', dbTime(1)]
    )).insertId;
    freshEnquiryId = (await query(
      `INSERT INTO enquiries (name, email, phone, message, status, created_at) VALUES (?, ?, ?, ?, 'new', ?)`,
      ['Old New', 'fresh@example.com', '9876500003', 'fresh message', dbTime(40)]
    )).insertId;
  });

  after(async () => {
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

  it('AUD-038: login exposes the admin sub-role; legacy admins fall back to super', async () => {
    const dispatch = await login('admin', 'b10-dispatch');
    assert.equal(dispatch.user.adminRole, 'dispatch');
    const legacy = await login('admin', 'b10-legacy');
    assert.equal(legacy.user.adminRole, 'super');
  });

  it('AUD-038: dispatch cannot record payouts, finance cannot assign', async () => {
    const payout = await raw('/admin/payouts/1', { token: dispatchToken, method: 'POST', body: { amount: '10' } });
    assert.equal(payout.status, 403, JSON.stringify(payout.data));

    const assign = await raw(`/admin/requests/${recentDeclinedRequestId}/assign`, {
      token: financeToken, method: 'POST', body: { employeeId }
    });
    assert.equal(assign.status, 403, JSON.stringify(assign.data));
  });

  it('AUD-038: super and the allowed sub-role pass the same gates', async () => {
    const superAssign = await raw('/admin/requests/999999/assign', {
      token: superToken, method: 'POST', body: { employeeId }
    });
    assert.notEqual(superAssign.status, 403, JSON.stringify(superAssign.data));

    const financePayout = await raw('/admin/payouts/999999', {
      token: financeToken, method: 'POST', body: { amount: '10' }
    });
    assert.notEqual(financePayout.status, 403, JSON.stringify(financePayout.data));

    const legacyAssign = await raw('/admin/requests/999999/assign', {
      token: legacyToken, method: 'POST', body: { employeeId }
    });
    assert.notEqual(legacyAssign.status, 403, JSON.stringify(legacyAssign.data));
  });

  it('AUD-038: readonly can read everything but every mutation is 403', async () => {
    const list = await raw('/admin/requests', { token: readonlyToken });
    assert.equal(list.status, 200, JSON.stringify(list.data));

    for (const attempt of [
      raw(`/admin/requests/${recentDeclinedRequestId}/assign`, { token: readonlyToken, method: 'POST', body: { employeeId } }),
      raw('/admin/payouts/1', { token: readonlyToken, method: 'POST', body: { amount: '10' } }),
      raw(`/admin/requests/${recentDeclinedRequestId}`, { token: readonlyToken, method: 'PATCH', body: { status: 'cancelled' } }),
      raw('/admin/areas', { token: readonlyToken, method: 'POST', body: { name: 'Nope' } })
    ]) {
      const result = await attempt;
      assert.equal(result.status, 403, JSON.stringify(result.data));
    }
  });

  it('AUD-072: declined history payload carries no trip addresses at any age', async () => {
    const result = await raw('/employee/assignments', { token: employeeToken });
    assert.equal(result.status, 200, JSON.stringify(result.data));
    const item = result.data.history.find((entry) => entry.request.id === recentDeclinedRequestId);
    assert.ok(item, 'recent declined job is in history');
    const trip = item.request.driverBookingSnapshot?.trip ?? {};
    assert.equal(trip.pickupAddress, undefined);
    assert.equal(trip.destination, undefined);
    assert.equal(item.request.driverBookingSnapshot?.pickupPin, undefined);
    assert.ok(!item.request.answers.some((entry) => entry.key === 'pickup_address'));
    assert.ok(!item.request.answers.some((entry) => entry.key === 'destination'));
    assert.equal(item.request.serviceName, 'Driver Assist');
  });

  it('AUD-072: completed customer payload keeps the driver name but drops the phone', async () => {
    const result = await raw('/customer/requests', { token: customerToken });
    assert.equal(result.status, 200, JSON.stringify(result.data));
    const completed = result.data.requests.find((entry) => entry.id === completedRequestId);
    assert.equal(completed.employee.displayName, 'Batch10 Driver');
    assert.ok(!completed.employee.phone, 'phone dropped after completion');

    const accepted = result.data.requests.find((entry) => entry.id === acceptedRequestId);
    assert.ok(accepted.employee.phone, 'phone still present before completion');
  });

  it('AUD-035: sweep purges expired rows and old notifications, anonymises old closed enquiries', async () => {
    const hash = () => randomUUID().replaceAll('-', '').padEnd(64, '0').slice(0, 64);
    await query(
      `INSERT INTO notifications (user_id, type, channel, status, created_at) VALUES (?, 'test_old', 'email', 'sent', ?)`,
      [customerId, dbTime(40)]
    );
    await query(
      `INSERT INTO notifications (user_id, type, channel, status, created_at) VALUES (?, 'test_recent', 'email', 'sent', ?)`,
      [customerId, dbTime(1)]
    );
    const [oldNotification] = await query("SELECT id FROM notifications WHERE type = 'test_old'");
    const [recentNotification] = await query("SELECT id FROM notifications WHERE type = 'test_recent'");

    await query(
      `INSERT INTO password_resets (user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?)`,
      [customerId, hash(), dbTime(1), dbTime(2)]
    );
    await query(
      `INSERT INTO password_resets (user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?)`,
      [customerId, hash(), dbTime(-1), dbTime(0)]
    );
    await query(
      `INSERT INTO phone_otps (mobile, code_hash, expires_at, created_at) VALUES (?, ?, ?, ?)`,
      ['9000011111', hash(), dbTime(1), dbTime(2)]
    );
    await query(
      `INSERT INTO phone_otps (mobile, code_hash, expires_at, created_at) VALUES (?, ?, ?, ?)`,
      ['9000022222', hash(), dbTime(-1), dbTime(0)]
    );
    await query(
      `INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)`,
      [hash(), customerId, dbTime(2), dbTime(1)]
    );
    await query(
      `INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)`,
      [hash(), customerId, dbTime(0), dbTime(-1)]
    );

    const counts = await runRetentionSweep();
    assert.ok(counts.notifications >= 1, JSON.stringify(counts));
    assert.equal(counts.passwordResets, 1);
    assert.equal(counts.phoneOtps, 1);
    assert.ok(counts.sessions >= 1, JSON.stringify(counts));
    assert.ok(counts.enquiriesAnonymised >= 1, JSON.stringify(counts));
    assert.ok(counts.assignmentsStripped >= 1, JSON.stringify(counts));

    const [oldLeft] = await query('SELECT id FROM notifications WHERE id = ?', [oldNotification.id]);
    const [recentLeft] = await query('SELECT id FROM notifications WHERE id = ?', [recentNotification.id]);
    assert.equal(oldLeft, undefined);
    assert.ok(recentLeft);

    const [resetGone] = await query('SELECT COUNT(*) AS n FROM password_resets WHERE expires_at < NOW()');
    assert.equal(Number(resetGone.n), 0);

    const [anonymised] = await query('SELECT * FROM enquiries WHERE id = ?', [oldEnquiryId]);
    assert.equal(anonymised.email, null);
    assert.equal(anonymised.phone, null);
    assert.equal(anonymised.message, null);
    assert.equal(anonymised.status, 'closed');

    const [recent] = await query('SELECT * FROM enquiries WHERE id = ?', [recentEnquiryId]);
    assert.equal(recent.email, 'recent@example.com');
    const [fresh] = await query('SELECT * FROM enquiries WHERE id = ?', [freshEnquiryId]);
    assert.equal(fresh.email, 'fresh@example.com');

    const [stored] = await query(
      'SELECT driver_booking_snapshot, answers FROM service_requests WHERE id = ?', [oldDeclinedRequestId]
    );
    const snapshot = typeof stored.driver_booking_snapshot === 'string'
      ? JSON.parse(stored.driver_booking_snapshot) : stored.driver_booking_snapshot;
    assert.equal(snapshot.trip.pickupAddress, undefined);
    assert.equal(snapshot.trip.destination, undefined);
    const answers = typeof stored.answers === 'string' ? JSON.parse(stored.answers) : stored.answers;
    assert.ok(!answers.some((entry) => entry.key === 'pickup_address'));
  });
});
