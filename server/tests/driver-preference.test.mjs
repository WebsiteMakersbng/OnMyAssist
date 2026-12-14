// Driver preference (spec 0016): saving multiple favourite drivers,
// booking with a favourite selection, the shared priority window,
// release to Open jobs, direct acceptance, and the races between
// competing accepts, expiry, and cancellation.
//
//   cd server && npm run test -- tests/driver-preference.test.mjs
//
// Builds its own disposable database from server/sql/schema.sql (same
// OMA_TEST_DB_* conventions as user-depth.test.mjs) on the isolated
// test MySQL and never touches the development database.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { once } from 'node:events';
import { after, before, describe, it } from 'node:test';
import mysql from 'mysql2/promise';
import { favoriteIdsOf, syncDriverDraft, tripPayload } from '../../client/src/components/booking/driverDraft.js';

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

const [{ createApp }, { pool, query }, { hashPassword }, { reconcilePayment }, { favoriteWindowMinutes }] = await Promise.all([
  load('app.js'), load('db.js'), load('auth.js'), load('driver-payment-state.js'), load('driver-booking.js')
]);

let app, origin, databaseCreated;
let adminToken, customerTokenA, customerTokenB;
let ratedTripB;
let tokenA, tokenB, tokenC, tokenD;
let adminId, customerA, customerB, employeeA, employeeB, employeeC, employeeD, serviceId, areaId;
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
  const area = await query(`INSERT INTO areas (name) VALUES ('DP Area')`);
  areaId = area.insertId;
  const driver = await query(
    `INSERT INTO services (slug, name, category, tagline, description, rate_amount, rate_unit,
       duration_minutes, payment_timing, image_url, includes, form_fields, driver_booking_settings, sort_order)
     VALUES ('driver-assist', 'Driver Assist', 'Drivers', 'tag', 'desc', 349, 'hour',
       120, 'Pay at booking', '/images/service-driver.jpg', '["Checked"]', '[]', ?, 1)`,
    [structuredSettings]
  );
  serviceId = driver.insertId;
  adminId = await seedUser('dp-admin', 'admin', 'DP Admin');
  customerA = await seedUser('dp-customer-a', 'customer', 'DP Customer A');
  customerB = await seedUser('dp-customer-b', 'customer', 'DP Customer B');
  employeeA = await seedUser('dp-employee-a', 'employee', 'DP Employee A');
  employeeB = await seedUser('dp-employee-b', 'employee', 'DP Employee B');
  employeeC = await seedUser('dp-employee-c', 'employee', 'DP Employee C');
  employeeD = await seedUser('dp-employee-d', 'employee', 'DP Employee D');
  for (const employee of [employeeA, employeeB, employeeC]) {
    await query(
      'INSERT INTO employee_services (employee_id, service_id, is_online) VALUES (?, ?, 1)',
      [employee, serviceId]
    );
  }
  await query(
    'INSERT INTO employee_services (employee_id, service_id, is_online) VALUES (?, ?, 0)',
    [employeeD, serviceId]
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

const dbNowMs = async () => {
  const [{ now }] = await query('SELECT UTC_TIMESTAMP(6) AS now');
  return Date.parse(String(now).replace(' ', 'T') + 'Z');
};
const dbMs = (value) => (value == null ? null
  : Date.parse(String(value).includes('T') ? value : `${String(value).replace(' ', 'T')}Z`));

async function requestRow(id) {
  const [row] = await query('SELECT * FROM service_requests WHERE id = ?', [id]);
  return row;
}

async function assignmentsOf(id) {
  return query(
    'SELECT * FROM request_assignments WHERE request_id = ? ORDER BY id ASC', [id]
  );
}

function favoriteSnapshot(ids, { scheduleAt = null, singular = false } = {}) {
  return {
    revision: 1,
    choices: {
      timing: { id: scheduleAt ? 'schedule' : 'pickup_now', label: scheduleAt ? 'Schedule' : 'Pickup now' },
      tripType: { id: 'one_way', label: 'One way' },
      rider: { id: 'for_me', label: 'For me' },
      tripArea: { id: 'in_city', label: 'In City' },
      driverPreference: { id: 'favorite', label: 'Select your favorite driver' }
    },
    vehicle: {
      carType: { id: 'sedan', label: 'Sedan' },
      transmission: { id: 'manual', label: 'Manual' }
    },
    ...(singular
      ? { favoriteEmployeeId: ids[0] }
      : { favoriteEmployeeIds: ids }),
    trip: {
      pickupAddress: '12 Palm Grove, Banjara Hills',
      destination: 'Airport Road 1',
      riderContact: { name: 'DP Customer A', phone: '+919000000000' },
      ...(scheduleAt && { scheduleAt })
    },
    pricing: { ratePerKmPaise: 1200, status: 'dispatch_confirmation_pending' }
  };
}

async function insertFavoriteRequest({
  ids = [employeeA, employeeB],
  state = 'waiting',
  paymentMethod = 'offline',
  paymentStatus = 'offline_due',
  scheduleAt = null,
  singular = false,
  providerOrderId = null
} = {}) {
  const result = await query(
    `INSERT INTO service_requests
       (service_id, customer_id, service_name, price_amount, duration_minutes, quote, answers,
        driver_booking_snapshot, area_id, payment_method, payment_status, provider_order_id,
        payment_deadline, favorite_dispatch_state, status)
     VALUES (?, ?, 'Driver Assist', 698, 120, ?, ?, ?, ?, ?, ?, ?,
        IF(? = 'online_pending', UTC_TIMESTAMP(6) + INTERVAL 30 MINUTE, NULL), ?, 'new')`,
    [
      serviceId, customerA,
      JSON.stringify({ rateUnit: 'hour', rateAmount: 349, quantity: 2, priceAmount: 698, durationMinutes: 120 }),
      JSON.stringify([{ key: 'contact_phone', label: 'Contact phone', type: 'phone', value: '+919000000000' }]),
      JSON.stringify(favoriteSnapshot(ids, { scheduleAt, singular })),
      areaId, paymentMethod, paymentStatus, providerOrderId, paymentStatus, state
    ]
  );
  return result.insertId;
}

async function insertCompleted(employee, customer = customerA) {
  const result = await query(
    `INSERT INTO service_requests
       (service_id, customer_id, service_name, price_amount, duration_minutes, answers,
        assigned_employee_id, status)
     VALUES (?, ?, 'Driver Assist', 698, 120, '[]', ?, 'completed')`,
    [serviceId, customer, employee]
  );
  return result.insertId;
}

function bookingPayload(ids, { singular = false, both = false } = {}) {
  return {
    serviceId,
    areaId,
    quantity: 2,
    answers: {},
    vehicle: { revision: 1, reviewedRateAmount: 349, carTypeId: 'sedan', transmissionId: 'manual' },
    driverBooking: {
      revision: 1,
      choices: {
        timing: 'pickup_now', tripType: 'one_way', rider: 'for_me',
        tripArea: 'in_city', driverPreference: 'favorite'
      },
      ...(singular
        ? { favoriteEmployeeId: ids[0] }
        : { favoriteEmployeeIds: ids }),
      ...(both ? { favoriteEmployeeId: ids[0] } : {}),
      trip: { pickupAddress: '12 Palm Grove', destination: 'Airport Road 1' }
    }
  };
}

async function bookFavorite(ids, options = {}) {
  const payload = bookingPayload(ids, options);
  const checked = await raw('/booking/check', { token: customerTokenA, method: 'POST', body: payload });
  assert.equal(checked.status, 200, JSON.stringify(checked.data));
  const booked = await raw('/customer/requests', {
    token: customerTokenA, method: 'POST', body: { ...payload, ...checked.data }
  });
  assert.equal(booked.status, 201, JSON.stringify(booked.data));
  return booked.data.request;
}

const offerOf = async (requestId, employeeId) =>
  (await assignmentsOf(requestId)).find((row) => Number(row.employee_id) === employeeId);

describe('Driver preference (spec 0016)', () => {
  before(async () => {
    await createSchema();
    await seed();
    app = createApp().listen(0, '127.0.0.1');
    await once(app, 'listening');
    origin = `http://127.0.0.1:${app.address().port}`;
    adminToken = await login('admin', 'dp-admin');
    customerTokenA = await login('customer', 'dp-customer-a');
    customerTokenB = await login('customer', 'dp-customer-b');
    tokenA = await login('employee', 'dp-employee-a');
    tokenB = await login('employee', 'dp-employee-b');
    tokenC = await login('employee', 'dp-employee-c');
    tokenD = await login('employee', 'dp-employee-d');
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

  it('AC-1: several drivers save and remove; other customers and unfinished trips refuse', async () => {
    const tripA = await insertCompleted(employeeA);
    ratedTripB = await insertCompleted(employeeB);
    await query(
      `INSERT INTO service_requests
         (service_id, customer_id, service_name, price_amount, duration_minutes, answers,
          assigned_employee_id, status)
       VALUES (?, ?, 'Driver Assist', 698, 120, '[]', ?, 'new')`,
      [serviceId, customerA, employeeC]
    );

    for (const employeeId of [employeeA, employeeB]) {
      const saved = await raw('/customer/favourites', {
        token: customerTokenA, method: 'POST', body: { employeeId }
      });
      assert.equal(saved.status, 201, JSON.stringify(saved.data));
    }
    const listed = await raw('/customer/favourites', { token: customerTokenA });
    assert.deepEqual(
      listed.data.favourites.map((entry) => Number(entry.employeeId)).sort((a, b) => a - b),
      [employeeA, employeeB].sort((a, b) => a - b)
    );

    const stranger = await raw('/customer/favourites', {
      token: customerTokenB, method: 'POST', body: { employeeId: employeeA }
    });
    assert.equal(stranger.status, 400, JSON.stringify(stranger.data));

    const unfinished = await raw('/customer/favourites', {
      token: customerTokenA, method: 'POST', body: { employeeId: employeeC }
    });
    assert.equal(unfinished.status, 400, JSON.stringify(unfinished.data));

    const removed = await raw(`/customer/favourites/${employeeB}`, {
      token: customerTokenA, method: 'DELETE'
    });
    assert.equal(removed.status, 204);
    const afterRemove = await raw('/customer/favourites', { token: customerTokenA });
    assert.deepEqual(afterRemove.data.favourites.map((entry) => Number(entry.employeeId)), [employeeA]);
    // Restore B for the journey tests below.
    const restored = await raw('/customer/favourites', {
      token: customerTokenA, method: 'POST', body: { employeeId: employeeB }
    });
    assert.equal(restored.status, 201, JSON.stringify(restored.data));

    const listRated = (token = customerTokenA) => raw('/customer/booking-favourites', { token });
    const rate = (trip, stars, method = 'POST') => raw(`/customer/requests/${trip}/rating`, {
      token: customerTokenA, method, body: { stars }
    });
    assert.deepEqual((await listRated()).data.favourites, []);
    assert.equal((await rate(tripA, 5)).status, 201);
    assert.equal((await rate(ratedTripB, 4)).status, 201);
    assert.deepEqual((await listRated()).data.favourites.map(({ employeeId }) => employeeId), [employeeA]);
    assert.deepEqual((await listRated(customerTokenB)).data.favourites, []);
    assert.equal((await rate(tripA, 4, 'PUT')).status, 200);
    const lostEligibility = await raw('/booking/check', {
      token: customerTokenA, method: 'POST', body: bookingPayload([employeeA])
    });
    assert.equal(lostEligibility.status, 400);
    assert.ok(lostEligibility.data.details['driverBooking.favoriteEmployeeIds']);
    assert.equal((await rate(tripA, 5, 'PUT')).status, 200);
    assert.equal((await rate(ratedTripB, 5, 'PUT')).status, 200);
    const repeatTrip = await insertCompleted(employeeA);
    assert.equal((await rate(repeatTrip, 5)).status, 201);
    assert.deepEqual((await listRated()).data.favourites.map(({ employeeId }) => employeeId).sort(), [employeeA, employeeB].sort());
    const ratedEntry = (await listRated()).data.favourites.find(({ employeeId }) => Number(employeeId) === Number(employeeA));
    assert.equal(typeof ratedEntry.averageRating, 'number');
    assert.ok(ratedEntry.ratingCount >= 2);
    assert.ok(ratedEntry.tripsCompleted >= 2);
  });

  it('Picker-2: rating edits move a driver in and out of picker eligibility, another five keeps them in, and another service does not count', async () => {
    const listIds = async () => (await raw('/customer/booking-favourites', {
      token: customerTokenA
    })).data.favourites.map(({ employeeId }) => Number(employeeId));
    const rate = (trip, stars, method = 'POST') => raw(`/customer/requests/${trip}/rating`, {
      token: customerTokenA, method, body: { stars }
    });
    const checkC = () => raw('/booking/check', {
      token: customerTokenA, method: 'POST', body: bookingPayload([employeeC])
    });

    const firstTrip = await insertCompleted(employeeC);
    const secondTrip = await insertCompleted(employeeC);
    assert.equal((await rate(firstTrip, 5)).status, 201);
    assert.equal((await rate(secondTrip, 5)).status, 201);
    assert.ok((await listIds()).includes(employeeC));
    assert.equal((await checkC()).status, 200);

    // One edit below five: the other five star rating still qualifies C.
    assert.equal((await rate(firstTrip, 4, 'PUT')).status, 200);
    assert.ok((await listIds()).includes(employeeC));

    assert.equal((await rate(secondTrip, 4, 'PUT')).status, 200);
    assert.ok(!(await listIds()).includes(employeeC));
    const refused = await checkC();
    assert.equal(refused.status, 400, JSON.stringify(refused.data));
    assert.ok(refused.data.details['driverBooking.favoriteEmployeeIds']);

    // A five star rating from another service does not qualify C here.
    const other = await query(
      `INSERT INTO services (slug, name, category, tagline, description, rate_amount, rate_unit,
         duration_minutes, payment_timing, image_url, includes, form_fields, driver_booking_settings, sort_order)
       VALUES ('home-help', 'Home Help', 'Help', 'tag', 'desc', 349, 'hour',
         120, 'Pay at booking', '/images/service-driver.jpg', '["Checked"]', '[]', ?, 2)`,
      [structuredSettings]
    );
    const otherTrip = await query(
      `INSERT INTO service_requests
         (service_id, customer_id, service_name, price_amount, duration_minutes, answers,
          assigned_employee_id, status)
       VALUES (?, ?, 'Home Help', 698, 120, '[]', ?, 'completed')`,
      [other.insertId, customerA, employeeC]
    );
    assert.equal((await rate(otherTrip.insertId, 5)).status, 201);
    assert.ok(!(await listIds()).includes(employeeC));

    // Editing back to five restores eligibility; deactivating removes it again.
    assert.equal((await rate(secondTrip, 5, 'PUT')).status, 200);
    assert.ok((await listIds()).includes(employeeC));
    await query('UPDATE users SET is_active = 0 WHERE id = ?', [employeeC]);
    assert.ok(!(await listIds()).includes(employeeC));
    await query('UPDATE users SET is_active = 1 WHERE id = ?', [employeeC]);
    assert.ok((await listIds()).includes(employeeC));

    // Restore C to ineligible so the AC-2 stale pick below stays stale,
    // and remove the trips this test added so later tests still see C
    // with no completed Driver Assist trip.
    assert.equal((await rate(secondTrip, 4, 'PUT')).status, 200);
    assert.ok(!(await listIds()).includes(employeeC));
    await query('DELETE FROM ratings WHERE request_id IN (?, ?, ?)', [firstTrip, secondTrip, otherTrip.insertId]);
    await query('DELETE FROM service_requests WHERE id IN (?, ?, ?)', [firstTrip, secondTrip, otherTrip.insertId]);
    assert.ok(!(await listIds()).includes(employeeC));
  });

  it('AC-2: booking check accepts a list and the singular form, refuses both, stale, and guest picks', async () => {
    const list = await raw('/booking/check', {
      token: customerTokenA, method: 'POST', body: bookingPayload([employeeA, employeeB])
    });
    assert.equal(list.status, 200, JSON.stringify(list.data));

    const singular = await raw('/booking/check', {
      token: customerTokenA, method: 'POST', body: bookingPayload([employeeA], { singular: true })
    });
    assert.equal(singular.status, 200, JSON.stringify(singular.data));

    const both = await raw('/booking/check', {
      token: customerTokenA, method: 'POST', body: bookingPayload([employeeA, employeeB], { both: true })
    });
    assert.equal(both.status, 400, JSON.stringify(both.data));
    assert.ok(both.data.details?.['driverBooking.favoriteEmployeeIds']);

    const stale = await raw('/booking/check', {
      token: customerTokenA, method: 'POST', body: bookingPayload([employeeA, employeeC])
    });
    assert.equal(stale.status, 400, JSON.stringify(stale.data));
    assert.ok(stale.data.details?.['driverBooking.favoriteEmployeeIds']);

    const guest = await raw('/booking/check', {
      method: 'POST', body: bookingPayload([employeeA])
    });
    assert.equal(guest.status, 400, JSON.stringify(guest.data));
    assert.ok(guest.data.details?.['driverBooking.favoriteEmployeeIds']);

    const empty = await raw('/booking/check', {
      token: customerTokenA, method: 'POST', body: bookingPayload([])
    });
    assert.equal(empty.status, 400, JSON.stringify(empty.data));
    assert.ok(empty.data.details?.['driverBooking.favoriteEmployeeIds']);
  });

  it('client draft: an older singular favourite restores as a list and payloads write the list', () => {
    assert.deepEqual(favoriteIdsOf({ favoriteEmployeeId: 7 }), [7]);
    assert.deepEqual(favoriteIdsOf({ favoriteEmployeeIds: [3, 3, 0, 'x', 5] }), [3, 5]);
    assert.deepEqual(favoriteIdsOf({ favoriteEmployeeIds: [9], favoriteEmployeeId: 7 }), [9]);

    const settings = {
      timing: { defaultId: 'pickup_now', choices: [{ id: 'pickup_now' }, { id: 'schedule' }] },
      tripType: { defaultId: 'one_way', choices: [{ id: 'one_way' }, { id: 'round_trip' }] },
      rider: { defaultId: 'for_me', choices: [{ id: 'for_me' }, { id: 'add_contact' }] },
      tripArea: { defaultId: 'in_city', choices: [{ id: 'in_city' }] },
      driverPreference: {
        defaultId: 'on_demand',
        choices: [{ id: 'on_demand' }, { id: 'favorite' }]
      },
      mapPickup: { enabled: false, pinRequired: false }
    };
    const synced = syncDriverDraft({
      choices: { driverPreference: 'favorite' },
      trip: {},
      favoriteEmployeeId: 42,
      settings
    }, {}, settings, null);
    assert.deepEqual(synced.favoriteEmployeeIds, [42]);
    assert.equal(synced.favoriteEmployeeId, undefined);

    const payload = tripPayload({
      settings: { ...settings, revision: 3 },
      choices: { driverPreference: 'favorite', timing: 'pickup_now' },
      trip: { pickupAddress: 'A', destination: 'B' },
      favoriteEmployeeId: 8
    });
    assert.deepEqual(payload.favoriteEmployeeIds, [8]);
    assert.equal(payload.favoriteEmployeeId, undefined);

    // AC-2: a multi-driver selection survives a settings refresh (the
    // draft round trip behind refresh and going back), while choosing
    // favorites with nothing picked waits for review.
    const refreshed = syncDriverDraft({
      settings,
      choices: { driverPreference: 'favorite' },
      trip: { pickupAddress: 'A' },
      favoriteEmployeeIds: [3, 5],
      pending: []
    }, {}, { ...settings, revision: 3 }, null);
    assert.deepEqual(refreshed.favoriteEmployeeIds.sort((a, b) => a - b), [3, 5]);
    assert.ok(!refreshed.pending.includes('driverPreference'));

    const unpicked = syncDriverDraft({
      settings,
      choices: { driverPreference: 'favorite' },
      trip: { pickupAddress: 'A' },
      pending: []
    }, {}, settings, null);
    assert.ok(unpicked.pending.includes('driverPreference'));
  });

  it('AC-3/AC-5: a favourite booking starts priority at once, hides from Open jobs, and one accept wins', async () => {
    const before = await dbNowMs();
    const request = await bookFavorite([employeeA, employeeB]);
    const after = await dbNowMs();
    const row = await requestRow(request.id);
    assert.equal(row.favorite_dispatch_state, 'priority');
    assert.equal(row.status, 'new');
    assert.equal(row.assigned_employee_id, null);
    const storedSnapshot = typeof row.driver_booking_snapshot === 'string'
      ? JSON.parse(row.driver_booking_snapshot)
      : row.driver_booking_snapshot;
    assert.deepEqual(
      storedSnapshot.favoriteEmployeeIds.sort((a, b) => a - b),
      [employeeA, employeeB].sort((a, b) => a - b)
    );

    const offers = await assignmentsOf(request.id);
    assert.equal(offers.length, 2);
    assert.ok(offers.every((offer) => offer.status === 'pending' && Number(offer.is_favorite_priority) === 1));
    const deadlineMs = dbMs(row.favorite_dispatch_expires_at);
    assert.ok(deadlineMs >= before + 4 * 60_000 && deadlineMs <= after + 6 * 60_000,
      `pickup now deadline ${new Date(deadlineMs).toISOString()}`);
    assert.ok(offers.every((offer) => dbMs(offer.expires_at) === deadlineMs));

    // Hidden from Open jobs and refused by every other path.
    const openForC = await raw('/employee/open-requests', { token: tokenC });
    assert.ok(!openForC.data.requests.some((entry) => entry.id === request.id));
    const claim = await raw(`/employee/open-requests/${request.id}/claim`, { token: tokenC, method: 'POST', body: {} });
    assert.equal(claim.status, 409, JSON.stringify(claim.data));
    const direct = await raw(`/employee/open-requests/${request.id}/accept`, { token: tokenC, method: 'POST', body: {} });
    assert.equal(direct.status, 409, JSON.stringify(direct.data));
    const manual = await raw(`/admin/requests/${request.id}/assign`, {
      token: adminToken, method: 'POST', body: { employeeId: employeeC }
    });
    assert.equal(manual.status, 409, JSON.stringify(manual.data));

    // Each favourite sees only their own offer; the snapshot hides the list.
    const offerA = await offerOf(request.id, employeeA);
    const offersForA = await raw('/employee/assignments', { token: tokenA });
    const pendingA = offersForA.data.pending.find((item) => Number(item.request.id) === request.id);
    assert.ok(pendingA, JSON.stringify(offersForA.data.pending.map((item) => item.request?.id)));
    assert.equal(pendingA.isFavoritePriority, true);
    assert.equal(dbMs(pendingA.expiresAt), deadlineMs);
    assert.ok(!JSON.stringify(pendingA.request.driverBookingSnapshot).includes('favoriteEmployee'));

    // Another driver cannot answer A's offer.
    const stranger = await raw(`/employee/assignments/${offerA.id}/accept`, { token: tokenB, method: 'POST', body: {} });
    assert.equal(stranger.status, 404, JSON.stringify(stranger.data));

    const accepted = await raw(`/employee/assignments/${offerA.id}/accept`, { token: tokenA, method: 'POST', body: {} });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
    assert.deepEqual(
      { status: accepted.data.status, requestStatus: accepted.data.requestStatus },
      { status: 'accepted', requestStatus: 'accepted' }
    );
    const won = await requestRow(request.id);
    assert.equal(won.status, 'accepted');
    assert.equal(Number(won.assigned_employee_id), employeeA);
    assert.equal(won.favorite_dispatch_state, 'finished');
    assert.ok(won.trip_otp_code, 'acceptance generates the trip code');

    const offerB = await offerOf(request.id, employeeB);
    assert.equal(offerB.status, 'cancelled');
    const lateB = await raw(`/employee/assignments/${offerB.id}/accept`, { token: tokenB, method: 'POST', body: {} });
    assert.equal(lateB.status, 409, JSON.stringify(lateB.data));

    // The winner lands on their schedule; a repeat accept is a no-op.
    const schedule = await raw('/employee/assignments', { token: tokenA });
    assert.ok(schedule.data.active.some((item) => Number(item.request.id) === request.id));
    const repeat = await raw(`/employee/assignments/${offerA.id}/accept`, { token: tokenA, method: 'POST', body: {} });
    assert.equal(repeat.status, 200, JSON.stringify(repeat.data));
    const again = await requestRow(request.id);
    assert.equal(again.trip_otp_code, won.trip_otp_code);
    assert.equal((await assignmentsOf(request.id)).filter((offer) => offer.status === 'accepted').length, 1);
  });

  it('AC-4: the final decline opens the trip; a declining favourite can still accept from Open jobs', async () => {
    const request = await bookFavorite([employeeA, employeeB]);
    const offerA = await offerOf(request.id, employeeA);
    const offerB = await offerOf(request.id, employeeB);

    const declineA = await raw(`/employee/assignments/${offerA.id}/decline`, {
      token: tokenA, method: 'POST', body: { note: 'Busy' }
    });
    assert.equal(declineA.status, 200, JSON.stringify(declineA.data));
    assert.equal((await requestRow(request.id)).favorite_dispatch_state, 'priority');

    const declineB = await raw(`/employee/assignments/${offerB.id}/decline`, {
      token: tokenB, method: 'POST', body: { note: 'Busy' }
    });
    assert.equal(declineB.status, 200, JSON.stringify(declineB.data));
    const opened = await requestRow(request.id);
    assert.equal(opened.favorite_dispatch_state, 'open');
    assert.ok(opened.favorite_dispatch_opened_at, 'release time recorded');

    // Ordinary claim still refuses in open; direct acceptance works for
    // a favourite who declined earlier in the window.
    const claim = await raw(`/employee/open-requests/${request.id}/claim`, { token: tokenC, method: 'POST', body: {} });
    assert.equal(claim.status, 409, JSON.stringify(claim.data));
    const manual = await raw(`/admin/requests/${request.id}/assign`, {
      token: adminToken, method: 'POST', body: { employeeId: employeeC }
    });
    assert.equal(manual.status, 409, JSON.stringify(manual.data));

    const openForA = await raw('/employee/open-requests', { token: tokenA });
    const listed = openForA.data.requests.find((entry) => entry.id === request.id);
    assert.ok(listed, 'declining favourite sees the opened trip');
    assert.equal(listed.favoriteDispatchState, 'open');
    assert.ok(!JSON.stringify(listed.driverBookingSnapshot).includes('favoriteEmployee'));

    const accepted = await raw(`/employee/open-requests/${request.id}/accept`, {
      token: tokenA, method: 'POST', body: {}
    });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
    assert.equal(accepted.data.status, 'accepted');
    assert.ok(Number.isInteger(accepted.data.assignmentId));
    const won = await requestRow(request.id);
    assert.equal(won.status, 'accepted');
    assert.equal(Number(won.assigned_employee_id), employeeA);
    assert.equal(won.favorite_dispatch_state, 'finished');
    assert.equal(dbMs(won.favorite_dispatch_opened_at), dbMs(opened.favorite_dispatch_opened_at));

    const repeat = await raw(`/employee/open-requests/${request.id}/accept`, {
      token: tokenA, method: 'POST', body: {}
    });
    assert.equal(repeat.status, 200, JSON.stringify(repeat.data));
    assert.equal(repeat.data.assignmentId, accepted.data.assignmentId);
    const loser = await raw(`/employee/open-requests/${request.id}/accept`, {
      token: tokenC, method: 'POST', body: {}
    });
    assert.equal(loser.status, 409, JSON.stringify(loser.data));
  });

  it('AC-4/AC-5: expiry opens the trip on read and on a late priority accept; racing accepts leave one winner', async () => {
    const expiring = await bookFavorite([employeeA, employeeB]);
    const offerA = await offerOf(expiring.id, employeeA);
    await query(
      `UPDATE service_requests SET favorite_dispatch_expires_at = UTC_TIMESTAMP(6) - INTERVAL 1 MINUTE WHERE id = ?`,
      [expiring.id]
    );
    await query(
      `UPDATE request_assignments SET expires_at = UTC_TIMESTAMP(6) - INTERVAL 1 MINUTE WHERE request_id = ?`,
      [expiring.id]
    );
    const lateAccept = await raw(`/employee/assignments/${offerA.id}/accept`, { token: tokenA, method: 'POST', body: {} });
    assert.equal(lateAccept.status, 409, JSON.stringify(lateAccept.data));
    const openedRow = await requestRow(expiring.id);
    assert.equal(openedRow.favorite_dispatch_state, 'open');
    assert.ok(openedRow.favorite_dispatch_opened_at);
    assert.ok((await assignmentsOf(expiring.id)).every((offer) => offer.status === 'cancelled'));

    // The favourite who never answered can take it from Open jobs.
    const accepted = await raw(`/employee/open-requests/${expiring.id}/accept`, {
      token: tokenA, method: 'POST', body: {}
    });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.data));

    // A second booking whose window expired untouched opens on the
    // Open jobs read itself.
    const untouched = await bookFavorite([employeeA, employeeB]);
    await query(
      `UPDATE service_requests SET favorite_dispatch_expires_at = UTC_TIMESTAMP(6) - INTERVAL 1 MINUTE WHERE id = ?`,
      [untouched.id]
    );
    const openForC = await raw('/employee/open-requests', { token: tokenC });
    const listed = openForC.data.requests.find((entry) => entry.id === untouched.id);
    assert.ok(listed, 'overdue window opens before the Open jobs read');
    assert.equal((await requestRow(untouched.id)).favorite_dispatch_state, 'open');

    // Competing direct accepts: exactly one succeeds.
    const race = await Promise.all([
      raw(`/employee/open-requests/${untouched.id}/accept`, { token: tokenB, method: 'POST', body: {} }),
      raw(`/employee/open-requests/${untouched.id}/accept`, { token: tokenC, method: 'POST', body: {} })
    ]);
    assert.deepEqual(race.map((entry) => entry.status).sort((a, b) => a - b), [200, 409], JSON.stringify(race.map((entry) => entry.data)));
    const winners = (await assignmentsOf(untouched.id)).filter((offer) => offer.status === 'accepted');
    assert.equal(winners.length, 1);
    assert.equal((await requestRow(untouched.id)).status, 'accepted');
  });

  it('AC-3: the window is five minutes under an hour and thirty at exactly an hour, from the start clock', async () => {
    // The exact boundary is pinned on the pure rule; the sweep cases
    // sit either side of it with headroom for the sweep instant.
    const probe = await dbNowMs();
    assert.equal(favoriteWindowMinutes(new Date(probe + 3_600_000).toISOString(), probe), 30);
    assert.equal(favoriteWindowMinutes(new Date(probe + 3_599_999).toISOString(), probe), 5);
    assert.equal(favoriteWindowMinutes(null, probe), 5);
    const cases = [
      { offsetMinutes: 59, expectMinutes: 5 },
      { offsetMinutes: 61, expectMinutes: 30 },
      { offsetMinutes: 90, expectMinutes: 30 },
      { offsetMinutes: -10, expectMinutes: 5 }
    ];
    const before = await dbNowMs();
    const ids = [];
    for (const { offsetMinutes, expectMinutes } of cases) {
      const now = await dbNowMs();
      const scheduleAt = new Date(now + offsetMinutes * 60_000).toISOString();
      const id = await insertFavoriteRequest({ scheduleAt });
      ids.push({ id, expectMinutes, offsetMinutes });
    }
    // One read sweeps every waiting booking into priority.
    await raw('/employee/assignments', { token: tokenA });
    const after = await dbNowMs();
    for (const { id, expectMinutes, offsetMinutes } of ids) {
      const row = await requestRow(id);
      assert.equal(row.favorite_dispatch_state, 'priority', `case ${offsetMinutes}`);
      const deadlineMs = dbMs(row.favorite_dispatch_expires_at);
      // The deadline is the database start instant plus exactly the
      // window, so subtracting the window lands inside the sweep span.
      const startedMs = deadlineMs - expectMinutes * 60_000;
      assert.ok(startedMs >= before && startedMs <= after,
        `offset ${offsetMinutes}: window ${expectMinutes}, started ${new Date(startedMs).toISOString()}`);
    }
  });

  it('AC-3/AC-4: zero eligible recipients open immediately; a partial match counts only issued offers', async () => {
    await query('UPDATE employee_services SET is_online = 0 WHERE employee_id IN (?, ?)', [employeeA, employeeB]);
    try {
      const none = await insertFavoriteRequest({});
      await raw('/employee/assignments', { token: tokenC });
      const noneRow = await requestRow(none);
      assert.equal(noneRow.favorite_dispatch_state, 'open');
      assert.ok(noneRow.favorite_dispatch_opened_at);
      assert.equal((await assignmentsOf(none)).length, 0);
      const accepted = await raw(`/employee/open-requests/${none}/accept`, { token: tokenC, method: 'POST', body: {} });
      assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
    } finally {
      await query('UPDATE employee_services SET is_online = 1 WHERE employee_id IN (?, ?)', [employeeA, employeeB]);
    }

    // Partial: B offline, so only A's offer is issued and A's decline opens.
    await query('UPDATE employee_services SET is_online = 0 WHERE employee_id = ?', [employeeB]);
    try {
      const partial = await bookFavorite([employeeA, employeeB]);
      const offers = await assignmentsOf(partial.id);
      assert.equal(offers.length, 1);
      assert.equal(Number(offers[0].employee_id), employeeA);
      const declined = await raw(`/employee/assignments/${offers[0].id}/decline`, {
        token: tokenA, method: 'POST', body: {}
      });
      assert.equal(declined.status, 200, JSON.stringify(declined.data));
      assert.equal((await requestRow(partial.id)).favorite_dispatch_state, 'open');

      const adminList = await raw('/admin/requests', { token: adminToken });
      const viewed = adminList.data.requests.find((entry) => entry.id === partial.id);
      assert.ok(viewed?.favoriteDispatch, JSON.stringify(adminList.data.requests.map((entry) => entry.id)));
      assert.equal(viewed.favoriteDispatch.state, 'open');
      assert.ok(viewed.favoriteDispatch.openedAt);
      const byEmployee = new Map(viewed.favoriteDispatch.selected.map((entry) => [entry.employeeId, entry]));
      assert.equal(byEmployee.get(employeeA)?.outcome, 'declined');
      assert.equal(byEmployee.get(employeeB)?.outcome, 'not_offered');
    } finally {
      await query('UPDATE employee_services SET is_online = 1 WHERE employee_id = ?', [employeeB]);
    }
  });

  it('AC-6: a waiting online booking stays hidden until payment verifies, then starts once', async () => {
    const id = await insertFavoriteRequest({
      paymentMethod: 'online', paymentStatus: 'online_pending', providerOrderId: 'order_dp001'
    });
    const openForC = await raw('/employee/open-requests', { token: tokenC });
    assert.ok(!openForC.data.requests.some((entry) => entry.id === id));
    const claim = await raw(`/employee/open-requests/${id}/claim`, { token: tokenC, method: 'POST', body: {} });
    assert.equal(claim.status, 409, JSON.stringify(claim.data));
    const direct = await raw(`/employee/open-requests/${id}/accept`, { token: tokenC, method: 'POST', body: {} });
    assert.equal(direct.status, 409, JSON.stringify(direct.data));
    const manual = await raw(`/admin/requests/${id}/assign`, {
      token: adminToken, method: 'POST', body: { employeeId: employeeC }
    });
    assert.equal(manual.status, 409, JSON.stringify(manual.data));
    assert.equal((await requestRow(id)).favorite_dispatch_state, 'waiting');

    const before = await dbNowMs();
    const payment = {
      id: 'pay_dp001', order_id: 'order_dp001', amount: 69800, currency: 'INR',
      status: 'captured', captured: true, created_at: Math.floor(before / 1000)
    };
    const reconciled = await reconcilePayment(id, null, { payments: [payment], refunds: [], verified: true });
    assert.ok(reconciled);
    const row = await requestRow(id);
    assert.equal(row.payment_status, 'paid');
    assert.equal(row.favorite_dispatch_state, 'priority');
    const deadlineMs = dbMs(row.favorite_dispatch_expires_at);
    assert.ok(deadlineMs >= before + 4 * 60_000 && deadlineMs <= before + 7 * 60_000,
      `payment start deadline ${new Date(deadlineMs).toISOString()}`);
    const offersBefore = await assignmentsOf(id);
    assert.equal(offersBefore.length, 2);

    // Retrying the same payment neither restarts the window nor duplicates offers.
    await reconcilePayment(id, null, { payments: [payment], refunds: [], verified: true });
    const retried = await requestRow(id);
    assert.equal(dbMs(retried.favorite_dispatch_expires_at), deadlineMs);
    assert.equal((await assignmentsOf(id)).length, offersBefore.length);
  });

  it('AC-6: pickup time edits refuse during priority; cancellation closes offers; reopening clears the window', async () => {
    const now = await dbNowMs();
    const scheduleAt = new Date(now + 90 * 60_000).toISOString();
    const scheduled = await insertFavoriteRequest({ scheduleAt });
    await raw('/employee/assignments', { token: tokenA });
    assert.equal((await requestRow(scheduled)).favorite_dispatch_state, 'priority');
    const shifted = new Date(now + 120 * 60_000).toISOString().slice(0, 10);
    const shiftedTime = new Date(now + 120 * 60_000).toISOString().slice(11, 16);
    const edit = await raw(`/admin/requests/${scheduled}/fields`, {
      token: adminToken, method: 'PATCH', body: { scheduleDate: shifted, scheduleTime: shiftedTime }
    });
    assert.equal(edit.status, 409, JSON.stringify(edit.data));

    // Cancellation under the request lock closes the offers for good.
    const cancellable = await bookFavorite([employeeA, employeeB]);
    const offerA = await offerOf(cancellable.id, employeeA);
    const cancelled = await raw(`/customer/requests/${cancellable.id}/cancel`, {
      token: customerTokenA, method: 'POST', body: { reason: 'Changed plans' }
    });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.data));
    assert.equal((await requestRow(cancellable.id)).favorite_dispatch_state, 'finished');
    const lateAccept = await raw(`/employee/assignments/${offerA.id}/accept`, { token: tokenA, method: 'POST', body: {} });
    assert.equal(lateAccept.status, 409, JSON.stringify(lateAccept.data));

    // Reopening an accepted favourite booking returns to ordinary dispatch.
    const reopenable = await bookFavorite([employeeA, employeeB]);
    const winningOffer = await offerOf(reopenable.id, employeeA);
    const won = await raw(`/employee/assignments/${winningOffer.id}/accept`, { token: tokenA, method: 'POST', body: {} });
    assert.equal(won.status, 200, JSON.stringify(won.data));
    const reopened = await raw(`/admin/requests/${reopenable.id}`, {
      token: adminToken, method: 'PATCH', body: { status: 'new' }
    });
    assert.equal(reopened.status, 200, JSON.stringify(reopened.data));
    assert.equal((await requestRow(reopenable.id)).favorite_dispatch_state, null);
    const assigned = await raw(`/admin/requests/${reopenable.id}/assign`, {
      token: adminToken, method: 'POST', body: { employeeId: employeeB }
    });
    assert.equal(assigned.status, 200, JSON.stringify(assigned.data));
  });

  it('AC-6: ordinary on-demand bookings keep the claim path and carry no dispatch state', async () => {
    const payload = bookingPayload([employeeA]);
    payload.driverBooking.choices.driverPreference = 'on_demand';
    delete payload.driverBooking.favoriteEmployeeIds;
    const checked = await raw('/booking/check', { token: customerTokenA, method: 'POST', body: payload });
    assert.equal(checked.status, 200, JSON.stringify(checked.data));
    const booked = await raw('/customer/requests', {
      token: customerTokenA, method: 'POST', body: { ...payload, ...checked.data }
    });
    assert.equal(booked.status, 201, JSON.stringify(booked.data));
    const id = booked.data.request.id;
    assert.equal((await requestRow(id)).favorite_dispatch_state, null);

    const openForC = await raw('/employee/open-requests', { token: tokenC });
    assert.ok(openForC.data.requests.some((entry) => entry.id === id));
    const claimed = await raw(`/employee/open-requests/${id}/claim`, { token: tokenC, method: 'POST', body: {} });
    assert.equal(claimed.status, 200, JSON.stringify(claimed.data));

    // An offline driver cannot take an opened favourite trip directly.
    const favourite = await bookFavorite([employeeA, employeeB]);
    await query(
      `UPDATE service_requests SET favorite_dispatch_state = 'open', favorite_dispatch_expires_at = UTC_TIMESTAMP(6) - INTERVAL 1 MINUTE,
         favorite_dispatch_opened_at = UTC_TIMESTAMP(6)
       WHERE id = ?`,
      [favourite.id]
    );
    await query(
      `UPDATE request_assignments SET status = 'cancelled', note = 'Offer expired' WHERE request_id = ?`,
      [favourite.id]
    );
    const offlineAccept = await raw(`/employee/open-requests/${favourite.id}/accept`, {
      token: tokenD, method: 'POST', body: {}
    });
    assert.equal(offlineAccept.status, 409, JSON.stringify(offlineAccept.data));
  });

  it('AC-1: saving needs a completed Driver Assist trip for an active driver; duplicates and bad ids handled', async () => {
    // A completed trip for another service does not qualify.
    const other = await query(
      `INSERT INTO services (slug, name, category, tagline, description, rate_amount, rate_unit,
         duration_minutes, payment_timing, image_url, includes, form_fields, sort_order)
       VALUES ('dp-other', 'Other', 'Other', 'tag', 'desc', 100, 'hour', 60, 'Pay later', '/x.jpg', '[]', '[]', 99)`
    );
    await query(
      `INSERT INTO service_requests
         (service_id, customer_id, service_name, price_amount, duration_minutes, answers,
          assigned_employee_id, status)
       VALUES (?, ?, 'Other', 100, 60, '[]', ?, 'completed')`,
      [other.insertId, customerA, employeeC]
    );
    const wrongService = await raw('/customer/favourites', {
      token: customerTokenA, method: 'POST', body: { employeeId: employeeC }
    });
    assert.equal(wrongService.status, 400, JSON.stringify(wrongService.data));

    // An inactive driver cannot be saved even with a qualifying trip.
    await insertCompleted(employeeC);
    await query('UPDATE users SET is_active = 0 WHERE id = ?', [employeeC]);
    try {
      const inactive = await raw('/customer/favourites', {
        token: customerTokenA, method: 'POST', body: { employeeId: employeeC }
      });
      assert.equal(inactive.status, 400, JSON.stringify(inactive.data));
    } finally {
      await query('UPDATE users SET is_active = 1 WHERE id = ?', [employeeC]);
    }
    const activeAgain = await raw('/customer/favourites', {
      token: customerTokenA, method: 'POST', body: { employeeId: employeeC }
    });
    assert.equal(activeAgain.status, 201, JSON.stringify(activeAgain.data));
    const cleanup = await raw(`/customer/favourites/${employeeC}`, { token: customerTokenA, method: 'DELETE' });
    assert.equal(cleanup.status, 204);

    // Re-saving the same driver is idempotent: 201 again, one list entry.
    const again = await raw('/customer/favourites', {
      token: customerTokenA, method: 'POST', body: { employeeId: employeeA }
    });
    assert.equal(again.status, 201, JSON.stringify(again.data));
    const listed = await raw('/customer/favourites', { token: customerTokenA });
    assert.equal(
      listed.data.favourites.filter((entry) => Number(entry.employeeId) === employeeA).length, 1,
      JSON.stringify(listed.data.favourites)
    );

    const badId = await raw('/customer/favourites', {
      token: customerTokenA, method: 'POST', body: { employeeId: 0 }
    });
    assert.equal(badId.status, 400, JSON.stringify(badId.data));
    assert.ok(badId.data.details?.employeeId);

    const missing = await raw(`/customer/favourites/${employeeC}`, { token: customerTokenA, method: 'DELETE' });
    assert.equal(missing.status, 404, JSON.stringify(missing.data));
  });

  it('AC-2: booking check refuses malformed favourite ids with a keyed error', async () => {
    for (const ids of [[0], [-1], [1.5], ['x'], 'notalist']) {
      const payload = bookingPayload([employeeA]);
      payload.driverBooking.favoriteEmployeeIds = ids;
      const refused = await raw('/booking/check', { token: customerTokenA, method: 'POST', body: payload });
      assert.equal(refused.status, 400, `ids ${JSON.stringify(ids)}: ${JSON.stringify(refused.data)}`);
      assert.ok(refused.data.details?.['driverBooking.favoriteEmployeeIds']);
    }
  });

  it('AC-2: submission revalidates favourites and stores the selection deduplicated', async () => {
    // Duplicates in one submission collapse to the distinct selection.
    const deduped = await bookFavorite([employeeA, employeeA, employeeB]);
    const dedupedRow = await requestRow(deduped.id);
    const snapshot = typeof dedupedRow.driver_booking_snapshot === 'string'
      ? JSON.parse(dedupedRow.driver_booking_snapshot)
      : dedupedRow.driver_booking_snapshot;
    assert.deepEqual(
      [...snapshot.favoriteEmployeeIds].sort((a, b) => a - b),
      [employeeA, employeeB].sort((a, b) => a - b)
    );

    // A rating edited after the check invalidates the submission.
    const payload = bookingPayload([employeeA, employeeB]);
    const checked = await raw('/booking/check', { token: customerTokenA, method: 'POST', body: payload });
    assert.equal(checked.status, 200, JSON.stringify(checked.data));
    const editRating = (stars) => raw(`/customer/requests/${ratedTripB}/rating`, {
      token: customerTokenA, method: 'PUT', body: { stars }
    });
    assert.equal((await editRating(4)).status, 200);
    try {
      const countRows = async () => {
        const [row] = await query('SELECT COUNT(*) AS c FROM service_requests WHERE customer_id = ?', [customerA]);
        return Number(row.c);
      };
      const beforeSubmit = await countRows();
      const submitted = await raw('/customer/requests', {
        token: customerTokenA, method: 'POST', body: { ...payload, ...checked.data }
      });
      assert.equal(submitted.status, 400, JSON.stringify(submitted.data));
      assert.ok(submitted.data.details?.['driverBooking.favoriteEmployeeIds']);
      assert.equal(await countRows(), beforeSubmit, 'refused submission creates no booking');

      const corrected = await raw(`/admin/requests/${deduped.id}/fields`, {
        token: adminToken, method: 'PATCH', body: { customerNote: 'Ring at the gate.' }
      });
      assert.equal(corrected.status, 200, JSON.stringify(corrected.data));
      const updated = await requestRow(deduped.id);
      const updatedSnapshot = typeof updated.driver_booking_snapshot === 'string'
        ? JSON.parse(updated.driver_booking_snapshot) : updated.driver_booking_snapshot;
      assert.deepEqual(updatedSnapshot.favoriteEmployeeIds, snapshot.favoriteEmployeeIds);
      assert.equal(updated.favorite_dispatch_state, dedupedRow.favorite_dispatch_state);
      assert.equal(dbMs(updated.favorite_dispatch_expires_at), dbMs(dedupedRow.favorite_dispatch_expires_at));
    } finally {
      assert.equal((await editRating(5)).status, 200);
    }
  });

  it('AC-2: booking check refuses favourites who went inactive or lost the service', async () => {
    await query('UPDATE users SET is_active = 0 WHERE id = ?', [employeeB]);
    try {
      const inactive = await raw('/booking/check', {
        token: customerTokenA, method: 'POST', body: bookingPayload([employeeA, employeeB])
      });
      assert.equal(inactive.status, 400, JSON.stringify(inactive.data));
      assert.ok(inactive.data.details?.['driverBooking.favoriteEmployeeIds']);
    } finally {
      await query('UPDATE users SET is_active = 1 WHERE id = ?', [employeeB]);
    }

    await query('DELETE FROM employee_services WHERE employee_id = ?', [employeeB]);
    try {
      const unserved = await raw('/booking/check', {
        token: customerTokenA, method: 'POST', body: bookingPayload([employeeA, employeeB])
      });
      assert.equal(unserved.status, 400, JSON.stringify(unserved.data));
      assert.ok(unserved.data.details?.['driverBooking.favoriteEmployeeIds']);
    } finally {
      await query(
        'INSERT INTO employee_services (employee_id, service_id, is_online) VALUES (?, ?, 1)',
        [employeeB, serviceId]
      );
    }
  });

  it('AC-4: a decline followed by expiry opens the trip; the declined offer stays closed', async () => {
    const request = await bookFavorite([employeeA, employeeB]);
    const offerA = await offerOf(request.id, employeeA);
    const declined = await raw(`/employee/assignments/${offerA.id}/decline`, {
      token: tokenA, method: 'POST', body: {}
    });
    assert.equal(declined.status, 200, JSON.stringify(declined.data));
    assert.equal((await requestRow(request.id)).favorite_dispatch_state, 'priority');

    await query(
      `UPDATE service_requests SET favorite_dispatch_expires_at = UTC_TIMESTAMP(6) - INTERVAL 1 MINUTE WHERE id = ?`,
      [request.id]
    );
    await query(
      `UPDATE request_assignments SET expires_at = UTC_TIMESTAMP(6) - INTERVAL 1 MINUTE WHERE request_id = ?`,
      [request.id]
    );
    const openForC = await raw('/employee/open-requests', { token: tokenC });
    assert.ok(openForC.data.requests.some((entry) => entry.id === request.id), 'mixed decline and timeout opens');
    const opened = await requestRow(request.id);
    assert.equal(opened.favorite_dispatch_state, 'open');
    assert.ok(opened.favorite_dispatch_opened_at);

    const staleOffer = await raw(`/employee/assignments/${offerA.id}/accept`, { token: tokenA, method: 'POST', body: {} });
    assert.equal(staleOffer.status, 409, JSON.stringify(staleOffer.data));
    const accepted = await raw(`/employee/open-requests/${request.id}/accept`, { token: tokenB, method: 'POST', body: {} });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
  });

  it('AC-5: simultaneous priority accepts leave exactly one winner', async () => {
    const request = await bookFavorite([employeeA, employeeB]);
    const offerA = await offerOf(request.id, employeeA);
    const offerB = await offerOf(request.id, employeeB);
    const race = await Promise.all([
      raw(`/employee/assignments/${offerA.id}/accept`, { token: tokenA, method: 'POST', body: {} }),
      raw(`/employee/assignments/${offerB.id}/accept`, { token: tokenB, method: 'POST', body: {} })
    ]);
    assert.deepEqual(race.map((entry) => entry.status).sort((a, b) => a - b), [200, 409], JSON.stringify(race.map((entry) => entry.data)));
    const offers = await assignmentsOf(request.id);
    assert.equal(offers.filter((offer) => offer.status === 'accepted').length, 1);
    assert.equal(offers.filter((offer) => offer.status === 'pending').length, 0);
    const won = await requestRow(request.id);
    assert.equal(won.status, 'accepted');
    assert.equal(won.favorite_dispatch_state, 'finished');
    assert.ok(won.trip_otp_code);
  });

  it('AC-5: a cancellation racing an acceptance never leaves two winners or a live offer', async () => {
    const request = await bookFavorite([employeeA, employeeB]);
    const offerA = await offerOf(request.id, employeeA);
    const offerB = await offerOf(request.id, employeeB);
    const [cancelled, accepted] = await Promise.all([
      raw(`/customer/requests/${request.id}/cancel`, {
        token: customerTokenA, method: 'POST', body: { reason: 'Racing cancel' }
      }),
      raw(`/employee/assignments/${offerA.id}/accept`, { token: tokenA, method: 'POST', body: {} })
    ]);
    assert.ok(cancelled.status < 500 && accepted.status < 500,
      `cancel ${cancelled.status}, accept ${accepted.status}`);
    assert.ok([200, 409].includes(accepted.status), JSON.stringify(accepted.data));

    const row = await requestRow(request.id);
    assert.equal(row.favorite_dispatch_state, 'finished');
    const offers = await assignmentsOf(request.id);
    const acceptedOffers = offers.filter((offer) => offer.status === 'accepted');
    if (row.status === 'accepted') {
      assert.equal(acceptedOffers.length, 1);
      assert.equal(Number(row.assigned_employee_id), Number(acceptedOffers[0].employee_id));
    } else {
      assert.equal(row.status, 'cancelled', `unexpected final status ${row.status}`);
      assert.equal(acceptedOffers.length, 0);
    }
    assert.equal(offers.filter((offer) => offer.status === 'pending').length, 0);
    const lateB = await raw(`/employee/assignments/${offerB.id}/accept`, { token: tokenB, method: 'POST', body: {} });
    assert.equal(lateB.status, 409, JSON.stringify(lateB.data));
  });

  it('AC-3: an online booking gets its window from the clock when payment starts dispatch', async () => {
    const cases = [
      { orderId: 'order_dp002', offsetMinutes: 61, expectMinutes: 30 },
      { orderId: 'order_dp003', offsetMinutes: 59, expectMinutes: 5 }
    ];
    for (const { orderId, offsetMinutes, expectMinutes } of cases) {
      const now = await dbNowMs();
      const scheduleAt = new Date(now + offsetMinutes * 60_000).toISOString();
      const id = await insertFavoriteRequest({
        paymentMethod: 'online', paymentStatus: 'online_pending', providerOrderId: orderId, scheduleAt
      });
      const before = await dbNowMs();
      const reconciled = await reconcilePayment(id, null, {
        payments: [{
          id: `pay_${orderId}`, order_id: orderId, amount: 69800, currency: 'INR',
          status: 'captured', captured: true, created_at: Math.floor(before / 1000)
        }],
        refunds: [], verified: true
      });
      assert.ok(reconciled, orderId);
      const row = await requestRow(id);
      assert.equal(row.favorite_dispatch_state, 'priority', orderId);
      const windowMs = dbMs(row.favorite_dispatch_expires_at) - before;
      assert.ok(
        windowMs >= expectMinutes * 60_000 - 60_000 && windowMs <= expectMinutes * 60_000 + 60_000,
        `${orderId}: expected a ${expectMinutes} minute window, got ${Math.round(windowMs / 60000)} minutes`
      );
    }
  });

  it('AC-6: an older singular snapshot dispatches; sweeps keep the deadline; dispatch sees the window', async () => {
    const id = await insertFavoriteRequest({ ids: [employeeA], singular: true });
    await raw('/employee/assignments', { token: tokenA });
    const started = await requestRow(id);
    assert.equal(started.favorite_dispatch_state, 'priority');
    const offers = await assignmentsOf(id);
    assert.equal(offers.length, 1);
    assert.equal(Number(offers[0].employee_id), employeeA);
    assert.equal(Number(offers[0].is_favorite_priority), 1);
    const deadlineMs = dbMs(started.favorite_dispatch_expires_at);

    // Repeated sweeps (retries, worker recovery) never restart the window
    // or duplicate the offer.
    await raw('/employee/assignments', { token: tokenB });
    await raw('/employee/assignments', { token: tokenB });
    const swept = await requestRow(id);
    assert.equal(dbMs(swept.favorite_dispatch_expires_at), deadlineMs);
    assert.equal((await assignmentsOf(id)).length, 1);

    const adminList = await raw('/admin/requests', { token: adminToken });
    const viewed = adminList.data.requests.find((entry) => entry.id === id);
    assert.ok(viewed?.favoriteDispatch, JSON.stringify(adminList.data.requests.map((entry) => entry.id)));
    assert.equal(viewed.favoriteDispatch.state, 'priority');
    assert.equal(dbMs(viewed.favoriteDispatch.expiresAt), deadlineMs);
    const selected = viewed.favoriteDispatch.selected.find((entry) => entry.employeeId === employeeA);
    assert.equal(selected?.outcome, 'pending');
  });
});
