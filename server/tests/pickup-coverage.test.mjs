// Typed pickup area and coverage review (spec 0017): exact matching,
// unmatched submissions waiting for staff, approval opening dispatch
// across areas, and decline closing the booking.
//
//   cd server && npm run test -- tests/pickup-coverage.test.mjs
//
// Builds its own disposable database from server/sql/schema.sql (same
// OMA_TEST_DB_* conventions as driver-preference.test.mjs) on the
// isolated test MySQL and never touches the development database.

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
  DRIVER_ASSIST_STRUCTURED_BOOKING: 'true',
  DRIVER_ASSIST_PICKUP_COVERAGE_REVIEW: 'true'
})) process.env[key] = value;
delete process.env.DRIVER_ASSIST_CHECKOUT;
delete process.env.LIVE_PAYMENTS_ENABLED;

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.join(here, '..');
const load = (file) => import(pathToFileURL(path.join(serverRoot, 'src', file)));

const [{ createApp }, { pool, query }, { hashPassword }, { config }] = await Promise.all([
  load('app.js'), load('db.js'), load('auth.js'), load('config.js')
]);

let app, origin, databaseCreated;
let adminToken, customerToken, employeeToken;
let adminId, customerId, employeeId, serviceId, areaId, otherAreaId;
const FIXTURE_PASSWORD = 'fixture-pass-1';

const catalogChoices = (entries) => entries.map(([id, label]) => ({ id, label, visible: true }));
const structuredSettings = JSON.stringify({
  timing: { defaultId: 'pickup_now', choices: catalogChoices([['pickup_now', 'Pickup now'], ['schedule', 'Schedule']]) },
  tripType: { defaultId: 'one_way', choices: catalogChoices([['one_way', 'One way'], ['round_trip', 'Round trip']]) },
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
  mapPickup: { enabled: false, pinRequired: false }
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

async function seedUser(username, role, displayName, area = null) {
  const result = await query(
    `INSERT INTO users (username, password_hash, role, display_name, phone, area_id)
     VALUES (?, ?, ?, ?, '+91 90000 00000', ?)`,
    [username, await hashPassword(FIXTURE_PASSWORD), role, displayName, area]
  );
  return result.insertId;
}

async function seed() {
  const area = await query(`INSERT INTO areas (name) VALUES ('DP Area')`);
  areaId = area.insertId;
  const other = await query(`INSERT INTO areas (name) VALUES ('Other Area')`);
  otherAreaId = other.insertId;
  const driver = await query(
    `INSERT INTO services (slug, name, category, tagline, description, rate_amount, rate_unit,
       duration_minutes, payment_timing, image_url, includes, form_fields, driver_booking_settings, sort_order)
     VALUES ('driver-assist', 'Driver Assist', 'Drivers', 'tag', 'desc', 349, 'hour',
       120, 'Pay at booking', '/images/service-driver.jpg', '["Checked"]', '[]', ?, 1)`,
    [structuredSettings]
  );
  serviceId = driver.insertId;
  adminId = await seedUser('pc-admin', 'admin', 'PC Admin');
  customerId = await seedUser('pc-customer', 'customer', 'PC Customer');
  employeeId = await seedUser('pc-employee', 'employee', 'PC Employee', otherAreaId);
  await query(
    'INSERT INTO employee_services (employee_id, service_id, is_online) VALUES (?, ?, 1)',
    [employeeId, serviceId]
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

async function requestRow(id) {
  const [row] = await query('SELECT * FROM service_requests WHERE id = ?', [id]);
  return row;
}

function typedPayload(pickupAreaText, { favorite = false } = {}) {
  return {
    serviceId,
    quantity: 2,
    answers: {},
    pickupAreaText,
    vehicle: { revision: 1, reviewedRateAmount: 349, carTypeId: 'sedan', transmissionId: 'manual' },
    driverBooking: {
      revision: 1,
      choices: {
        timing: 'pickup_now', tripType: 'one_way', rider: 'for_me',
        tripArea: 'in_city', driverPreference: favorite ? 'favorite' : 'on_demand'
      },
      ...(favorite ? { favoriteEmployeeIds: [employeeId] } : {}),
      trip: { pickupAddress: '12 Palm Grove', destination: 'Airport Road 1' }
    }
  };
}

async function checkTyped(pickupAreaText) {
  return raw('/booking/check', { token: customerToken, method: 'POST', body: typedPayload(pickupAreaText) });
}

async function submitTyped(pickupAreaText, options = {}) {
  const payload = typedPayload(pickupAreaText, options);
  const checked = await checkTyped(pickupAreaText);
  const body = {
    ...payload,
    quote: checked.data.quote,
    ratePerKmPaise: checked.data.ratePerKmPaise,
    ...(checked.data.pickupArea && {
      reviewedPickupArea: { status: checked.data.pickupArea.status, areaId: checked.data.pickupArea.areaId }
    })
  };
  return raw('/customer/requests', { token: customerToken, method: 'POST', body });
}

async function openJobIds() {
  const opened = await raw('/employee/open-requests', { token: employeeToken });
  assert.equal(opened.status, 200, JSON.stringify(opened.data));
  return opened.data.requests.map((request) => request.id);
}

describe('Typed pickup coverage (spec 0017)', () => {
  before(async () => {
    await createSchema();
    await seed();
    app = createApp().listen(0, '127.0.0.1');
    await once(app, 'listening');
    origin = `http://127.0.0.1:${app.address().port}`;
    adminToken = await login('admin', 'pc-admin');
    customerToken = await login('customer', 'pc-customer');
    employeeToken = await login('employee', 'pc-employee');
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

  it('AC-2: check resolves an exact match regardless of case and extra spaces, and unmatched text as pending', async () => {
    const matched = await checkTyped('  dp   AREA ');
    assert.equal(matched.status, 200, JSON.stringify(matched.data));
    assert.deepEqual(matched.data.pickupArea, { status: 'matched', areaId, label: 'DP Area' });

    const pending = await checkTyped('Some New Locality');
    assert.equal(pending.status, 200, JSON.stringify(pending.data));
    assert.deepEqual(pending.data.pickupArea, { status: 'pending', areaId: null, label: 'Some New Locality' });

    const invalid = await checkTyped('x');
    assert.equal(invalid.status, 400, JSON.stringify(invalid.data));
    assert.ok(invalid.data.details?.pickupAreaText, JSON.stringify(invalid.data));

    const control = await checkTyped('Bad\tArea');
    assert.equal(control.status, 400, JSON.stringify(control.data));
    assert.ok(control.data.details?.pickupAreaText, JSON.stringify(control.data));
  });

  it('AC-3: unmatched submission needs the reviewed result, then waits hidden from drivers', async () => {
    const checked = await checkTyped('Some New Locality');
    assert.equal(checked.status, 200, JSON.stringify(checked.data));
    const payload = {
      ...typedPayload('Some New Locality'),
      quote: checked.data.quote,
      ratePerKmPaise: checked.data.ratePerKmPaise
    };
    const unreviewed = await raw('/customer/requests', { token: customerToken, method: 'POST', body: payload });
    assert.equal(unreviewed.status, 400, JSON.stringify(unreviewed.data));
    assert.ok(unreviewed.data.details?.pickupAreaText, JSON.stringify(unreviewed.data));

    const booked = await submitTyped('Some New Locality', { favorite: true });
    assert.equal(booked.status, 201, JSON.stringify(booked.data));
    const row = await requestRow(booked.data.request.id);
    assert.equal(row.pickup_coverage_state, 'pending');
    assert.equal(row.pickup_area_text, 'Some New Locality');
    assert.equal(row.area_id, null);
    assert.equal(row.favorite_dispatch_state, null);
    const snapshot = typeof row.driver_booking_snapshot === 'string'
      ? JSON.parse(row.driver_booking_snapshot)
      : row.driver_booking_snapshot;
    assert.equal(snapshot.choices.driverPreference.id, 'on_demand');
    assert.equal(snapshot.favoriteEmployeeIds, undefined);

    assert.ok(!(await openJobIds()).includes(row.id), 'pending booking must stay out of Open jobs');

    const claim = await raw(`/employee/open-requests/${row.id}/claim`, { token: employeeToken, method: 'POST', body: {} });
    assert.ok([403, 404, 409].includes(claim.status), `claim status ${claim.status}: ${JSON.stringify(claim.data)}`);

    // Keep the booking id for the approval test through the shared row.
    bookingState.pendingId = row.id;
  });

  const bookingState = {};

  it('AC-4: approval opens the booking to an eligible driver from another home area', async () => {
    const decided = await raw(`/admin/requests/${bookingState.pendingId}/pickup-coverage`, {
      token: adminToken, method: 'POST', body: { decision: 'approve' }
    });
    assert.equal(decided.status, 200, JSON.stringify(decided.data));
    const row = await requestRow(bookingState.pendingId);
    assert.equal(row.pickup_coverage_state, 'approved');
    assert.ok((await openJobIds()).includes(row.id), 'approved exception must reach Open jobs across areas');

    const repeat = await raw(`/admin/requests/${bookingState.pendingId}/pickup-coverage`, {
      token: adminToken, method: 'POST', body: { decision: 'approve' }
    });
    assert.equal(repeat.status, 200, JSON.stringify(repeat.data));
    assert.equal((await requestRow(bookingState.pendingId)).pickup_coverage_state, 'approved');

    const opposite = await raw(`/admin/requests/${bookingState.pendingId}/pickup-coverage`, {
      token: adminToken, method: 'POST', body: { decision: 'decline' }
    });
    assert.equal(opposite.status, 409, JSON.stringify(opposite.data));
  });

  it('AC-5: decline closes the booking, repeats as a no-op, and refuses the opposite decision', async () => {
    const booked = await submitTyped('Another New Street');
    assert.equal(booked.status, 201, JSON.stringify(booked.data));
    const id = booked.data.request.id;

    const declined = await raw(`/admin/requests/${id}/pickup-coverage`, {
      token: adminToken, method: 'POST', body: { decision: 'decline' }
    });
    assert.equal(declined.status, 200, JSON.stringify(declined.data));
    const row = await requestRow(id);
    assert.equal(row.pickup_coverage_state, 'declined');
    assert.equal(row.status, 'cancelled');
    assert.ok(!(await openJobIds()).includes(id));

    const mine = await raw('/customer/requests', { token: customerToken });
    assert.equal(mine.status, 200, JSON.stringify(mine.data));
    const found = mine.data.requests.find((request) => request.id === id);
    assert.equal(found?.pickupCoverageState, 'declined');
    assert.equal(found?.pickupAreaText, 'Another New Street');

    const repeat = await raw(`/admin/requests/${id}/pickup-coverage`, {
      token: adminToken, method: 'POST', body: { decision: 'decline' }
    });
    assert.equal(repeat.status, 200, JSON.stringify(repeat.data));

    const opposite = await raw(`/admin/requests/${id}/pickup-coverage`, {
      token: adminToken, method: 'POST', body: { decision: 'approve' }
    });
    assert.equal(opposite.status, 409, JSON.stringify(opposite.data));
  });

  it('AC-2/AC-3: a matched submission keeps ordinary routing with no coverage state', async () => {
    const booked = await submitTyped('DP Area');
    assert.equal(booked.status, 201, JSON.stringify(booked.data));
    const row = await requestRow(booked.data.request.id);
    assert.equal(row.pickup_coverage_state, null);
    assert.equal(row.pickup_area_text, null);
    assert.equal(Number(row.area_id), areaId);
  });

  it('AC-5: declining a pending paid booking puts the payment in refund due', async () => {
    const booked = await submitTyped('Paid New Area');
    assert.equal(booked.status, 201, JSON.stringify(booked.data));
    const id = booked.data.request.id;
    await query(
      `UPDATE service_requests SET payment_method = 'online', payment_status = 'paid' WHERE id = ?`,
      [id]
    );

    const declined = await raw(`/admin/requests/${id}/pickup-coverage`, {
      token: adminToken, method: 'POST', body: { decision: 'decline' }
    });
    assert.equal(declined.status, 200, JSON.stringify(declined.data));
    const row = await requestRow(id);
    assert.equal(row.pickup_coverage_state, 'declined');
    assert.equal(row.status, 'cancelled');
    assert.equal(row.payment_status, 'refund_due');
  });

  it('AC-3: with the review switch off, unmatched text is unavailable but a match still checks', async () => {
    const previous = config.pickupCoverageReviewEnabled;
    config.pickupCoverageReviewEnabled = false;
    try {
      const pending = await checkTyped('Some New Locality');
      assert.equal(pending.status, 503, JSON.stringify(pending.data));
      assert.equal(pending.data.code, 'pickup_coverage_review_unavailable');

      const matched = await checkTyped('DP Area');
      assert.equal(matched.status, 200, JSON.stringify(matched.data));
      assert.equal(matched.data.pickupArea.status, 'matched');
    } finally {
      config.pickupCoverageReviewEnabled = previous;
    }
  });
});
