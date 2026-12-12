// Durable regression coverage for the Driver Assist booking settings (spec 0001).
//
//   cd server && npm test
//
// The suite builds its own database from server/sql/schema.sql and seeds only
// fixtures, so it never touches the developer's local database. Point it at any
// disposable MySQL 8+ server with the OMA_TEST_DB_* variables (defaults below).

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { once } from 'node:events';
import { after, before, describe, it } from 'node:test';
import mysql from 'mysql2/promise';
import sharp from 'sharp';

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
    vehicle: {
      revision: service.driverVehicleOptions.revision,
      carTypeId: 'hatchback',
      transmissionId: 'manual',
      reviewedRateAmount: service.rateAmount
    },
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

  it('offers only Driver Assist for new bookings', async () => {
    // AUD-071: the admin catalog now lists every service (paused
    // generic rows included); booking still offers Driver Assist only.
    const { services: catalog } = await json('/admin/services', 200, { token: admin });
    assert.deepEqual(catalog.map(({ slug }) => slug), ['driver-assist', 'bodyguard']);
    const [otherService] = await query("SELECT id FROM services WHERE slug = 'bodyguard'");

    for (const [url, token] of [['/services', undefined], ['/customer/services', customer]]) {
      const { services } = await json(url, 200, { token });
      assert.deepEqual(services.map(({ slug }) => slug), ['driver-assist']);
    }

    const body = { serviceId: otherService.id };
    await json('/booking/check', 404, { method: 'POST', body });
    await submitBooking(body, 404);
    // AUD-071: create exists now, but a taken slug (here the Driver
    // Assist slug reused under a new name) is a 409, not a 404.
    const conflict = await json('/admin/services', 409, {
      token: admin,
      method: 'POST',
      body: { ...catalog[0], name: 'New service', paymentTiming: 'before_trip' }
    });
    assert.equal(conflict.code, 'service_slug_conflict');
    await json(`/admin/services/${catalog[0].id}`, 404, { token: admin, method: 'DELETE' });
    assert.deepEqual(await loadDriver(), catalog[0]);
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

  it('spec 0005: publishes default vehicle choices and atomically saves validated crops', async () => {
    const initial = await loadDriver();
    const { vehicleOptions } = initial.driverBookingSettings;
    assert.deepEqual(vehicleOptions.carTypes.map(({ id }) => id), ['hatchback', 'sedan', 'suv']);
    assert.deepEqual(vehicleOptions.transmissions.map(({ id }) => id), ['manual', 'automatic']);
    assert.ok(!initial.formFields.some(({ key }) => key === 'transmission'));
    assert.ok(!(await publicDriver()).formFields.some(({ key }) => key === 'transmission'));

    const crop = (await sharp({
      create: { width: 256, height: 256, channels: 3, background: '#37a' }
    }).png().toBuffer()).toString('base64');
    const update = clone(initial);
    const [hatchback] = update.driverBookingSettings.vehicleOptions.carTypes;
    hatchback.image = crop;
    update.rateAmount += 1;
    const failure = await putService(400, {
      ...update,
      driverBookingSettings: {
        ...update.driverBookingSettings,
        vehicleOptions: { ...vehicleOptions, carTypes: [{ ...hatchback, image: 'invalid!' }] }
      }
    });
    assert.ok(failure.details['driverBookingSettings.vehicleOptions.carTypes.0.image']);

    const oversized = { padding: 'x'.repeat(8 * 1024 * 1024) };
    await putService(403, oversized, customer);
    assert.match((await putService(413, oversized)).error, /smaller batches/);
    assert.equal((await loadDriver()).rateAmount, initial.rateAmount);

    const saved = (await putService(200, update)).service;
    assert.equal(saved.driverBookingSettings.revision, initial.driverBookingSettings.revision);
    assert.equal(saved.rateAmount, update.rateAmount);
    assert.equal((await putService(409, update)).code, 'driver_service_conflict');
    const adminImage = saved.driverBookingSettings.vehicleOptions.carTypes[0].imageUrl;
    const publicImage = (await publicDriver()).driverVehicleOptions.carTypes[0].imageUrl;
    const readImage = (url, token) => fetch(new URL(url, origin), {
      headers: token ? { Authorization: `Bearer ${token}` } : {}
    });
    assert.equal((await readImage(adminImage, customer)).status, 403);
    const response = await readImage(publicImage);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('content-type'), 'image/webp');
    const metadata = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
    assert.deepEqual([metadata.format, metadata.width, metadata.height], ['webp', 256, 256]);

    const reordered = clone(saved);
    reordered.driverBookingSettings.vehicleOptions.carTypes.reverse();
    const ordered = (await putService(200, reordered)).service;
    assert.equal(ordered.driverBookingSettings.revision, saved.driverBookingSettings.revision);
    const [stored] = await query('SELECT form_fields FROM services WHERE id = ?', [initial.id]);
    assert.ok((typeof stored.form_fields === 'string' ? JSON.parse(stored.form_fields) : stored.form_fields)
      .some(({ key }) => key === 'transmission'));

    const hide = clone(ordered);
    const hidden = hide.driverBookingSettings.vehicleOptions.carTypes.find(({ id }) => id === 'hatchback');
    hidden.visible = false;
    hidden.label = ' SEDAN ';
    assert.ok((await putService(400, hide)).details['driverBookingSettings.vehicleOptions.carTypes.2.label']);
    hidden.label = 'Hatchback';
    const hiddenSaved = (await putService(200, hide)).service;
    assert.equal(hiddenSaved.driverBookingSettings.revision, ordered.driverBookingSettings.revision + 1);
    assert.equal((await readImage(publicImage)).status, 404);
    assert.equal((await readImage(adminImage, admin)).status, 200);

    const clear = clone(hiddenSaved);
    const { carTypes } = clear.driverBookingSettings.vehicleOptions;
    carTypes.reverse();
    Object.assign(carTypes[0], { visible: true, image: crop });
    clear.rateAmount = initial.rateAmount;
    const replaced = (await putService(200, clear)).service;
    const replacement = replaced.driverBookingSettings.vehicleOptions.carTypes[0];
    assert.notEqual(replacement.imageUrl, adminImage);
    assert.equal((await readImage(adminImage, admin)).status, 404);
    assert.equal((await readImage(replacement.imageUrl, admin)).status, 200);
    replacement.image = null;
    const removed = (await putService(200, replaced)).service;
    assert.equal(removed.driverBookingSettings.revision, replaced.driverBookingSettings.revision);
    assert.equal((await query('SELECT COUNT(*) AS count FROM driver_vehicle_images'))[0].count, 0);
  });

  it('spec 0005: legacy booking rejects stale terms and keeps request labels after catalog edits', async () => {
    const service = await publicDriver();
    const vehicle = {
      revision: service.driverVehicleOptions.revision, carTypeId: 'hatchback',
      transmissionId: 'manual', reviewedRateAmount: service.rateAmount
    };
    const payload = {
      serviceId: service.id, areaId, quantity: 2,
      answers: {
        contact_phone: '9000012345', service_date: '2030-06-10', start_time: '08:00',
        pickup_location: { lat: 17, lng: 78 }, pickup_address: 'Fixture Pickup', transmission: 'ignored'
      }
    };
    assert.equal((await preflight(payload, 409)).code, 'booking_client_outdated');
    assert.ok((await preflight({ ...payload, vehicle: { ...vehicle, transmissionId: '' } }, 400)).details['vehicle.transmissionId']);
    const booked = { ...payload, vehicle };
    const reviewed = await preflight(booked);
    assert.deepEqual((await preflight({
      ...booked, vehicle: { ...vehicle, carTypeId: 'suv', transmissionId: 'automatic' }
    })).quote, reviewed.quote);

    const adminService = await loadDriver();
    const increased = (await putService(200, { ...adminService, rateAmount: service.rateAmount + 10 })).service;
    const conflict = await submitBooking({ ...booked, ...reviewed }, 409);
    assert.equal(conflict.code, 'driver_vehicle_terms_changed');
    assert.equal(conflict.quote.priceAmount, 2 * increased.rateAmount);
    assert.equal(conflict.driverVehicleOptions.revision, vehicle.revision);
    const refreshed = { ...booked, vehicle: { ...vehicle, reviewedRateAmount: increased.rateAmount } };
    const request = (await submitBooking({ ...refreshed, ...(await preflight(refreshed)) }, 201)).request;
    assert.deepEqual(request.driverBookingSnapshot, {
      vehicle: { carType: { id: 'hatchback', label: 'Hatchback' }, transmission: { id: 'manual', label: 'Manual' } }
    });
    assert.ok(!request.answers.some(({ key }) => key === 'transmission'));

    const removed = clone(increased);
    removed.rateAmount = service.rateAmount;
    removed.driverBookingSettings.vehicleOptions.carTypes.shift();
    const updated = (await putService(200, removed)).service;
    assert.ok((await preflight({
      ...booked, vehicle: { ...vehicle, revision: updated.driverBookingSettings.revision }
    }, 400)).details['vehicle.carTypeId']);
    const history = (await json('/customer/requests', 200, { token: customer })).requests;
    assert.deepEqual(history.find(({ id }) => id === request.id).driverBookingSnapshot, request.driverBookingSnapshot);

    // Directly restore the fixture defaults for the structured booking tests below.
    await query('UPDATE services SET driver_booking_settings = NULL, driver_service_revision = 1, driver_booking_revision = 1 WHERE id = ?', [service.id]);
  });

  it('spec 0005: vehicle edits validate ids, visibility, and the hourly rate, and mint fresh ids (AC-1, AC-2)', async () => {
    const service = await loadDriver();
    const { vehicleOptions } = service.driverBookingSettings;

    // Unknown, repeated, and cross group ids all demand a reload.
    const unknown = clone(service);
    unknown.driverBookingSettings.vehicleOptions.carTypes[0].id = 'unknown';
    assert.equal((await putService(400, unknown)).details['driverBookingSettings.vehicleOptions.carTypes.0.id'],
      'Reload the saved choices and try again.');

    const repeated = clone(service);
    repeated.driverBookingSettings.vehicleOptions.transmissions.push({
      ...clone(repeated.driverBookingSettings.vehicleOptions.transmissions[0]),
      label: 'Manual again'
    });
    assert.equal((await putService(400, repeated)).details['driverBookingSettings.vehicleOptions.transmissions.2.id'],
      'Reload the saved choices and try again.');

    const moved = clone(service);
    moved.driverBookingSettings.vehicleOptions.transmissions.unshift(
      moved.driverBookingSettings.vehicleOptions.carTypes.pop());
    assert.equal((await putService(400, moved)).details['driverBookingSettings.vehicleOptions.transmissions.0.id'],
      'Reload the saved choices and try again.');

    // An explicitly empty list and a list with nothing visible both fail.
    const empty = clone(service);
    empty.driverBookingSettings.vehicleOptions.transmissions = [];
    assert.equal((await putService(400, empty)).details['driverBookingSettings.vehicleOptions.transmissions'],
      'Keep at least one visible choice.');
    const hidden = clone(service);
    hidden.driverBookingSettings.vehicleOptions.carTypes = hidden.driverBookingSettings.vehicleOptions.carTypes
      .map((choice) => ({ ...choice, visible: false }));
    assert.equal((await putService(400, hidden)).details['driverBookingSettings.vehicleOptions.carTypes'],
      'Keep at least one visible choice.');

    // Driver Assist needs a positive whole rupee hourly rate.
    const zeroRate = clone(service);
    zeroRate.rateAmount = 0;
    assert.match((await putService(400, zeroRate)).details.rateAmount, /positive hourly rate/);
    const dailyRate = clone(service);
    dailyRate.rateUnit = 'day';
    assert.match((await putService(400, dailyRate)).details.rateAmount, /positive hourly rate/);

    const live = await loadDriver();
    assert.deepEqual(live.driverBookingSettings.vehicleOptions, vehicleOptions);
    assert.equal(live.rateAmount, service.rateAmount);

    // An omitted id creates a new choice with a server generated id.
    const created = clone(service);
    created.driverBookingSettings.vehicleOptions.transmissions.push({ label: 'CVT', visible: true });
    const createdSaved = (await putService(200, created)).service;
    const transmissions = createdSaved.driverBookingSettings.vehicleOptions.transmissions;
    assert.match(transmissions[2].id, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
    assert.equal(createdSaved.driverBookingSettings.revision, service.driverBookingSettings.revision + 1);
    assert.deepEqual((await publicDriver()).driverVehicleOptions.transmissions[2],
      { id: transmissions[2].id, label: 'CVT', imageUrl: null });

    // Recreating a deleted choice mints a new id instead of reusing the old one.
    const recreated = clone(createdSaved);
    recreated.driverBookingSettings.vehicleOptions.carTypes.splice(1, 1, { label: 'Sedan', visible: true });
    const recreatedSaved = (await putService(200, recreated)).service;
    const sedan = recreatedSaved.driverBookingSettings.vehicleOptions.carTypes[1];
    assert.notEqual(sedan.id, 'sedan');
    assert.match(sedan.id, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);

    // Remove the additions so the launch catalog backs the remaining tests.
    // Sedan returns as a fresh choice: its old id was retired by the recreation.
    const restored = clone(recreatedSaved);
    restored.driverBookingSettings.vehicleOptions.carTypes.splice(1, 1, { label: 'Sedan', visible: true });
    restored.driverBookingSettings.vehicleOptions.transmissions.pop();
    await putService(200, restored);
  });

  it('spec 0005: a failed save keeps the previous crop bytes and live lists (AC-3)', async () => {
    const service = await loadDriver();
    const crop = (color) => sharp({ create: { width: 256, height: 256, channels: 3, background: color } })
      .png().toBuffer();
    const withImage = clone(service);
    withImage.driverBookingSettings.vehicleOptions.carTypes[0].image =
      (await crop('#a37')).toString('base64');
    const published = (await putService(200, withImage)).service;
    const liveUrl = published.driverBookingSettings.vehicleOptions.carTypes[0].imageUrl;
    assert.match(liveUrl, /vehicle-images\/[0-9a-f-]{36}$/);
    assert.equal((await query('SELECT COUNT(*) AS count FROM driver_vehicle_images'))[0].count, 1);

    // One save carries a valid replacement crop and an invalid sibling label:
    // neither may land while the save fails.
    const mixed = clone(published);
    mixed.driverBookingSettings.vehicleOptions.carTypes[0].image =
      (await crop('#37a')).toString('base64');
    mixed.driverBookingSettings.vehicleOptions.carTypes[1].label = '   ';
    const failure = await putService(400, mixed);
    assert.ok(failure.details['driverBookingSettings.vehicleOptions.carTypes.1.label']);
    assert.equal((await query('SELECT COUNT(*) AS count FROM driver_vehicle_images'))[0].count, 1);
    const live = await loadDriver();
    assert.equal(live.driverBookingSettings.vehicleOptions.carTypes[0].imageUrl, liveUrl);
    assert.equal(live.driverBookingSettings.vehicleOptions.carTypes[1].label, 'Sedan');
    assert.equal(live.driverBookingSettings.revision, published.driverBookingSettings.revision);
    const served = await fetch(new URL(liveUrl, origin), { headers: { Authorization: `Bearer ${admin}` } });
    assert.equal(served.status, 200);
  });

  it('spec 0005: image refreshes keep bookings valid while hidden or renamed choices force re-review (AC-5, AC-6)', async () => {
    const service = await loadDriver();
    const initialRate = service.rateAmount;
    const publicOptions = (await publicDriver()).driverVehicleOptions;
    const vehicle = {
      revision: publicOptions.revision, carTypeId: 'hatchback',
      transmissionId: 'manual', reviewedRateAmount: initialRate
    };
    const payload = {
      serviceId: service.id, areaId, quantity: 2,
      answers: {
        contact_phone: '9000012345', service_date: '2030-06-10', start_time: '08:00',
        pickup_location: { lat: 17, lng: 78 }, pickup_address: 'Fixture Pickup'
      },
      vehicle
    };
    const reviewed = await preflight(payload);
    const original = (await submitBooking({ ...payload, ...reviewed }, 201)).request;
    assert.deepEqual(original.driverBookingSnapshot.vehicle, {
      carType: { id: 'hatchback', label: 'Hatchback' },
      transmission: { id: 'manual', label: 'Manual' }
    });

    // Replacing a thumbnail does not move the booking revision: the checked
    // booking still sends without re-review, and readers see the new image.
    const replaced = clone(await loadDriver());
    replaced.driverBookingSettings.vehicleOptions.carTypes[0].image =
      (await sharp({ create: { width: 256, height: 256, channels: 3, background: '#37a' } }).png().toBuffer())
        .toString('base64');
    const savedImage = (await putService(200, replaced)).service;
    assert.equal(savedImage.driverBookingSettings.revision, service.driverBookingSettings.revision);
    const refreshed = (await publicDriver()).driverVehicleOptions;
    assert.notEqual(refreshed.carTypes[0].imageUrl, publicOptions.carTypes[0].imageUrl);
    assert.equal(refreshed.revision, publicOptions.revision);
    const second = (await submitBooking({ ...payload, ...reviewed }, 201)).request;
    assert.deepEqual(second.driverBookingSnapshot.vehicle, original.driverBookingSnapshot.vehicle);

    // Hiding the selected car type requires a replacement on both endpoints.
    const hiding = clone(await loadDriver());
    hiding.driverBookingSettings.vehicleOptions.carTypes[0].visible = false;
    const hiddenSaved = (await putService(200, hiding)).service;
    const staleCheck = await preflight(payload, 409);
    assert.equal(staleCheck.code, 'driver_vehicle_terms_changed');
    assert.ok(!staleCheck.driverVehicleOptions.carTypes.some(({ id }) => id === 'hatchback'));
    assert.equal(staleCheck.driverVehicleOptions.revision, hiddenSaved.driverBookingSettings.revision);
    assert.equal(staleCheck.rateAmount, hiddenSaved.rateAmount);
    assert.equal((await submitBooking({ ...payload, ...reviewed }, 409)).code, 'driver_vehicle_terms_changed');

    // A rename keeps the id: new bookings record the new label while earlier
    // requests keep their saved one, for staff as well as the booker.
    const renaming = clone(await loadDriver());
    renaming.driverBookingSettings.vehicleOptions.carTypes[0].visible = true;
    renaming.driverBookingSettings.vehicleOptions.carTypes[0].label = 'City car';
    await putService(200, renaming);
    const current = await publicDriver();
    const currentVehicle = { ...vehicle, revision: current.driverVehicleOptions.revision };
    const renamedPayload = { ...payload, vehicle: currentVehicle };
    const renamed = (await submitBooking({ ...renamedPayload, ...(await preflight(renamedPayload)) }, 201)).request;
    assert.deepEqual(renamed.driverBookingSnapshot.vehicle.carType, { id: 'hatchback', label: 'City car' });

    const history = (await json('/customer/requests', 200, { token: customer })).requests;
    assert.deepEqual(history.find(({ id }) => id === original.id).driverBookingSnapshot.vehicle,
      original.driverBookingSnapshot.vehicle);
    const dispatch = (await json('/admin/requests', 200, { token: admin })).requests;
    assert.deepEqual(dispatch.find(({ id }) => id === original.id).driverBookingSnapshot.vehicle,
      original.driverBookingSnapshot.vehicle);

    // A stale hourly rate with an unbookable quantity offers no replacement quote.
    const bumped = (await putService(200, { ...(await loadDriver()), rateAmount: current.rateAmount + 50 })).service;
    const staleQuote = await submitBooking({
      ...payload, quantity: 0,
      vehicle: { ...currentVehicle, reviewedRateAmount: current.rateAmount }
    }, 409);
    assert.equal(staleQuote.code, 'driver_vehicle_terms_changed');
    assert.equal(staleQuote.quote, null);
    assert.equal(staleQuote.rateAmount, bumped.rateAmount);

    // Restore the pristine defaults for the remaining spec 0001 tests.
    await query('DELETE FROM driver_vehicle_images');
    await query(`UPDATE services SET driver_booking_settings = NULL, driver_service_revision = 1,
      driver_booking_revision = 1, rate_amount = ? WHERE id = ?`, [initialRate, state.driverId]);
  });

  it('spec 0005: crop validation rejects wrong dimensions, formats, and oversized inputs (AC-3)', async () => {
    const service = await loadDriver();
    const image = (width, height, format = 'png') =>
      sharp({ create: { width, height, channels: 3, background: '#37a' } })[format]().toBuffer();
    // Wraps a valid 256 by 256 PNG with one extra properly checksummed chunk,
    // placed just before IEND: a huge text chunk or an animation control chunk.
    const padPng = async (type, data) => {
      const png = await image(256, 256);
      const chunk = Buffer.alloc(12 + data.length);
      chunk.writeUInt32BE(data.length, 0);
      chunk.write(type, 4, 'ascii');
      data.copy(chunk, 8);
      chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), 8 + data.length);
      return Buffer.concat([png.subarray(0, png.length - 12), chunk, png.subarray(png.length - 12)]);
    };
    const rejections = [
      ['wrong dimensions', (await image(300, 300)).toString('base64')],
      ['wrong format', (await image(256, 256, 'jpeg')).toString('base64')],
      ['too many characters', 'A'.repeat(699_053)],
      ['invalid characters', 'a-b=c='],
      ['non canonical padding', 'AB=='],
      ['over 512 KiB decoded', (await padPng('tEXt', Buffer.from(`comment\0${'x'.repeat(600 * 1024)}`))).toString('base64')],
      ['animated png', (await padPng('acTL', Buffer.alloc(8))).toString('base64')]
    ];
    for (const [label, crop] of rejections) {
      const attempt = clone(service);
      attempt.driverBookingSettings.vehicleOptions.carTypes[0].image = crop;
      const failure = await putService(400, attempt);
      assert.equal(failure.details['driverBookingSettings.vehicleOptions.carTypes.0.image'],
        'Upload a static 256 by 256 PNG crop up to 512 KiB.', label);
    }
    assert.equal((await query('SELECT COUNT(*) AS count FROM driver_vehicle_images'))[0].count, 0);
  });

  it('spec 0005: requests saved before vehicle choices stay readable with their legacy answers (AC-6)', async () => {
    const [customerRow] = await query("SELECT id FROM users WHERE username = 'customer'");
    const [driver] = await query("SELECT id, name FROM services WHERE slug = 'driver-assist'");
    const legacy = (await query(
      `INSERT INTO service_requests
        (service_id, customer_id, service_name, price_amount, duration_minutes, answers, driver_booking_snapshot)
       VALUES (?, ?, ?, 698, 120, ?, ?)`,
      [
        driver.id, customerRow.id, driver.name,
        JSON.stringify([
          { key: 'transmission', label: 'Your car', type: 'select', value: 'Manual' },
          { key: 'contact_phone', label: 'Contact phone', type: 'phone', value: '9000012345' }
        ]),
        // A spec 0001 era snapshot: choice labels only, no vehicle section.
        JSON.stringify({ revision: 1, choices: { tripType: { id: 'round_trip', label: 'Round trip' } } })
      ]
    )).insertId;

    for (const token of [customer, admin]) {
      const pathName = token === admin ? '/admin/requests' : '/customer/requests';
      const stored = (await json(pathName, 200, { token })).requests.find(({ id }) => id === legacy);
      assert.equal(stored.answers.find(({ key }) => key === 'transmission')?.value, 'Manual');
      assert.deepEqual(stored.driverBookingSnapshot, {
        revision: 1, choices: { tripType: { id: 'round_trip', label: 'Round trip' } }
      });
      assert.equal(stored.driverBookingSnapshot.vehicle, undefined);
    }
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
      ['driverBookingSettings.tripArea', 'Keep every built-in category and use a unique ID for each added category.', (settings) => {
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

  it('updates a generic service through the generic editor path', async () => {
    // AUD-071: generic rows are editable now (slug unchanged, no
    // driver revisions/pricing); booking still rejects them (above).
    const driver = await loadDriver();
    const [bodyguard] = await query("SELECT * FROM services WHERE slug = 'bodyguard'");
    const updated = await json(`/admin/services/${bodyguard.id}`, 200, {
      token: admin, method: 'PUT', body: { ...driver, name: 'Updated service' }
    });
    assert.equal(updated.service.name, 'Updated service');
    assert.equal(updated.service.slug, 'bodyguard');
    await json(`/admin/services/invalid`, 404, {
      token: admin, method: 'PUT', body: { ...driver, name: 'Updated service' }
    });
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
      assert.equal(conflict.driverVehicleOptions.revision, previousRevision + 1);
      assert.equal(conflict.rateAmount, service.rateAmount);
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
      assert.deepEqual(request.driverBookingSnapshot.vehicle.carType, { id: 'hatchback', label: 'Hatchback' });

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
