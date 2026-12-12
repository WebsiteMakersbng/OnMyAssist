// Durable coverage for Batch 6 admin operations (AUD-014/015/019/039/041/042).
//
//   cd server && OMA_TEST_DB_PASSWORD= npm run test -- tests/admin-ops.test.mjs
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
  NODE_ENV: 'test'
})) process.env[key] = value;
delete process.env.OFFER_TTL_MINUTES;
delete process.env.OFFER_TTL_URGENT_MINUTES;
delete process.env.ADMIN_SLA_MINUTES;

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.join(here, '..');
const load = (file) => import(pathToFileURL(path.join(serverRoot, 'src', file)));

const [{ createApp }, { pool, query }, { hashPassword, sqlDateTime }, offers] = await Promise.all([
  load('app.js'), load('db.js'), load('auth.js'), load('offers.js')
]);

let app, origin, databaseCreated, serviceId, opsAreaId, emptyAreaId;
let adminToken, tokenA, tokenB, customerTokenA, customerTokenB;
let adminId, employeeA, employeeB, customerA, customerB;
const FIXTURE_PASSWORD = 'fixture-pass-1';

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

async function seedUser({ username, role, displayName, phone, email = null, areaId = null }) {
  const result = await query(
    `INSERT INTO users (username, password_hash, role, display_name, phone, email, login_email, login_mobile, area_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [username, await hashPassword(FIXTURE_PASSWORD), role, displayName, phone,
      email, email, phone ? phone.replace(/[^0-9]/g, '') : null, areaId]
  );
  return result.insertId;
}

async function seed() {
  const service = await query(
    `INSERT INTO services (slug, name, category, tagline, description, rate_amount, rate_unit,
       payment_timing, image_url, includes, sort_order)
     VALUES ('driver-assist', 'Driver Assist', 'Drivers', 'tag', 'desc', 349, 'hour',
       'Pay at booking', '/images/service-driver.jpg', ?, 1)`,
    [JSON.stringify(['Checked'])]
  );
  serviceId = service.insertId;
  opsAreaId = (await query("INSERT INTO areas (name) VALUES ('Ops Area')")).insertId;
  emptyAreaId = (await query("INSERT INTO areas (name) VALUES ('Empty Area')")).insertId;

  adminId = await seedUser({ username: 'ops-admin', role: 'admin', displayName: 'Ops Admin', phone: '+91 90000 99999' });
  employeeA = await seedUser({ username: 'ops-driver-a', role: 'employee', displayName: 'Ops Driver A', phone: '+91 90000 33333', areaId: opsAreaId });
  employeeB = await seedUser({ username: 'ops-driver-b', role: 'employee', displayName: 'Ops Driver B', phone: '+91 90000 44444' });
  customerA = await seedUser({ username: 'ops-customer-a', role: 'customer', displayName: 'Ops Customer A', phone: '+91 90000 11111', email: 'ops-a@example.com', areaId: opsAreaId });
  customerB = await seedUser({ username: 'ops-customer-b', role: 'customer', displayName: 'Ops Customer B', phone: '+91 90000 22222', email: 'ops-b@example.com' });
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

async function login(role, username) {
  const body = role === 'customer'
    ? { role, identifier: username, password: FIXTURE_PASSWORD }
    : { role, username, password: FIXTURE_PASSWORD };
  const signed = await raw('/auth/login', { method: 'POST', body });
  assert.equal(signed.status, 200, JSON.stringify(signed.data));
  return signed.data.token;
}

async function makeRequest({
  customer = customerA,
  price = 1000,
  status = 'new',
  paymentMethod = 'offline',
  paymentStatus = 'offline_due',
  employee = null,
  areaId = null,
  snapshot = null
} = {}) {
  const result = await query(
    `INSERT INTO service_requests
       (service_id, customer_id, service_name, price_amount, duration_minutes, answers,
        driver_booking_snapshot, payment_method, payment_status, assigned_employee_id, area_id, status)
     VALUES (?, ?, 'Driver Assist', ?, 120, '[]', ?, ?, ?, ?, ?, ?)`,
    [serviceId, customer, price,
      snapshot ? JSON.stringify(snapshot) : null,
      paymentMethod, paymentStatus, employee, areaId, status]
  );
  return result.insertId;
}

function parseDbTime(value) {
  return Date.parse(`${String(value).replace(' ', 'T')}Z`);
}

let enquiryAlphaId, enquiryBetaId, enquiryGammaId;
let assignedRequestId, urgentRequestId, urgentAssignmentId;
let auditRequestId;

describe('Batch 6 admin operations', () => {
  before(async () => {
    await createSchema();
    await seed();
    app = createApp().listen(0, '127.0.0.1');
    await once(app, 'listening');
    origin = `http://127.0.0.1:${app.address().port}`;
    adminToken = await login('admin', 'ops-admin');
    tokenA = await login('employee', 'ops-driver-a');
    tokenB = await login('employee', 'ops-driver-b');
    customerTokenA = await login('customer', 'ops-customer-a');
    customerTokenB = await login('customer', 'ops-customer-b');

    enquiryAlphaId = (await query(
      `INSERT INTO enquiries (name, email, phone, message) VALUES (?, ?, ?, ?)`,
      ['Enquiry Alpha', 'alpha@example.com', '9876540001', 'Please call about an airport pickup tomorrow morning']
    )).insertId;
    enquiryBetaId = (await query(
      `INSERT INTO enquiries (name, email, phone, message) VALUES (?, ?, ?, ?)`,
      ['Enquiry Beta', 'beta@example.com', null, 'Need a driver for a wedding booking in Jubilee Hills']
    )).insertId;
    enquiryGammaId = (await query(
      `INSERT INTO enquiries (name, email, phone, message) VALUES (?, ?, ?, ?)`,
      ['Enquiry Gamma', 'gamma@example.com', '9876540003', 'Do you cover Secunderabad for weekend bookings?']
    )).insertId;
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

  it('AUD-014: enquiries list newest-first with search, status filter, and counts', async () => {
    const list = await raw('/admin/enquiries', { token: adminToken });
    assert.equal(list.status, 200, JSON.stringify(list.data));
    assert.deepEqual(list.data.enquiries.map((item) => item.id),
      [enquiryGammaId, enquiryBetaId, enquiryAlphaId], 'newest first');
    assert.deepEqual(list.data.counts, { new: 3, contacted: 0, closed: 0, total: 3 });
    assert.equal(list.data.enquiries[0].reference, `ENQ-${String(enquiryGammaId).padStart(5, '0')}`);

    const limited = await raw('/admin/enquiries?limit=2', { token: adminToken });
    assert.equal(limited.data.enquiries.length, 2, 'limit param caps the list');
    assert.equal(limited.data.counts.total, 3, 'counts ignore the limit');

    const byName = await raw('/admin/enquiries?search=Alpha', { token: adminToken });
    assert.deepEqual(byName.data.enquiries.map((item) => item.id), [enquiryAlphaId]);

    const byEmail = await raw('/admin/enquiries?search=beta@example.com', { token: adminToken });
    assert.deepEqual(byEmail.data.enquiries.map((item) => item.id), [enquiryBetaId]);

    const byPhone = await raw('/admin/enquiries?search=9876540003', { token: adminToken });
    assert.deepEqual(byPhone.data.enquiries.map((item) => item.id), [enquiryGammaId]);

    const byMessage = await raw('/admin/enquiries?search=wedding', { token: adminToken });
    assert.deepEqual(byMessage.data.enquiries.map((item) => item.id), [enquiryBetaId]);

    const byReference = await raw(
      `/admin/enquiries?search=${encodeURIComponent(`ENQ-${String(enquiryAlphaId).padStart(5, '0')}`)}`,
      { token: adminToken }
    );
    assert.deepEqual(byReference.data.enquiries.map((item) => item.id), [enquiryAlphaId], 'reference search matches the numeric id');

    const detail = await raw(`/admin/enquiries/${enquiryAlphaId}`, { token: adminToken });
    assert.equal(detail.status, 200, JSON.stringify(detail.data));
    assert.equal(detail.data.enquiry.message.includes('airport pickup'), true);
    assert.equal(detail.data.enquiry.contactedAt, null, 'contactedAt starts empty');

    const missing = await raw('/admin/enquiries/999999', { token: adminToken });
    assert.equal(missing.status, 404);

    const customerView = await raw('/admin/enquiries', { token: customerTokenA });
    assert.equal(customerView.status, 403, 'the inbox is admin-only');
  });

  it('AUD-014: status transitions record contacted_at and reply enqueues an email notification', async () => {
    const bad = await raw(`/admin/enquiries/${enquiryBetaId}`, {
      token: adminToken, method: 'PATCH', body: { status: 'bogus' }
    });
    assert.equal(bad.status, 400, JSON.stringify(bad.data));

    const contacted = await raw(`/admin/enquiries/${enquiryBetaId}`, {
      token: adminToken, method: 'PATCH', body: { status: 'contacted' }
    });
    assert.equal(contacted.status, 200, JSON.stringify(contacted.data));
    assert.equal(contacted.data.enquiry.status, 'contacted');
    assert.ok(contacted.data.enquiry.contactedAt, 'leaving new records contacted_at');

    const contactedOnly = await raw('/admin/enquiries?status=contacted', { token: adminToken });
    assert.deepEqual(contactedOnly.data.enquiries.map((item) => item.id), [enquiryBetaId]);
    const newOnly = await raw('/admin/enquiries?status=new', { token: adminToken });
    assert.deepEqual(newOnly.data.enquiries.map((item) => item.id), [enquiryGammaId, enquiryAlphaId]);

    const emptyReply = await raw(`/admin/enquiries/${enquiryAlphaId}/reply`, {
      token: adminToken, method: 'POST', body: { message: '   ' }
    });
    assert.equal(emptyReply.status, 400, JSON.stringify(emptyReply.data));

    const replyMessage = 'Thanks for writing in — we can arrange that airport pickup. Please confirm the flight time.';
    const replied = await raw(`/admin/enquiries/${enquiryAlphaId}/reply`, {
      token: adminToken, method: 'POST', body: { message: replyMessage }
    });
    assert.equal(replied.status, 200, JSON.stringify(replied.data));
    assert.equal(replied.data.enquiry.status, 'contacted', 'reply marks the enquiry contacted');
    assert.ok(replied.data.enquiry.contactedAt, 'reply records contacted_at');

    const rows = await query(
      "SELECT * FROM notifications WHERE type = 'enquiry_reply' AND destination = ?",
      ['alpha@example.com']
    );
    assert.equal(rows.length, 1, 'reply created exactly one outbox row');
    assert.equal(rows[0].user_id, null, 'enquiry replies have no account user');
    assert.equal(rows[0].channel, 'email');
    assert.match(rows[0].body, /airport pickup/);
    assert.match(rows[0].body, new RegExp(`ENQ-${String(enquiryAlphaId).padStart(5, '0')}`));

    const closed = await raw(`/admin/enquiries/${enquiryAlphaId}`, {
      token: adminToken, method: 'PATCH', body: { status: 'closed' }
    });
    assert.equal(closed.data.enquiry.status, 'closed');
    assert.equal(String(closed.data.enquiry.contactedAt), String(replied.data.enquiry.contactedAt),
      'contacted_at keeps the first-contact time when closing later');
  });

  it('AUD-015: customer search matches name, username, mobile, email, and id; detail carries history', async () => {
    await makeRequest({ status: 'completed', paymentStatus: 'paid', price: 1500, areaId: opsAreaId });
    await makeRequest({ status: 'new', price: 700 });
    await makeRequest({ customer: customerB, status: 'completed', paymentStatus: 'paid', price: 900 });
    await query(
      'INSERT INTO customer_trip_contacts (id, customer_id, name, phone, city) VALUES (?, ?, ?, ?, ?)',
      [randomUUID(), customerA, 'Ops Rider', '9876541111', 'Hyderabad']
    );

    const byName = await raw('/admin/customers?search=Customer%20A', { token: adminToken });
    assert.equal(byName.status, 200, JSON.stringify(byName.data));
    assert.deepEqual(byName.data.customers.map((item) => item.id), [customerA]);

    const byUsername = await raw('/admin/customers?search=ops-customer-b', { token: adminToken });
    assert.deepEqual(byUsername.data.customers.map((item) => item.id), [customerB]);

    const byMobile = await raw('/admin/customers?search=9000011111', { token: adminToken });
    assert.deepEqual(byMobile.data.customers.map((item) => item.id), [customerA], 'mobile search strips to the digits column');

    const byEmail = await raw('/admin/customers?search=ops-a@example.com', { token: adminToken });
    assert.deepEqual(byEmail.data.customers.map((item) => item.id), [customerA]);

    const byId = await raw(`/admin/customers?search=${customerB}`, { token: adminToken });
    assert.deepEqual(byId.data.customers.map((item) => item.id), [customerB]);

    const employeesExcluded = await raw('/admin/customers?search=Ops%20Driver', { token: adminToken });
    assert.deepEqual(employeesExcluded.data.customers, [], 'employees never appear in customer search');

    const detail = await raw(`/admin/customers/${customerA}`, { token: adminToken });
    assert.equal(detail.status, 200, JSON.stringify(detail.data));
    const { customer } = detail.data;
    assert.equal(customer.displayName, 'Ops Customer A');
    assert.equal(customer.phone, '+91 90000 11111');
    assert.equal(customer.email, 'ops-a@example.com');
    assert.equal(customer.area?.name, 'Ops Area');
    assert.equal(customer.isActive, true);
    assert.ok(customer.createdAt, 'created date present');
    assert.equal(customer.bookingCounts.completed, 1);
    assert.equal(customer.bookingCounts.new, 1);
    assert.equal(customer.savedContactsCount, 1);
    assert.equal(customer.recentBookings.length, 2);
    assert.equal(customer.recentBookings[0].status, 'new', 'recent bookings are newest first');
    assert.ok(customer.recentBookings[0].reference.startsWith('REQ-'));

    const missing = await raw(`/admin/customers/${employeeA}`, { token: adminToken });
    assert.equal(missing.status, 404, "an employee id is not a customer detail");
  });

  it('AUD-015: suspending a customer purges sessions and blocks sign-in; reactivating restores it', async () => {
    const bad = await raw(`/admin/customers/${customerA}`, {
      token: adminToken, method: 'PATCH', body: { isActive: 'no' }
    });
    assert.equal(bad.status, 400, JSON.stringify(bad.data));

    const suspended = await raw(`/admin/customers/${customerA}`, {
      token: adminToken, method: 'PATCH', body: { isActive: false }
    });
    assert.equal(suspended.status, 200, JSON.stringify(suspended.data));
    assert.equal(suspended.data.customer.isActive, false);

    const [sessionRows] = await query('SELECT COUNT(*) AS count FROM sessions WHERE user_id = ?', [customerA])
      .then((rows) => [rows]);
    assert.equal(Number(sessionRows[0].count), 0, 'suspension purged stored sessions');

    const oldToken = await raw('/customer/requests', { token: customerTokenA });
    assert.equal(oldToken.status, 401, 'the pre-suspension token no longer works');

    const relogin = await raw('/auth/login', {
      method: 'POST',
      body: { role: 'customer', identifier: 'ops-customer-a', password: FIXTURE_PASSWORD }
    });
    assert.equal(relogin.status, 403, 'a suspended customer cannot sign in (switched-off account)');

    const reactivated = await raw(`/admin/customers/${customerA}`, {
      token: adminToken, method: 'PATCH', body: { isActive: true }
    });
    assert.equal(reactivated.status, 200, JSON.stringify(reactivated.data));
    assert.equal(reactivated.data.customer.isActive, true);
    customerTokenA = await login('customer', 'ops-customer-a');
    const mine = await raw('/customer/requests', { token: customerTokenA });
    assert.equal(mine.status, 200, 'reactivated customer can sign in and use the API again');
  });

  it('AUD-039: TTL helpers pick standard vs urgent windows and honour env overrides', () => {
    const now = new Date('2026-01-01T10:00:00.000Z');
    assert.equal(offers.offerTtlMinutes({}), 45);
    assert.equal(offers.offerTtlUrgentMinutes({}), 15);
    assert.equal(offers.slaMinutes({}), 60);
    assert.equal(offers.slaMinutes({ ADMIN_SLA_MINUTES: '90' }), 90);
    assert.equal(offers.slaMinutes({ ADMIN_SLA_MINUTES: 'junk' }), 60);

    const plain = offers.computeOfferExpiry(null, { now });
    assert.equal(plain.ttlMinutes, 45);
    assert.equal(plain.urgent, false);

    const far = offers.computeOfferExpiry(
      { trip: { scheduleAt: '2026-01-04T10:00:00.000Z' } }, { now }
    );
    assert.equal(far.ttlMinutes, 45);
    assert.equal(far.urgent, false);

    const near = offers.computeOfferExpiry(
      { trip: { scheduleAt: '2026-01-01T11:00:00.000Z' } }, { now }
    );
    assert.equal(near.ttlMinutes, 15);
    assert.equal(near.urgent, true);
    assert.equal(near.expiresAtText, '2026-01-01 10:15:00.000');

    const overridden = offers.computeOfferExpiry(
      { trip: { scheduleAt: '2026-01-01T11:00:00.000Z' } },
      { now, env: { OFFER_TTL_MINUTES: '20', OFFER_TTL_URGENT_MINUTES: '5' } }
    );
    assert.equal(overridden.ttlMinutes, 5);
  });

  it('AUD-039/019: assign stamps expires_at (standard and urgent) and audit rows carry the actor', async () => {
    assignedRequestId = await makeRequest({ status: 'new' });
    const beforeAssign = Date.now();
    const assigned = await raw(`/admin/requests/${assignedRequestId}/assign`, {
      token: adminToken, method: 'POST', body: { employeeId: employeeA }
    });
    assert.equal(assigned.status, 200, JSON.stringify(assigned.data));
    assert.equal(assigned.data.request.status, 'assigned');
    assert.equal(assigned.data.request.assignedByName, 'Ops Admin', 'requests payload surfaces assignedByName');
    const latest = assigned.data.request.assignments.at(-1);
    assert.equal(latest.assignedByName, 'Ops Admin', 'assignment history surfaces assignedByName');
    assert.ok(latest.expiresAt, 'assignment exposes expiresAt to the admin queue');

    const [row] = await query(
      'SELECT expires_at FROM request_assignments WHERE request_id = ? ORDER BY id DESC LIMIT 1',
      [assignedRequestId]
    );
    assert.ok(row.expires_at, 'assign writes expires_at');
    const expiresMs = parseDbTime(row.expires_at);
    assert.ok(expiresMs >= beforeAssign + 44 * 60000 && expiresMs <= beforeAssign + 46 * 60000,
      `standard TTL is ~45m (got ${new Date(expiresMs).toISOString()})`);

    urgentRequestId = await makeRequest({
      status: 'new',
      snapshot: { trip: { scheduleAt: new Date(Date.now() + 3600_000).toISOString() } }
    });
    const beforeUrgent = Date.now();
    const urgent = await raw(`/admin/requests/${urgentRequestId}/assign`, {
      token: adminToken, method: 'POST', body: { employeeId: employeeB }
    });
    assert.equal(urgent.status, 200, JSON.stringify(urgent.data));
    urgentAssignmentId = urgent.data.request.assignments.at(-1).id;
    const [urgentRow] = await query(
      'SELECT expires_at FROM request_assignments WHERE id = ?', [urgentAssignmentId]
    );
    const urgentExpiresMs = parseDbTime(urgentRow.expires_at);
    assert.ok(urgentExpiresMs >= beforeUrgent + 14 * 60000 && urgentExpiresMs <= beforeUrgent + 16 * 60000,
      `trip within 2h gets the ~15m urgent TTL (got ${new Date(urgentExpiresMs).toISOString()})`);

    const audit = await raw(
      `/admin/audit-log?entityType=request&entityId=${assignedRequestId}&action=request.assigned`,
      { token: adminToken }
    );
    assert.equal(audit.status, 200, JSON.stringify(audit.data));
    assert.equal(audit.data.entries.length, 1);
    assert.equal(audit.data.entries[0].actorName, 'Ops Admin');
    assert.equal(audit.data.entries[0].actorId, adminId);
    assert.equal(audit.data.entries[0].actorRole, 'admin');
    assert.equal(audit.data.entries[0].detail.employeeId, employeeA);

    const byActor = await raw(
      `/admin/audit-log?actorId=${adminId}&action=request.assigned&entityId=${assignedRequestId}`,
      { token: adminToken }
    );
    assert.equal(byActor.data.entries.length, 1, 'actor filter narrows the log');

    const noMatch = await raw('/admin/audit-log?action=not.a.real.action', { token: adminToken });
    assert.deepEqual(noMatch.data.entries, [], 'unknown action filter returns no rows');
  });

  it('AUD-019: cancel and payout mutations are audit-logged with actor names; payouts surface recordedByName', async () => {
    const cancelled = await raw(`/admin/requests/${assignedRequestId}`, {
      token: adminToken, method: 'PATCH', body: { status: 'cancelled' }
    });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.data));

    const cancelAudit = await raw(
      `/admin/audit-log?entityType=request&entityId=${assignedRequestId}&action=request.cancelled`,
      { token: adminToken }
    );
    assert.equal(cancelAudit.data.entries.length, 1);
    assert.equal(cancelAudit.data.entries[0].actorName, 'Ops Admin');
    assert.equal(cancelAudit.data.entries[0].detail.from, 'assigned');
    assert.equal(cancelAudit.data.entries[0].detail.to, 'cancelled');

    auditRequestId = await makeRequest({
      status: 'completed', paymentStatus: 'paid', employee: employeeA, price: 1000
    });
    const paid = await raw(`/admin/payouts/${auditRequestId}`, {
      token: adminToken, method: 'POST', body: { amount: '800' }
    });
    assert.equal(paid.status, 201, JSON.stringify(paid.data));

    const payouts = await raw('/admin/payouts', { token: adminToken });
    const job = payouts.data.payouts.find((entry) => entry.id === auditRequestId);
    assert.equal(job.recordedByName, 'Ops Admin', 'payout list surfaces recordedByName');
    assert.equal(job.recordedBy, adminId);

    const payoutAudit = await raw(
      `/admin/audit-log?entityType=payout&entityId=${auditRequestId}&action=payout.recorded`,
      { token: adminToken }
    );
    assert.equal(payoutAudit.data.entries.length, 1);
    assert.equal(payoutAudit.data.entries[0].actorName, 'Ops Admin');
    assert.equal(String(payoutAudit.data.entries[0].detail.amount), '800');

    const voided = await raw(`/admin/payouts/${auditRequestId}`, {
      token: adminToken, method: 'PATCH', body: { void: true, reason: 'Recorded twice by mistake' }
    });
    assert.equal(voided.status, 200, JSON.stringify(voided.data));
    const voidAudit = await raw('/admin/audit-log?action=payout.voided', { token: adminToken });
    assert.ok(voidAudit.data.entries.some((entry) => entry.entityId === auditRequestId && entry.actorName === 'Ops Admin'),
      'payout void carries an audit row');

    const enquiryAudit = await raw('/admin/audit-log?action=enquiry.reply', { token: adminToken });
    assert.ok(enquiryAudit.data.entries.length >= 1, 'enquiry reply is audit-logged');
    const suspendAudit = await raw('/admin/audit-log?action=customer.suspended', { token: adminToken });
    assert.ok(suspendAudit.data.entries.some((entry) => entry.entityId === customerA),
      'customer suspension is audit-logged');
  });

  it('AUD-039: expireStaleOffers returns expired pending offers to new and leaves accepted work untouched', async () => {
    // Accepted fixture whose expires_at is also in the past: expiry must
    // never disturb accepted work.
    const acceptedRequestId = await makeRequest({
      status: 'accepted', employee: employeeA, paymentStatus: 'paid'
    });
    const acceptedAssignment = await query(
      `INSERT INTO request_assignments (request_id, employee_id, assigned_by, status, expires_at)
       VALUES (?, ?, ?, 'accepted', ?)`,
      [acceptedRequestId, employeeA, adminId, sqlDateTime(new Date(Date.now() - 3600_000))]
    );

    await query(
      'UPDATE request_assignments SET expires_at = ? WHERE id = ?',
      [sqlDateTime(new Date(Date.now() - 60000)), urgentAssignmentId]
    );
    const expiredCount = await offers.expireStaleOffers();
    assert.ok(expiredCount >= 1, `sweep expired at least the stale pending offer (got ${expiredCount})`);

    const [requestRow] = await query(
      'SELECT status, assigned_employee_id FROM service_requests WHERE id = ?', [urgentRequestId]
    );
    assert.equal(requestRow.status, 'new', 'expired booking returns to the new queue');
    assert.equal(requestRow.assigned_employee_id, null, 'expired booking has no assignee');

    const [assignmentRow] = await query(
      'SELECT status, note FROM request_assignments WHERE id = ?', [urgentAssignmentId]
    );
    assert.equal(assignmentRow.status, 'cancelled', 'expired assignment is closed as cancelled, not declined');
    assert.equal(assignmentRow.note, 'Offer expired');

    const [acceptedRow] = await query(
      'SELECT status, assigned_employee_id FROM service_requests WHERE id = ?', [acceptedRequestId]
    );
    assert.equal(acceptedRow.status, 'accepted', 'accepted booking untouched by the sweep');
    assert.equal(acceptedRow.assigned_employee_id, employeeA);
    const [acceptedAssignmentRow] = await query(
      'SELECT status FROM request_assignments WHERE id = ?', [acceptedAssignment.insertId]
    );
    assert.equal(acceptedAssignmentRow.status, 'accepted', 'accepted assignment untouched');

    const notifications = await query(
      "SELECT * FROM notifications WHERE type = 'offer_expired' AND request_id = ? AND user_id = ?",
      [urgentRequestId, employeeB]
    );
    assert.equal(notifications.length, 1, 'driver receives exactly one offer_expired notification');

    const audit = await raw(
      `/admin/audit-log?entityType=request&entityId=${urgentRequestId}&action=offer.expired`,
      { token: adminToken }
    );
    assert.equal(audit.data.entries.length, 1);
    assert.equal(audit.data.entries[0].actorName, 'System');
    assert.equal(audit.data.entries[0].actorRole, 'system');

    const assignments = await raw('/employee/assignments', { token: tokenB });
    assert.equal(assignments.status, 200, JSON.stringify(assignments.data));
    assert.ok(!assignments.data.pending.some((item) => item.request.id === urgentRequestId),
      'expired offer no longer appears as pending for the driver');
  });

  it('AUD-039: the employee decline path is unchanged by offer expiry', async () => {
    const requestId = await makeRequest({ status: 'new' });
    const assigned = await raw(`/admin/requests/${requestId}/assign`, {
      token: adminToken, method: 'POST', body: { employeeId: employeeB }
    });
    assert.equal(assigned.status, 200, JSON.stringify(assigned.data));
    const assignmentId = assigned.data.request.assignments.at(-1).id;
    assert.ok(assigned.data.request.assignments.at(-1).expiresAt, 'fresh offer carries an expiry');

    const declined = await raw(`/employee/assignments/${assignmentId}/decline`, {
      token: tokenB, method: 'POST', body: { note: 'Cannot make it today' }
    });
    assert.equal(declined.status, 200, JSON.stringify(declined.data));
    assert.equal(declined.data.status, 'declined');
    assert.equal(declined.data.requestStatus, 'new');

    const [assignmentRow] = await query(
      'SELECT status, note FROM request_assignments WHERE id = ?', [assignmentId]
    );
    assert.equal(assignmentRow.status, 'declined');
    assert.equal(assignmentRow.note, 'Cannot make it today', 'decline note preserved verbatim');
    const [requestRow] = await query(
      'SELECT status, assigned_employee_id FROM service_requests WHERE id = ?', [requestId]
    );
    assert.equal(requestRow.status, 'new');
    assert.equal(requestRow.assigned_employee_id, null);
  });

  it('AUD-041: deleting a referenced area is blocked with counts; an unreferenced area deletes', async () => {
    const areas = await raw('/admin/areas', { token: adminToken });
    assert.equal(areas.status, 200, JSON.stringify(areas.data));
    const ops = areas.data.areas.find((area) => area.id === opsAreaId);
    assert.ok(ops.employees >= 1, 'list shows referencing drivers');
    assert.ok(ops.requestCount >= 1, 'list shows referencing requests');
    assert.ok(ops.savedAreas >= 1, 'list shows saved customer areas');

    const blocked = await raw(`/admin/areas/${opsAreaId}`, { token: adminToken, method: 'DELETE' });
    assert.equal(blocked.status, 409, JSON.stringify(blocked.data));
    assert.match(blocked.data.error, /still in use/);
    assert.ok(blocked.data.counts.employees >= 1);
    assert.ok(blocked.data.counts.requests >= 1);
    assert.ok(blocked.data.counts.savedAreas >= 1);

    const [[stillThere]] = await query('SELECT id, name FROM areas WHERE id = ?', [opsAreaId])
      .then((rows) => [rows]);
    assert.equal(stillThere.name, 'Ops Area', 'blocked delete leaves the area row intact');
    const [[employeeRow]] = await query('SELECT area_id FROM users WHERE id = ?', [employeeA])
      .then((rows) => [rows]);
    assert.equal(employeeRow.area_id, opsAreaId, 'blocked delete does not null employee links');
    const [[requestRow]] = await query(
      'SELECT area_id FROM service_requests WHERE customer_id = ? AND area_id = ? LIMIT 1',
      [customerA, opsAreaId]
    ).then((rows) => [rows]);
    assert.equal(requestRow.area_id, opsAreaId, 'blocked delete does not null request links');

    const removed = await raw(`/admin/areas/${emptyAreaId}`, { token: adminToken, method: 'DELETE' });
    assert.equal(removed.status, 200, JSON.stringify(removed.data));
    const goneRows = await query('SELECT id FROM areas WHERE id = ?', [emptyAreaId]);
    assert.equal(goneRows.length, 0, 'unreferenced area is deleted');

    const missing = await raw(`/admin/areas/${emptyAreaId}`, { token: adminToken, method: 'DELETE' });
    assert.equal(missing.status, 404);
  });

  it('AUD-042: issues can be filed by admin, owner customer, and assigned driver; strangers get 404', async () => {
    const requestId = await makeRequest({
      status: 'completed', employee: employeeA, paymentStatus: 'paid', price: 1200
    });
    const reference = `REQ-${String(requestId).padStart(5, '0')}`;

    const badCategory = await raw(`/admin/requests/${requestId}/issues`, {
      token: adminToken, method: 'POST', body: { category: 'bogus', detail: 'Something happened' }
    });
    assert.equal(badCategory.status, 400, JSON.stringify(badCategory.data));

    const adminIssue = await raw(`/admin/requests/${requestId}/issues`, {
      token: adminToken, method: 'POST', body: { category: 'late', detail: 'Driver arrived 20 minutes late' }
    });
    assert.equal(adminIssue.status, 201, JSON.stringify(adminIssue.data));
    assert.equal(adminIssue.data.issue.reporterRole, 'admin');
    assert.equal(adminIssue.data.issue.reporterName, 'Ops Admin');
    assert.equal(adminIssue.data.issue.reference, reference);
    assert.equal(adminIssue.data.issue.status, 'open');

    const customerIssue = await raw(`/customer/requests/${requestId}/issues`, {
      token: customerTokenA, method: 'POST', body: { category: 'complaint', detail: 'Driver was rude on the trip' }
    });
    assert.equal(customerIssue.status, 201, JSON.stringify(customerIssue.data));
    assert.equal(customerIssue.data.issue.reporterRole, 'customer');
    assert.equal(customerIssue.data.issue.reporterName, 'Ops Customer A');

    const stranger = await raw(`/customer/requests/${requestId}/issues`, {
      token: customerTokenB, method: 'POST', body: { category: 'complaint', detail: 'Not my booking at all' }
    });
    assert.equal(stranger.status, 404, "another customer's booking reads as absent");

    const driverIssue = await raw(`/employee/requests/${requestId}/issues`, {
      token: tokenA, method: 'POST', body: { category: 'payment', detail: 'Customer refused the parking charge' }
    });
    assert.equal(driverIssue.status, 201, JSON.stringify(driverIssue.data));
    assert.equal(driverIssue.data.issue.reporterRole, 'employee');

    const otherDriver = await raw(`/employee/requests/${requestId}/issues`, {
      token: tokenB, method: 'POST', body: { category: 'other', detail: 'Not assigned to me' }
    });
    assert.equal(otherDriver.status, 404, 'an unassigned driver cannot file on this booking');

    const literalPath = await raw(`/requests/${requestId}/issues`, {
      token: customerTokenA, method: 'POST', body: { category: 'other', detail: 'Filed via the shared requests path' }
    });
    assert.equal(literalPath.status, 201, JSON.stringify(literalPath.data));
    assert.equal(literalPath.data.issue.reporterRole, 'customer');

    const open = await raw('/admin/issues?status=open', { token: adminToken });
    assert.equal(open.status, 200, JSON.stringify(open.data));
    const openIds = open.data.issues.map((item) => item.id);
    for (const created of [adminIssue, customerIssue, driverIssue, literalPath]) {
      assert.ok(openIds.includes(created.data.issue.id), 'open queue contains every filed issue');
    }
    assert.equal(open.data.issues[0].id, literalPath.data.issue.id, 'queue is newest first');
    assert.equal(open.data.issues[0].reference, reference, 'queue carries the booking reference');

    const resolvedEmpty = await raw('/admin/issues?status=resolved', { token: adminToken });
    assert.ok(!resolvedEmpty.data.issues.some((item) => item.id === adminIssue.data.issue.id),
      'resolved filter excludes still-open issues');

    const issueId = adminIssue.data.issue.id;
    const noNote = await raw(`/admin/issues/${issueId}`, {
      token: adminToken, method: 'PATCH', body: { status: 'resolved', resolutionNote: '  ' }
    });
    assert.equal(noNote.status, 400, 'resolving requires a note');
    assert.ok(noNote.data.details.resolutionNote);

    const noStatus = await raw(`/admin/issues/${issueId}`, {
      token: adminToken, method: 'PATCH', body: { resolutionNote: 'Called the customer' }
    });
    assert.equal(noStatus.status, 400, 'resolving without status resolved is rejected');

    const resolved = await raw(`/admin/issues/${issueId}`, {
      token: adminToken, method: 'PATCH',
      body: { status: 'resolved', resolutionNote: 'Called the customer and apologised; driver reminded of pickup window' }
    });
    assert.equal(resolved.status, 200, JSON.stringify(resolved.data));
    assert.equal(resolved.data.issue.status, 'resolved');
    assert.equal(resolved.data.issue.resolvedByName, 'Ops Admin');
    assert.ok(resolved.data.issue.resolvedAt, 'resolved_at recorded');
    assert.match(resolved.data.issue.resolutionNote, /apologised/);

    const again = await raw(`/admin/issues/${issueId}`, {
      token: adminToken, method: 'PATCH', body: { status: 'resolved', resolutionNote: 'Twice' }
    });
    assert.equal(again.status, 409, 'an already-resolved issue cannot be resolved again');

    const resolvedQueue = await raw('/admin/issues?status=resolved', { token: adminToken });
    assert.ok(resolvedQueue.data.issues.some((item) => item.id === issueId),
      'resolved filter now includes the issue');
    const openAfter = await raw('/admin/issues?status=open', { token: adminToken });
    assert.ok(!openAfter.data.issues.some((item) => item.id === issueId),
      'open filter excludes the resolved issue');

    const createdAudit = await raw(`/admin/audit-log?entityType=issue&entityId=${issueId}&action=issue.created`, { token: adminToken });
    assert.equal(createdAudit.data.entries.length, 1);
    assert.equal(createdAudit.data.entries[0].actorName, 'Ops Admin');
    const resolvedAudit = await raw(`/admin/audit-log?entityType=issue&entityId=${issueId}&action=issue.resolved`, { token: adminToken });
    assert.equal(resolvedAudit.data.entries.length, 1);
    assert.equal(resolvedAudit.data.entries[0].actorName, 'Ops Admin');
  });

  it('AUD-071: admin creates a paused service; duplicate slug, bad enum, and non-admin are refused', async () => {
    const body = {
      name: 'Airport Transfer', category: 'Travel', tagline: 'Airport pickups and drops',
      description: 'Door-to-door airport transfers across Hyderabad with flight tracking.',
      rateAmount: 499, rateUnit: 'hour', durationMinutes: 60,
      paymentTiming: 'before_trip', imageUrl: '/images/service-driver.jpg',
      includes: ['Flight tracking'], formFields: [], isActive: true
    };

    const refused = await raw('/admin/services', { token: customerTokenA, method: 'POST', body });
    assert.equal(refused.status, 403, JSON.stringify(refused.data));

    const badEnum = await raw('/admin/services', {
      token: adminToken, method: 'POST', body: { ...body, paymentTiming: 'whenever' }
    });
    assert.equal(badEnum.status, 400, JSON.stringify(badEnum.data));
    assert.ok(badEnum.data.details.paymentTiming);

    const created = await raw('/admin/services', { token: adminToken, method: 'POST', body });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    assert.equal(created.data.service.slug, 'airport-transfer');
    assert.equal(created.data.service.isActive, false, 'new services start paused even when isActive is sent');
    assert.equal(created.data.service.paymentTiming, 'before_trip');
    assert.equal(created.data.service.driverBookingMode, undefined);

    const duplicate = await raw('/admin/services', { token: adminToken, method: 'POST', body });
    assert.equal(duplicate.status, 409, JSON.stringify(duplicate.data));
    assert.equal(duplicate.data.code, 'service_slug_conflict');

    const listed = await raw('/services');
    assert.equal(listed.status, 200, JSON.stringify(listed.data));
    const paused = listed.data.services.find((service) => service.slug === 'airport-transfer');
    assert.ok(paused, 'paused created service is advertised on the public list');
    assert.equal(paused.bookable, false);

    const booking = await raw('/booking/check', {
      method: 'POST', body: { serviceId: created.data.service.id }
    });
    assert.equal(booking.status, 404, JSON.stringify(booking.data));
  });
});
