// Durable regression coverage for trip choices and rider details (spec 0002).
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
import sharp from 'sharp';
import { isTripDate, isTripTime, tripPickupWindow } from '../../shared/driver-trip.mjs';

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

const [{ createApp }, { pool, query }, { hashPassword }, { validateAnswers }] = await Promise.all([
  load('app.js'), load('db.js'), load('auth.js'), load('services.js')
]);

// Synthetic launch configuration for the isolated test database only.
const BASE_RATES = { in_city: 100, mini_outstation: 200, outstation: 300 };
const HOURLY_RATE = 349;

const state = {};
let app, admin, customer, employeeOne, employeeTwo, areaId, origin, databaseCreated;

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
  const contactFields = [
    { key: 'contact_phone', label: 'Contact phone', type: 'phone', required: true },
    { key: 'service_date', label: 'Date', type: 'date', required: true },
    { key: 'start_time', label: 'Start time', type: 'time', required: true }
  ];
  await query(
    `INSERT INTO services
      (slug, name, category, tagline, description, rate_amount, rate_unit, duration_minutes,
       payment_timing, image_url, includes, form_fields, sort_order)
     VALUES ('driver-assist', 'Driver Assist', 'Drivers', 'A checked driver for your own car.',
       'A checked driver for your own car, billed by the hour.', ?, 'hour', 120,
       'Pay at booking', '/images/service-driver.jpg', ?, ?, 1)`,
    [
      HOURLY_RATE,
      JSON.stringify(['Licence and background checked']),
      JSON.stringify([
        ...contactFields,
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
const countRequests = async () => (await query('SELECT COUNT(*) AS count FROM service_requests'))[0].count;

const clone = (value) => structuredClone(value);

// Save `settings` through the admin API, always from the latest stored service.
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
  timing = 'pickup_now',
  tripType = 'one_way',
  rider = 'for_me',
  tripArea = 'in_city',
  schedule,
  return: ret,
  riderContact,
  pickupAddress = 'Fixture Pickup',
  destination = 'Fixture Destination',
  answers,
  revision
} = {}) {
  const settings = service.driverBookingSettings;
  const trip = { pickupAddress, destination };
  if (schedule) trip.schedule = schedule;
  if (ret) trip.return = ret;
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
      revision: revision ?? settings.revision,
      choices: { timing, tripType, rider, tripArea, driverPreference: settings.driverPreference.defaultId },
      trip
    }
  };
}

const preflight = (payload, status = 200) => json('/booking/check', status, { method: 'POST', body: payload });
const rawCheck = async (payload) => {
  const response = await fetch(`${origin}/api/booking/check`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload)
  });
  return { status: response.status, body: await response.json() };
};

// A checked external connection, so tests can hold the exact row locks the
// save and submission transactions contend on and prove the interleaving.
const lockConnection = () => mysql.createConnection({
  host: TEST_DB.host, port: TEST_DB.port, user: TEST_DB.user, password: TEST_DB.password,
  database: TEST_DB.database
});

function stillPending(promise, ms = 300) {
  let settled = false;
  promise.then(() => { settled = true; }, () => { settled = true; });
  return new Promise((resolve) => setTimeout(resolve, ms)).then(() => !settled);
}

// Hyderabad local stamps ('YYYY-MM-DDTHH:mm') for schedule inputs and the
// expected UTC instants the snapshot must store.
const hyderabadStamp = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});
const toLocal = (instant) => hyderabadStamp.format(new Date(instant)).replace(' ', 'T');
const fromLocal = (local) => new Date(`${local}:00+05:30`).getTime();
const splitLocal = (local) => ({ date: local.slice(0, 10), time: local.slice(11) });
const utcOf = ({ date, time }) => new Date(`${date}T${time}:00+05:30`).toISOString();

// Runs `run` with the pickup window and keeps the result only when the server
// minute did not roll over between computing the window and validating it.
async function withStableMinute(run) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const window = tripPickupWindow();
    const outcome = await run(window);
    if (tripPickupWindow().after === window.after) return outcome;
  }
  assert.fail('the server clock minute rolled over during every attempt');
}

describe('Hyderabad pickup window rules (spec 0002 AC-1)', () => {
  it('ends one calendar month later at the same local minute, clamped to short months', () => {
    const cases = [
      ['2026-01-31T14:30:00+05:30', '2026-01-31T14:30', '2026-02-28T14:30'], // the spec example
      ['2028-01-31T09:05:00+05:30', '2028-01-31T09:05', '2028-02-29T09:05'], // leap February
      ['2026-03-31T23:59:00+05:30', '2026-03-31T23:59', '2026-04-30T23:59'],
      ['2026-12-31T00:01:00+05:30', '2026-12-31T00:01', '2027-01-31T00:01'], // year rollover
      ['2026-07-15T09:05:00+05:30', '2026-07-15T09:05', '2026-08-15T09:05']  // no clamp needed
    ];
    for (const [now, after, through] of cases) {
      const window = tripPickupWindow(new Date(now));
      assert.equal(window.after, after, now);
      assert.equal(window.through, through, now);
    }
  });

  it('accepts only real calendar dates and 24 hour times', () => {
    for (const value of ['2026-02-28', '2028-02-29']) assert.equal(isTripDate(value), true, value);
    for (const value of ['2026-02-30', '2026-13-01', '2026-1-01', '20260101', '']) {
      assert.equal(isTripDate(value), false, value);
    }
    for (const value of ['00:00', '23:59']) assert.equal(isTripTime(value), true, value);
    for (const value of ['24:00', '07:60', '7:30', '0700', '']) assert.equal(isTripTime(value), false, value);
  });

  it('legacy answers reject a past pickup date and time, like structured mode', () => {
    const now = new Date('2026-07-15T09:05:00+05:30');
    const fields = [
      { key: 'service_date', label: 'Date', type: 'date', required: true },
      { key: 'start_time', label: 'Start time', type: 'time', required: true }
    ];
    const errorsFor = (answers, caseFields = fields) =>
      validateAnswers(caseFields, answers, now).errors;

    assert.equal(errorsFor({ service_date: '2026-07-14', start_time: '10:00' }).service_date,
      'Choose a future pickup date.');
    assert.equal(errorsFor({ service_date: '2026-07-15', start_time: '09:05' }).start_time,
      'Choose a future pickup time.');
    assert.deepEqual(errorsFor({ service_date: '2026-07-15', start_time: '09:06' }), {});
    assert.deepEqual(errorsFor({ service_date: '2030-06-10', start_time: '08:00' }), {});

    const dateOnly = [{ key: 'service_date', label: 'Date', type: 'date', required: true }];
    assert.equal(errorsFor({ service_date: '2026-07-14' }, dateOnly).service_date,
      'Choose a future pickup date.');
    assert.deepEqual(errorsFor({ service_date: '2026-07-15' }, dateOnly), {});
    assert.equal(errorsFor({ service_date: '2026-13-01', start_time: '10:00' }).service_date,
      'Pick a date');
  });
});

describe('Driver Assist trip choices and rider details (spec 0002)', () => {
  before(async () => {
    await createSchema();
    await seed();
    app = createApp().listen(0, '127.0.0.1');
    await once(app, 'listening');
    origin = `http://127.0.0.1:${app.address().port}`;
    admin = (await login('admin', 'admin', 'admin123')).token;
    customer = (await login('customer', 'customer', 'customer123')).token;
    state.driverId = (await loadDriver()).id;

    // Complete the pricing configuration before the cutover switch turns on.
    await setRates(BASE_RATES);
    process.env.DRIVER_ASSIST_STRUCTURED_BOOKING = 'true';
    assert.equal((await publicDriver()).driverBookingMode, 'structured');

    state.employeeOneId = await seedEmployee('emp_one', 'Ravi Employee');
    state.employeeTwoId = await seedEmployee('emp_two', 'Second Employee');
    employeeOne = (await login('employee', 'emp_one', 'employee123')).token;
    employeeTwo = (await login('employee', 'emp_two', 'employee123')).token;
  });

  after(async () => {
    if (app) {
      app.closeAllConnections();
      await new Promise((resolve) => app.close(resolve));
    }
    await pool.end();
    if (databaseCreated) {
      const db = await lockConnection();
      try {
        await db.query(`DROP DATABASE \`${TEST_DB.database}\``);
      } finally {
        await db.end();
      }
    }
  });

  it('AC-4: the public settings expose each category description, rate, and original image for Plan', async () => {
    const settings = (await publicDriver()).driverBookingSettings;
    assert.deepEqual(
      settings.tripArea.choices.map(({ id, label, description, ratePerKmPaise }) => (
        { id, label, description, ratePerKmPaise }
      )),
      [
        { id: 'in_city', label: 'In City', description: 'Isolated test trip category in_city', ratePerKmPaise: 100 },
        { id: 'mini_outstation', label: 'Mini Outstation', description: 'Isolated test trip category mini_outstation', ratePerKmPaise: 200 },
        { id: 'outstation', label: 'Outstation', description: 'Isolated test trip category outstation', ratePerKmPaise: 300 }
      ]
    );
    for (const [tripArea, rate] of Object.entries(BASE_RATES)) {
      assert.equal(settings.tripArea.choices.find(({ id }) => id === tripArea).imageUrl,
        `/images/trip-category/outline/${tripArea}.png`);
      const reviewed = await preflight(tripPayload(await publicDriver(), { tripArea }));
      assert.equal(reviewed.ratePerKmPaise, rate, tripArea);
    }
  });

  it('saves a fourth category and its logo, books it, and stops publishing it when hidden', async () => {
    const id = 'custom_airport';
    const label = 'Airport transfer';
    const image = (await sharp({
      create: { width: 256, height: 256, channels: 4, background: '#5375cc' }
    }).png().toBuffer()).toString('base64');
    const initial = await loadDriver();
    const settings = clone(initial.driverBookingSettings);
    const custom = { id, label, visible: true, description: 'Airport rides', ratePerKmPaise: 400, image };
    settings.tripArea.choices.push({ ...custom, image: 'invalid' });
    const failure = await putService(400, { ...initial, driverBookingSettings: settings });
    assert.ok(failure.details[`driverBookingSettings.tripArea.${id}.image`]);
    settings.tripArea.choices[3] = custom;
    const { service: saved } = await putService(200, { ...initial, driverBookingSettings: settings });
    try {
      const service = await publicDriver();
      const publicChoice = service.driverBookingSettings.tripArea.choices[3];
      assert.equal(publicChoice.label, label);
      assert.equal(publicChoice.ratePerKmPaise, 400);
      const response = await fetch(origin + publicChoice.imageUrl);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('content-type'), 'image/webp');
      await response.arrayBuffer();
      const payload = tripPayload(service, { tripArea: id });
      const reviewed = await preflight(payload);
      const { request: booking } = await submitBooking({ ...payload, ...reviewed }, 201);
      assert.deepEqual(booking.driverBookingSnapshot.choices.tripArea, { id, label });

      process.env.DRIVER_ASSIST_STRUCTURED_BOOKING = 'false';
      try {
        const legacyService = await publicDriver();
        const legacyChoice = legacyService.driverTripArea.choices[3];
        assert.equal(legacyChoice.imageUrl, publicChoice.imageUrl);
        assert.equal((await fetch(origin + legacyChoice.imageUrl)).status, 200);
        const legacyPayload = {
          serviceId: service.id, quantity: 2, vehicle: payload.vehicle, tripCategoryId: id,
          answers: {
            pickup_location: { lat: 17.4, lng: 78.5 },
            service_date: tripPickupWindow().lastDate,
            start_time: '12:00'
          },
          rider: { kind: 'contact', name: 'Ravi', city: 'Hyderabad', phone: '9876543210' }
        };
        const legacyReview = await preflight(legacyPayload);
        const { request: legacyBooking } = await submitBooking({ ...legacyPayload, quote: legacyReview.quote }, 201);
        assert.deepEqual(legacyBooking.driverBookingSnapshot.choices.tripArea, { id, label });
        const { request: edited } = await json(`/customer/requests/${legacyBooking.id}/fields`, 200, {
          token: customer, method: 'PATCH', body: { customerNote: 'Please call on arrival.' }
        });
        assert.deepEqual(edited.driverBookingSnapshot.choices.tripArea, { id, label });
      } finally {
        process.env.DRIVER_ASSIST_STRUCTURED_BOOKING = 'true';
      }

      await saveSettings((next) => {
        next.tripArea.choices.find((choice) => choice.id === id).visible = false;
        return next;
      });
      assert.equal((await publicDriver()).driverBookingSettings.tripArea.choices.length, 3);
      assert.equal((await fetch(origin + publicChoice.imageUrl)).status, 404);
      const adminUrl = saved.driverBookingSettings.tripArea.choices[3].imageUrl;
      const adminImage = await fetch(origin + adminUrl, { headers: { Authorization: `Bearer ${admin}` } });
      assert.equal(adminImage.status, 200);
      await adminImage.arrayBuffer();
    } finally {
      await saveSettings((next) => {
        next.tripArea.choices = next.tripArea.choices.filter((choice) => choice.id !== id);
        return next;
      });
    }
  });

  it('AC-1: a schedule pickup needs a real date and time with field errors on Location', async () => {
    const service = await publicDriver();
    const missing = await preflight(tripPayload(service, { timing: 'schedule' }), 400);
    assert.equal(missing.details['driverBooking.trip.schedule.date'], 'Pick a valid date.');
    assert.equal(missing.details['driverBooking.trip.schedule.time'], 'Enter a valid time.');

    const invalid = await preflight(tripPayload(service, {
      timing: 'schedule', schedule: { date: '2026-02-30', time: '24:00' }
    }), 400);
    assert.equal(invalid.details['driverBooking.trip.schedule.date'], 'Pick a valid date.');
    assert.equal(invalid.details['driverBooking.trip.schedule.time'], 'Enter a valid time.');
  });

  it('AC-1/AC-6: both booking endpoints reject a pickup at the current minute', async () => {
    const service = await publicDriver();
    const now = splitLocal(tripPickupWindow().after);
    const failure = await preflight(tripPayload(service, { timing: 'schedule', schedule: now }), 400);
    assert.equal(failure.details['driverBooking.trip.schedule.time'],
      'Choose a future pickup time within one calendar month.');

    // The submission re-runs the same window: a valid review with a boundary
    // schedule swapped in must fail the same way.
    const reviewed = await preflight(tripPayload(service, {
      timing: 'schedule', schedule: splitLocal(tripPickupWindow().through)
    }));
    const rejected = await submitBooking({
      ...tripPayload(service, { timing: 'schedule', schedule: now }), ...reviewed
    }, 400);
    assert.equal(rejected.details['driverBooking.trip.schedule.time'],
      'Choose a future pickup time within one calendar month.');
  });

  it('AC-1: a pickup exactly one calendar month out at the same minute is accepted', async () => {
    const schedule = splitLocal(tripPickupWindow().through);
    const payload = tripPayload(await publicDriver(), { timing: 'schedule', schedule });
    const reviewed = await preflight(payload);
    const saved = (await submitBooking({ ...payload, ...reviewed }, 201)).request;
    assert.equal(saved.driverBookingSnapshot.trip.scheduleAt, utcOf(schedule));
  });

  it('AC-1: a pickup one minute past the one month boundary is rejected', async () => {
    const outcome = await withStableMinute(async (window) => {
      const past = splitLocal(toLocal(fromLocal(window.through) + 60_000));
      return rawCheck(tripPayload(await publicDriver(), { timing: 'schedule', schedule: past }));
    });
    assert.equal(outcome.status, 400);
    assert.equal(outcome.body.details['driverBooking.trip.schedule.time'],
      'Choose a future pickup time within one calendar month.');
  });

  it('AC-1: pickups in the past or beyond the one month window are rejected', async () => {
    const window = tripPickupWindow();
    const service = await publicDriver();
    const beyond = splitLocal(toLocal(fromLocal(window.through) + 24 * 3600_000));
    const past = splitLocal(toLocal(fromLocal(`${window.date}T00:00`) - 24 * 3600_000));
    for (const schedule of [beyond, past]) {
      const failure = await preflight(tripPayload(service, { timing: 'schedule', schedule }), 400);
      assert.equal(failure.details['driverBooking.trip.schedule.time'],
        'Choose a future pickup time within one calendar month.');
    }
  });

  it('AC-2: one way trips ignore return input and keep the destination', async () => {
    const payload = tripPayload(await publicDriver(), {
      tripType: 'one_way', return: splitLocal(tripPickupWindow().through)
    });
    const saved = (await submitBooking({ ...payload, ...(await preflight(payload)) }, 201)).request;
    assert.equal(saved.driverBookingSnapshot.trip.returnAt, undefined);
    assert.equal(saved.driverBookingSnapshot.trip.destination, 'Fixture Destination');
  });

  it('AC-2: a round trip return follows the pickup, not the booking window', async () => {
    const pickup = splitLocal(tripPickupWindow().through); // an accepted boundary pickup
    const later = splitLocal(toLocal(fromLocal(`${pickup.date}T${pickup.time}`) + 60_000));
    const dayAfter = splitLocal(toLocal(fromLocal(`${pickup.date}T${pickup.time}`) + 24 * 3600_000));

    const atPickup = await preflight(tripPayload(await publicDriver(), {
      timing: 'schedule', schedule: pickup, tripType: 'round_trip', return: pickup
    }), 400);
    assert.equal(atPickup.details['driverBooking.trip.return.time'], 'Choose a return time after pickup.');

    // A later return is stored even though it sits beyond the booking window.
    const payload = tripPayload(await publicDriver(), {
      timing: 'schedule', schedule: pickup, tripType: 'round_trip', return: dayAfter
    });
    delete payload.driverBooking.trip.destination;
    const saved = (await submitBooking({ ...payload, ...(await preflight(payload)) }, 201)).request;
    assert.equal(saved.driverBookingSnapshot.trip.returnAt, utcOf(dayAfter));
    assert.equal(saved.driverBookingSnapshot.trip.destination, undefined);

    // A pickup now request needs a return in the future at submission.
    const pastReturn = splitLocal(toLocal(fromLocal(`${tripPickupWindow().date}T00:00`) - 24 * 3600_000));
    const beforeNow = await preflight(tripPayload(await publicDriver(), {
      timing: 'pickup_now', tripType: 'round_trip', return: pastReturn
    }), 400);
    assert.equal(beforeNow.details['driverBooking.trip.return.time'], 'Choose a return time after pickup.');

    // A half supplied return is rejected on the missing half.
    const half = await preflight(tripPayload(await publicDriver(), {
      timing: 'pickup_now', tripType: 'round_trip', return: { date: dayAfter.date, time: '' }
    }), 400);
    assert.equal(half.details['driverBooking.trip.return.time'], 'Enter a valid time.');

    // Empty return fields are treated as absent.
    const absent = tripPayload(await publicDriver(), {
      timing: 'pickup_now', tripType: 'round_trip', return: { date: '', time: '' }
    });
    const savedAbsent = (await submitBooking({ ...absent, ...(await preflight(absent)) }, 201)).request;
    assert.equal(savedAbsent.driverBookingSnapshot.trip.returnAt, undefined);
  });

  it('AC-3: for me books the account rider and legacy form keys never reach the request', async () => {
    const payload = tripPayload(await publicDriver(), {
      answers: {
        transmission: 'Automatic', contact_phone: ' 9000012345 ',
        service_date: '2020-01-01', start_time: '03:00',
        pickup_address: 'Legacy address', destination: 'Legacy destination'
      }
    });
    const reviewed = await preflight(payload);
    const saved = (await submitBooking({ ...payload, ...reviewed }, 201)).request;
    assert.deepEqual(saved.driverBookingSnapshot.trip.riderContact, { name: 'Test customer', phone: '9000012345' });
    assert.deepEqual(saved.answers.map(({ key }) => key).sort(), ['contact_phone']);
  });

  it('AC-3: an added rider is validated with field errors and trimmed when saved', async () => {
    const service = await publicDriver();
    const cases = [
      [{ rider: 'add_contact', riderContact: { name: 'x'.repeat(121), phone: '9876543210' } },
        'driverBooking.trip.riderContact.name', 'Enter a rider name of 1 to 120 characters.'],
      [{ rider: 'add_contact', riderContact: { name: 'Ravi', phone: '123456' } },
        'driverBooking.trip.riderContact.phone', 'Enter a valid phone number with at least seven digits.'],
      [{ rider: 'add_contact', riderContact: { name: ' ', phone: '' } },
        'driverBooking.trip.riderContact.name', 'Enter a rider name of 1 to 120 characters.'],
      [{ pickupAddress: 'x'.repeat(501) },
        'driverBooking.trip.pickupAddress', 'Enter a pickup address of 1 to 500 characters.'],
      [{ destination: '' },
        'driverBooking.trip.destination', 'Enter a destination of 1 to 500 characters.']
    ];
    for (const [overrides, field, message] of cases) {
      const failure = await preflight(tripPayload(service, overrides), 400);
      assert.equal(failure.details[field], message, field);
    }

    const payload = tripPayload(await publicDriver(), {
      rider: 'add_contact', riderContact: { name: '  Rider Ravi  ', phone: '98765 43210', city: '  Hyderabad  ' }
    });
    const reviewed = await preflight(payload);
    assert.deepEqual(Object.keys(reviewed), ['ok', 'quote', 'ratePerKmPaise', 'driverVehicleOptions'],
      'the public check returns no contact data');
    const saved = (await submitBooking({ ...payload, ...reviewed }, 201)).request;
    assert.deepEqual(saved.driverBookingSnapshot.trip.riderContact, { name: 'Rider Ravi', phone: '98765 43210', city: 'Hyderabad' });
  });

  it('AC-3: only the active accepted driver reads the rider contact across the assignment lifecycle', async () => {
    const payload = tripPayload(await publicDriver(), {
      rider: 'add_contact', riderContact: { name: '  Rider Ravi  ', phone: '98765 43210', city: '  Hyderabad  ' }
    });
    const saved = (await submitBooking({ ...payload, ...(await preflight(payload)) }, 201)).request;
    const rider = { name: 'Rider Ravi', phone: '98765 43210', city: 'Hyderabad' };

    const seesContact = (request) => assert.deepEqual(request.driverBookingSnapshot.trip.riderContact, rider);
    const contactHidden = (request) => {
      assert.equal(request.driverBookingSnapshot.trip.riderContact, undefined);
      assert.equal(request.answers.some(({ key }) => key === 'contact_phone'), false);
      assert.equal(Object.hasOwn(request.customer, 'phone'), false);
    };

    // Dispatch and the booker keep the contact throughout.
    seesContact((await json('/admin/requests', 200, { token: admin })).requests.find(({ id }) => id === saved.id));
    seesContact((await json('/customer/requests', 200, { token: customer })).requests.find(({ id }) => id === saved.id));

    // The pending offer carries no rider contact or booking phone.
    await json(`/admin/requests/${saved.id}/assign`, 200, {
      token: admin, method: 'POST', body: { employeeId: state.employeeOneId }
    });
    let view = (await json('/employee/assignments', 200, { token: employeeOne })).pending
      .find(({ request }) => request.id === saved.id);
    assert.ok(view, 'the offered assignment must be listed');
    contactHidden(view.request);

    // A reassignment hides the contact from the cancelled offer and the new one.
    await json(`/admin/requests/${saved.id}/assign`, 200, {
      token: admin, method: 'POST', body: { employeeId: state.employeeTwoId }
    });
    const cancelled = (await json('/employee/assignments', 200, { token: employeeOne })).history
      .find(({ request }) => request.id === saved.id);
    assert.equal(cancelled.status, 'cancelled');
    contactHidden(cancelled.request);
    let offer = (await json('/employee/assignments', 200, { token: employeeTwo })).pending
      .find(({ request }) => request.id === saved.id);
    assert.ok(offer, 'the reassigned offer must be listed');
    contactHidden(offer.request);

    // After acceptance and while the trip is active the driver reads the contact.
    await json(`/employee/assignments/${offer.id}/accept`, 200, { token: employeeTwo, method: 'POST' });
    view = (await json('/employee/assignments', 200, { token: employeeTwo })).active
      .find(({ request }) => request.id === saved.id);
    seesContact(view.request);
    assert.equal(view.request.answers.some(({ key }) => key === 'contact_phone'), false);

    await json(`/employee/assignments/${offer.id}/start`, 200, { token: employeeTwo, method: 'POST' });
    view = (await json('/employee/assignments', 200, { token: employeeTwo })).active
      .find(({ request }) => request.id === saved.id);
    assert.equal(view.request.status, 'in_progress');
    seesContact(view.request);

    // Completion closes the window again while dispatch and the booker keep it.
    // AUD-052: completing requires the 6-digit trip code, which the owner
    // sees as tripOtp on the customer payload while the job is in progress.
    const ownerView = (await json('/customer/requests', 200, { token: customer })).requests
      .find(({ id }) => id === saved.id);
    assert.match(ownerView.tripOtp, /^\d{6}$/, 'the owner sees the trip code while in progress');
    await json(`/employee/assignments/${offer.id}/complete`, 200, {
      token: employeeTwo, method: 'POST', body: { otp: ownerView.tripOtp }
    });
    const finished = (await json('/employee/assignments', 200, { token: employeeTwo })).history
      .find(({ request }) => request.id === saved.id);
    contactHidden(finished.request);
    seesContact((await json('/admin/requests', 200, { token: admin })).requests.find(({ id }) => id === saved.id));
    seesContact((await json('/customer/requests', 200, { token: customer })).requests.find(({ id }) => id === saved.id));
  });

  it('AC-6: the saved request records the reviewed pricing and keeps the hourly subtotal as the price', async () => {
    await setRates(BASE_RATES);
    const payload = tripPayload(await publicDriver());
    const reviewed = await preflight(payload);
    assert.deepEqual(Object.keys(reviewed), ['ok', 'quote', 'ratePerKmPaise', 'driverVehicleOptions']);
    assert.equal(reviewed.ratePerKmPaise, BASE_RATES.in_city);
    assert.deepEqual(reviewed.quote, {
      rateUnit: 'hour', rateAmount: HOURLY_RATE, quantity: 2,
      priceAmount: HOURLY_RATE * 2, durationMinutes: 120
    });

    const saved = (await submitBooking({ ...payload, ...reviewed }, 201)).request;
    assert.equal(saved.priceAmount, HOURLY_RATE * 2, 'price_amount mirrors the hourly subtotal only');
    assert.deepEqual(saved.driverBookingSnapshot.pricing, {
      ratePerKmPaise: BASE_RATES.in_city, status: 'dispatch_confirmation_pending'
    });

    // A malformed or tampered review payload is a client error, not a re-review.
    const attempts = [
      ['missing review fields', { ...payload }],
      ['tampered subtotal', { ...payload, ...reviewed, quote: { ...reviewed.quote, priceAmount: 700 } }],
      ['extra quote field', { ...payload, ...reviewed, quote: { ...reviewed.quote, extra: 1 } }],
      ['non integer rate', { ...payload, ...reviewed, ratePerKmPaise: '100' }],
      ['out of range rate', { ...payload, ...reviewed, ratePerKmPaise: 0 }]
    ];
    for (const [label, body] of attempts) {
      const failure = await submitBooking(body, 400);
      assert.equal(failure.error, 'Review the hourly subtotal and distance rate before sending.', label);
    }
  });

  it('AC-5/AC-6: changed category rates and hourly terms require another review before sending', async () => {
    await setRates(BASE_RATES);
    const payload = tripPayload(await publicDriver());
    const reviewed = await preflight(payload);
    const requestsBefore = await countRequests();

    // The category rate moves between Review and Send.
    await setRates({ ...BASE_RATES, in_city: 150 });
    const staleRate = await submitBooking({ ...payload, ...reviewed }, 409);
    assert.equal(staleRate.code, 'driver_booking_review_required');
    assert.equal(staleRate.ratePerKmPaise, 150);
    assert.deepEqual(staleRate.quote, reviewed.quote);
    assert.ok(staleRate.driverBookingSettings.tripArea.choices.every(({ description, ratePerKmPaise }) =>
      description && ratePerKmPaise));
    assert.equal(await countRequests(), requestsBefore, 'the stale terms must not be written');

    // Re-reviewing picks up the new rate and the request saves it.
    const payload2 = tripPayload(await publicDriver());
    const reviewed2 = await preflight(payload2);
    assert.equal(reviewed2.ratePerKmPaise, 150);
    const resent = (await submitBooking({ ...payload2, ...reviewed2 }, 201)).request;
    assert.equal(resent.driverBookingSnapshot.pricing.ratePerKmPaise, 150);
    const afterResend = await countRequests();

    // The hourly rate moves between Review and Send.
    await putService(200, { ...(await loadDriver()), rateAmount: 399 });
    const staleQuote = await submitBooking({ ...payload2, ...reviewed2 }, 409);
    assert.equal(staleQuote.code, 'driver_booking_review_required');
    assert.equal(staleQuote.quote.rateAmount, 399);
    assert.equal(staleQuote.ratePerKmPaise, 150);
    assert.equal(await countRequests(), afterResend);

    // The current hourly terms make the reviewed quantity invalid: no quote is offered.
    await putService(200, { ...(await loadDriver()), durationMinutes: 180 });
    const staleQuantity = await submitBooking({ ...payload2, ...reviewed2 }, 409);
    assert.equal(staleQuantity.quote, null);
    assert.equal(staleQuantity.ratePerKmPaise, 150);
    assert.equal(await countRequests(), afterResend);

    await putService(200, { ...(await loadDriver()), rateAmount: HOURLY_RATE, durationMinutes: 120 });
  });

  it('AC-5: an unselected category change only refreshes the review data', async () => {
    await setRates(BASE_RATES);
    const payload = tripPayload(await publicDriver());
    const reviewed = await preflight(payload);

    await setRates({ ...BASE_RATES, outstation: 350 }); // only an unselected category moves
    const stale = await submitBooking({ ...payload, ...reviewed }, 409);
    assert.equal(stale.code, 'driver_booking_review_required');

    const payload2 = tripPayload(await publicDriver());
    const reviewed2 = await preflight(payload2);
    assert.deepEqual(reviewed2.quote, reviewed.quote);
    assert.equal(reviewed2.ratePerKmPaise, reviewed.ratePerKmPaise);
    const saved = (await submitBooking({ ...payload2, ...reviewed2 }, 201)).request;
    assert.equal(saved.driverBookingSnapshot.pricing.ratePerKmPaise, BASE_RATES.in_city);
  });

  it('AC-5: a hidden selected category returns a null rate for the re-review', async () => {
    await setRates(BASE_RATES);
    const payload = tripPayload(await publicDriver());
    const reviewed = await preflight(payload);

    await saveSettings((settings) => {
      settings.tripArea.choices = settings.tripArea.choices.map((choice) =>
        choice.id === 'in_city' ? { ...choice, visible: false } : choice);
      settings.tripArea.defaultId = 'outstation';
      return settings;
    });
    const stale = await submitBooking({ ...payload, ...reviewed }, 409);
    assert.equal(stale.code, 'driver_booking_review_required');
    assert.equal(stale.ratePerKmPaise, null);
    assert.ok(stale.quote);
    assert.ok(!stale.driverBookingSettings.tripArea.choices.some(({ id }) => id === 'in_city'));

    await saveSettings((settings) => {
      settings.tripArea.choices = settings.tripArea.choices.map((choice) =>
        choice.id === 'in_city' ? { ...choice, visible: true } : choice);
      settings.tripArea.defaultId = 'in_city';
      return settings;
    });
  });

  it('AC-6: a concurrent admin rate save cannot change a request\u2019s saved terms', async () => {
    await setRates(BASE_RATES);
    const payload = tripPayload(await publicDriver());
    const reviewed = await preflight(payload);
    const requestsBefore = await countRequests();

    const external = await lockConnection();
    try {
      // Hold the shared row lock exactly as the submission transaction does, so
      // the submission validates against the pre-save rates and the admin save waits.
      await external.beginTransaction();
      await external.execute('SELECT id FROM services WHERE id = ? LOCK IN SHARE MODE', [state.driverId]);

      const request = (await submitBooking({ ...payload, ...reviewed }, 201)).request;
      assert.equal(request.driverBookingSnapshot.pricing.ratePerKmPaise, BASE_RATES.in_city);

      const stored = await loadDriver();
      const raced = clone(stored.driverBookingSettings);
      raced.tripArea.choices.find(({ id }) => id === 'in_city').ratePerKmPaise = 250;
      const competing = putService(200, { ...stored, driverBookingSettings: raced });
      assert.ok(await stillPending(competing), 'the settings save must block while the row lock is held');

      await external.commit();
      const savedSettings = (await competing).service.driverBookingSettings;
      assert.equal(savedSettings.tripArea.choices.find(({ id }) => id === 'in_city').ratePerKmPaise, 250);
      assert.equal(await countRequests(), requestsBefore + 1);

      // The saved request keeps the terms the customer reviewed.
      const history = (await json('/customer/requests', 200, { token: customer })).requests;
      const kept = history.find(({ id }) => id === request.id);
      assert.equal(kept.driverBookingSnapshot.pricing.ratePerKmPaise, BASE_RATES.in_city);
      assert.equal(kept.priceAmount, HOURLY_RATE * 2);
    } finally {
      await external.end();
    }
  });

  it('ranks pickup results, shares the lookup limit, and saves manual pickup during an outage', async (t) => {
    const realFetch = globalThis.fetch;
    const previousToken = process.env.LOCATIONIQ_SEARCH_TOKEN;
    process.env.LOCATIONIQ_SEARCH_TOKEN = 'fixture-token';
    t.after(() => {
      if (previousToken === undefined) delete process.env.LOCATIONIQ_SEARCH_TOKEN;
      else process.env.LOCATIONIQ_SEARCH_TOKEN = previousToken;
    });
    let upstreamCalls = 0;
    let outage = false;
    t.mock.method(globalThis, 'fetch', (url, options) => {
      if (!(url instanceof URL)) return realFetch(url, options);
      upstreamCalls += 1;
      assert.ok(options.signal instanceof AbortSignal);
      if (outage) return Promise.resolve(new Response(null, { status: 429 }));
      if (url.pathname.endsWith('/reverse')) {
        assert.equal(url.searchParams.get('lon'), '0');
        assert.equal(url.searchParams.get('addressdetails'), '1');
        if (url.searchParams.get('lat') === '1') {
          return Promise.resolve(Response.json({
            display_name: 'Test gate, Panjagutta, Hyderabad',
            address: { neighbourhood: ' ', suburb: ' Panjagutta ', city: 'Hyderabad' }
          }));
        }
        return Promise.resolve(new Response(null, { status: 404 }));
      }
      assert.equal(url.searchParams.get('q'), 'Test gate');
      assert.equal(url.searchParams.get('countrycodes'), 'in');
      assert.equal(url.searchParams.get('viewbox'), '78.20,17.25,78.75,17.65');
      assert.equal(url.searchParams.get('bounded'), '0');
      assert.equal(url.searchParams.get('limit'), '10');
      return Promise.resolve(Response.json([
        { display_place: 'Other gate', display_name: 'Other gate, Hyderabad', lat: '17', lon: '78' },
        { display_name: 'Malformed point', lat: '', lon: '78' },
        { display_name: 'Local gate, Hyderabad', lat: '0', lon: '78',
          class: 'place', type: 'suburb', address: { name: 'Local gate', suburb: ' TEST   Area ' } }
      ]));
    });

    const postPickup = (operation, status, body) => request(`/booking/pickup/${operation}`, status, {
      method: 'POST', body: { serviceId: state.driverId, ...body }
    });
    const lookup = await postPickup('search', 200, { areaId, query: ' Test gate ' });
    const local = { label: 'Local gate, Hyderabad', address: 'Local gate, Hyderabad', lat: 0, lng: 78, areaNames: ['Local gate', 'TEST   Area'] };
    const other = { label: 'Other gate', address: 'Other gate, Hyderabad', lat: 17, lng: 78, areaNames: [] };
    assert.equal(lookup.headers.get('cache-control'), 'no-store');
    assert.deepEqual(lookup.data.results, [local, other]);
    assert.deepEqual((await postPickup('search', 200, { query: 'Test gate' })).data.results, [other, local]);
    await postPickup('search', 400, { areaId: areaId + 100, query: 'Test gate' });
    await postPickup('reverse', 400, { lat: '0', lng: 0 });

    outage = true;
    const unavailable = await postPickup('reverse', 503, { lat: 0, lng: 0 });
    assert.equal(unavailable.headers.get('cache-control'), 'no-store');
    const payload = tripPayload(await publicDriver(), { pickupAddress: '  Manual gate  ' });
    payload.driverBooking.pickupPin = { lat: 0, lng: 78.486702 };
    const reviewed = await preflight(payload);
    const saved = (await submitBooking({ ...payload, ...reviewed }, 201)).request;
    const history = (await json('/admin/requests', 200, { token: admin })).requests;
    const dispatch = history.find(({ id }) => id === saved.id);
    for (const record of [saved, dispatch]) {
      assert.equal(record.driverBookingSnapshot.trip.pickupAddress, 'Manual gate');
      assert.deepEqual(record.driverBookingSnapshot.pickupPin, payload.driverBooking.pickupPin);
    }
    await saveSettings((settings) => ({ ...settings, mapPickup: { enabled: true, pinRequired: true } }));
    await preflight(payload, 409);
    await submitBooking({ ...payload, ...reviewed }, 409);
    const required = tripPayload(await publicDriver());
    await preflight(required, 400);
    await submitBooking({ ...required, ...reviewed }, 400);
    required.driverBooking.pickupPin = payload.driverBooking.pickupPin;
    await preflight(required);
    await saveSettings((settings) => ({ ...settings, mapPickup: { enabled: false, pinRequired: false } }));
    const disabled = tripPayload(await publicDriver());
    await postPickup('search', 404, { query: 'Test gate' });
    await preflight(disabled);
    disabled.driverBooking.pickupPin = payload.driverBooking.pickupPin;
    await preflight(disabled, 400);
    await submitBooking({ ...disabled, ...reviewed }, 400);
    await saveSettings((settings) => ({ ...settings, mapPickup: { enabled: true, pinRequired: false } }));

    outage = false;
    assert.deepEqual((await postPickup('reverse', 200, { lat: 1, lng: 0 })).data, {
      address: 'Test gate, Panjagutta, Hyderabad', areaNames: ['Panjagutta']
    });
    for (let index = 0; index < 23; index += 1) {
      assert.deepEqual((await postPickup('reverse', 200, { lat: 0, lng: 0 })).data, { address: null, areaNames: [] });
    }
    const limited = await postPickup('search', 429, { query: 'Test gate' });
    assert.ok(Number(limited.headers.get('retry-after')) > 0);
    assert.equal(upstreamCalls, 27);
  });
});
