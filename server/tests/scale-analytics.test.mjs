// Durable coverage for Batch 7 (AUD-017 analytics/export, AUD-018 bounded
// lists, AUD-040 admin booking correction + internal notes).
//
//   cd server && OMA_TEST_DB_PASSWORD= npm run test -- tests/scale-analytics.test.mjs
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
delete process.env.DRIVER_ASSIST_STRUCTURED_BOOKING;
delete process.env.DRIVER_ASSIST_CHECKOUT;

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.join(here, '..');
const load = (file) => import(pathToFileURL(path.join(serverRoot, 'src', file)));

const [{ createApp }, { pool, query }, { hashPassword }] = await Promise.all([
  load('app.js'), load('db.js'), load('auth.js')
]);

let app, origin, databaseCreated, serviceId, areaAId, areaBId;
let adminToken, customerTokenA, pageCustomerToken;
let adminId, employeeA, employeeB, customerA, pageCustomer;
const FIXTURE_PASSWORD = 'fixture-pass-1';

const FORM_FIELDS = [
  { key: 'contact_phone', label: 'Contact phone', type: 'phone', required: true },
  { key: 'service_date', label: 'Date', type: 'date', required: true },
  { key: 'start_time', label: 'Start time', type: 'time', required: true },
  { key: 'pickup_address', label: 'Pickup / street address', type: 'text', required: true },
  { key: 'pickup_apartment', label: 'Apartment / home name and floor', type: 'text', required: false },
  { key: 'pickup_landmark', label: 'Landmark', type: 'text', required: false },
  { key: 'destination', label: 'Destination', type: 'text', required: false }
];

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
       duration_minutes, payment_timing, image_url, includes, form_fields, sort_order)
     VALUES ('driver-assist', 'Driver Assist', 'Drivers', 'tag', 'desc', 349, 'hour',
       120, 'Pay at booking', '/images/service-driver.jpg', ?, ?, 1)`,
    [JSON.stringify(['Checked']), JSON.stringify(FORM_FIELDS)]
  );
  serviceId = service.insertId;
  areaAId = (await query("INSERT INTO areas (name) VALUES ('Scale Area')")).insertId;
  areaBId = (await query("INSERT INTO areas (name) VALUES ('Analytics Area')")).insertId;

  adminId = await seedUser({ username: 'scale-admin', role: 'admin', displayName: 'Scale Admin', phone: '+91 90000 99999' });
  employeeA = await seedUser({ username: 'scale-driver-a', role: 'employee', displayName: 'Scale Driver A', phone: '+91 90000 33333', areaId: areaAId });
  employeeB = await seedUser({ username: 'scale-driver-b', role: 'employee', displayName: 'Scale Driver B', phone: '+91 90000 44444' });
  customerA = await seedUser({ username: 'scale-customer-a', role: 'customer', displayName: 'Scale Customer A', phone: '+91 90000 11111', areaId: areaAId });
  pageCustomer = await seedUser({ username: 'page-customer', role: 'customer', displayName: 'Page Customer', phone: '+91 90000 55555' });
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

async function rawText(pathName, { token } = {}) {
  const response = await fetch(`${origin}/api${pathName}`, {
    headers: { ...(token && { authorization: `Bearer ${token}` }) }
  });
  return { status: response.status, headers: response.headers, text: await response.text() };
}

async function login(role, username) {
  const body = role === 'customer'
    ? { role, identifier: username, password: FIXTURE_PASSWORD }
    : { role, username, password: FIXTURE_PASSWORD };
  const signed = await raw('/auth/login', { method: 'POST', body });
  assert.equal(signed.status, 200, JSON.stringify(signed.data));
  return signed.data.token;
}

async function makeBooking({
  customer = customerA,
  price = 1000,
  duration = 120,
  quote = null,
  answers = [],
  snapshot = null,
  paymentMethod = 'offline',
  paymentStatus = 'offline_due',
  paymentStaffAt = null,
  employee = null,
  areaId = null,
  status = 'new',
  createdAt = null,
  updatedAt = null
} = {}) {
  const columns = [
    'service_id', 'customer_id', 'service_name', 'price_amount', 'duration_minutes', 'quote',
    'answers', 'driver_booking_snapshot', 'payment_method', 'payment_status', 'payment_staff_at',
    'assigned_employee_id', 'area_id', 'status'
  ];
  const values = [
    serviceId, customer, 'Driver Assist', price, duration,
    quote ? JSON.stringify(quote) : null,
    JSON.stringify(answers),
    snapshot ? JSON.stringify(snapshot) : null,
    paymentMethod, paymentStatus, paymentStaffAt, employee, areaId, status
  ];
  if (createdAt) { columns.push('created_at'); values.push(createdAt); }
  if (updatedAt) { columns.push('updated_at'); values.push(updatedAt); }
  const result = await query(
    `INSERT INTO service_requests (${columns.join(', ')})
     VALUES (${columns.map(() => '?').join(', ')})`,
    values
  );
  return result.insertId;
}

let editableBookingId, paidBookingId, repriceBookingId, completedBookingId, assignedBookingId;

function legacyAnswers(overrides = {}) {
  const values = {
    contact_phone: '+91 90000 11111',
    service_date: '2026-12-20',
    start_time: '10:00',
    pickup_address: '12 Old Street, Banjara Hills',
    destination: 'Airport',
    ...overrides
  };
  return Object.entries(values).map(([key, value]) => ({
    key,
    label: key.replaceAll('_', ' '),
    type: key === 'contact_phone' ? 'phone' : (key === 'service_date' ? 'date' : (key === 'start_time' ? 'time' : 'text')),
    value
  }));
}

const LEGACY_SNAPSHOT = {
  vehicle: {
    carType: { id: 'sedan', label: 'Sedan' },
    transmission: { id: 'manual', label: 'Manual' }
  },
  trip: { riderContact: { name: 'Rider One', phone: '9876543210', city: 'Hyderabad' } }
};

const LEGACY_QUOTE = { rateUnit: 'hour', rateAmount: 349, quantity: 2, priceAmount: 698, durationMinutes: 120 };

describe('Batch 7 scale, analytics, and booking correction', () => {
  before(async () => {
    await createSchema();
    await seed();
    app = createApp().listen(0, '127.0.0.1');
    await once(app, 'listening');
    origin = `http://127.0.0.1:${app.address().port}`;
    adminToken = await login('admin', 'scale-admin');
    customerTokenA = await login('customer', 'scale-customer-a');
    pageCustomerToken = await login('customer', 'page-customer');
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

  it('AUD-018: admin and customer request lists paginate by cursor without overlap or gaps', async () => {
    const seededIds = [];
    const baseMs = Date.parse('2026-12-01T00:00:00Z');
    for (let index = 0; index < 250; index += 1) {
      const createdAt = new Date(baseMs + index * 60_000).toISOString().slice(0, 19).replace('T', ' ');
      seededIds.push(await makeBooking({
        customer: pageCustomer, price: 500, status: 'new', createdAt, areaId: areaAId
      }));
    }

    async function adminPages() {
      const pages = [];
      let cursor = null;
      do {
        const suffix = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
        const page = await raw(`/admin/requests?search=page-customer&limit=100${suffix}`, { token: adminToken });
        assert.equal(page.status, 200, JSON.stringify(page.data));
        pages.push(page.data);
        cursor = page.data.nextCursor;
      } while (cursor);
      return pages;
    }

    const pages = await adminPages();
    assert.deepEqual(pages.map((page) => page.requests.length), [100, 100, 50]);
    assert.equal(pages[0].limit, 100);
    assert.ok(pages[0].nextCursor, 'page 1 carries a cursor');
    assert.equal(pages[2].nextCursor, null, 'last page ends the walk');
    const seen = pages.flatMap((page) => page.requests.map((request) => request.id));
    assert.equal(new Set(seen).size, 250, 'pages are disjoint');
    assert.deepEqual(new Set(seen), new Set(seededIds), 'pages are complete');
    assert.deepEqual(seen, [...seededIds].reverse(), 'newest first across pages');

    // Legacy shape without pagination params is capped internally at 200.
    const legacy = await raw('/admin/requests?search=page-customer', { token: adminToken });
    assert.equal(legacy.status, 200, JSON.stringify(legacy.data));
    assert.equal(legacy.data.requests.length, 200, 'legacy callers see the 200-row cap');
    assert.equal(legacy.data.nextCursor, undefined, 'legacy shape gains no cursor field');

    // Limit above the maximum clamps to 200.
    const clamped = await raw('/admin/requests?search=page-customer&limit=999', { token: adminToken });
    assert.equal(clamped.data.limit, 200);
    assert.equal(clamped.data.requests.length, 200);
    assert.ok(clamped.data.nextCursor);

    // The customer list uses the same scheme over the customer's own rows.
    const customerPages = [];
    let customerCursor = null;
    do {
      const suffix = customerCursor ? `&cursor=${encodeURIComponent(customerCursor)}` : '';
      const page = await raw(`/customer/requests?limit=100${suffix}`, { token: pageCustomerToken });
      assert.equal(page.status, 200, JSON.stringify(page.data));
      customerPages.push(page.data);
      customerCursor = page.data.nextCursor;
    } while (customerCursor);
    assert.deepEqual(customerPages.map((page) => page.requests.length), [100, 100, 50]);
    const customerSeen = customerPages.flatMap((page) => page.requests.map((request) => request.id));
    assert.equal(new Set(customerSeen).size, 250, 'customer pages are disjoint');
    assert.deepEqual(customerSeen, [...seededIds].reverse(), 'customer pages are complete and newest first');
  });

  it('AUD-018: admin delta poll returns only rows changed since the watermark', async () => {
    const deltaCustomer = await seedUser({
      username: 'delta-customer', role: 'customer', displayName: 'Delta Customer', phone: '+91 90000 77778'
    });
    const stamp = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
    const baseMs = Date.parse('2026-12-05T00:00:00Z');
    const unchangedId = await makeBooking({
      customer: deltaCustomer, price: 500, status: 'new', areaId: areaAId,
      createdAt: stamp(baseMs), updatedAt: stamp(baseMs + 60_000)
    });
    const changedId = await makeBooking({
      customer: deltaCustomer, price: 500, status: 'new', areaId: areaAId,
      createdAt: stamp(baseMs + 120_000), updatedAt: stamp(baseMs + 180_000)
    });
    const since = encodeURIComponent(stamp(baseMs + 120_000));

    const delta = await raw(`/admin/requests?search=delta-customer&since=${since}`, { token: adminToken });
    assert.equal(delta.status, 200, JSON.stringify(delta.data));
    assert.deepEqual(
      delta.data.requests.map((request) => request.id), [changedId],
      'only the row changed since the watermark is returned'
    );
    assert.match(delta.data.syncCursor, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);

    // A later write bumps updated_at (ON UPDATE CURRENT_TIMESTAMP), so the
    // previously unchanged row now joins the delta.
    await query("UPDATE service_requests SET status = 'assigned' WHERE id = ?", [unchangedId]);
    const afterWrite = await raw(`/admin/requests?search=delta-customer&since=${since}`, { token: adminToken });
    assert.equal(afterWrite.status, 200, JSON.stringify(afterWrite.data));
    assert.deepEqual(
      afterWrite.data.requests.map((request) => request.id), [changedId, unchangedId]
    );

    // A watermark past every row yields an empty delta, not an error.
    const quiet = await raw('/admin/requests?search=delta-customer&since=2999-01-01%2000%3A00%3A00', { token: adminToken });
    assert.equal(quiet.status, 200, JSON.stringify(quiet.data));
    assert.deepEqual(quiet.data.requests, []);
    assert.ok(quiet.data.syncCursor);

    const invalid = await raw('/admin/requests?since=banana', { token: adminToken });
    assert.equal(invalid.status, 400);
    assert.ok(invalid.data.details?.since);
  });

  it('AUD-018: payouts paginate in unpaid-first order without overlap or gaps', async () => {
    const bookedIds = [];
    for (let index = 0; index < 12; index += 1) {
      bookedIds.push(await makeBooking({
        status: 'completed', paymentMethod: 'online', paymentStatus: 'paid',
        employee: employeeA, price: 1000
      }));
    }
    const paidIds = bookedIds.slice(8);
    for (const bookedId of paidIds) {
      await query(
        'INSERT INTO employee_payouts (request_id, employee_id, recorded_by, amount) VALUES (?, ?, ?, ?)',
        [bookedId, employeeA, adminId, '800.00']
      );
    }
    const expectedOrder = [
      ...bookedIds.slice(0, 8).reverse(),
      ...[...paidIds].reverse()
    ];

    const pages = [];
    let cursor = null;
    do {
      const suffix = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
      const page = await raw(`/admin/payouts?limit=5${suffix}`, { token: adminToken });
      assert.equal(page.status, 200, JSON.stringify(page.data));
      pages.push(page.data);
      cursor = page.data.nextCursor;
    } while (cursor);
    assert.deepEqual(pages.map((page) => page.payouts.length), [5, 5, 2]);
    const seen = pages.flatMap((page) => page.payouts.map((job) => job.id));
    assert.deepEqual(seen, expectedOrder, 'unpaid jobs first, then paid, each newest first');

    const legacy = await raw('/admin/payouts', { token: adminToken });
    assert.equal(legacy.data.payouts.length, 12, 'legacy payouts shape still returns the capped list');
    assert.equal(legacy.data.nextCursor, undefined);
  });

  it('AUD-017: analytics aggregates match seeded bookings, assignments, and payments', async () => {
    const b1 = await makeBooking({
      status: 'completed', paymentMethod: 'offline', paymentStatus: 'paid', paymentStaffAt: '2026-11-10 12:00:00',
      price: 1000, employee: employeeA, areaId: areaAId,
      createdAt: '2026-11-10 09:00:00', updatedAt: '2026-11-10 11:00:00'
    });
    const b2 = await makeBooking({
      status: 'completed', paymentMethod: 'online', paymentStatus: 'paid',
      price: 500, employee: employeeA, areaId: areaBId,
      createdAt: '2026-11-10 10:00:00', updatedAt: '2026-11-10 12:00:00'
    });
    await query(
      `INSERT INTO driver_payment_attempts
         (payment_id, request_id, amount_paise, currency, status, provider_created_at, capture_verified_at)
       VALUES (?, ?, ?, 'INR', 'captured', ?, ?)`,
      ['pay_scale_b2', b2, 50000, '2026-11-11 08:00:00', '2026-11-11 09:00:00']
    );
    const b3 = await makeBooking({
      status: 'new', price: 700, areaId: areaAId, createdAt: '2026-11-11 08:00:00'
    });
    await makeBooking({
      status: 'cancelled', paymentMethod: 'online', paymentStatus: 'refund_due',
      price: 900, areaId: areaBId, createdAt: '2026-11-12 08:00:00'
    });
    await makeBooking({
      status: 'completed', paymentMethod: 'offline', paymentStatus: 'paid', paymentStaffAt: '2026-11-12 15:00:00',
      price: 300, employee: employeeB, areaId: areaAId,
      createdAt: '2026-11-12 09:00:00', updatedAt: '2026-11-12 10:00:00'
    });
    const b4Request = (await query("SELECT id FROM service_requests WHERE status = 'cancelled' AND price_amount = 900 ORDER BY id DESC LIMIT 1"))[0].id;

    async function assign(requestId, employeeId, status, assignedAt, note = null) {
      await query(
        `INSERT INTO request_assignments (request_id, employee_id, assigned_by, status, note, assigned_at, responded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [requestId, employeeId, adminId, status, note, assignedAt, assignedAt]
      );
    }
    await assign(b1, employeeA, 'accepted', '2026-11-10 09:30:00');
    await assign(b3, employeeB, 'declined', '2026-11-11 08:20:00', 'Busy');
    await assign(b4Request, employeeA, 'cancelled', '2026-11-12 08:10:00', 'Offer expired');
    const b5Request = (await query(
      "SELECT id FROM service_requests WHERE status = 'completed' AND price_amount = 300 ORDER BY id DESC LIMIT 1"
    ))[0].id;
    await assign(b5Request, employeeB, 'accepted', '2026-11-12 09:30:00');

    const analytics = await raw('/admin/analytics?from=2026-11-10&to=2026-11-12', { token: adminToken });
    assert.equal(analytics.status, 200, JSON.stringify(analytics.data));
    const data = analytics.data;
    assert.equal(data.from, '2026-11-10');
    assert.equal(data.to, '2026-11-12');
    assert.deepEqual(data.bookingsByStatus, {
      new: 1, assigned: 0, accepted: 0, in_progress: 0, completed: 3, cancelled: 1
    });
    assert.equal(data.totalBookings, 5);
    assert.equal(data.revenueCollectedPaise, 180000, 'staff-collected plus online-captured revenue in paise');
    assert.equal(data.revenueTransactions, 3);
    assert.deepEqual(data.refundsDue, { totalPaise: 90000, count: 1 });
    assert.equal(data.completions, 3);
    assert.equal(data.completionRate, 60);
    assert.deepEqual(data.declines, { count: 2, accepted: 2, rate: 50 });
    assert.equal(data.declineCount, 2);
    assert.equal(data.declineRate, 50);
    assert.equal(data.avgAssignmentLatencyMinutes, 22.5, 'mean of 30/20/10/30 minute latencies');
    assert.equal(data.avgCompletionMinutes, 100, 'mean of 120/120/60 minute completion spans');
    assert.deepEqual(data.topAreas, [
      { areaId: areaAId, name: 'Scale Area', bookings: 3 },
      { areaId: areaBId, name: 'Analytics Area', bookings: 2 }
    ]);
    assert.deepEqual(data.topEmployees, [
      { employeeId: employeeA, displayName: 'Scale Driver A', completions: 2 },
      { employeeId: employeeB, displayName: 'Scale Driver B', completions: 1 }
    ]);
    assert.deepEqual(data.daily, [
      { date: '2026-11-10', bookings: 2, revenuePaise: 100000 },
      { date: '2026-11-11', bookings: 1, revenuePaise: 50000 },
      { date: '2026-11-12', bookings: 2, revenuePaise: 30000 }
    ]);

    const defaults = await raw('/admin/analytics', { token: adminToken });
    assert.equal(defaults.status, 200, JSON.stringify(defaults.data));
    assert.equal(defaults.data.daily.length, 30, 'default range is the last 30 days inclusive');

    const badDate = await raw('/admin/analytics?from=2026-13-01&to=2026-12-01', { token: adminToken });
    assert.equal(badDate.status, 400, JSON.stringify(badDate.data));
    const reversed = await raw('/admin/analytics?from=2026-12-10&to=2026-12-01', { token: adminToken });
    assert.equal(reversed.status, 400, 'from after to is rejected');
    const tooLong = await raw('/admin/analytics?from=2025-01-01&to=2026-12-31', { token: adminToken });
    assert.equal(tooLong.status, 400, 'ranges over 366 days are rejected');

    const customerView = await raw('/admin/analytics?from=2026-11-10&to=2026-11-12', { token: customerTokenA });
    assert.equal(customerView.status, 403, 'analytics is admin-only');
  });

  it('AUD-017: CSV export honours filters and escapes formula-led cells', async () => {
    const csvCustomer = await seedUser({
      username: 'csvformula', role: 'customer', displayName: '=Formula, "Q" Jr', phone: '+91 90000 66666'
    });
    const dashCustomer = await seedUser({
      username: 'csvdash', role: 'customer', displayName: '-Dash Rider', phone: '+91 90000 77777'
    });
    const dashEmployee = await seedUser({
      username: 'csv-driver', role: 'employee', displayName: '-Csv Driver', phone: '+91 90000 88888'
    });
    const csvBookingId = await makeBooking({
      customer: csvCustomer, status: 'completed', paymentStatus: 'paid', price: 1234, areaId: areaAId
    });
    const dashBookingId = await makeBooking({
      customer: dashCustomer, status: 'completed', paymentStatus: 'paid', price: 555,
      employee: dashEmployee, areaId: areaBId
    });
    const referenceOf = (id) => `REQ-${String(id).padStart(5, '0')}`;

    const exported = await rawText('/admin/requests/export.csv?search=csvformula', { token: adminToken });
    assert.equal(exported.status, 200, exported.text.slice(0, 200));
    assert.match(exported.headers.get('content-type'), /text\/csv/);
    assert.match(exported.headers.get('content-disposition') || '', /attachment; filename="requests-\d{4}-\d{2}-\d{2}-\d{4}-\d{2}-\d{2}\.csv"/);
    const lines = exported.text.trimEnd().split('\r\n');
    assert.equal(lines[0], 'reference,created,status,payment_status,price,customer,employee,area');
    assert.equal(lines.length, 2, 'the search filter keeps only the matching booking');
    assert.ok(lines[1].startsWith(`${referenceOf(csvBookingId)},`), lines[1]);
    assert.ok(lines[1].includes(`"'=Formula, ""Q"" Jr"`), `formula/comma cell escaped: ${lines[1]}`);
    assert.ok(lines[1].includes(',1234,'), 'price column carries the rupee amount');
    assert.ok(!lines[1].includes(referenceOf(dashBookingId)), 'filtered-out booking stays out');

    const dashExport = await rawText('/admin/requests/export.csv?search=csvdash', { token: adminToken });
    assert.ok(dashExport.text.includes(`'-Dash Rider`), dashExport.text);
    assert.ok(dashExport.text.includes(`'-Csv Driver`), 'employee formula lead is prefixed too');

    const wrongStatus = await rawText('/admin/requests/export.csv?search=csvformula&status=new', { token: adminToken });
    assert.equal(wrongStatus.text.trimEnd().split('\r\n').length, 1, 'status filter applies to the export');

    const customerView = await rawText('/admin/requests/export.csv', { token: customerTokenA });
    assert.equal(customerView.status, 403, 'export is admin-only');
  });

  it('AUD-040: admin field edits persist, revalidate, reprice, and audit', async () => {
    editableBookingId = await makeBooking({
      answers: legacyAnswers(), snapshot: LEGACY_SNAPSHOT, quote: LEGACY_QUOTE,
      price: 698, duration: 120, areaId: areaAId, status: 'new'
    });

    const edited = await raw(`/admin/requests/${editableBookingId}/fields`, {
      token: adminToken, method: 'PATCH',
      body: { scheduleDate: '2026-12-25', scheduleTime: '11:30', pickupAddress: '99 New Road, Madhapur' }
    });
    assert.equal(edited.status, 200, JSON.stringify(edited.data));
    const editedAnswers = Object.fromEntries(edited.data.request.answers.map((answer) => [answer.key, answer.value]));
    assert.equal(editedAnswers.service_date, '2026-12-25');
    assert.equal(editedAnswers.start_time, '11:30');
    assert.equal(editedAnswers.pickup_address, '99 New Road, Madhapur');
    assert.equal(edited.data.request.priceAmount, 698, 'non-price edits keep the stored price');

    const auditRows = await query(
      "SELECT * FROM admin_audit_log WHERE action = 'request.fields_updated' AND entity_id = ? ORDER BY id DESC",
      [editableBookingId]
    );
    assert.equal(auditRows.length, 1);
    assert.equal(auditRows[0].actor_name, 'Scale Admin');
    const detail = typeof auditRows[0].detail === 'string' ? JSON.parse(auditRows[0].detail) : auditRows[0].detail;
    assert.equal(detail.before.scheduleAt, '2026-12-20T10:00');
    assert.equal(detail.after.scheduleAt, '2026-12-25T11:30');

    const badPhone = await raw(`/admin/requests/${editableBookingId}/fields`, {
      token: adminToken, method: 'PATCH', body: { riderPhone: 'abc' }
    });
    assert.equal(badPhone.status, 400, JSON.stringify(badPhone.data));
    assert.ok(
      Object.keys(badPhone.data.details || {}).some((key) => key.includes('phone')),
      `phone error key in ${JSON.stringify(badPhone.data.details)}`
    );

    const badAddress = await raw(`/admin/requests/${editableBookingId}/fields`, {
      token: adminToken, method: 'PATCH', body: { pickupAddress: '   ' }
    });
    assert.equal(badAddress.status, 400, JSON.stringify(badAddress.data));
    assert.ok(badAddress.data.details?.pickup_address, JSON.stringify(badAddress.data.details));

    const [persisted] = await query('SELECT answers FROM service_requests WHERE id = ?', [editableBookingId]);
    const persistedList = typeof persisted.answers === 'string' ? JSON.parse(persisted.answers) : persisted.answers;
    const persistedAnswers = Object.fromEntries(persistedList.map((answer) => [answer.key, answer.value]));
    assert.equal(persistedAnswers.pickup_address, '99 New Road, Madhapur', 'rejected edits never write');

    paidBookingId = await makeBooking({
      answers: legacyAnswers(), snapshot: LEGACY_SNAPSHOT, quote: LEGACY_QUOTE,
      price: 698, duration: 120, areaId: areaAId, status: 'in_progress',
      paymentMethod: 'online', paymentStatus: 'paid', employee: employeeA
    });
    const paidEdit = await raw(`/admin/requests/${paidBookingId}/fields`, {
      token: adminToken, method: 'PATCH', body: { quantity: 4 }
    });
    assert.equal(paidEdit.status, 409, JSON.stringify(paidEdit.data));
    assert.match(paidEdit.data.error, /already paid/);
    const [paidRow] = await query('SELECT price_amount FROM service_requests WHERE id = ?', [paidBookingId]);
    assert.equal(paidRow.price_amount, 698, 'paid booking price is untouched');

    repriceBookingId = await makeBooking({
      answers: legacyAnswers(), snapshot: LEGACY_SNAPSHOT, quote: LEGACY_QUOTE,
      price: 698, duration: 120, areaId: areaAId, status: 'new'
    });
    const repriced = await raw(`/admin/requests/${repriceBookingId}/fields`, {
      token: adminToken, method: 'PATCH', body: { quantity: 3 }
    });
    assert.equal(repriced.status, 200, JSON.stringify(repriced.data));
    assert.equal(repriced.data.request.priceAmount, 1047, 'unpaid duration edit reprices from the fresh quote');
    assert.equal(repriced.data.request.durationMinutes, 180);
    const [repriceRow] = await query(
      'SELECT price_amount, duration_minutes FROM service_requests WHERE id = ?', [repriceBookingId]
    );
    assert.equal(repriceRow.price_amount, 1047);
    assert.equal(repriceRow.duration_minutes, 180);

    completedBookingId = await makeBooking({
      answers: legacyAnswers(), snapshot: LEGACY_SNAPSHOT, quote: LEGACY_QUOTE,
      price: 698, duration: 120, areaId: areaAId, status: 'completed',
      paymentMethod: 'offline', paymentStatus: 'paid', employee: employeeA
    });
    const completedEdit = await raw(`/admin/requests/${completedBookingId}/fields`, {
      token: adminToken, method: 'PATCH', body: { pickupAddress: '1 Too Late Street' }
    });
    assert.equal(completedEdit.status, 409, JSON.stringify(completedEdit.data));
    assert.match(completedEdit.data.error, /completed/);
  });

  it('AUD-040: assigned booking edits notify customer and employee; notes thread is admin-only', async () => {
    assignedBookingId = await makeBooking({
      answers: legacyAnswers(), snapshot: LEGACY_SNAPSHOT, quote: LEGACY_QUOTE,
      price: 698, duration: 120, areaId: areaAId, status: 'assigned', employee: employeeA
    });
    const edited = await raw(`/admin/requests/${assignedBookingId}/fields`, {
      token: adminToken, method: 'PATCH', body: { destination: 'Railway Station' }
    });
    assert.equal(edited.status, 200, JSON.stringify(edited.data));
    const notified = await query(
      "SELECT user_id FROM notifications WHERE request_id = ? AND type = 'booking_updated' ORDER BY id ASC",
      [assignedBookingId]
    );
    assert.deepEqual(notified.map((row) => row.user_id), [customerA, employeeA]);

    const emptyNote = await raw(`/admin/requests/${assignedBookingId}/notes`, {
      token: adminToken, method: 'POST', body: { body: '   ' }
    });
    assert.equal(emptyNote.status, 400, JSON.stringify(emptyNote.data));

    const first = await raw(`/admin/requests/${assignedBookingId}/notes`, {
      token: adminToken, method: 'POST', body: { body: 'Called the customer about the gate.' }
    });
    assert.equal(first.status, 201, JSON.stringify(first.data));
    assert.equal(first.data.note.authorName, 'Scale Admin');
    assert.equal(first.data.note.authorId, adminId);
    const second = await raw(`/admin/requests/${assignedBookingId}/notes`, {
      token: adminToken, method: 'POST', body: { body: 'Driver confirmed for 11:30.' }
    });
    assert.equal(second.status, 201, JSON.stringify(second.data));

    const thread = await raw(`/admin/requests/${assignedBookingId}/notes`, { token: adminToken });
    assert.equal(thread.status, 200, JSON.stringify(thread.data));
    assert.deepEqual(thread.data.notes.map((note) => note.id), [first.data.note.id, second.data.note.id]);
    assert.deepEqual(thread.data.notes.map((note) => note.body), [
      'Called the customer about the gate.',
      'Driver confirmed for 11:30.'
    ]);

    const customerThread = await raw(`/admin/requests/${assignedBookingId}/notes`, { token: customerTokenA });
    assert.equal(customerThread.status, 403, 'customers cannot read internal notes');
    const customerPost = await raw(`/admin/requests/${assignedBookingId}/notes`, {
      token: customerTokenA, method: 'POST', body: { body: 'sneaky note' }
    });
    assert.equal(customerPost.status, 403, 'customers cannot write internal notes');

    const missingThread = await raw('/admin/requests/999999/notes', { token: adminToken });
    assert.equal(missingThread.status, 404);
  });
});
