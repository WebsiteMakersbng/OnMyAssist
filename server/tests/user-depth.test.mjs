// Durable coverage for Batch 9 user depth (AUD-006/020/021/024/025/
// 026-credit/044/045/051).
//
//   cd server && npm run test -- tests/user-depth.test.mjs
//
// Builds its own disposable database from server/sql/schema.sql (same
// OMA_TEST_DB_* conventions as money-flows.test.mjs) and never touches
// the developer's local database.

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
  NODE_ENV: 'test',
  DRIVER_ASSIST_STRUCTURED_BOOKING: 'true'
})) process.env[key] = value;
delete process.env.DRIVER_ASSIST_CHECKOUT;
delete process.env.LIVE_PAYMENTS_ENABLED;

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.join(here, '..');
const load = (file) => import(pathToFileURL(path.join(serverRoot, 'src', file)));

const [{ createApp }, { pool, query }, { hashPassword }, checkoutTerms] = await Promise.all([
  load('app.js'), load('db.js'), load('auth.js'), load('checkout-terms.js')
]);

let app, origin, databaseCreated;
let adminToken, employeeTokenA, customerTokenA, customerTokenB;
let adminId, employeeA, employeeB, customerA, customerB, serviceId, protectionId;
const FIXTURE_PASSWORD = 'fixture-pass-1';

const catalogChoices = (entries) => entries.map(([id, label]) => ({ id, label, visible: true }));
const structuredSettings = JSON.stringify({
  timing: { defaultId: 'pickup_now', choices: catalogChoices([['pickup_now', 'Pickup now'], ['schedule', 'Schedule']]) },
  tripType: { defaultId: 'round_trip', choices: catalogChoices([['round_trip', 'Round trip'], ['one_way', 'One way']]) },
  rider: { defaultId: 'for_me', choices: catalogChoices([['for_me', 'For me'], ['add_contact', 'Add a contact']]) },
  tripArea: {
    defaultId: 'in_city',
    choices: [
      { id: 'in_city', label: 'In City', visible: true, description: 'Within Hyderabad', ratePerKmPaise: 1200 },
      { id: 'mini_outstation', label: 'Mini Outstation', visible: true, description: 'Short outstation', ratePerKmPaise: 1800 },
      { id: 'outstation', label: 'Outstation', visible: true, description: 'Long outstation', ratePerKmPaise: 2400 }
    ]
  },
  driverPreference: { defaultId: 'on_demand', choices: catalogChoices([['on_demand', 'On demand driver'], ['favorite', 'Select your favorite driver']]) },
  mapPickup: { enabled: true, pinRequired: false }
});

const structuredSnapshot = (overrides = {}) => ({
  revision: 1,
  choices: {
    timing: { id: 'pickup_now', label: 'Pickup now' },
    tripType: { id: 'one_way', label: 'One way' },
    rider: { id: 'for_me', label: 'For me' },
    tripArea: { id: 'in_city', label: 'In City' },
    driverPreference: { id: 'on_demand', label: 'On demand driver' }
  },
  vehicle: {
    carType: { id: 'sedan', label: 'Sedan' },
    transmission: { id: 'manual', label: 'Manual' }
  },
  trip: {
    pickupAddress: '12 Palm Grove, Banjara Hills',
    destination: 'Airport Road 1',
    riderContact: { name: 'UD Customer A', phone: '+919000000000' }
  },
  pricing: { ratePerKmPaise: 1200, status: 'dispatch_confirmation_pending' },
  ...overrides
});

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

async function seedUser(username, role, displayName) {
  const result = await query(
    `INSERT INTO users (username, password_hash, role, display_name, phone)
     VALUES (?, ?, ?, ?, '+91 90000 00000')`,
    [username, await hashPassword(FIXTURE_PASSWORD), role, displayName]
  );
  return result.insertId;
}

async function seed() {
  const driver = await query(
    `INSERT INTO services (slug, name, category, tagline, description, rate_amount, rate_unit,
       duration_minutes, payment_timing, image_url, includes, form_fields, driver_booking_settings, sort_order)
     VALUES ('driver-assist', 'Driver Assist', 'Drivers', 'tag', 'desc', 349, 'hour',
       120, 'Pay at booking', '/images/service-driver.jpg', '["Checked"]', '[]', ?, 1)`,
    [structuredSettings]
  );
  serviceId = driver.insertId;
  const paused = await query(
    `INSERT INTO services (slug, name, category, tagline, description, rate_amount, rate_unit,
       payment_timing, image_url, includes, sort_order, is_active)
     VALUES ('protection', 'Protection', 'Safety', 'tag', 'desc', 0, 'hour',
       'Pay at booking', '/images/service-bodyguard.jpg', '[]', 2, 0)`
  );
  protectionId = paused.insertId;
  adminId = await seedUser('ud-admin', 'admin', 'UD Admin');
  employeeA = await seedUser('ud-employee-a', 'employee', 'UD Employee A');
  employeeB = await seedUser('ud-employee-b', 'employee', 'UD Employee B');
  customerA = await seedUser('ud-customer-a', 'customer', 'UD Customer A');
  customerB = await seedUser('ud-customer-b', 'customer', 'UD Customer B');
  await query(
    'INSERT INTO employee_services (employee_id, service_id, is_online) VALUES (?, ?, 1)',
    [employeeA, serviceId]
  );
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

const QUOTE = { rateUnit: 'hour', rateAmount: 349, quantity: 2, priceAmount: 698, durationMinutes: 120 };

async function makeRequest({
  customer = customerA,
  status = 'new',
  paymentMethod = 'offline',
  paymentStatus = 'offline_due',
  employee = null,
  quote = QUOTE,
  snapshot = structuredSnapshot(),
  answers = [
    { key: 'service_date', label: 'Date', type: 'date', value: '2099-01-05' },
    { key: 'start_time', label: 'Start time', type: 'time', value: '10:00' }
  ],
  tripOtp = null
} = {}) {
  const result = await query(
    `INSERT INTO service_requests
       (service_id, customer_id, service_name, price_amount, duration_minutes, quote, answers,
        driver_booking_snapshot, payment_method, payment_status, assigned_employee_id, status, trip_otp_code)
     VALUES (?, ?, 'Driver Assist', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      serviceId, customer, quote?.priceAmount ?? 698, quote?.durationMinutes ?? 120,
      quote ? JSON.stringify(quote) : null, JSON.stringify(answers),
      snapshot ? JSON.stringify(snapshot) : null,
      paymentMethod, paymentStatus, employee, status, tripOtp
    ]
  );
  return result.insertId;
}

async function makeAssignment(requestId, employeeId, status = 'accepted') {
  const result = await query(
    `INSERT INTO request_assignments (request_id, employee_id, assigned_by, status)
     VALUES (?, ?, ?, ?)`,
    [requestId, employeeId, adminId, status]
  );
  return result.insertId;
}

let completedJobId, editableJobId;

describe('Batch 9 user depth', () => {
  before(async () => {
    await createSchema();
    await seed();
    app = createApp().listen(0, '127.0.0.1');
    await once(app, 'listening');
    origin = `http://127.0.0.1:${app.address().port}`;
    adminToken = await login('admin', 'ud-admin');
    employeeTokenA = await login('employee', 'ud-employee-a');
    customerTokenA = await login('customer', 'ud-customer-a');
    customerTokenB = await login('customer', 'ud-customer-b');
  });

  after(async () => {
    delete process.env.LIVE_PAYMENTS_ENABLED;
    delete process.env.RAZORPAY_LIVE_KEY_ID;
    delete process.env.RAZORPAY_LIVE_KEY_SECRET;
    delete process.env.RAZORPAY_LIVE_WEBHOOK_SECRET;
    delete process.env.RAZORPAY_TEST_KEY_ID;
    delete process.env.RAZORPAY_TEST_KEY_SECRET;
    delete process.env.RAZORPAY_WEBHOOK_SECRET;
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

  it('AUD-020: live keys are accepted only behind LIVE_PAYMENTS_ENABLED', () => {
    const saved = { ...process.env };
    try {
      process.env.RAZORPAY_TEST_KEY_ID = 'rzp_test_abc123';
      process.env.RAZORPAY_TEST_KEY_SECRET = 'test-secret';
      process.env.RAZORPAY_WEBHOOK_SECRET = 'hook-secret';
      process.env.RAZORPAY_TEST_MAX_AMOUNT_PAISE = '1000000';
      process.env.RAZORPAY_LIVE_KEY_ID = 'rzp_live_xyz789';
      process.env.RAZORPAY_LIVE_KEY_SECRET = 'live-secret';
      delete process.env.LIVE_PAYMENTS_ENABLED;
      const off = checkoutTerms.razorpayConfig();
      assert.equal(off.mode, 'test', 'flag off keeps sandbox keys');
      assert.equal(off.key, 'rzp_test_abc123');

      process.env.LIVE_PAYMENTS_ENABLED = 'true';
      const on = checkoutTerms.razorpayConfig();
      assert.equal(on.mode, 'live', 'flag on accepts live keys');
      assert.equal(on.key, 'rzp_live_xyz789');

      delete process.env.RAZORPAY_LIVE_KEY_ID;
      assert.equal(checkoutTerms.razorpayConfig(), null, 'flag on without live keys offers no online payment');
    } finally {
      for (const key of Object.keys(process.env)) {
        if (!(key in saved)) delete process.env[key];
      }
      Object.assign(process.env, saved);
    }
  });

  it('AUD-021: paused services list as bookable:false and booking rejects them', async () => {
    const listed = await raw('/services');
    assert.equal(listed.status, 200, JSON.stringify(listed.data));
    const driver = listed.data.services.find((s) => s.slug === 'driver-assist');
    const paused = listed.data.services.find((s) => s.slug === 'protection');
    assert.equal(driver.bookable, true);
    assert.equal(paused?.bookable, false, JSON.stringify(listed.data.services.map((s) => s.slug)));

    const check = await raw('/booking/check', {
      method: 'POST', body: { serviceId: protectionId }
    });
    assert.equal(check.status, 404, JSON.stringify(check.data));
  });

  it('AUD-006: owner cancels an offline booking in new', async () => {
    const id = await makeRequest({ status: 'new' });
    const cancelled = await raw(`/customer/requests/${id}/cancel`, {
      token: customerTokenA, method: 'POST', body: { reason: 'Plans changed' }
    });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.data));
    assert.equal(cancelled.data.request.status, 'cancelled');
    assert.equal(cancelled.data.request.paymentStatus, 'closed_unpaid');
    const [row] = await query('SELECT status FROM service_requests WHERE id = ?', [id]);
    assert.equal(row.status, 'cancelled');
  });

  it('AUD-006: cancelling a paid online booking makes the refund due', async () => {
    const id = await makeRequest({
      status: 'accepted', paymentMethod: 'online', paymentStatus: 'paid', employee: employeeA
    });
    await makeAssignment(id, employeeA, 'accepted');
    const cancelled = await raw(`/customer/requests/${id}/cancel`, {
      token: customerTokenA, method: 'POST', body: { reason: 'Trip no longer needed' }
    });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.data));
    assert.equal(cancelled.data.request.paymentStatus, 'refund_due');
    const [assignment] = await query(
      'SELECT status FROM request_assignments WHERE request_id = ?', [id]
    );
    assert.equal(assignment.status, 'cancelled', 'accepted assignment is cancelled');
  });

  it('AUD-006: cancel refuses in-progress trips and other customers', async () => {
    const inProgress = await makeRequest({ status: 'in_progress', employee: employeeA });
    const refused = await raw(`/customer/requests/${inProgress}/cancel`, {
      token: customerTokenA, method: 'POST', body: { reason: 'Changed mind' }
    });
    assert.equal(refused.status, 409, JSON.stringify(refused.data));
    assert.match(refused.data.error, /in progress/);

    const foreign = await raw(`/customer/requests/${inProgress}/cancel`, {
      token: customerTokenB, method: 'POST', body: { reason: 'Not mine' }
    });
    assert.equal(foreign.status, 404, JSON.stringify(foreign.data));
  });

  it('AUD-006: customer field-edit works pre-assignment and revalidates', async () => {
    editableJobId = await makeRequest({ status: 'new' });
    const edited = await raw(`/customer/requests/${editableJobId}/fields`, {
      token: customerTokenA, method: 'PATCH', body: { destination: 'New destination 9' }
    });
    assert.equal(edited.status, 200, JSON.stringify(edited.data));
    assert.equal(edited.data.request.driverBookingSnapshot.trip.destination, 'New destination 9');

    const invalid = await raw(`/customer/requests/${editableJobId}/fields`, {
      token: customerTokenA, method: 'PATCH', body: { quantity: 0 }
    });
    assert.equal(invalid.status, 400, JSON.stringify(invalid.data));

    completedJobId = await makeRequest({
      status: 'completed', employee: employeeA, paymentStatus: 'paid'
    });
    await makeAssignment(completedJobId, employeeA, 'accepted');
    const late = await raw(`/customer/requests/${completedJobId}/fields`, {
      token: customerTokenA, method: 'PATCH', body: { destination: 'Too late' }
    });
    assert.equal(late.status, 409, JSON.stringify(late.data));
  });

  it('AUD-024: rebook snapshot is owner-only answers without payment', async () => {
    const mine = await raw(`/customer/requests/${completedJobId}/rebook-snapshot`, {
      token: customerTokenA
    });
    assert.equal(mine.status, 200, JSON.stringify(mine.data));
    assert.equal(mine.data.snapshot.answers.service_date, '2099-01-05');
    assert.equal(mine.data.snapshot.quantity, 2);
    assert.equal(mine.data.snapshot.driverBooking.vehicle.carTypeId, 'sedan');
    assert.equal('paymentStatus' in mine.data.snapshot, false);
    assert.equal('status' in mine.data.snapshot, false);

    const foreign = await raw(`/customer/requests/${completedJobId}/rebook-snapshot`, {
      token: customerTokenB
    });
    assert.equal(foreign.status, 404, JSON.stringify(foreign.data));
  });

  it('AUD-025/051: timeline and trip OTP ride the customer payload', async () => {
    const id = await makeRequest({
      status: 'accepted', employee: employeeA, tripOtp: '482916'
    });
    await makeAssignment(id, employeeA, 'accepted');
    const list = await raw('/customer/requests', { token: customerTokenA });
    assert.equal(list.status, 200, JSON.stringify(list.data));
    const found = list.data.requests.find((r) => r.id === id);
    assert.ok(found, 'booking listed');
    assert.equal(found.tripOtp, '482916', 'owner sees OTP while accepted');
    const keys = found.timeline.map((step) => step.key);
    assert.deepEqual(keys, ['received', 'assigned', 'driver_arrived', 'started', 'completed']);
    assert.ok(found.timeline[0].at, 'received stamp present');
    assert.equal(found.timeline[4].at, null, 'completed not reached yet');
  });

  it('AUD-025: assigned stamp waits for acceptance; serving stamps survive earlier declines', async () => {
    const listFor = async (id) => {
      const list = await raw('/customer/requests', { token: customerTokenA });
      assert.equal(list.status, 200, JSON.stringify(list.data));
      return list.data.requests.find((r) => r.id === id);
    };

    // A declined offer alone must not mark the assigned step reached,
    // even though its responded_at is set.
    const declinedId = await makeRequest({ status: 'new' });
    const declinedAssignment = await makeAssignment(declinedId, employeeA, 'declined');
    await query('UPDATE request_assignments SET responded_at = NOW() WHERE id = ?', [declinedAssignment]);
    const declinedView = await listFor(declinedId);
    const declinedSteps = Object.fromEntries(declinedView.timeline.map((step) => [step.key, step.at]));
    assert.equal(declinedSteps.assigned, null, 'declined offer does not mark driver assigned');

    // Decline first, then accept with an arrival stamp: the assigned
    // step carries the accepted offer, and the arrival stamp merges in.
    const servedId = await makeRequest({ status: 'in_progress', employee: employeeA });
    await makeAssignment(servedId, employeeB, 'declined');
    const acceptedAssignment = await makeAssignment(servedId, employeeA, 'accepted');
    await query(
      "UPDATE request_assignments SET arrived_at = '2099-01-01 10:00:00', started_at = '2099-01-01 10:05:00' WHERE id = ?",
      [acceptedAssignment]
    );
    const servedView = await listFor(servedId);
    const servedSteps = Object.fromEntries(servedView.timeline.map((step) => [step.key, step.at]));
    assert.ok(servedSteps.assigned, 'accepted offer marks the assigned step');
    assert.ok(servedSteps.driver_arrived, 'arrival stamp merges onto the timeline');
    assert.ok(servedSteps.started, 'started stamp merges onto the timeline');
  });

  it('AUD-044: rating once, update, and aggregate math', async () => {
    const rated = await raw(`/customer/requests/${completedJobId}/rating`, {
      token: customerTokenA, method: 'POST',
      body: { stars: 5, tags: ['punctual', 'polite'], note: 'Great trip' }
    });
    assert.equal(rated.status, 201, JSON.stringify(rated.data));
    assert.equal(rated.data.rating.stars, 5);
    assert.deepEqual(rated.data.rating.tags, ['punctual', 'polite']);

    const duplicate = await raw(`/customer/requests/${completedJobId}/rating`, {
      token: customerTokenA, method: 'POST', body: { stars: 1, tags: [], note: '' }
    });
    assert.equal(duplicate.status, 409, JSON.stringify(duplicate.data));

    const updated = await raw(`/customer/requests/${completedJobId}/rating`, {
      token: customerTokenA, method: 'PUT', body: { stars: 4, tags: ['polite'], note: 'Updated' }
    });
    assert.equal(updated.status, 200, JSON.stringify(updated.data));
    assert.equal(updated.data.rating.stars, 4);

    const secondJob = await makeRequest({
      customer: customerB, status: 'completed', employee: employeeA, paymentStatus: 'paid'
    });
    await makeAssignment(secondJob, employeeA, 'accepted');
    const second = await raw(`/customer/requests/${secondJob}/rating`, {
      token: customerTokenB, method: 'POST', body: { stars: 2, tags: [], note: '' }
    });
    assert.equal(second.status, 201, JSON.stringify(second.data));

    const summary = await raw('/employee/ratings-summary', { token: employeeTokenA });
    assert.equal(summary.status, 200, JSON.stringify(summary.data));
    assert.deepEqual(summary.data.summary, { count: 2, average: 3 });
  });

  it('AUD-044: unfinished bookings refuse ratings', async () => {
    const id = await makeRequest({ status: 'accepted', employee: employeeA });
    const refused = await raw(`/customer/requests/${id}/rating`, {
      token: customerTokenA, method: 'POST', body: { stars: 5, tags: [], note: '' }
    });
    assert.equal(refused.status, 409, JSON.stringify(refused.data));
  });

  it('AUD-045: favourites require a completed job and delete cleanly', async () => {
    const noHistory = await raw('/customer/favourites', {
      token: customerTokenA, method: 'POST', body: { employeeId: employeeB }
    });
    assert.equal(noHistory.status, 400, JSON.stringify(noHistory.data));

    const saved = await raw('/customer/favourites', {
      token: customerTokenA, method: 'POST', body: { employeeId: employeeA }
    });
    assert.equal(saved.status, 201, JSON.stringify(saved.data));

    const listedBefore = await raw('/customer/favourites', { token: customerTokenA });
    assert.ok(listedBefore.data.favourites.some((f) => Number(f.employeeId) === employeeA));

    const favouriteCheck = await raw('/booking/check', {
      token: customerTokenA, method: 'POST',
      body: {
        serviceId,
        answers: {},
        vehicle: { revision: 1, reviewedRateAmount: 349, carTypeId: 'sedan', transmissionId: 'manual' },
        driverBooking: {
          revision: 1,
          choices: {
            timing: 'pickup_now', tripType: 'one_way', rider: 'for_me',
            tripArea: 'in_city', driverPreference: 'favorite'
          },
          favoriteEmployeeId: employeeA,
          trip: { pickupAddress: '12 Palm Grove', destination: 'Airport Road 1' }
        }
      }
    });
    assert.equal(favouriteCheck.status, 400, JSON.stringify(favouriteCheck.data));
    assert.ok(favouriteCheck.data.details?.['driverBooking.favoriteEmployeeId']);

    const strangerCheck = await raw('/booking/check', {
      token: customerTokenA, method: 'POST',
      body: {
        serviceId,
        answers: {},
        vehicle: { revision: 1, reviewedRateAmount: 349, carTypeId: 'sedan', transmissionId: 'manual' },
        driverBooking: {
          revision: 1,
          choices: {
            timing: 'pickup_now', tripType: 'one_way', rider: 'for_me',
            tripArea: 'in_city', driverPreference: 'favorite'
          },
          favoriteEmployeeId: employeeB,
          trip: { pickupAddress: '12 Palm Grove', destination: 'Airport Road 1' }
        }
      }
    });
    assert.equal(strangerCheck.status, 400, JSON.stringify(strangerCheck.data));
    assert.ok(strangerCheck.data.details?.['driverBooking.favoriteEmployeeId']);

    const removed = await raw(`/customer/favourites/${employeeA}`, {
      token: customerTokenA, method: 'DELETE'
    });
    assert.equal(removed.status, 204, JSON.stringify(removed.data));
    const listedAfter = await raw('/customer/favourites', { token: customerTokenA });
    assert.equal(listedAfter.data.favourites.length, 0);
  });

  it('AUD-051: extend reprices offline trips and refuses paid ones', async () => {
    const id = await makeRequest({
      status: 'accepted', employee: employeeA, paymentMethod: 'offline', paymentStatus: 'offline_due'
    });
    await makeAssignment(id, employeeA, 'accepted');
    const extended = await raw(`/customer/requests/${id}/extend`, {
      token: customerTokenA, method: 'POST', body: { extraHours: 2 }
    });
    assert.equal(extended.status, 200, JSON.stringify(extended.data));
    assert.equal(extended.data.request.priceAmount, 698 + 349 * 2);
    assert.equal(extended.data.request.durationMinutes, 240);
    assert.equal(extended.data.request.driverBookingSnapshot.pricing.extendedHours, 2);

    const paidId = await makeRequest({
      status: 'accepted', employee: employeeA, paymentMethod: 'online', paymentStatus: 'paid'
    });
    await makeAssignment(paidId, employeeA, 'accepted');
    const refused = await raw(`/customer/requests/${paidId}/extend`, {
      token: customerTokenA, method: 'POST', body: { extraHours: 1 }
    });
    assert.equal(refused.status, 409, JSON.stringify(refused.data));
    assert.match(refused.data.error, /coordinator/i);
  });
});

