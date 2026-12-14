// PIN-code pickup coverage (spec 0019): area mapping admin, signed
// postal proof, sole-code matching at check and submission, explicit
// staff review, submission recovery, and historical edits.
//
//   cd server && npm run test -- tests/pickup-postal.test.mjs
//
// Builds its own disposable database from server/sql/schema.sql on
// the isolated test MySQL (OMA_TEST_DB_*, port 3399) and never touches
// the development database.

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

const SECRET = Buffer.alloc(32, 7).toString('base64');
for (const [key, value] of Object.entries({
  DB_HOST: TEST_DB.host,
  DB_PORT: String(TEST_DB.port),
  DB_USER: TEST_DB.user,
  DB_PASSWORD: TEST_DB.password,
  DB_NAME: TEST_DB.database,
  DB_POOL_SIZE: '10',
  NODE_ENV: 'test',
  DRIVER_ASSIST_STRUCTURED_BOOKING: 'true',
  DRIVER_ASSIST_PICKUP_COVERAGE_REVIEW: 'true',
  DRIVER_ASSIST_PIN_CODE_COVERAGE: 'true',
  PICKUP_POSTAL_PROOF_SECRET: SECRET,
  LOCATIONIQ_SEARCH_TOKEN: 'test-token'
})) process.env[key] = value;
delete process.env.DRIVER_ASSIST_CHECKOUT;
delete process.env.LIVE_PAYMENTS_ENABLED;

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.join(here, '..');
const load = (file) => import(pathToFileURL(path.join(serverRoot, 'src', file)));

const [{ createApp }, { pool, query }, { hashPassword }, { config }, postal, sharedArea] = await Promise.all([
  load('app.js'), load('db.js'), load('auth.js'), load('config.js'), load('pickup-postal.js'),
  import(pathToFileURL(path.join(serverRoot, '..', 'shared', 'pickup-area.mjs')))
]);

let app, origin, databaseCreated;
let adminToken, customerToken, employeeToken, dispatchToken;
let customerId, employeeId, serviceId, dpAreaId, otherAreaId;
const FIXTURE_PASSWORD = 'fixture-pass-1';

const catalogChoices = (entries) => entries.map(([id, label]) => ({ id, label, visible: true }));
const structuredSettings = (pinRequired = false) => JSON.stringify({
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
  mapPickup: { enabled: true, pinRequired }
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

async function seedUser(username, role, displayName, area = null, adminRole = null) {
  const result = await query(
    `INSERT INTO users (username, password_hash, role, display_name, phone, area_id, admin_role)
     VALUES (?, ?, ?, ?, '+91 90000 00000', ?, ?)`,
    [username, await hashPassword(FIXTURE_PASSWORD), role, displayName, area, adminRole]
  );
  return result.insertId;
}

async function seed() {
  dpAreaId = (await query(`INSERT INTO areas (name) VALUES ('DP Area')`)).insertId;
  otherAreaId = (await query(`INSERT INTO areas (name) VALUES ('Other Area')`)).insertId;
  const driver = await query(
    `INSERT INTO services (slug, name, category, tagline, description, rate_amount, rate_unit,
       duration_minutes, payment_timing, image_url, includes, form_fields, driver_booking_settings, sort_order)
     VALUES ('driver-assist', 'Driver Assist', 'Drivers', 'tag', 'desc', 349, 'hour',
       120, 'Pay at booking', '/images/service-driver.jpg', '["Checked"]', '[]', ?, 1)`,
    [structuredSettings()]
  );
  serviceId = driver.insertId;
  await seedUser('pp-admin', 'admin', 'PP Admin');
  await seedUser('pp-dispatch', 'admin', 'PP Dispatch', null, 'dispatch');
  customerId = await seedUser('pp-customer', 'customer', 'PP Customer');
  employeeId = await seedUser('pp-employee', 'employee', 'PP Employee', otherAreaId);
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

function snapshotOf(row) {
  return typeof row.driver_booking_snapshot === 'string'
    ? JSON.parse(row.driver_booking_snapshot) : row.driver_booking_snapshot;
}

const point = (n) => ({ lat: 17.38 + n / 1000, lng: 78.48 + n / 1000 });
const mint = (coords, code, now) => postal.signPostalProof({ serviceId, ...coords }, code, undefined, now);

function pinPayload({ coords, proof, choice, address = '12 Palm Grove', extra = {} } = {}) {
  return {
    serviceId,
    quantity: 2,
    answers: {},
    vehicle: { revision: 1, reviewedRateAmount: 349, carTypeId: 'sedan', transmissionId: 'manual' },
    ...(proof !== undefined && { pickupPostalProof: proof }),
    ...(choice !== undefined && { requestPickupCoverageReview: choice }),
    ...extra,
    driverBooking: {
      revision: 1,
      choices: {
        timing: 'pickup_now', tripType: 'one_way', rider: 'for_me',
        tripArea: 'in_city', driverPreference: 'on_demand'
      },
      ...(coords && { pickupPin: { lat: coords.lat, lng: coords.lng } }),
      trip: { pickupAddress: address, destination: 'Airport Road 1' }
    }
  };
}

async function checkPin(options) {
  return raw('/booking/check', { token: customerToken, method: 'POST', body: pinPayload(options) });
}

async function submitPin(options, { submissionId = randomUUID(), reviewed } = {}) {
  const payload = pinPayload(options);
  const checked = await checkPin(options);
  const body = {
    ...payload,
    quote: checked.data?.quote,
    ratePerKmPaise: checked.data?.ratePerKmPaise,
    submissionId,
    ...(reviewed !== undefined
      ? { reviewedPickupCoverage: reviewed }
      : checked.data?.pickupCoverage && {
          reviewedPickupCoverage: {
            postalCode: checked.data.pickupCoverage.postalCode,
            status: checked.data.pickupCoverage.status,
            areaId: checked.data.pickupCoverage.areaId
          }
        })
  };
  const result = await raw('/customer/requests', { token: customerToken, method: 'POST', body });
  return { result, body, checked };
}

async function openJobIds() {
  const opened = await raw('/employee/open-requests', { token: employeeToken });
  assert.equal(opened.status, 200, JSON.stringify(opened.data));
  return opened.data.requests.map((request) => request.id);
}

async function areaById(id) {
  const listed = await raw('/admin/areas', { token: adminToken });
  assert.equal(listed.status, 200, JSON.stringify(listed.data));
  return listed.data.areas.find((area) => area.id === id);
}

describe('PIN-code pickup coverage (spec 0019)', () => {
  before(async () => {
    await createSchema();
    await seed();
    app = createApp().listen(0, '127.0.0.1');
    await once(app, 'listening');
    origin = `http://127.0.0.1:${app.address().port}`;
    adminToken = await login('admin', 'pp-admin');
    dispatchToken = await login('admin', 'pp-dispatch');
    customerToken = await login('customer', 'pp-customer');
    employeeToken = await login('employee', 'pp-employee');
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

  it('proof: signed codes verify only for the bound service, point, and window', () => {
    const key = Buffer.alloc(32, 3);
    const coords = { lat: 17.385, lng: 78.4867 };
    const proof = postal.signPostalProof({ serviceId: 9, ...coords }, '500001', key);
    assert.deepEqual(postal.verifyPostalProof(proof, { serviceId: 9, ...coords }, key),
      { ok: true, postalCode: '500001' });
    assert.equal(postal.verifyPostalProof(proof, { serviceId: 9, lat: 17.386, lng: coords.lng }, key).ok, false);
    assert.equal(postal.verifyPostalProof(proof, { serviceId: 10, ...coords }, key).ok, false);
    assert.equal(postal.verifyPostalProof('not-a-proof', { serviceId: 9, ...coords }, key).ok, false);
    assert.equal(postal.verifyPostalProof(proof, { serviceId: 9, ...coords }, Buffer.alloc(32, 4)).ok, false);

    const nullProof = postal.signPostalProof({ serviceId: 9, ...coords }, null, key);
    assert.deepEqual(postal.verifyPostalProof(nullProof, { serviceId: 9, ...coords }, key),
      { ok: true, postalCode: null });

    const stale = postal.signPostalProof({ serviceId: 9, ...coords }, '500001', key, Date.now() - 31 * 60 * 1000);
    assert.equal(postal.verifyPostalProof(stale, { serviceId: 9, ...coords }, key).ok, false);

    assert.equal(postal.postalProofKey()?.length, 32);
    assert.deepEqual(sharedArea.validatePostalCodes(['500002', ' 500001 ']), { ok: true, codes: ['500001', '500002'] });
    assert.equal(sharedArea.validatePostalCodes(['500001', '500001']).ok, false);
    assert.equal(sharedArea.validatePostalCodes(['012345']).ok, false);
    assert.equal(sharedArea.validatePostalCodes(['12345']).ok, false);
    assert.equal(sharedArea.validatePostalCodes([500001]).ok, false);
  });

  it('AC-1: areas own ascending PIN lists; duplicates, conflicts, and stale revisions refuse atomically', async () => {
    const created = await raw('/admin/areas', {
      token: adminToken, method: 'POST',
      body: { name: 'Pin Area A', postalCodes: ['500002', '500001'] }
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    assert.deepEqual(created.data.area.postalCodes, ['500001', '500002']);
    assert.equal(created.data.area.revision, 0);
    const areaA = created.data.area.id;

    const dupInList = await raw('/admin/areas', {
      token: adminToken, method: 'POST', body: { name: 'Pin Area Dup', postalCodes: ['500020', '500020'] }
    });
    assert.equal(dupInList.status, 400, JSON.stringify(dupInList.data));
    assert.ok(dupInList.data.details?.postalCodes);

    const invalid = await raw('/admin/areas', {
      token: adminToken, method: 'POST', body: { name: 'Pin Area Bad', postalCodes: ['012345'] }
    });
    assert.equal(invalid.status, 400, JSON.stringify(invalid.data));
    assert.ok(invalid.data.details?.postalCodes);

    const conflict = await raw('/admin/areas', {
      token: adminToken, method: 'POST', body: { name: 'Pin Area B', postalCodes: ['500001'] }
    });
    assert.equal(conflict.status, 409, JSON.stringify(conflict.data));
    assert.match(conflict.data.details?.postalCodes ?? '', /Pin Area A/);

    const mixed = await raw('/admin/areas', {
      token: adminToken, method: 'POST', body: { name: 'Pin Area B', postalCodes: ['500003', '500001'] }
    });
    assert.equal(mixed.status, 409, JSON.stringify(mixed.data));
    assert.equal(await areaById(areaA).then((area) => area.name), 'Pin Area A');
    const bRow = await query(`SELECT id FROM areas WHERE name = 'Pin Area B'`);
    assert.equal(bRow.length, 0, 'failed create persists no area');
    const freeRow = await query(`SELECT postal_code FROM area_postal_codes WHERE postal_code = '500003'`);
    assert.equal(freeRow.length, 0, 'failed create persists no free mapping');

    const patched = await raw(`/admin/areas/${areaA}`, {
      token: dispatchToken, method: 'PATCH',
      body: { name: 'Pin Area A', postalCodes: ['500001'], expectedRevision: 0 }
    });
    assert.equal(patched.status, 403, JSON.stringify(patched.data));

    const missingRevision = await raw(`/admin/areas/${areaA}`, {
      token: adminToken, method: 'PATCH',
      body: { name: 'Pin Area A', postalCodes: ['500001'] }
    });
    assert.equal(missingRevision.status, 400, JSON.stringify(missingRevision.data));
    assert.ok(missingRevision.data.details?.expectedRevision);

    const saved = await raw(`/admin/areas/${areaA}`, {
      token: adminToken, method: 'PATCH',
      body: { name: 'Pin Area A', postalCodes: ['500004', '500001'], expectedRevision: 0 }
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    assert.deepEqual(saved.data.area.postalCodes, ['500001', '500004']);
    assert.equal(saved.data.area.revision, 1);

    const stale = await raw(`/admin/areas/${areaA}`, {
      token: adminToken, method: 'PATCH',
      body: { name: 'Pin Area A', postalCodes: ['500001'], expectedRevision: 0 }
    });
    assert.equal(stale.status, 409, JSON.stringify(stale.data));
    assert.equal(stale.data.code, 'area_coverage_changed');
    assert.equal(stale.data.area.revision, 1);
    assert.deepEqual(stale.data.area.postalCodes, ['500001', '500004']);

    const plain = await raw('/admin/areas', { token: adminToken, method: 'POST', body: { name: 'Pin Area C' } });
    assert.equal(plain.status, 201, JSON.stringify(plain.data));
    assert.deepEqual(plain.data.area.postalCodes, []);
    const renameClash = await raw(`/admin/areas/${areaA}`, {
      token: adminToken, method: 'PATCH',
      body: { name: 'Pin Area C', postalCodes: ['500001', '500004'], expectedRevision: 1 }
    });
    assert.equal(renameClash.status, 409, JSON.stringify(renameClash.data));
    assert.ok(renameClash.data.details?.name);

    const [raceA, raceB] = await Promise.all([
      raw('/admin/areas', { token: adminToken, method: 'POST', body: { name: 'Race One', postalCodes: ['500030'] } }),
      raw('/admin/areas', { token: adminToken, method: 'POST', body: { name: 'Race Two', postalCodes: ['500030'] } })
    ]);
    assert.deepEqual([raceA.status, raceB.status].sort(), [201, 409], `${raceA.status} ${raceB.status}`);
    const raceRows = await query(`SELECT postal_code FROM area_postal_codes WHERE postal_code = '500030'`);
    assert.equal(raceRows.length, 1);
  });

  it('reverse lookup signs verified Indian codes and signed nulls; outages issue no proof', async () => {
    const realFetch = globalThis.fetch;
    const coords = point(40);
    const respond = (payload, status = 200) => async () => ({
      status, ok: status >= 200 && status < 300, json: async () => payload
    });
    try {
      globalThis.fetch = async (url, options) => String(url).includes('locationiq')
        ? respond({
            display_name: '12 Palm Grove, Hyderabad',
            address: { postcode: '500010', country_code: 'in', suburb: 'Banjara Hills' }
          })()
        : realFetch(url, options);
      const india = await raw('/booking/pickup/reverse', {
        method: 'POST', body: { serviceId, lat: coords.lat, lng: coords.lng }
      });
      assert.equal(india.status, 200, JSON.stringify(india.data));
      assert.equal(india.data.pickupPostalCode, '500010');
      assert.deepEqual(
        postal.verifyPostalProof(india.data.pickupPostalProof, { serviceId, ...coords }),
        { ok: true, postalCode: '500010' }
      );

      globalThis.fetch = async (url, options) => String(url).includes('locationiq')
        ? respond({ display_name: 'Somewhere', address: { postcode: '90210', country_code: 'us' } })()
        : realFetch(url, options);
      const foreign = await raw('/booking/pickup/reverse', {
        method: 'POST', body: { serviceId, lat: coords.lat, lng: coords.lng }
      });
      assert.equal(foreign.status, 200, JSON.stringify(foreign.data));
      assert.equal(foreign.data.pickupPostalCode, null);
      assert.deepEqual(
        postal.verifyPostalProof(foreign.data.pickupPostalProof, { serviceId, ...coords }),
        { ok: true, postalCode: null }
      );

      globalThis.fetch = async (url, options) => String(url).includes('locationiq')
        ? respond({}, 500)()
        : realFetch(url, options);
      const outage = await raw('/booking/pickup/reverse', {
        method: 'POST', body: { serviceId, lat: coords.lat, lng: coords.lng }
      });
      assert.equal(outage.status, 503, JSON.stringify(outage.data));
      assert.equal(outage.data.pickupPostalProof, undefined);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it('AC-3: a supported code routes by PIN alone even with a different locality and stale name/id fields', async () => {
    await query('INSERT INTO area_postal_codes (postal_code, area_id) VALUES (?, ?)', ['500010', dpAreaId]);
    const coords = point(41);
    const options = {
      coords, proof: mint(coords, '500010'),
      extra: { pickupAreaText: 'Totally Different Locality', areaId: otherAreaId }
    };
    const checked = await checkPin(options);
    assert.equal(checked.status, 200, JSON.stringify(checked.data));
    assert.deepEqual(checked.data.pickupCoverage,
      { postalCode: '500010', status: 'matched', areaId: dpAreaId, label: 'DP Area' });

    const { result } = await submitPin(options);
    assert.equal(result.status, 201, JSON.stringify(result.data));
    const row = await requestRow(result.data.request.id);
    assert.equal(Number(row.area_id), dpAreaId);
    assert.equal(row.pickup_postal_code, '500010');
    assert.equal(row.pickup_area_text, null);
    assert.equal(row.pickup_coverage_state, null);
    const snapshot = snapshotOf(row);
    assert.equal(snapshot.pickupCoverageMode, 'postal_code');
    assert.deepEqual(snapshot.pickupPin, { lat: coords.lat, lng: coords.lng });
    assert.equal(result.data.request.pickupPostalCode, '500010');

    const wrongPoint = await checkPin({ coords, proof: mint(point(42), '500010') });
    assert.equal(wrongPoint.status, 409, JSON.stringify(wrongPoint.data));
    assert.equal(wrongPoint.data.code, 'pickup_postal_proof_invalid');

    const tampered = await checkPin({ coords, proof: `${mint(coords, '500010').slice(0, -2)}aa` });
    assert.equal(tampered.status, 409, JSON.stringify(tampered.data));
    assert.equal(tampered.data.code, 'pickup_postal_proof_invalid');
  });

  it('AC-4: unsupported and missing codes need an explicit review choice and stay out of dispatch', async () => {
    const coords = point(43);
    const unsupported = await checkPin({ coords, proof: mint(coords, '500099') });
    assert.equal(unsupported.status, 422, JSON.stringify(unsupported.data));
    assert.equal(unsupported.data.code, 'pickup_staff_review_required');
    assert.deepEqual(unsupported.data.pickupCoverage,
      { postalCode: '500099', status: 'pending', areaId: null, label: '500099' });

    const pendingOptions = { coords, proof: mint(coords, '500099'), choice: true };
    const checkedPending = await checkPin(pendingOptions);
    assert.equal(checkedPending.status, 200, JSON.stringify(checkedPending.data));
    assert.equal(checkedPending.data.pickupCoverage.status, 'pending');

    const { result } = await submitPin(pendingOptions);
    assert.equal(result.status, 201, JSON.stringify(result.data));
    const row = await requestRow(result.data.request.id);
    assert.equal(row.pickup_coverage_state, 'pending');
    assert.equal(row.area_id, null);
    assert.equal(row.pickup_postal_code, '500099');
    assert.equal(row.pickup_area_text, null);
    assert.ok(!(await openJobIds()).includes(row.id), 'pending PIN booking must stay out of Open jobs');

    const decided = await raw(`/admin/requests/${row.id}/pickup-coverage`, {
      token: adminToken, method: 'POST', body: { decision: 'approve' }
    });
    assert.equal(decided.status, 200, JSON.stringify(decided.data));
    assert.ok((await openJobIds()).includes(row.id), 'approved PIN exception reaches Open jobs across areas');

    const nullCoords = point(44);
    const signedNull = await checkPin({ coords: nullCoords, proof: mint(nullCoords, null) });
    assert.equal(signedNull.status, 422, JSON.stringify(signedNull.data));
    assert.equal(signedNull.data.code, 'pickup_staff_review_required');
    assert.equal(signedNull.data.pickupCoverage.label, '12 Palm Grove');

    const missing = await submitPin({ coords: point(45), choice: true });
    assert.equal(missing.result.status, 201, JSON.stringify(missing.result.data));
    const missingRow = await requestRow(missing.result.data.request.id);
    assert.equal(missingRow.pickup_coverage_state, 'pending');
    assert.equal(missingRow.pickup_postal_code, null);
    assert.equal(snapshotOf(missingRow).pickupCoverageMode, 'postal_code');

    const expired = await checkPin({
      coords: point(46), choice: true,
      proof: mint(point(46), '500010', Date.now() - 31 * 60 * 1000)
    });
    assert.equal(expired.status, 409, JSON.stringify(expired.data));
    assert.equal(expired.data.code, 'pickup_postal_proof_invalid');

    const noPoint = await checkPin({ choice: true });
    assert.equal(noPoint.status, 200, JSON.stringify(noPoint.data));
    assert.equal(noPoint.data.pickupCoverage.status, 'pending');
    assert.equal(noPoint.data.pickupCoverage.postalCode, null);
  });

  it('AC-4: with review disabled unsupported and missing codes refuse at Location; a required pin stays keyed', async () => {
    const previous = config.pickupCoverageReviewEnabled;
    config.pickupCoverageReviewEnabled = false;
    try {
      const coords = point(47);
      const unsupported = await checkPin({ coords, proof: mint(coords, '500099'), choice: true });
      assert.equal(unsupported.status, 422, JSON.stringify(unsupported.data));
      assert.equal(unsupported.data.code, 'pickup_postal_code_unsupported');

      const missing = await checkPin({ coords: point(48), proof: mint(point(48), null), choice: true });
      assert.equal(missing.status, 422, JSON.stringify(missing.data));
      assert.equal(missing.data.code, 'pickup_postal_code_required');
    } finally {
      config.pickupCoverageReviewEnabled = previous;
    }

    await query('UPDATE services SET driver_booking_settings = ? WHERE id = ?', [structuredSettings(true), serviceId]);
    try {
      const noPoint = await checkPin({ choice: true });
      assert.equal(noPoint.status, 400, JSON.stringify(noPoint.data));
      assert.ok(noPoint.data.details?.['driverBooking.pickupPin'], JSON.stringify(noPoint.data));
    } finally {
      await query('UPDATE services SET driver_booking_settings = ? WHERE id = ?', [structuredSettings(false), serviceId]);
    }
  });

  it('AC-5: a changed mapping after Review refuses with the current result; missing reviewed coverage refuses too', async () => {
    const coords = point(49);
    const options = { coords, proof: mint(coords, '500010') };
    const wrongArea = await submitPin(options, {
      reviewed: { postalCode: '500010', status: 'matched', areaId: otherAreaId }
    });
    assert.equal(wrongArea.result.status, 409, JSON.stringify(wrongArea.result.data));
    assert.equal(wrongArea.result.data.code, 'pickup_coverage_changed');
    assert.deepEqual(wrongArea.result.data.pickupCoverage,
      { postalCode: '500010', status: 'matched', areaId: dpAreaId, label: 'DP Area' });

    const payload = {
      ...pinPayload(options),
      quote: wrongArea.checked.data.quote,
      ratePerKmPaise: wrongArea.checked.data.ratePerKmPaise,
      submissionId: randomUUID()
    };
    const unreviewed = await raw('/customer/requests', { token: customerToken, method: 'POST', body: payload });
    assert.equal(unreviewed.status, 409, JSON.stringify(unreviewed.data));
    assert.equal(unreviewed.data.code, 'pickup_coverage_changed');
  });

  it('AC-5: exact PIN retries recover the saved booking after a remap, checkout off and on', async () => {
    const coords = point(50);
    const options = { coords, proof: mint(coords, '500010') };
    const submissionId = randomUUID();
    const first = await submitPin(options, { submissionId });
    assert.equal(first.result.status, 201, JSON.stringify(first.result.data));
    const firstId = first.result.data.request.id;

    const noUuid = await raw('/customer/requests', {
      token: customerToken, method: 'POST',
      body: { ...first.body, submissionId: undefined }
    });
    assert.equal(noUuid.status, 400, JSON.stringify(noUuid.data));

    await query('UPDATE area_postal_codes SET area_id = ? WHERE postal_code = ?', [otherAreaId, '500010']);
    try {
      const retry = await raw('/customer/requests', { token: customerToken, method: 'POST', body: first.body });
      assert.equal(retry.status, 200, JSON.stringify(retry.data));
      assert.equal(retry.data.request.id, firstId);
      const rows = await query(
        'SELECT id FROM service_requests WHERE customer_id = ? AND submission_uuid = ?', [customerId, submissionId]
      );
      assert.equal(rows.length, 1, 'retry creates no duplicate');
      assert.equal(Number((await requestRow(firstId)).area_id), dpAreaId, 'saved routing is unchanged');
    } finally {
      await query('UPDATE area_postal_codes SET area_id = ? WHERE postal_code = ?', [dpAreaId, '500010']);
    }

    process.env.DRIVER_ASSIST_CHECKOUT = 'sandbox';
    try {
      const services = await raw('/services');
      const terms = services.data.services.find((entry) => entry.id === serviceId)?.checkout?.terms;
      assert.ok(terms, JSON.stringify(services.data));
      const checkoutOptions = {
        coords: point(51), proof: mint(point(51), '500010'),
        extra: { pricingVersion: 'hourly_v1', checkoutTerms: terms, paymentMethod: 'offline' }
      };
      const checkedOut = await submitPin(checkoutOptions);
      assert.equal(checkedOut.result.status, 201, JSON.stringify(checkedOut.result.data));
      const retry = await raw('/customer/requests', {
        token: customerToken, method: 'POST', body: checkedOut.body
      });
      assert.equal(retry.status, 200, JSON.stringify(retry.data));
      assert.equal(retry.data.request.id, checkedOut.result.data.request.id);
    } finally {
      delete process.env.DRIVER_ASSIST_CHECKOUT;
    }
  });

  it('AC-6: historical PIN edits keep saved routing after remap; address edits retain the point', async () => {
    await query(
      `INSERT INTO area_postal_codes (postal_code, area_id) VALUES ('500020', ?) ON DUPLICATE KEY UPDATE area_id = VALUES(area_id)`,
      [dpAreaId]
    );
    const coords = point(52);
    const { result } = await submitPin({ coords, proof: mint(coords, '500020') });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    const id = result.data.request.id;

    await query('UPDATE area_postal_codes SET area_id = ? WHERE postal_code = ?', [otherAreaId, '500020']);
    try {
      const noted = await raw(`/customer/requests/${id}/fields`, {
        token: customerToken, method: 'PATCH', body: { customerNote: 'Gate code 1234' }
      });
      assert.equal(noted.status, 200, JSON.stringify(noted.data));
      let row = await requestRow(id);
      assert.equal(Number(row.area_id), dpAreaId, 'edit keeps the saved area after remap');
      assert.equal(row.pickup_postal_code, '500020');
      assert.equal(snapshotOf(row).pickupCoverageMode, 'postal_code');

      const moved = await raw(`/customer/requests/${id}/fields`, {
        token: customerToken, method: 'PATCH', body: { pickupAddress: '99 New Street' }
      });
      assert.equal(moved.status, 200, JSON.stringify(moved.data));
      row = await requestRow(id);
      assert.equal(snapshotOf(row).trip.pickupAddress, '99 New Street');
      assert.deepEqual(snapshotOf(row).pickupPin, { lat: coords.lat, lng: coords.lng });
      assert.equal(Number(row.area_id), dpAreaId);
    } finally {
      await query('UPDATE area_postal_codes SET area_id = ? WHERE postal_code = ?', [dpAreaId, '500020']);
    }
  });

  it('locks: a share-locked PIN key (held or absent) makes the catalog write wait until commit', async () => {
    await query(
      `INSERT INTO area_postal_codes (postal_code, area_id) VALUES ('500060', ?) ON DUPLICATE KEY UPDATE area_id = VALUES(area_id)`,
      [dpAreaId]
    );
    const dp = await areaById(dpAreaId);
    const held = await pool.getConnection();
    try {
      await held.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      await held.beginTransaction();
      await held.execute(
        'SELECT area_id FROM area_postal_codes WHERE postal_code = ? LOCK IN SHARE MODE', ['500060']
      );
      let settled = false;
      const patchPromise = raw(`/admin/areas/${dpAreaId}`, {
        token: adminToken, method: 'PATCH',
        body: {
          name: dp.name,
          postalCodes: [...dp.postalCodes.filter((code) => code !== '500060')],
          expectedRevision: dp.revision
        }
      }).then((result) => { settled = true; return result; });
      await new Promise((resolve) => setTimeout(resolve, 500));
      assert.equal(settled, false, 'catalog write waits behind the share lock');
      await held.rollback();
      const patched = await patchPromise;
      assert.equal(patched.status, 200, JSON.stringify(patched.data));
    } finally {
      held.release();
    }

    const gap = await pool.getConnection();
    try {
      await gap.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      await gap.beginTransaction();
      await gap.execute(
        'SELECT area_id FROM area_postal_codes WHERE postal_code = ? LOCK IN SHARE MODE', ['500061']
      );
      const current = await areaById(dpAreaId);
      let settled = false;
      const patchPromise = raw(`/admin/areas/${dpAreaId}`, {
        token: adminToken, method: 'PATCH',
        body: { name: current.name, postalCodes: [...current.postalCodes, '500061'], expectedRevision: current.revision }
      }).then((result) => { settled = true; return result; });
      await new Promise((resolve) => setTimeout(resolve, 500));
      assert.equal(settled, false, 'catalog add waits behind the absent-key gap lock');
      await gap.rollback();
      const patched = await patchPromise;
      assert.equal(patched.status, 200, JSON.stringify(patched.data));
    } finally {
      gap.release();
    }
  });

  it('readiness: an invalid signing secret refuses new PIN checks and submissions with 503', async () => {
    const previous = config.pickupPostalProofSecret;
    config.pickupPostalProofSecret = 'short';
    try {
      const coords = point(53);
      const checked = await checkPin({ coords, proof: mint(coords, '500010') });
      // Minting above used the broken secret default too, so craft the
      // refusal proof-independently: readiness answers before proof use.
      assert.equal(checked.status, 503, JSON.stringify(checked.data));
      assert.equal(checked.data.code, 'pickup_pin_coverage_not_ready');
      const submitted = await raw('/customer/requests', {
        token: customerToken, method: 'POST', body: { ...pinPayload({ coords }), submissionId: randomUUID() }
      });
      assert.equal(submitted.status, 503, JSON.stringify(submitted.data));
      assert.equal(submitted.data.code, 'pickup_pin_coverage_not_ready');
    } finally {
      config.pickupPostalProofSecret = previous;
    }
  });

  it('readiness: legacy Driver Assist cannot bypass an enabled PIN code gate', async () => {
    const previous = process.env.DRIVER_ASSIST_STRUCTURED_BOOKING;
    process.env.DRIVER_ASSIST_STRUCTURED_BOOKING = 'false';
    try {
      const checked = await raw('/booking/check', {
        token: customerToken, method: 'POST', body: { serviceId, areaId: dpAreaId }
      });
      assert.equal(checked.status, 503, JSON.stringify(checked.data));
      assert.equal(checked.data.code, 'pickup_pin_coverage_not_ready');
    } finally {
      process.env.DRIVER_ASSIST_STRUCTURED_BOOKING = previous;
    }
  });

  it('flag off preserves typed-area booking behavior', async () => {
    const previous = config.pinCodeCoverageEnabled;
    config.pinCodeCoverageEnabled = false;
    try {
      const stalePinCheck = await checkPin({ proof: null });
      assert.equal(stalePinCheck.status, 409, JSON.stringify(stalePinCheck.data));
      assert.equal(stalePinCheck.data.code, 'pickup_coverage_changed');
      const payload = {
        serviceId, quantity: 2, answers: {}, pickupAreaText: 'DP Area',
        vehicle: { revision: 1, reviewedRateAmount: 349, carTypeId: 'sedan', transmissionId: 'manual' },
        driverBooking: {
          revision: 1,
          choices: {
            timing: 'pickup_now', tripType: 'one_way', rider: 'for_me',
            tripArea: 'in_city', driverPreference: 'on_demand'
          },
          trip: { pickupAddress: '12 Palm Grove', destination: 'Airport Road 1' }
        }
      };
      const checked = await raw('/booking/check', { token: customerToken, method: 'POST', body: payload });
      assert.equal(checked.status, 200, JSON.stringify(checked.data));
      assert.deepEqual(checked.data.pickupArea, { status: 'matched', areaId: dpAreaId, label: 'DP Area' });
      const booked = await raw('/customer/requests', {
        token: customerToken, method: 'POST',
        body: {
          ...payload, quote: checked.data.quote, ratePerKmPaise: checked.data.ratePerKmPaise,
          reviewedPickupArea: { status: 'matched', areaId: dpAreaId }
        }
      });
      assert.equal(booked.status, 201, JSON.stringify(booked.data));
      const row = await requestRow(booked.data.request.id);
      assert.equal(row.pickup_postal_code, null);
      assert.equal(snapshotOf(row).pickupCoverageMode, undefined);
    } finally {
      config.pinCodeCoverageEnabled = previous;
    }
  });
});
