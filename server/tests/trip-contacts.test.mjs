// Durable regression coverage for booking sign in and saved trip contacts (spec 0008).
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

const CONTACT = { name: '  Sana Begum  ', phone: ' 98765 43210 ', city: '  Hyderabad  ' };
const OTHER = { name: 'Rider Ravi', phone: '9000012345', city: 'Gachibowli' };

const state = {};
let app, admin, customer, otherCustomer, areaId, origin, databaseCreated;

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
  for (const { username, password, role, displayName, phone } of [
    { username: 'admin', password: 'admin123', role: 'admin', displayName: 'Test admin' },
    { username: 'customer', password: 'customer123', role: 'customer', displayName: 'Test customer', phone: '+91 90000 00001' },
    { username: 'second', password: 'second123', role: 'customer', displayName: 'Second customer' }
  ]) {
    await query(
      'INSERT INTO users (username, password_hash, role, display_name, phone) VALUES (?, ?, ?, ?, ?)',
      [username, await hashPassword(password), role, displayName, phone ?? null]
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
        { key: 'pickup_address', label: 'Pickup address', type: 'textarea', required: true }
      ])
    ]
  );
}

async function request(pathName, status, { token, method = 'GET', body, account } = {}) {
  const response = await fetch(`${origin}/api${pathName}`, {
    method,
    headers: {
      ...(token && { authorization: `Bearer ${token}` }),
      ...(account !== undefined && { 'x-booking-customer-id': String(account) }),
      ...(body !== undefined && { 'content-type': 'application/json' })
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  assert.equal(response.status, status, `${method} ${pathName} → ${response.status} ${text}`);
  return data;
}

const json = (...args) => request(...args);
const login = (role, username, password) =>
  json('/auth/login', 200, { method: 'POST', body: { role, username, password } });
const listContacts = (status, owner = state.customerId) =>
  json('/customer/trip-contacts', status, { token: customer, account: owner });
const saveContact = (body, status = 201, owner = state.customerId) =>
  json('/customer/trip-contacts', status, { token: customer, method: 'POST', body, account: owner });
const removeContact = (id, status = 204, owner = state.customerId) =>
  json(`/customer/trip-contacts/${id}`, status, { token: customer, method: 'DELETE', account: owner });

async function driverAssist() {
  return (await json('/services', 200)).services.find(({ slug }) => slug === 'driver-assist');
}

function basicBooking(service, rider, answers = {}) {
  return {
    serviceId: service.id,
    areaId,
    quantity: 2,
    answers: { contact_phone: '9000012345', pickup_address: 'Fixture Pickup', ...answers },
    vehicle: {
      revision: service.driverVehicleOptions.revision,
      carTypeId: 'hatchback',
      transmissionId: 'manual',
      reviewedRateAmount: service.rateAmount
    },
    ...(rider && { rider })
  };
}

describe('Booking sign in and saved trip contacts (spec 0008)', () => {
  before(async () => {
    await createSchema();
    await seed();
    app = createApp().listen(0, '127.0.0.1');
    await once(app, 'listening');
    origin = `http://127.0.0.1:${app.address().port}`;
    admin = (await login('admin', 'admin', 'admin123')).token;
    const first = await login('customer', 'customer', 'customer123');
    customer = first.token;
    state.customerId = first.user.id;
    const second = await login('customer', 'second', 'second123');
    state.secondId = second.user.id;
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

  it('AC-5: only customers can list, save, or remove contacts, and every row is scoped to its owner', async () => {
    await json('/customer/trip-contacts', 403, { token: admin });
    await json('/customer/trip-contacts', 401, { method: 'GET' });

    const id = randomUUID();
    const saved = await saveContact({ id, ...CONTACT });
    assert.equal(saved.contact.id, id);
    assert.equal(saved.contact.name, CONTACT.name.trim());
    assert.equal(saved.contact.phone, CONTACT.phone.trim());
    assert.equal(saved.contact.city, CONTACT.city.trim());
    assert.ok(Number.isFinite(Date.parse(saved.contact.createdAt)));
    assert.ok(Number.isFinite(Date.parse(saved.contact.updatedAt)));
    assert.deepEqual(state.rowsForOwner, undefined);

    assert.deepEqual((await listContacts(200)).contacts, [saved.contact]);

    // The second account sees its own empty list and cannot touch the first's row.
    otherCustomer = (await login('customer', 'second', 'second123')).token;
    const secondList = await json('/customer/trip-contacts', 200, { token: otherCustomer, account: state.secondId });
    assert.deepEqual(secondList.contacts, []);
    await json(`/customer/trip-contacts/${id}`, 204, {
      token: otherCustomer, method: 'DELETE', account: state.secondId
    });
    assert.equal((await listContacts(200)).contacts.length, 1, 'another account cannot remove the row');
  });

  it('AC-2/AC-3: a save validates its fields and trims them, and a retried save is idempotent', async () => {
    const invalid = await saveContact({ id: randomUUID(), name: ' ', phone: '123456', city: '' }, 400);
    assert.ok(invalid.details.name);
    assert.ok(invalid.details.phone);
    assert.ok(invalid.details.city);
    assert.equal((await saveContact({ id: 'not-a-uuid', ...OTHER }, 400)).details.id,
      'Send a valid contact reference.');

    const id = randomUUID();
    const first = await saveContact({ id, ...OTHER });
    assert.equal(first.contact.name, OTHER.name);
    const retried = await saveContact({ id, ...OTHER }, 200);
    assert.deepEqual(retried.contact, first.contact);
    assert.equal((await listContacts(200)).contacts.filter(({ id: rowId }) => rowId === id).length, 1);

    // The same ID with different values is a conflict, never an overwrite.
    const conflict = await saveContact({ id, ...OTHER, name: 'Someone else' }, 409);
    assert.equal(conflict.code, 'trip_contact_conflict');
    assert.equal((await listContacts(200)).contacts.find(({ id: rowId }) => rowId === id).name, OTHER.name);

    // Contacts sort by name, then ID.
    const listed = (await listContacts(200)).contacts;
    assert.deepEqual(listed.map(({ name }) => name), listed.map(({ name }) => name).sort((a, b) => a.localeCompare(b, 'en')));
  });

  it('AC-4/AC-6: removal is durable, blocks a delayed retry, and keeps a submitted booking copy', async () => {
    const service = await driverAssist();
    const id = randomUUID();
    const contact = (await saveContact({ id, ...OTHER })).contact;
    // The saved contact ID has no role in request history: only the copy travels.
    const copy = { name: contact.name, phone: contact.phone, city: contact.city };

    // A booking made before the removal keeps its own rider copy.
    const payload = basicBooking(service, { kind: 'contact', ...contact });
    const booked = await json('/customer/requests', 201, {
      token: customer, method: 'POST', body: payload, account: state.customerId
    });
    assert.deepEqual(booked.request.driverBookingSnapshot.trip.riderContact, copy);

    await removeContact(id, 204);
    assert.equal((await listContacts(200)).contacts.some(({ id: rowId }) => rowId === id), false);
    assert.equal(await query('SELECT COUNT(*) AS count FROM customer_trip_contacts WHERE id = ?', [id])
      .then(([row]) => row.count), 0);

    // Absent, malformed, and another account's IDs share the safe response.
    await removeContact(id, 204);
    await json('/customer/trip-contacts/not-a-uuid', 400, {
      token: customer, method: 'DELETE', account: state.customerId
    });

    // A delayed retry of the original save can never restore the row.
    const retried = await saveContact({ id, ...OTHER }, 409);
    assert.equal(retried.code, 'trip_contact_removed');

    // The submitted booking is unchanged by the removal.
    const stored = (await json('/customer/requests', 200, { token: customer })).requests
      .find(({ id: requestId }) => requestId === booked.request.id);
    assert.deepEqual(stored.driverBookingSnapshot.trip.riderContact, copy);
  });

  it('AC-5: the account header is required on contact writes and checked on submissions', async () => {
    const id = randomUUID();
    await json('/customer/trip-contacts', 400, {
      token: customer, method: 'POST', body: { id, ...OTHER }
    });
    const changed = await json('/customer/trip-contacts', 403, {
      token: customer, method: 'POST', body: { id, ...OTHER }, account: state.secondId
    });
    assert.equal(changed.code, 'booking_account_changed');
    assert.equal(await query('SELECT COUNT(*) AS count FROM customer_trip_contacts WHERE id = ?', [id])
      .then(([row]) => row.count), 0);

    // Older clients that omit the header on the booking endpoints still work.
    const service = await driverAssist();
    const submission = basicBooking(service, { kind: 'self' });
    const saved = await json('/customer/requests', 201, {
      token: customer, method: 'POST', body: submission
    });
    assert.deepEqual(saved.request.driverBookingSnapshot.trip.riderContact,
      { name: 'Test customer', phone: '9000012345' });

    await json('/customer/requests', 403, {
      token: customer, method: 'POST', body: basicBooking(service, { kind: 'self' }), account: state.secondId
    });
  });

  it('AC-2: basic mode stores a self rider without a city and rejects an incomplete contact', async () => {
    const service = await driverAssist();
    const selfField = basicBooking(service, { kind: 'self', city: 'Never sent' });
    const saved = await json('/customer/requests', 201, {
      token: customer, method: 'POST', body: selfField, account: state.customerId
    });
    assert.deepEqual(saved.request.driverBookingSnapshot.trip.riderContact,
      { name: 'Test customer', phone: '9000012345' });
    assert.equal(Object.hasOwn(saved.request.driverBookingSnapshot.trip.riderContact, 'city'), false);

    const broken = basicBooking(service, { kind: 'contact', name: 'Ravi', phone: '123456', city: '' });
    const failure = await json('/customer/requests', 400, {
      token: customer, method: 'POST', body: broken, account: state.customerId
    });
    assert.ok(failure.details['rider.phone']);
    assert.ok(failure.details['rider.city']);

    // A check reports the same field errors, so the page can show them on Details.
    const checked = await json('/booking/check', 400, { method: 'POST', body: broken });
    assert.deepEqual(checked.details, failure.details);
  });

  it('AC-1/AC-5/AC-6: authenticated booking check enforces session, role, and owner rules while preserving public fallback', async () => {
    const service = await driverAssist();
    const withoutPhone = {
      serviceId: service.id,
      areaId,
      quantity: 2,
      answers: { pickup_address: 'Fixture Pickup' },
      vehicle: {
        revision: service.driverVehicleOptions.revision,
        carTypeId: 'hatchback',
        transmissionId: 'manual',
        reviewedRateAmount: service.rateAmount
      },
      rider: { kind: 'self' }
    };

    // Presence of owner header without valid token -> 401; admin token -> 403; wrong owner -> 403 booking_account_changed.
    await json('/booking/check', 401, { method: 'POST', body: withoutPhone, account: state.customerId });
    await json('/booking/check', 401, { method: 'POST', body: withoutPhone, token: 'not-a-token' });
    await json('/booking/check', 403, { method: 'POST', body: withoutPhone, token: admin });
    const changed = await json('/booking/check', 403, {
      method: 'POST', body: withoutPhone, token: customer, account: state.secondId
    });
    assert.equal(changed.code, 'booking_account_changed');

    // Public check with selfPhone requires a customer session.
    await json('/booking/check', 401, {
      method: 'POST', body: { ...withoutPhone, selfPhone: '9876543210' }
    });

    // Authenticated check succeeds for customer with valid account mobile and omits rider values.
    const checked = await json('/booking/check', 200, {
      method: 'POST', body: withoutPhone, token: customer, account: state.customerId
    });
    assert.equal(checked.ok, true);
    assert.equal(Object.hasOwn(checked, 'rider'), false);
    assert.equal(Object.hasOwn(checked, 'driverBookingSnapshot'), false);
  });

  it('AC-2/AC-5/AC-6: basic mode resolves self account mobile, conditional selfPhone, backup mobile, and legacy fallback', async () => {
    const service = await driverAssist();
    const baseSelf = {
      serviceId: service.id,
      areaId,
      quantity: 2,
      answers: { pickup_address: 'Fixture Pickup' },
      vehicle: {
        revision: service.driverVehicleOptions.revision,
        carTypeId: 'hatchback',
        transmissionId: 'manual',
        reviewedRateAmount: service.rateAmount
      },
      rider: { kind: 'self', city: 'Ignored' }
    };

    // Customer 1 has valid account phone '+91 90000 00001' -> uses it, ignores selfPhone, omits contact_phone answer.
    const selfChecked = await json('/booking/check', 200, {
      method: 'POST', body: { ...baseSelf, selfPhone: '123' }, token: customer, account: state.customerId
    });
    const selfBooked = await json('/customer/requests', 201, {
      method: 'POST',
      body: { ...baseSelf, quote: selfChecked.quote, selfPhone: '9999999999' },
      token: customer,
      account: state.customerId
    });
    assert.deepEqual(selfBooked.request.driverBookingSnapshot.trip.riderContact,
      { name: 'Test customer', phone: '+91 90000 00001' });
    assert.equal(Object.hasOwn(selfBooked.request.driverBookingSnapshot.trip.riderContact, 'city'), false);
    assert.equal(selfBooked.request.answers.some(({ key }) => key === 'contact_phone'), false);

    // Second customer has no account phone -> requires valid selfPhone, preserves trimmed formatting, leaves account unchanged.
    const missingSelfCheck = await json('/booking/check', 400, {
      method: 'POST', body: baseSelf, token: otherCustomer, account: state.secondId
    });
    assert.ok(missingSelfCheck.details.selfPhone);

    const secondBooked = await json('/customer/requests', 201, {
      method: 'POST',
      body: { ...baseSelf, quote: selfChecked.quote, selfPhone: ' 98765 11111 ' },
      token: otherCustomer,
      account: state.secondId
    });
    assert.deepEqual(secondBooked.request.driverBookingSnapshot.trip.riderContact,
      { name: 'Second customer', phone: '98765 11111' });
    assert.equal(secondBooked.request.answers.some(({ key }) => key === 'contact_phone'), false);
    assert.equal((await query('SELECT phone FROM users WHERE id = ?', [state.secondId]))[0].phone, null);

    // Contact booking with distinct account mobile stores backup contact_phone answer; same-digit or missing omits it.
    const contactPayload = {
      ...baseSelf,
      rider: { kind: 'contact', name: 'Asha', phone: '98765 43210', city: 'Hyderabad' }
    };
    const withBackup = await json('/customer/requests', 201, {
      method: 'POST',
      body: { ...contactPayload, quote: selfChecked.quote },
      token: customer,
      account: state.customerId
    });
    assert.deepEqual(withBackup.request.driverBookingSnapshot.trip.riderContact,
      { name: 'Asha', phone: '98765 43210', city: 'Hyderabad' });
    assert.deepEqual(withBackup.request.answers.find(({ key }) => key === 'contact_phone'),
      { key: 'contact_phone', label: 'Contact phone', type: 'phone', value: '+91 90000 00001' });

    const sameDigits = await json('/customer/requests', 201, {
      method: 'POST',
      body: {
        ...baseSelf,
        quote: selfChecked.quote,
        rider: { kind: 'contact', name: 'Self Digit', phone: '+919000000001', city: 'Hyderabad' }
      },
      token: customer,
      account: state.customerId
    });
    assert.equal(sameDigits.request.answers.some(({ key }) => key === 'contact_phone'), false);

    const noAccountBackup = await json('/customer/requests', 201, {
      method: 'POST',
      body: { ...contactPayload, quote: selfChecked.quote },
      token: otherCustomer,
      account: state.secondId
    });
    assert.equal(noAccountBackup.request.answers.some(({ key }) => key === 'contact_phone'), false);

    // Legacy caller sending empty contact_phone still hits old contact_phone validation.
    const legacyEmpty = await json('/customer/requests', 400, {
      method: 'POST',
      body: {
        ...baseSelf,
        answers: { pickup_address: 'Fixture Pickup', contact_phone: '' },
        quote: selfChecked.quote
      },
      token: customer,
      account: state.customerId
    });
    assert.ok(legacyEmpty.details.contact_phone);
  });

  it('AC-5 guest (spec 0013): public check uses modern rider rules without demanding legacy contact_phone, and submission still needs auth', async () => {
    const service = await driverAssist();
    const vehicle = {
      revision: service.driverVehicleOptions.revision,
      carTypeId: 'hatchback',
      transmissionId: 'manual',
      reviewedRateAmount: service.rateAmount
    };
    const modernSelf = {
      serviceId: service.id,
      quantity: 2,
      answers: {},
      vehicle,
      rider: { kind: 'self' }
    };

    // Legacy booking does not ask for an area. The modern rider form still
    // reports the future pickup address and self phone errors.
    const planCheck = await json('/booking/check', 400, { method: 'POST', body: modernSelf });
    assert.ok(planCheck.details.pickup_address);
    assert.equal(Object.hasOwn(planCheck.details, 'areaId'), false);
    assert.ok(planCheck.details.selfPhone);
    assert.equal(Object.hasOwn(planCheck.details, 'contact_phone'), false);

    // A complete guest contact check passes publicly; nothing is saved.
    const contactChecked = await json('/booking/check', 200, {
      method: 'POST',
      body: {
        ...modernSelf,
        areaId,
        answers: { pickup_address: 'Fixture Pickup' },
        rider: { kind: 'contact', name: 'Ravi', phone: '98765 43210', city: 'Hyderabad' }
      }
    });
    assert.equal(contactChecked.ok, true);

    // A complete guest self check still requires a phone (Details owns it).
    const selfCheck = await json('/booking/check', 400, {
      method: 'POST',
      body: { ...modernSelf, areaId, answers: { pickup_address: 'Fixture Pickup' } }
    });
    assert.ok(selfCheck.details.selfPhone);
    assert.equal(Object.hasOwn(selfCheck.details, 'contact_phone'), false);

    // The public route still refuses a guest selfPhone without a session.
    await json('/booking/check', 401, {
      method: 'POST',
      body: { ...modernSelf, areaId, answers: { pickup_address: 'Fixture Pickup' }, selfPhone: '9876543210' }
    });

    // Legacy callers that send answers.contact_phone keep the old validation.
    const legacyCheck = await json('/booking/check', 400, {
      method: 'POST',
      body: {
        ...modernSelf,
        areaId,
        answers: { pickup_address: 'Fixture Pickup', contact_phone: '' }
      }
    });
    assert.ok(legacyCheck.details.contact_phone);

    // No booking is created without auth, whatever the check returned.
    await json('/customer/requests', 401, {
      method: 'POST',
      body: {
        ...modernSelf,
        areaId,
        answers: { pickup_address: 'Fixture Pickup' },
        rider: { kind: 'contact', name: 'Ravi', phone: '98765 43210', city: 'Hyderabad' }
      }
    });
  });

  it('AC-2/AC-5/AC-6: structured mode uses current server phone, hides backup from active driver, and retries sent submissions', async () => {
    const adminService = (await json('/admin/services', 200, { token: admin })).services[0];
    const rates = { in_city: 100, mini_outstation: 200, outstation: 300 };
    const updatedSettings = {
      ...adminService.driverBookingSettings,
      tripArea: {
        ...adminService.driverBookingSettings.tripArea,
        choices: adminService.driverBookingSettings.tripArea.choices.map((choice) => ({
          ...choice,
          description: `Structured ${choice.id}`,
          ratePerKmPaise: rates[choice.id]
        }))
      }
    };
    await json(`/admin/services/${adminService.id}`, 200, {
      token: admin,
      method: 'PUT',
      body: {
        name: adminService.name,
        category: adminService.category,
        tagline: adminService.tagline,
        description: adminService.description,
        rateAmount: adminService.rateAmount,
        rateUnit: adminService.rateUnit,
        durationMinutes: adminService.durationMinutes,
        paymentTiming: adminService.paymentTiming,
        imageUrl: adminService.imageUrl,
        includes: adminService.includes,
        formFields: adminService.formFields,
        isActive: adminService.isActive,
        driverServiceRevision: adminService.driverServiceRevision,
        driverBookingSettings: updatedSettings
      }
    });

    await query(
      "INSERT INTO users (username, password_hash, role, display_name, is_active) VALUES ('driver1', ?, 'employee', 'Driver One', 1)",
      [await hashPassword('driver123')]
    );
    const [driverRow] = await query("SELECT id FROM users WHERE username = 'driver1'");
    await query(
      'INSERT INTO employee_services (employee_id, service_id, is_online) VALUES (?, ?, 1)',
      [driverRow.id, adminService.id]
    );
    const driverToken = (await login('employee', 'driver1', 'driver123')).token;

    const prevStructured = process.env.DRIVER_ASSIST_STRUCTURED_BOOKING;
    const prevCheckout = process.env.DRIVER_ASSIST_CHECKOUT;
    process.env.DRIVER_ASSIST_STRUCTURED_BOOKING = 'true';
    process.env.DRIVER_ASSIST_CHECKOUT = 'sandbox';
    try {
      const service = await driverAssist();
      assert.equal(service.driverBookingMode, 'structured');
      const baseStructured = (rider, riderContact) => ({
        serviceId: service.id,
        areaId,
        quantity: 2,
        pricingVersion: service.checkout.pricingVersion,
        checkoutTerms: service.checkout.terms,
        answers: {},
        vehicle: {
          revision: service.driverVehicleOptions.revision,
          carTypeId: 'hatchback',
          transmissionId: 'manual',
          reviewedRateAmount: service.rateAmount
        },
        driverBooking: {
          revision: service.driverBookingSettings.revision,
          choices: {
            timing: 'pickup_now',
            tripType: 'one_way',
            rider,
            tripArea: 'in_city',
            driverPreference: 'on_demand'
          },
          trip: {
            pickupAddress: 'Structured Pickup',
            destination: 'Structured Destination',
            ...(riderContact && { riderContact })
          }
        }
      });

      // Check before Review (no quote/paymentMethod) works authenticated with account phone.
      const checked = await json('/booking/check', 200, {
        method: 'POST', body: baseStructured('for_me'), token: customer, account: state.customerId
      });

      // Guest structured checks (spec 0013): a complete contact check passes
      // publicly, a Plan-shaped self check reports future errors without
      // legacy contact_phone, and submission still needs auth.
      const guestContact = await json('/booking/check', 200, {
        method: 'POST',
        body: baseStructured('add_contact', { name: 'Meera', phone: '98765 00000', city: 'Hyderabad' })
      });
      assert.equal(guestContact.ok, true);
      const guestPlan = baseStructured('for_me');
      delete guestPlan.areaId;
      guestPlan.driverBooking.trip.pickupAddress = '';
      guestPlan.driverBooking.trip.destination = '';
      const guestPlanCheck = await json('/booking/check', 400, { method: 'POST', body: guestPlan });
      assert.ok(guestPlanCheck.details['driverBooking.trip.pickupAddress']);
      assert.ok(guestPlanCheck.details['driverBooking.trip.destination']);
      assert.ok(guestPlanCheck.details.areaId);
      assert.ok(guestPlanCheck.details.selfPhone);
      assert.equal(Object.hasOwn(guestPlanCheck.details, 'contact_phone'), false);
      await json('/customer/requests', 401, {
        method: 'POST',
        body: {
          ...baseStructured('add_contact', { name: 'Meera', phone: '98765 00000', city: 'Hyderabad' }),
          submissionId: randomUUID(),
          quote: checked.quote,
          paymentMethod: 'offline'
        }
      });

      // Account phone updated on server after Review is used at first submission.
      await query('UPDATE users SET phone = ? WHERE id = ?', [' +91 91111 22222 ', state.customerId]);
      const submissionId = randomUUID();
      const selfPayload = {
        ...baseStructured('for_me'),
        submissionId,
        quote: checked.quote,
        paymentMethod: 'offline'
      };
      const booked = await json('/customer/requests', 201, {
        method: 'POST', body: selfPayload, token: customer, account: state.customerId
      });
      assert.deepEqual(booked.request.driverBookingSnapshot.trip.riderContact,
        { name: 'Test customer', phone: '+91 91111 22222' });
      assert.equal(booked.request.answers.some(({ key }) => key === 'contact_phone'), false);

      // Clearing account phone later still allows retrying the already-sent submissionId with same digest.
      await query('UPDATE users SET phone = NULL WHERE id = ?', [state.customerId]);
      const retried = await json('/customer/requests', 200, {
        method: 'POST', body: selfPayload, token: customer, account: state.customerId
      });
      assert.equal(retried.request.id, booked.request.id);

      // Next self submission with missing account phone returns 400 at selfPhone.
      const missingErr = await json('/customer/requests', 400, {
        method: 'POST',
        body: { ...baseStructured('for_me'), submissionId: randomUUID(), quote: checked.quote, paymentMethod: 'offline' },
        token: customer,
        account: state.customerId
      });
      assert.ok(missingErr.details.selfPhone);

      // Restore valid account phone and submit a contact booking; verify backup is stored for customer/dispatch and hidden from active driver.
      await query('UPDATE users SET phone = ? WHERE id = ?', ['+91 90000 00001', state.customerId]);
      const contactBooked = await json('/customer/requests', 201, {
        method: 'POST',
        body: {
          ...baseStructured('add_contact', { name: 'Meera', phone: '98765 00000', city: 'Hyderabad' }),
          submissionId: randomUUID(),
          quote: checked.quote,
          paymentMethod: 'offline'
        },
        token: customer,
        account: state.customerId
      });
      assert.deepEqual(contactBooked.request.answers.find(({ key }) => key === 'contact_phone'),
        { key: 'contact_phone', label: 'Contact phone', type: 'phone', value: '+91 90000 00001' });

      await json(`/admin/requests/${contactBooked.request.id}/assign`, 200, {
        token: admin, method: 'POST', body: { employeeId: driverRow.id }
      });
      const offer = (await json('/employee/assignments', 200, { token: driverToken })).pending
        .find(({ request }) => request.id === contactBooked.request.id);
      await json(`/employee/assignments/${offer.id}/accept`, 200, { token: driverToken, method: 'POST' });
      const active = (await json('/employee/assignments', 200, { token: driverToken })).active
        .find(({ request }) => request.id === contactBooked.request.id);
      assert.deepEqual(active.request.driverBookingSnapshot.trip.riderContact,
        { name: 'Meera', phone: '98765 00000', city: 'Hyderabad' });
      assert.equal(active.request.answers.some(({ key }) => key === 'contact_phone'), false);
    } finally {
      process.env.DRIVER_ASSIST_STRUCTURED_BOOKING = prevStructured;
      process.env.DRIVER_ASSIST_CHECKOUT = prevCheckout;
    }
  });
});
