// Durable coverage for Batch 8 employee/driver depth
// (AUD-010/011/012/013/046/047/049/050/052/067/075 server surface).
//
//   cd server && node --test tests/employee-depth.test.mjs
//
// Builds its own disposable database from server/sql/schema.sql (same
// OMA_TEST_DB_* conventions as admin-ops.test.mjs) and never touches the
// developer's local database.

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
delete process.env.OFFER_TTL_MINUTES;
delete process.env.OFFER_TTL_URGENT_MINUTES;
delete process.env.ADMIN_SLA_MINUTES;
delete process.env.VAPID_PUBLIC_KEY;
delete process.env.VAPID_PRIVATE_KEY;
delete process.env.VAPID_SUBJECT;

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.join(here, '..');
const load = (file) => import(pathToFileURL(path.join(serverRoot, 'src', file)));

const [{ createApp }, { pool, query }, { hashPassword }] = await Promise.all([
  load('app.js'), load('db.js'), load('auth.js')
]);

let app, origin, databaseCreated, serviceId, opsAreaId;
let adminToken, tokenA, tokenB, customerToken;
let adminId, employeeA, employeeB, customerId;
const FIXTURE_PASSWORD = 'fixture-pass-1';
const CUSTOMER_PHONE = '+91 90000 11111';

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

async function seedUser({ username, role, displayName, phone, areaId = null }) {
  const result = await query(
    `INSERT INTO users (username, password_hash, role, display_name, phone, login_mobile, area_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [username, await hashPassword(FIXTURE_PASSWORD), role, displayName, phone,
      phone ? phone.replace(/[^0-9]/g, '') : null, areaId]
  );
  return result.insertId;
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
  opsAreaId = (await query("INSERT INTO areas (name) VALUES ('Depth Area')")).insertId;
  adminId = await seedUser({ username: 'depth-admin', role: 'admin', displayName: 'Depth Admin', phone: '+91 90000 99999' });
  employeeA = await seedUser({ username: 'depth-driver-a', role: 'employee', displayName: 'Depth Driver A', phone: '+91 90000 33333', areaId: opsAreaId });
  employeeB = await seedUser({ username: 'depth-driver-b', role: 'employee', displayName: 'Depth Driver B', phone: '+91 90000 44444' });
  customerId = await seedUser({ username: 'depth-customer', role: 'customer', displayName: 'Depth Customer', phone: CUSTOMER_PHONE, areaId: opsAreaId });
  for (const employee of [employeeA, employeeB]) {
    await query('INSERT INTO employee_services (employee_id, service_id, is_online) VALUES (?, ?, 1)', [employee, serviceId]);
  }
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
  return signed.data.token;
}

async function makeRequest({ snapshot = null, areaId = opsAreaId } = {}) {
  const result = await query(
    `INSERT INTO service_requests
       (service_id, customer_id, service_name, price_amount, duration_minutes, answers,
        driver_booking_snapshot, payment_method, payment_status, area_id, status)
     VALUES (?, ?, 'Driver Assist', 1000, 120, '[]', ?, 'offline', 'paid', ?, 'new')`,
    [serviceId, customerId, snapshot ? JSON.stringify(snapshot) : null, areaId]
  );
  return result.insertId;
}

async function employeeAssignments(token) {
  const result = await raw('/employee/assignments', { token });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data;
}

async function pendingAssignmentFor(token, requestId) {
  const data = await employeeAssignments(token);
  const item = data.pending.find((entry) => entry.request.id === requestId);
  assert.ok(item, `expected a pending assignment for request ${requestId}`);
  return item;
}

async function assignAsAdmin(requestId, employeeId) {
  const result = await raw(`/admin/requests/${requestId}/assign`, {
    token: adminToken, method: 'POST', body: { employeeId }
  });
  assert.equal(result.status, 200, JSON.stringify(result.data));
}

async function eligibleIds(requestId) {
  const result = await raw(`/admin/requests/${requestId}/eligible-employees`, { token: adminToken });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data.employees.map((employee) => employee.id);
}

function istNow() {
  const shifted = new Date(Date.now() + 19_800_000);
  return { weekday: shifted.getUTCDay(), minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes() };
}

function fmtTime(minutes) {
  const clamped = Math.max(0, Math.min(1439, minutes));
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`;
}

describe('Batch 8 employee depth', () => {
  before(async () => {
    await createSchema();
    await seed();
    app = createApp().listen(0, '127.0.0.1');
    await once(app, 'listening');
    origin = `http://127.0.0.1:${app.address().port}`;
    adminToken = await login('admin', 'depth-admin');
    tokenA = await login('employee', 'depth-driver-a');
    tokenB = await login('employee', 'depth-driver-b');
    customerToken = await login('customer', 'depth-customer');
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

  it('AUD-011: window eligibility inside, outside, and legacy no-windows', async () => {
    const requestId = await makeRequest();
    assert.ok((await eligibleIds(requestId)).includes(employeeA), 'legacy: no windows yet');

    const now = istNow();
    const covering = await raw('/employee/availability-windows', {
      token: tokenA, method: 'PUT',
      body: { windows: [{ weekday: now.weekday, startTime: fmtTime(now.minutes - 60), endTime: fmtTime(now.minutes + 60), areaId: null }] }
    });
    assert.equal(covering.status, 200, JSON.stringify(covering.data));
    assert.ok((await eligibleIds(requestId)).includes(employeeA), 'inside covering window');

    const outside = await raw('/employee/availability-windows', {
      token: tokenA, method: 'PUT',
      body: { windows: [{ weekday: (now.weekday + 1) % 7, startTime: '09:00', endTime: '10:00', areaId: null }] }
    });
    assert.equal(outside.status, 200, JSON.stringify(outside.data));
    const excluded = await eligibleIds(requestId);
    assert.ok(!excluded.includes(employeeA), 'outside window: not offerable');
    assert.ok(excluded.includes(employeeB), 'other driver unaffected');

    const cleared = await raw('/employee/availability-windows', {
      token: tokenA, method: 'PUT', body: { windows: [] }
    });
    assert.equal(cleared.status, 200, JSON.stringify(cleared.data));
    assert.ok((await eligibleIds(requestId)).includes(employeeA), 'legacy again after clearing');
  });

  it('AUD-046: open queue visibility, claim race, declined-by-me exclusion', async () => {
    const requestId = await makeRequest();
    const forA = await raw('/employee/open-requests', { token: tokenA });
    assert.equal(forA.status, 200, JSON.stringify(forA.data));
    assert.ok(forA.data.requests.some((r) => r.id === requestId), 'A sees the open job');
    const forB = await raw('/employee/open-requests', { token: tokenB });
    assert.ok(forB.data.requests.some((r) => r.id === requestId), 'B sees the open job');

    const claimB = await raw(`/employee/open-requests/${requestId}/claim`, { token: tokenB, method: 'POST', body: {} });
    assert.equal(claimB.status, 200, JSON.stringify(claimB.data));
    const claimA = await raw(`/employee/open-requests/${requestId}/claim`, { token: tokenA, method: 'POST', body: {} });
    assert.equal(claimA.status, 409, JSON.stringify(claimA.data));

    // B hands it back, dispatch offers it to A, A declines: A must no
    // longer see it, B still must.
    const bItem = await pendingAssignmentFor(tokenB, requestId);
    const declinedB = await raw(`/employee/assignments/${bItem.id}/decline`, { token: tokenB, method: 'POST', body: { note: 'busy' } });
    assert.equal(declinedB.status, 200, JSON.stringify(declinedB.data));

    await assignAsAdmin(requestId, employeeA);
    const aItem = await pendingAssignmentFor(tokenA, requestId);
    const declinedA = await raw(`/employee/assignments/${aItem.id}/decline`, { token: tokenA, method: 'POST', body: { note: 'too far' } });
    assert.equal(declinedA.status, 200, JSON.stringify(declinedA.data));

    const afterA = await raw('/employee/open-requests', { token: tokenA });
    assert.ok(!afterA.data.requests.some((r) => r.id === requestId), 'declined-by-me excluded for A');
    // B declined it too during the handoff above, so it is excluded for B
    // as well; a third driver with no history would still see it.
    const afterB = await raw('/employee/open-requests', { token: tokenB });
    assert.ok(!afterB.data.requests.some((r) => r.id === requestId), 'declined-by-me excluded for B too');
  });

  it('AUD-012/013/052: booker phone privacy, arrive, offline guard, OTP completion', async () => {
    const yesterday = new Date(Date.now() - 24 * 3_600_000).toISOString();
    const requestId = await makeRequest({ snapshot: { trip: { scheduleAt: yesterday } } });
    await assignAsAdmin(requestId, employeeA);
    const pending = await pendingAssignmentFor(tokenA, requestId);
    assert.ok(!pending.request.bookerPhone, 'no booker phone on pending offer');
    assert.ok(!pending.request.customer?.phone, 'no customer phone on pending offer');

    const accepted = await raw(`/employee/assignments/${pending.id}/accept`, { token: tokenA, method: 'POST', body: {} });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.data));

    let data = await employeeAssignments(tokenA);
    const active = data.active.find((item) => item.request.id === requestId);
    assert.ok(active, 'active after accept');
    assert.equal(active.request.bookerPhone, CUSTOMER_PHONE, 'booker phone on active job');
    assert.equal(active.request.customer.phone, CUSTOMER_PHONE);
    assert.equal(active.tripOtpRequired, true, 'OTP generated on accept');

    const customerList = await raw('/customer/requests', { token: customerToken });
    const own = customerList.data.requests.find((r) => r.id === requestId);
    assert.match(own.tripOtp ?? '', /^\d{6}$/, 'customer sees tripOtp while accepted');
    const newOnes = customerList.data.requests.filter((r) => r.status === 'new');
    assert.ok(newOnes.every((r) => !r.tripOtp), 'no tripOtp while new');

    const arrived = await raw(`/employee/assignments/${active.id}/arrive`, { token: tokenA, method: 'POST', body: {} });
    assert.equal(arrived.status, 200, JSON.stringify(arrived.data));
    data = await employeeAssignments(tokenA);
    const arrivedItem = data.active.find((item) => item.request.id === requestId);
    assert.ok(arrivedItem.arrivedAt, 'arrivedAt stamped');
    const notifications = await query(
      "SELECT id FROM notifications WHERE request_id = ? AND type = 'job_arrived' AND user_id = ?",
      [requestId, customerId]
    );
    assert.ok(notifications.length >= 1, 'customer job_arrived notification row');

    const offline = await raw('/employee/availability', {
      token: tokenA, method: 'PUT', body: { serviceId, isOnline: false }
    });
    assert.equal(offline.status, 409, JSON.stringify(offline.data));
    assert.match(offline.data.error, /1 pending or active/, 'offline error names the count');

    const wrong = own.tripOtp === '000000' ? '111111' : '000000';
    const wrongTry = await raw(`/employee/assignments/${active.id}/complete`, { token: tokenA, method: 'POST', body: { otp: wrong } });
    assert.equal(wrongTry.status, 400, JSON.stringify(wrongTry.data));
    const noTry = await raw(`/employee/assignments/${active.id}/complete`, { token: tokenA, method: 'POST', body: {} });
    assert.equal(noTry.status, 400, JSON.stringify(noTry.data));

    const done = await raw(`/employee/assignments/${active.id}/complete`, { token: tokenA, method: 'POST', body: { otp: own.tripOtp } });
    assert.equal(done.status, 200, JSON.stringify(done.data));

    const afterList = await raw('/customer/requests', { token: customerToken });
    const completed = afterList.data.requests.find((r) => r.id === requestId);
    assert.equal(completed.status, 'completed');
    assert.ok(!completed.tripOtp, 'tripOtp hidden after completion');
  });

  it('AUD-052: start/complete time gates refuse early starts', async () => {
    const future = new Date(Date.now() + 5 * 3_600_000).toISOString();
    const requestId = await makeRequest({ snapshot: { trip: { scheduleAt: future } } });
    await assignAsAdmin(requestId, employeeB);
    const pending = await pendingAssignmentFor(tokenB, requestId);
    const accepted = await raw(`/employee/assignments/${pending.id}/accept`, { token: tokenB, method: 'POST', body: {} });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.data));

    const start = await raw(`/employee/assignments/${pending.id}/start`, { token: tokenB, method: 'POST', body: {} });
    assert.equal(start.status, 409, JSON.stringify(start.data));
    assert.match(start.data.error, /cannot be started yet/);
    const complete = await raw(`/employee/assignments/${pending.id}/complete`, { token: tokenB, method: 'POST', body: { otp: '123456' } });
    assert.equal(complete.status, 409, JSON.stringify(complete.data));
    assert.match(complete.data.error, /cannot be completed yet/);
  });

  it('AUD-047: history cursor pages are disjoint and lifetime counts are all-time', async () => {
    const first = await raw('/employee/assignments?limit=1', { token: tokenA });
    assert.equal(first.status, 200, JSON.stringify(first.data));
    assert.equal(first.data.history.length, 1);
    assert.ok(first.data.nextCursor, 'nextCursor present');
    assert.ok(first.data.lifetime.completedCount >= 1, 'lifetime completed');
    assert.ok(first.data.lifetime.declinedCount >= 1, 'lifetime declined');

    const second = await raw(`/employee/assignments?limit=1&cursor=${encodeURIComponent(first.data.nextCursor)}`, { token: tokenA });
    assert.equal(second.status, 200, JSON.stringify(second.data));
    const firstIds = new Set(first.data.history.map((item) => item.id));
    assert.ok(second.data.history.every((item) => !firstIds.has(item.id)), 'pages disjoint');
  });

  it('AUD-051: driver location share reaches the owner only while active', async () => {
    const yesterday = new Date(Date.now() - 24 * 3_600_000).toISOString();
    const requestId = await makeRequest({ snapshot: { trip: { scheduleAt: yesterday } } });
    await assignAsAdmin(requestId, employeeA);
    const pending = await pendingAssignmentFor(tokenA, requestId);
    const ping = { lat: 17.385, lng: 78.4867, accuracyM: 12 };
    const post = (token, body) => raw(`/employee/requests/${requestId}/location`, {
      token, method: 'POST', body
    });
    const ownRequest = async () => {
      const list = await raw('/customer/requests', { token: customerToken });
      assert.equal(list.status, 200, JSON.stringify(list.data));
      return list.data.requests.find((r) => r.id === requestId);
    };

    // Pending offer: sharing is not open yet, and the location field
    // stays null for the owner before acceptance.
    assert.equal((await post(tokenA, ping)).status, 409);
    assert.equal((await ownRequest()).driverLocation, null);
    // Another driver reads the booking as absent; a customer cannot post.
    assert.equal((await post(tokenB, ping)).status, 404);
    assert.equal((await post(customerToken, ping)).status, 403);

    const accepted = await raw(`/employee/assignments/${pending.id}/accept`, { token: tokenA, method: 'POST', body: {} });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.data));

    assert.equal((await post(tokenA, { lat: 999, lng: 78.48 })).status, 400);
    const posted = await post(tokenA, ping);
    assert.equal(posted.status, 200, JSON.stringify(posted.data));
    assert.ok(Math.abs(posted.data.location.lat - 17.385) < 1e-9);
    assert.ok(posted.data.location.sharedAt);

    const own = await ownRequest();
    assert.ok(own.driverLocation, 'owner sees the ping while accepted');
    assert.ok(Math.abs(own.driverLocation.lng - 78.4867) < 1e-9);
    assert.equal(own.driverLocation.accuracyM, 12);
    assert.ok(Math.abs(Date.now() - Date.parse(own.driverLocation.sharedAt)) < 15_000);
    await query('UPDATE request_locations SET employee_id = ? WHERE request_id = ?', [employeeB, requestId]);
    assert.equal((await ownRequest()).driverLocation, null, 'an earlier driver’s ping stays hidden');

    // A stranger customer has no booking (and so no location) at all.
    const strangerId = await seedUser({
      username: 'depth-stranger', role: 'customer', displayName: 'Depth Stranger', phone: '+91 90000 55555'
    });
    assert.ok(strangerId > 0);
    const strangerToken = await login('customer', 'depth-stranger');
    const strangerList = await raw('/customer/requests', { token: strangerToken });
    assert.ok(!strangerList.data.requests.some((r) => r.id === requestId));

    assert.equal((await post(tokenB, ping)).status, 404, 'other driver still refused');

    // Latest ping wins; sharing stays open in progress and closes at
    // completion, where the owner loses the location again.
    assert.equal((await post(tokenA, { lat: 17.4, lng: 78.5, accuracyM: 5 })).status, 200);
    const started = await raw(`/employee/assignments/${pending.id}/start`, { token: tokenA, method: 'POST', body: {} });
    assert.equal(started.status, 200, JSON.stringify(started.data));
    assert.equal((await post(tokenA, ping)).status, 200, 'in-progress ping allowed');

    const inTrip = await ownRequest();
    assert.match(inTrip.tripOtp ?? '', /^\d{6}$/);
    assert.ok(inTrip.driverLocation, 'owner still sees the ping in progress');
    const done = await raw(`/employee/assignments/${pending.id}/complete`, {
      token: tokenA, method: 'POST', body: { otp: inTrip.tripOtp }
    });
    assert.equal(done.status, 200, JSON.stringify(done.data));
    assert.equal((await ownRequest()).driverLocation, null, 'location hidden after completion');
    assert.equal((await post(tokenA, ping)).status, 409, 'posting closed after completion');
  });

  it('AUD-075: push subscription create/upsert/delete with employee isolation', async () => {
    const endpoint = 'https://push.example/depth-a';
    const created = await raw('/employee/push-subscriptions', {
      token: tokenA, method: 'POST',
      body: { endpoint, p256dh: 'keyA1', auth: 'authA1', userAgent: 'test-agent' }
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const updated = await raw('/employee/push-subscriptions', {
      token: tokenA, method: 'POST',
      body: { endpoint, p256dh: 'keyA2', auth: 'authA2' }
    });
    assert.equal(updated.status, 201, JSON.stringify(updated.data));
    let rows = await query('SELECT employee_id, p256dh FROM push_subscriptions WHERE endpoint = ?', [endpoint]);
    assert.equal(rows.length, 1, 'upsert keeps one row');
    assert.equal(rows[0].p256dh, 'keyA2');

    // Another employee cannot delete A's subscription.
    const foreign = await raw('/employee/push-subscriptions', { token: tokenB, method: 'DELETE', body: { endpoint } });
    assert.equal(foreign.status, 200, JSON.stringify(foreign.data));
    rows = await query('SELECT id FROM push_subscriptions WHERE endpoint = ?', [endpoint]);
    assert.equal(rows.length, 1, 'foreign delete leaves row intact');

    const removed = await raw('/employee/push-subscriptions', { token: tokenA, method: 'DELETE', body: { endpoint } });
    assert.equal(removed.status, 200, JSON.stringify(removed.data));
    rows = await query('SELECT id FROM push_subscriptions WHERE endpoint = ?', [endpoint]);
    assert.equal(rows.length, 0, 'own delete removes row');
    assert.ok(adminId > 0);
  });
});
