// Durable regression coverage for the rider city on the Driver Assist planner (spec 0006).
//
//   cd server && npm test
//
// The suite builds its own database from server/sql/schema.sql and seeds only
// fixtures, so it never touches the developer's local database. Point it at any
// disposable MySQL 8+ server with the OMA_TEST_DB_* variables (defaults below).

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { once } from 'node:events';
import { after, before, describe, it } from 'node:test';
import mysql from 'mysql2/promise';
import { RIDER_CITY_ERROR } from '../../shared/driver-trip.mjs';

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
  DRIVER_ASSIST_STRUCTURED_BOOKING: 'false',
  NODE_ENV: 'test'
})) process.env[key] = value;

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.join(here, '..');
const load = (file) => import(pathToFileURL(path.join(serverRoot, 'src', file)));

const [{ createApp }, { pool, query }, { hashPassword }] = await Promise.all([
  load('app.js'), load('db.js'), load('auth.js')
]);

const BASE_RATES = { in_city: 100, mini_outstation: 200, outstation: 300 };
const RIDER = { name: 'Rider Ravi', phone: '98765 43210' };
const CITY_KEY = 'driverBooking.trip.riderContact.city';

const state = {};
let app, admin, customer, areaId, origin, databaseCreated;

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

async function seed() {
  await query("INSERT INTO areas (name) VALUES ('Test Area')");
  areaId = (await query('SELECT id FROM areas LIMIT 1'))[0].id;
  for (const { username, password, role } of [
    { username: 'admin', password: 'admin123', role: 'admin' },
    { username: 'customer', password: 'customer123', role: 'customer' }
  ]) {
    await query(
      'INSERT INTO users (username, password_hash, role, display_name) VALUES (?, ?, ?, ?)',
      [username, await hashPassword(password), role, `Test ${role}`]
    );
  }
  await query(
    `INSERT INTO services
      (slug, name, category, tagline, description, rate_amount, rate_unit, duration_minutes,
       payment_timing, image_url, includes, form_fields, sort_order)
     VALUES ('driver-assist', 'Driver Assist', 'Drivers', 'A checked driver for your own car.',
       'A checked driver for your own car, billed by the hour.', 349, 'hour', 120,
       'Pay at booking', '/images/service-driver.jpg', ?, ?, 1)`,
    [
      JSON.stringify(['Licence and background checked']),
      JSON.stringify([
        { key: 'contact_phone', label: 'Contact phone', type: 'phone', required: true },
        { key: 'service_date', label: 'Date', type: 'date', required: true },
        { key: 'start_time', label: 'Start time', type: 'time', required: true },
        { key: 'pickup_location', label: 'Pickup location', type: 'location', required: true },
        { key: 'pickup_address', label: 'Pickup address', type: 'textarea', required: true },
        { key: 'destination', label: 'Destination', type: 'text', required: false },
        { key: 'transmission', label: 'Your car', type: 'select', required: true, options: ['Manual', 'Automatic'] }
      ])
    ]
  );
}

async function seedEmployee(username, displayName) {
  const result = await query(
    "INSERT INTO users (username, password_hash, role, display_name, phone) VALUES (?, ?, 'employee', ?, '8000000000')",
    [username, await hashPassword('employee123'), displayName]
  );
  await query('INSERT INTO employee_services (employee_id, service_id, is_online) VALUES (?, ?, 1)', [
    result.insertId, state.driverId
  ]);
  return result.insertId;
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
  const data = await response.json();
  assert.equal(response.status, status, `${method} ${pathName} → ${response.status} ${JSON.stringify(data)}`);
  return { data, headers: response.headers };
}

const json = async (...args) => (await request(...args)).data;
const login = (role, username, password) =>
  json('/auth/login', 200, { method: 'POST', body: { role, username, password } });

const loadDriver = async () =>
  (await json('/admin/services', 200, { token: admin })).services.find(({ slug }) => slug === 'driver-assist');
const publicDriver = async () =>
  (await json('/services', 200)).services.find(({ slug }) => slug === 'driver-assist');
const putService = (status, body, token = admin) =>
  json(`/admin/services/${state.driverId}`, status, { token, method: 'PUT', body });
const submitBooking = (payload, status, token = customer) =>
  json('/customer/requests', status, { token, method: 'POST', body: payload });

const clone = (value) => structuredClone(value);

async function saveSettings(mutate) {
  const service = await loadDriver();
  const settings = mutate(clone(service.driverBookingSettings));
  return putService(200, { ...service, driverBookingSettings: settings });
}

const setRates = (rates) => saveSettings((settings) => {
  settings.tripArea.choices = settings.tripArea.choices.map((choice) => ({
    ...choice,
    description: `Isolated test trip category ${choice.id}`,
    ratePerKmPaise: rates[choice.id]
  }));
  return settings;
});

function tripPayload(service, {
  rider = 'for_me',
  tripArea = 'in_city',
  riderContact,
  answers
} = {}) {
  const settings = service.driverBookingSettings;
  const trip = { pickupAddress: 'Fixture Pickup', destination: 'Fixture Destination' };
  if (riderContact) trip.riderContact = riderContact;
  return {
    serviceId: service.id,
    areaId,
    quantity: 2,
    answers: answers ?? { transmission: 'Manual', contact_phone: '9000012345' },
    vehicle: {
      revision: service.driverVehicleOptions.revision,
      carTypeId: 'hatchback',
      transmissionId: 'manual',
      reviewedRateAmount: service.rateAmount
    },
    driverBooking: {
      revision: settings.revision,
      choices: {
        timing: 'pickup_now', tripType: 'one_way', rider, tripArea,
        driverPreference: settings.driverPreference.defaultId
      },
      trip
    }
  };
}

const preflight = (payload, status = 200) => json('/booking/check', status, { method: 'POST', body: payload });

// The same payload with only the rider city swapped, so both endpoints see one
// difference at a time.
const withCity = (payload, city) => {
  const swapped = clone(payload);
  swapped.driverBooking.trip.riderContact = { ...RIDER, ...(city === undefined ? {} : { city }) };
  return swapped;
};

describe('Driver Assist rider city (spec 0006)', () => {
  before(async () => {
    await createSchema();
    await seed();
    app = createApp().listen(0, '127.0.0.1');
    await once(app, 'listening');
    origin = `http://127.0.0.1:${app.address().port}`;
    admin = (await login('admin', 'admin', 'admin123')).token;
    customer = (await login('customer', 'customer', 'customer123')).token;
    state.driverId = (await loadDriver()).id;

    await setRates(BASE_RATES);
    process.env.DRIVER_ASSIST_STRUCTURED_BOOKING = 'true';
    assert.equal((await publicDriver()).driverBookingMode, 'structured');
    state.employeeId = await seedEmployee('emp_one', 'Ravi Employee');
    state.employee = (await login('employee', 'emp_one', 'employee123')).token;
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

  it('AC-5/AC-6: an invalid rider city returns the same keyed error on the check and the submission', async () => {
    const service = await publicDriver();
    const payload = tripPayload(service, { rider: 'add_contact', riderContact: { ...RIDER, city: 'Hyderabad' } });
    const reviewed = await preflight(payload);

    const cases = [
      ['empty', ''],
      ['whitespace only', '   '],
      ['missing', undefined],
      ['newline', 'Hyderabad\nTelangana'],
      ['carriage return', 'Hyderabad\rCity'],
      ['line separator', 'Hyd\u2028City'],
      ['paragraph separator', 'Hyd\u2029City'],
      ['control character', 'Hyd\u0000City'],
      ['121 characters', 'x'.repeat(121)],
      ['122 UTF-16 units', '\u{1F642}'.repeat(61)],
      ['not a string', 42],
      ['null', null]
    ];
    for (const [label, city] of cases) {
      const checked = await preflight(withCity(payload, city), 400);
      assert.equal(checked.details[CITY_KEY], RIDER_CITY_ERROR, label);
      const sent = await submitBooking({
        ...withCity(payload, city), ...reviewed
      }, 400);
      assert.equal(sent.details[CITY_KEY], RIDER_CITY_ERROR, label);
    }
  });

  it('AC-5: a city at the 120 UTF-16 unit boundary is saved and every authorized reader sees it', async () => {
    const service = await publicDriver();
    // 60 surrogate pairs measure as 120 UTF-16 code units, the input maxLength.
    const boundary = '\u{1F642}'.repeat(60);
    const payload = tripPayload(service, { rider: 'add_contact', riderContact: { ...RIDER, city: boundary } });
    const reviewed = await preflight(payload);
    const saved = (await submitBooking({ ...payload, ...reviewed }, 201)).request;
    assert.equal(saved.driverBookingSnapshot.trip.riderContact.city, boundary);

    const punctuated = tripPayload(service, {
      rider: 'add_contact', riderContact: { ...RIDER, city: '  Gachibowli, Hyderabad - 500032  ' }
    });
    const trimmed = (await submitBooking({ ...punctuated, ...(await preflight(punctuated)) }, 201)).request;
    assert.equal(trimmed.driverBookingSnapshot.trip.riderContact.city, 'Gachibowli, Hyderabad - 500032');

    for (const token of [customer, admin]) {
      const pathName = token === admin ? '/admin/requests' : '/customer/requests';
      const requests = (await json(pathName, 200, { token })).requests;
      const stored = requests.find(({ id }) => id === saved.id);
      assert.deepEqual(stored.driverBookingSnapshot.trip.riderContact,
        { name: RIDER.name, phone: RIDER.phone, city: boundary });
    }
  });

  it('AC-5: For me ignores a supplied rider contact and saves the booker without a city', async () => {
    const service = await publicDriver();
    const payload = tripPayload(service, {
      rider: 'for_me',
      riderContact: { name: 'Ghost Rider', phone: '9000000000', city: 'Bengaluru' }
    });
    const reviewed = await preflight(payload);
    const saved = (await submitBooking({ ...payload, ...reviewed }, 201)).request;
    assert.deepEqual(saved.driverBookingSnapshot.trip.riderContact, { name: 'Test customer', phone: '9000012345' });
    assert.equal(Object.hasOwn(saved.driverBookingSnapshot.trip.riderContact, 'city'), false);
  });

  it('AC-5/AC-6: a request saved before the city field opens without one for every reader', async () => {
    const [customerRow] = await query("SELECT id FROM users WHERE username = 'customer'");
    const [driver] = await query("SELECT id, name FROM services WHERE slug = 'driver-assist'");
    // A spec 0002 era snapshot: the rider contact exists but predates the city.
    const legacy = (await query(
      `INSERT INTO service_requests
        (service_id, customer_id, service_name, price_amount, duration_minutes, answers, driver_booking_snapshot)
       VALUES (?, ?, ?, 698, 120, ?, ?)`,
      [
        driver.id, customerRow.id, driver.name,
        JSON.stringify([{ key: 'contact_phone', label: 'Contact phone', type: 'phone', value: '9000012345' }]),
        JSON.stringify({
          revision: 2,
          choices: {
            timing: { id: 'pickup_now', label: 'Pickup now' },
            tripType: { id: 'round_trip', label: 'Round trip' },
            rider: { id: 'add_contact', label: 'Add a contact' },
            tripArea: { id: 'in_city', label: 'In City' },
            driverPreference: { id: 'on_demand', label: 'On demand driver' }
          },
          trip: {
            pickupAddress: 'Old pickup', destination: 'Old destination',
            riderContact: { name: 'Old rider', phone: '9876500000' }
          },
          vehicle: {
            carType: { id: 'hatchback', label: 'Hatchback' },
            transmission: { id: 'manual', label: 'Manual' }
          },
          pricing: { ratePerKmPaise: BASE_RATES.in_city, status: 'dispatch_confirmation_pending' }
        })
      ]
    )).insertId;
    const legacyRider = { name: 'Old rider', phone: '9876500000' };

    for (const token of [customer, admin]) {
      const pathName = token === admin ? '/admin/requests' : '/customer/requests';
      const stored = (await json(pathName, 200, { token })).requests.find(({ id }) => id === legacy);
      assert.deepEqual(stored.driverBookingSnapshot.trip.riderContact, legacyRider);
      assert.equal(Object.hasOwn(stored.driverBookingSnapshot.trip.riderContact, 'city'), false);
      assert.equal(stored.driverBookingSnapshot.trip.pickupAddress, 'Old pickup');
    }

    // The saved contact follows the existing assignment rules and never gains a city.
    await json(`/admin/requests/${legacy}/assign`, 200, {
      token: admin, method: 'POST', body: { employeeId: state.employeeId }
    });
    let offer = (await json('/employee/assignments', 200, { token: state.employee })).pending
      .find(({ request }) => request.id === legacy);
    assert.ok(offer, 'the offered assignment must be listed');
    assert.equal(offer.request.driverBookingSnapshot.trip.riderContact, undefined);
    assert.equal(offer.request.answers.some(({ key }) => key === 'contact_phone'), false);

    await json(`/employee/assignments/${offer.id}/accept`, 200, { token: state.employee, method: 'POST' });
    const active = (await json('/employee/assignments', 200, { token: state.employee })).active
      .find(({ request }) => request.id === legacy);
    assert.deepEqual(active.request.driverBookingSnapshot.trip.riderContact, legacyRider);
    assert.equal(Object.hasOwn(active.request.driverBookingSnapshot.trip.riderContact, 'city'), false);
  });
});
