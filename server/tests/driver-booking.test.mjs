// Durable regression coverage for the Driver Assist booking settings (spec 0001).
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

// Spec 0001 choice catalog: the initial order and default of every group.
const CATALOG = {
  timing: { defaultId: 'pickup_now', choices: [['pickup_now', 'Pickup now'], ['schedule', 'Schedule']] },
  tripType: { defaultId: 'round_trip', choices: [['round_trip', 'Round trip'], ['one_way', 'One way']] },
  rider: { defaultId: 'for_me', choices: [['for_me', 'For me'], ['add_contact', 'Add a contact']] },
  tripArea: { defaultId: 'in_city', choices: [['in_city', 'In City'], ['mini_outstation', 'Mini Outstation'], ['outstation', 'Outstation']] },
  driverPreference: { defaultId: 'on_demand', choices: [['on_demand', 'On demand driver'], ['favorite', 'Select your favorite driver']] }
};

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
       'A checked driver for your own car, billed by the hour.', 349, 'hour', 120,
       'Pay at booking', '/images/service-driver.jpg', ?, ?, 1)`,
    [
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
  await query(
    `INSERT INTO services
      (slug, name, category, tagline, description, rate_amount, rate_unit, duration_minutes,
       payment_timing, image_url, includes, form_fields, sort_order)
     VALUES ('bodyguard', 'Personal Protection', 'Bodyguards', 'Protection for events and travel.',
       'Officers who have served in the armed forces or the police.', 1199, 'hour', 240,
       'Pay after the assignment', '/images/service-bodyguard.jpg', ?, ?, 2)`,
    [
      JSON.stringify(['Service or police record verified']),
      JSON.stringify([...contactFields, { key: 'officers', label: 'Number of officers', type: 'number', required: true }])
    ]
  );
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
const defaultChoices = (settings) => Object.fromEntries(
  Object.entries(settings).filter(([, group]) => group?.choices).map(([group, config]) => [group, config.defaultId])
);

function bookingPayload(service, { pin, choices, revision } = {}) {
  const settings = service.driverBookingSettings;
  return {
    serviceId: service.id,
    areaId,
    quantity: 2,
    answers: { transmission: 'Manual', contact_phone: '9000012345' },
    driverBooking: {
      revision: revision ?? settings.revision,
      choices: choices ?? defaultChoices(settings),
      trip: { pickupAddress: 'Fixture Pickup', destination: 'Fixture Destination' },
      ...(pin && { pickupPin: pin })
    }
  };
}

const preflight = (payload, status = 200) => json('/booking/check', status, { method: 'POST', body: payload });

// Save `settings` through the admin API, always from the latest stored service.
async function saveSettings(mutate) {
  const service = await loadDriver();
  const settings = mutate(clone(service.driverBookingSettings));
  return putService(200, { ...service, driverBookingSettings: settings });
}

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

describe('Driver Assist booking settings (spec 0001)', () => {
  before(async () => {
    await createSchema();
    await seed();
    app = createApp().listen(0, '127.0.0.1');
    await once(app, 'listening');
    origin = `http://127.0.0.1:${app.address().port}`;
    admin = (await login('admin', 'admin', 'admin123')).token;
    customer = (await login('customer', 'customer', 'customer123')).token;
    state.driverId = (await loadDriver()).id;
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

  it('AC-1: a fresh Driver Assist service exposes the full catalog, all visible, with map pickup optional', async () => {
    const service = await loadDriver();
    for (const [group, expected] of Object.entries(CATALOG)) {
      const settings = service.driverBookingSettings[group];
      assert.deepEqual(
        settings.choices.map(({ id, label, visible }) => ({ id, label, visible })),
        expected.choices.map(([id, label]) => ({ id, label, visible: true }))
      );
      assert.equal(settings.defaultId, expected.defaultId);
    }
    assert.deepEqual(service.driverBookingSettings.mapPickup, { enabled: true, pinRequired: false });
    assert.equal(service.driverBookingSettings.revision, 1);
    assert.equal(service.driverServiceRevision, 1);

    // The signed-out booking payload stays legacy until rollout and exposes no settings.
    const published = await publicDriver();
    assert.equal(published.driverBookingMode, 'legacy');
    assert.equal(published.driverBookingSettings, undefined);
    assert.equal(published.driverServiceRevision, undefined);
  });

  it('AC-2: only admins can update service settings', async () => {
    const service = await loadDriver();
    await putService(403, { ...service }, customer);
    // No authorization header at all.
    await json(`/admin/services/${state.driverId}`, 401, { method: 'PUT', body: service });
  });

  it('AC-2: invalid settings are rejected with field errors and the last saved settings stay live', async () => {
    const saved = await loadDriver();
    const revision = saved.driverBookingSettings.revision;

    const attempts = [
      // Every timing choice hidden: a group must keep a visible choice.
      ['driverBookingSettings.timing', 'Keep at least one choice visible.', (settings) => {
        settings.timing.choices = settings.timing.choices.map((choice) => ({ ...choice, visible: false }));
        return settings;
      }],
      // The default is hidden without a visible replacement.
      ['driverBookingSettings.timing', 'Choose a visible default.', (settings) => {
        settings.timing.choices[0].visible = false;
        return settings;
      }],
      // A blank label.
      ['driverBookingSettings.timing', 'Enter a label of 1 to 60 characters for every choice.', (settings) => {
        settings.timing.choices[1].label = '   ';
        return settings;
      }],
      // Duplicate visible labels after case folding.
      ['driverBookingSettings.tripType', 'Use a different label for each visible choice.', (settings) => {
        settings.tripType.choices[1].label = 'ROUND TRIP';
        return settings;
      }],
      // A label beyond 60 characters.
      ['driverBookingSettings.rider', 'Enter a label of 1 to 60 characters for every choice.', (settings) => {
        settings.rider.choices[0].label = 'x'.repeat(61);
        return settings;
      }],
      // The built-in choice set must stay complete.
      ['driverBookingSettings.tripArea', 'Keep every built in choice exactly once.', (settings) => {
        settings.tripArea.choices = settings.tripArea.choices.filter(({ id }) => id !== 'outstation');
        return settings;
      }],
      // On demand driver must stay visible so every customer can book.
      ['driverBookingSettings.driverPreference', 'Keep On demand driver visible.', (settings) => {
        settings.driverPreference.choices[0].visible = false;
        return settings;
      }],
      // A required pin without a map.
      ['driverBookingSettings.mapPickup', 'A required pin needs map pickup to be enabled.', (settings) => {
        settings.mapPickup = { enabled: false, pinRequired: true };
        return settings;
      }]
    ];

    for (const [field, message, mutate] of attempts) {
      const failure = await putService(400, {
        ...saved,
        driverBookingSettings: mutate(clone(saved.driverBookingSettings))
      });
      assert.equal(failure.details[field], message, field);
    }

    const after = await loadDriver();
    assert.equal(after.driverBookingSettings.revision, revision);
    assert.deepEqual(
      after.driverBookingSettings.timing.choices.map(({ label, visible }) => ({ label, visible })),
      CATALOG.timing.choices.map(([, label]) => ({ label, visible: true }))
    );
    assert.equal((await publicDriver()).driverBookingMode, 'legacy');
  });

  it('AC-2: a settings payload is rejected for every other service', async () => {
    const [driver, bodyguard] = (await json('/admin/services', 200, { token: admin })).services;
    const failure = await json(`/admin/services/${bodyguard.id}`, 400, {
      token: admin, method: 'PUT',
      body: { ...bodyguard, driverBookingSettings: driver.driverBookingSettings }
    });
    assert.equal(failure.details.driverBookingSettings, 'Booking settings can only be updated on the Driver Assist service.');
  });

  it('AC-6: two competing admin edits cannot silently overwrite each other', async () => {
    const first = await loadDriver();
    const winner = await putService(200, { ...first, tagline: 'First edit wins' });
    assert.equal(winner.service.driverServiceRevision, first.driverServiceRevision + 1);

    const loser = await putService(409, { ...first, tagline: 'Second edit loses' });
    assert.equal(loser.code, 'driver_service_conflict');

    // A stale booking revision conflicts even when the service revision matches.
    const stale = clone(winner.service);
    stale.driverBookingSettings.revision -= 1;
    assert.equal((await putService(409, stale)).code, 'driver_service_conflict');

    const live = await loadDriver();
    assert.equal(live.tagline, 'First edit wins');
    assert.equal((await publicDriver()).tagline, 'First edit wins');
  });

  it('AC-1/AC-3: a valid save persists labels, order, visibility, defaults, and map policy for the next fetch', async () => {
    const service = await loadDriver();
    const settings = clone(service.driverBookingSettings);
    settings.tripType.choices[0].label = 'Round trip'; // renamed again by AC-5
    settings.tripType.defaultId = 'one_way';
    settings.tripArea.choices[1].visible = false;      // hide Mini Outstation
    settings.tripArea.choices.reverse();               // Outstation first
    const saved = (await putService(200, { ...service, driverBookingSettings: settings })).service;
    assert.equal(saved.driverServiceRevision, service.driverServiceRevision + 1);
    assert.equal(saved.driverBookingSettings.revision, service.driverBookingSettings.revision + 1);

    const stored = await loadDriver();
    assert.equal(stored.driverBookingSettings.tripType.choices[0].label, 'Round trip');
    assert.equal(stored.driverBookingSettings.tripType.defaultId, 'one_way');
    assert.deepEqual(stored.driverBookingSettings.tripArea.choices.map(({ id }) => id),
      ['outstation', 'mini_outstation', 'in_city']);
    assert.equal(stored.driverBookingSettings.tripArea.choices[1].visible, false);

    // Re-reads see the save immediately; the reads are revalidated on fetch.
    for (const [pathName, token] of [['/services', undefined], ['/customer/services', customer], ['/admin/services', admin]]) {
      const { headers } = await request(pathName, 200, { token });
      assert.equal(headers.get('cache-control'), 'no-store', pathName);
    }

    // Saving unrelated service fields keeps the stored settings and their revision.
    const untouched = (await putService(200, { ...stored, tagline: 'Settings untouched' })).service;
    assert.equal(untouched.driverServiceRevision, stored.driverServiceRevision + 1);
    assert.equal(untouched.driverBookingSettings.revision, stored.driverBookingSettings.revision);
    assert.deepEqual(untouched.driverBookingSettings.tripArea.choices, stored.driverBookingSettings.tripArea.choices);
  });

  it('AC-3: structured mode publishes only the public booking payload', async () => {
    // Synthetic rates for the isolated test database only.
    await saveSettings((settings) => {
      const rates = { in_city: 100, mini_outstation: 200, outstation: 300 };
      settings.tripArea.choices = settings.tripArea.choices.map((choice) => ({
        ...choice,
        description: `Isolated test trip category ${choice.id}`,
        ratePerKmPaise: rates[choice.id]
      }));
      return settings;
    });

    process.env.DRIVER_ASSIST_STRUCTURED_BOOKING = 'true';
    const published = await publicDriver();
    assert.equal(published.driverBookingMode, 'structured');
    const settings = published.driverBookingSettings;
    assert.deepEqual(settings.tripArea.choices.map(({ id }) => id), ['outstation', 'in_city']);
    assert.ok(!settings.tripArea.choices.some(({ id }) => id === 'mini_outstation'));
    assert.ok(settings.tripArea.choices.every(({ visible }) => visible === undefined));
    assert.deepEqual(Object.keys(settings).sort(),
      ['driverPreference', 'mapPickup', 'revision', 'rider', 'timing', 'tripArea', 'tripType']);
    assert.equal(published.driverServiceRevision, undefined);
    assert.deepEqual(
      (await json('/customer/services', 200, { token: customer })).services.find(({ slug }) => slug === 'driver-assist').driverBookingSettings,
      settings
    );
  });

  it('AC-3: after rollout both booking endpoints require the structured payload', async () => {
    const service = await publicDriver();
    const legacy = { serviceId: service.id, areaId, quantity: 2, answers: { transmission: 'Manual', contact_phone: '9000012345' } };
    for (const [pathName, token] of [['/booking/check', undefined], ['/customer/requests', customer]]) {
      const rejection = await json(pathName, 409, { token, method: 'POST', body: legacy });
      assert.equal(rejection.code, 'booking_client_outdated');
    }
  });

  it('AC-3: preflight and submission enforce the same choice and pricing rules', async () => {
    const service = await publicDriver();
    // Round trip is no longer the default after the reorder test; pick it explicitly
    // so the snapshot label assertions below track the round_trip choice.
    const payload = bookingPayload(service, {
      choices: { ...defaultChoices(service.driverBookingSettings), tripType: 'round_trip' }
    });

    const reviewed = await preflight(payload);
    assert.equal(reviewed.ratePerKmPaise, 100); // In City stays the default; only the display order changed
    assert.deepEqual(Object.keys(reviewed.quote).sort(),
      ['durationMinutes', 'priceAmount', 'quantity', 'rateAmount', 'rateUnit']);
    state.firstRequest = (await submitBooking({ ...payload, ...reviewed }, 201)).request;
    assert.equal(state.firstRequest.driverBookingSnapshot.revision, service.driverBookingSettings.revision);
    assert.deepEqual(state.firstRequest.driverBookingSnapshot.choices.tripType, { id: 'round_trip', label: 'Round trip' });
    assert.equal(state.firstRequest.driverBookingSnapshot.pickupPin, undefined);

    // A hidden choice is rejected identically by both endpoints.
    const hidden = bookingPayload(service, {
      choices: { ...defaultChoices(service.driverBookingSettings), tripArea: 'mini_outstation' }
    });
    const hiddenCheck = await preflight(hidden, 400);
    assert.equal(hiddenCheck.details['driverBooking.tripArea'], 'Select an available choice.');
    const hiddenSubmit = await submitBooking({ ...hidden, ...reviewed }, 400);
    assert.equal(hiddenSubmit.details['driverBooking.tripArea'], 'Select an available choice.');

    // A stale revision returns the current public settings for review.
    const stale = {
      ...payload, ...reviewed,
      driverBooking: { ...payload.driverBooking, revision: service.driverBookingSettings.revision - 1 }
    };
    for (const [pathName, token] of [['/booking/check', undefined], ['/customer/requests', customer]]) {
      const rejection = await json(pathName, 409, { token, method: 'POST', body: stale });
      assert.equal(rejection.code, 'driver_booking_review_required');
      assert.deepEqual(rejection.driverBookingSettings, service.driverBookingSettings);
      assert.equal(rejection.quote.quantity, 2);
    }

    // A changed distance rate must be reviewed again before sending.
    const movedRate = { ...payload, ...reviewed, ratePerKmPaise: 999 };
    assert.equal((await preflight(movedRate, 409)).code, 'driver_booking_review_required');
  });

  it('AC-3: map pickup rules are enforced on both endpoints and recorded in the snapshot', async () => {
    const service = await publicDriver();
    await saveSettings((settings) => ({ ...settings, mapPickup: { enabled: true, pinRequired: true } }));
    const required = await publicDriver();

    // A reviewed quote from a pinned preflight, reused so submissions reach the map checks.
    const reviewed = await preflight(bookingPayload(required, { pin: { lat: 17.385, lng: 78.4867 } }));

    for (const [pathName, token] of [['/booking/check', undefined], ['/customer/requests', customer]]) {
      const body = pathName === '/customer/requests'
        ? { ...bookingPayload(required), ...reviewed }
        : bookingPayload(required);
      const missing = await json(pathName, 400, { token, method: 'POST', body });
      assert.equal(missing.details['driverBooking.pickupPin'], 'Confirm a pickup pin.');
    }
    const outOfRange = await preflight(bookingPayload(required, { pin: { lat: 91, lng: 78 } }), 400);
    assert.equal(outOfRange.details['driverBooking.pickupPin'], 'Confirm valid pickup coordinates.');
    const notNumbers = await preflight(bookingPayload(required, { pin: { lat: '17.4', lng: null } }), 400);
    assert.equal(notNumbers.details['driverBooking.pickupPin'], 'Confirm valid pickup coordinates.');

    const pinned = bookingPayload(required, { pin: { lat: 17.385, lng: 78.4867 } });
    const request = (await submitBooking({ ...pinned, ...reviewed }, 201)).request;
    assert.deepEqual(request.driverBookingSnapshot.pickupPin, { lat: 17.385, lng: 78.4867 });

    await saveSettings((settings) => ({ ...settings, mapPickup: { enabled: false, pinRequired: false } }));
    const withoutMap = await publicDriver();
    const rejected = await preflight(bookingPayload(withoutMap, { pin: { lat: 17.385, lng: 78.4867 } }), 400);
    assert.equal(rejected.details['driverBooking.pickupPin'], 'Map pickup is unavailable. Enter the pickup address.');
    const addressOnlyPayload = bookingPayload(withoutMap);
    const addressOnly = (await submitBooking({ ...addressOnlyPayload, ...(await preflight(addressOnlyPayload)) }, 201)).request;
    assert.equal(addressOnly.driverBookingSnapshot.pickupPin, undefined);

    await saveSettings((settings) => ({ ...settings, mapPickup: { enabled: true, pinRequired: false } }));
  });

  it('AC-5: submitted requests keep the original choice ids and labels across renames and hides', async () => {
    const original = state.firstRequest;
    for (const token of [customer, admin]) {
      const pathName = token === admin ? '/admin/requests' : '/customer/requests';
      const requests = (await json(pathName, 200, { token })).requests;
      const stored = requests.find(({ id }) => id === original.id);
      assert.deepEqual(stored.driverBookingSnapshot.choices.tripType, { id: 'round_trip', label: 'Round trip' });
    }

    await saveSettings((settings) => {
      settings.tripType.choices[0].label = 'Return to pickup';
      settings.rider.choices[1].visible = false; // hide Add a contact
      return settings;
    });
    const current = await publicDriver();
    assert.equal(current.driverBookingSettings.tripType.choices[0].label, 'Return to pickup');
    assert.equal(current.driverBookingSettings.rider.choices.length, 1);

    const payload = bookingPayload(current, {
      choices: { ...defaultChoices(current.driverBookingSettings), tripType: 'round_trip' }
    });
    const reviewed = await preflight(payload);
    const next = (await submitBooking({ ...payload, ...reviewed }, 201)).request;
    assert.deepEqual(next.driverBookingSnapshot.choices.tripType, { id: 'round_trip', label: 'Return to pickup' });
    assert.equal(next.driverBookingSnapshot.revision, current.driverBookingSettings.revision);

    const requests = (await json('/customer/requests', 200, { token: customer })).requests;
    assert.deepEqual(requests.find(({ id }) => id === original.id).driverBookingSnapshot.choices.tripType,
      { id: 'round_trip', label: 'Round trip' });
  });

  it('AC-6: a settings save that wins the race blocks the submission from saving stale choices', async () => {
    const service = await publicDriver();
    const payload = bookingPayload(service, {
      choices: { ...defaultChoices(service.driverBookingSettings), tripType: 'round_trip' }
    });
    const reviewed = await preflight(payload);
    const requestsBefore = await countRequests();

    const external = await lockConnection();
    try {
      // Hold the exclusive row lock exactly as the admin save transaction does.
      await external.beginTransaction();
      await external.execute('SELECT id FROM services WHERE id = ? FOR UPDATE', [state.driverId]);

      const submission = submitBooking({ ...payload, ...reviewed }, 409);
      assert.ok(await stillPending(submission), 'submission must block while the settings save holds the row lock');

      // The settings save commits first: a new label and a bumped booking revision.
      const stored = await loadDriver();
      const raced = clone(stored.driverBookingSettings);
      const previousRevision = raced.revision;
      raced.tripType.choices[0].label = 'Race save';
      await external.execute(
        'UPDATE services SET driver_booking_settings = ?, driver_booking_revision = driver_booking_revision + 1 WHERE id = ?',
        [JSON.stringify({ ...raced, revision: undefined }), state.driverId]
      );
      await external.commit();

      const conflict = await submission;
      assert.equal(conflict.code, 'driver_booking_review_required');
      assert.equal(conflict.driverBookingSettings.tripType.choices[0].label, 'Race save');
      assert.equal(conflict.driverBookingSettings.revision, previousRevision + 1);
      assert.equal(await countRequests(), requestsBefore, 'no request may be created from the stale selection');
    } finally {
      await external.end();
    }
  });

  it('AC-6: a submission that wins the race commits its valid snapshot before the settings save', async () => {
    const service = await publicDriver();
    const payload = bookingPayload(service, {
      choices: { ...defaultChoices(service.driverBookingSettings), tripType: 'round_trip' }
    });
    const reviewed = await preflight(payload);
    const settingsBefore = clone(service.driverBookingSettings);
    const requestsBefore = await countRequests();

    const external = await lockConnection();
    try {
      // Hold the shared row lock exactly as the submission transaction does, so no
      // admin save can be granted while the submission reads, validates, and inserts.
      await external.beginTransaction();
      await external.execute('SELECT id FROM services WHERE id = ? LOCK IN SHARE MODE', [state.driverId]);

      const request = (await submitBooking({ ...payload, ...reviewed }, 201)).request;
      assert.equal(request.driverBookingSnapshot.choices.tripType.label, 'Race save',
        'the snapshot uses the settings live when the submission took its lock');
      assert.equal(request.driverBookingSnapshot.revision, settingsBefore.revision);

      const stored = await loadDriver();
      const slowSave = clone(stored.driverBookingSettings);
      slowSave.tripType.choices[0].label = 'Slow admin save';
      const competing = putService(200, { ...stored, driverBookingSettings: slowSave });
      assert.ok(await stillPending(competing), 'the settings save must block while the row lock is held');

      await external.commit();
      const saved = await competing;
      assert.equal(saved.service.driverBookingSettings.tripType.choices[0].label, 'Slow admin save');
      assert.equal(saved.service.driverBookingSettings.revision, settingsBefore.revision + 1);
      assert.equal(await countRequests(), requestsBefore + 1);

      // The raced request keeps its own labels; a new booking would see the new one.
      const history = (await json('/customer/requests', 200, { token: customer })).requests;
      assert.equal(history.find(({ id }) => id === request.id).driverBookingSnapshot.choices.tripType.label, 'Race save');
    } finally {
      await external.end();
    }
  });
});
