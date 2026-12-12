// Durable coverage for Batch 5 money flows (AUD-009/016/027/028/037/043/066).
//
//   cd server && npm run test -- tests/money-flows.test.mjs
//
// Builds its own disposable database from server/sql/schema.sql (same
// OMA_TEST_DB_* conventions as security-core.test.mjs) and never touches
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
delete process.env.PLATFORM_COMMISSION_PERCENT;

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.join(here, '..');
const load = (file) => import(pathToFileURL(path.join(serverRoot, 'src', file)));

const [{ createApp }, { pool, query }, { hashPassword }, payoutCore, driverTrip] = await Promise.all([
  load('app.js'), load('db.js'), load('auth.js'), load('payout-core.js'), load('driver-trip.js')
]);

let app, origin, databaseCreated;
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

async function seedUser(username, role, displayName) {
  const result = await query(
    `INSERT INTO users (username, password_hash, role, display_name, phone)
     VALUES (?, ?, ?, ?, '+91 90000 00000')`,
    [username, await hashPassword(FIXTURE_PASSWORD), role, displayName]
  );
  return result.insertId;
}

async function seed() {
  await query(
    `INSERT INTO services (slug, name, category, tagline, description, rate_amount, rate_unit,
       payment_timing, image_url, includes, sort_order)
     VALUES ('driver-assist', 'Driver Assist', 'Drivers', 'tag', 'desc', 349, 'hour',
       'Pay at booking', '/images/service-driver.jpg', ?, 1)`,
    [JSON.stringify(['Checked'])]
  );
  adminId = await seedUser('mf-admin', 'admin', 'MF Admin');
  employeeA = await seedUser('mf-employee-a', 'employee', 'MF Employee A');
  employeeB = await seedUser('mf-employee-b', 'employee', 'MF Employee B');
  customerA = await seedUser('mf-customer-a', 'customer', 'MF Customer A');
  customerB = await seedUser('mf-customer-b', 'customer', 'MF Customer B');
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
  status = 'completed',
  paymentMethod = 'offline',
  paymentStatus = 'paid',
  employee = employeeA,
  exception = null,
  quote = null,
  snapshot = null,
  staffAt = null,
  staffReference = null
} = {}) {
  const result = await query(
    `INSERT INTO service_requests
       (customer_id, service_name, price_amount, duration_minutes, answers, quote,
        driver_booking_snapshot, payment_method, payment_status, payment_exception_code,
        payment_staff_at, payment_staff_reference, assigned_employee_id, status)
     VALUES (?, 'Driver Assist', ?, 120, '{}', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [customer, price,
      quote ? JSON.stringify(quote) : null,
      snapshot ? JSON.stringify(snapshot) : null,
      paymentMethod, paymentStatus, exception, staffAt, staffReference, employee, status]
  );
  return result.insertId;
}

async function makeAssignment(requestId, employeeId) {
  const result = await query(
    `INSERT INTO request_assignments (request_id, employee_id, assigned_by, status)
     VALUES (?, ?, ?, 'accepted')`,
    [requestId, employeeId, adminId]
  );
  return result.insertId;
}

let paidJobId, pendingJobId;

describe('Batch 5 money flows', () => {
  before(async () => {
    await createSchema();
    await seed();
    app = createApp().listen(0, '127.0.0.1');
    await once(app, 'listening');
    origin = `http://127.0.0.1:${app.address().port}`;
    adminToken = await login('admin', 'mf-admin');
    tokenA = await login('employee', 'mf-employee-a');
    tokenB = await login('employee', 'mf-employee-b');
    customerTokenA = await login('customer', 'mf-customer-a');
    customerTokenB = await login('customer', 'mf-customer-b');
  });

  after(async () => {
    delete process.env.PLATFORM_COMMISSION_PERCENT;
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

  it('AUD-009: employee payouts are scoped to the owner with pending-to-pay jobs', async () => {
    paidJobId = await makeRequest({ price: 1000 });
    pendingJobId = await makeRequest({ price: 500 });

    const recorded = await raw(`/admin/payouts/${paidJobId}`, {
      token: adminToken, method: 'POST',
      body: { amount: '800', paymentMethod: 'upi', paymentReference: 'UPI-REF-1' }
    });
    assert.equal(recorded.status, 201, JSON.stringify(recorded.data));

    const mine = await raw('/employee/payouts', { token: tokenA });
    assert.equal(mine.status, 200, JSON.stringify(mine.data));
    assert.equal(mine.data.payouts.length, 1);
    assert.equal(mine.data.payouts[0].id, paidJobId);
    assert.equal(mine.data.payouts[0].amount, 800);
    assert.equal(mine.data.payouts[0].payoutMethod, 'upi');
    assert.equal(mine.data.payouts[0].payoutReference, 'UPI-REF-1');
    assert.ok(mine.data.payouts[0].paidAt, 'paid date is present');
    assert.deepEqual(mine.data.pending.map((job) => job.id), [pendingJobId],
      'pending excludes the paid-out job');
    assert.equal(mine.data.totals.grossBooked, 1500);
    assert.equal(mine.data.totals.paidOut, 800);
    assert.equal(mine.data.totals.pending, 500);
    assert.equal(mine.data.totals.commissionPercent, 0, 'commission defaults to none');

    const other = await raw('/employee/payouts', { token: tokenB });
    assert.equal(other.status, 200);
    assert.deepEqual(other.data.payouts, [], "employee B cannot see A's payout rows");
    assert.deepEqual(other.data.pending, [], "employee B cannot see A's pending jobs");
    assert.equal(other.data.totals.grossBooked, 0);
    assert.equal(other.data.totals.paidOut, 0);
    assert.equal(other.data.totals.pending, 0);
  });

  it('AUD-037: a voided payout frees the job for a corrected re-record', async () => {
    const noReason = await raw(`/admin/payouts/${paidJobId}`, {
      token: adminToken, method: 'PATCH', body: { void: true, reason: '  ' }
    });
    assert.equal(noReason.status, 400, JSON.stringify(noReason.data));

    const voided = await raw(`/admin/payouts/${paidJobId}`, {
      token: adminToken, method: 'PATCH', body: { void: true, reason: 'Wrong amount recorded' }
    });
    assert.equal(voided.status, 200, JSON.stringify(voided.data));

    const again = await raw(`/admin/payouts/${paidJobId}`, {
      token: adminToken, method: 'PATCH', body: { void: true, reason: 'Twice' }
    });
    assert.equal(again.status, 409, JSON.stringify(again.data));

    const mine = await raw('/employee/payouts', { token: tokenA });
    assert.equal(mine.data.totals.paidOut, 0, 'voided rows never count toward paid out');
    assert.ok(mine.data.pending.some((job) => job.id === paidJobId),
      'voided job returns to pending-to-pay');
    assert.equal(mine.data.totals.pending, 1500);
    assert.equal(mine.data.totals.grossBooked, 1500);

    const duplicate = await raw(`/admin/payouts/${pendingJobId}`, {
      token: adminToken, method: 'POST', body: { amount: '500' }
    });
    assert.equal(duplicate.status, 201, JSON.stringify(duplicate.data));

    const rerecorded = await raw(`/admin/payouts/${paidJobId}`, {
      token: adminToken, method: 'POST',
      body: { amount: '900', paymentMethod: 'cash', paymentReference: 'CASH-9' }
    });
    assert.equal(rerecorded.status, 201, JSON.stringify(rerecorded.data));

    const [row] = await query(
      'SELECT amount, payment_method, payment_reference, voided_at, void_reason FROM employee_payouts WHERE request_id = ?',
      [paidJobId]
    );
    assert.equal(String(row.amount), '900.00');
    assert.equal(row.payment_method, 'cash');
    assert.equal(row.payment_reference, 'CASH-9');
    assert.equal(row.voided_at, null, 're-record clears the void');
    assert.equal(row.void_reason, null);

    const blocked = await raw(`/admin/payouts/${paidJobId}`, {
      token: adminToken, method: 'POST', body: { amount: '900' }
    });
    assert.equal(blocked.status, 409, 'an active payout still blocks duplicates');
    assert.match(blocked.data.error, /already recorded/);

    const mineAfter = await raw('/employee/payouts', { token: tokenA });
    assert.equal(mineAfter.data.totals.paidOut, 1400);
    assert.deepEqual(mineAfter.data.pending, []);
  });

  it('AUD-037: commission math follows PLATFORM_COMMISSION_PERCENT with a zero default', async () => {
    assert.equal(payoutCore.platformCommissionPercent({}), 0);
    assert.equal(payoutCore.platformCommissionPercent({ PLATFORM_COMMISSION_PERCENT: '10' }), 10);
    assert.equal(payoutCore.platformCommissionPercent({ PLATFORM_COMMISSION_PERCENT: 'junk' }), 0);
    assert.equal(payoutCore.platformCommissionPercent({ PLATFORM_COMMISSION_PERCENT: '150' }), 100);
    assert.equal(payoutCore.commissionFor(1000, 10), 100);
    assert.equal(payoutCore.driverShareFor(1000, 10), 900);
    assert.equal(payoutCore.commissionFor(999, 7.5), 75);
    assert.equal(payoutCore.commissionFor(1000, 0), 0);
    assert.equal(payoutCore.driverShareFor(1000, 0), 1000);

    process.env.PLATFORM_COMMISSION_PERCENT = '10';
    try {
      const list = await raw('/admin/payouts', { token: adminToken });
      assert.equal(list.status, 200, JSON.stringify(list.data));
      assert.equal(list.data.commissionPercent, 10);
      const job = list.data.payouts.find((entry) => entry.id === paidJobId);
      assert.equal(job.commissionAmount, 100);
      assert.equal(job.driverShareAmount, 900);

      const mine = await raw('/employee/payouts', { token: tokenA });
      assert.equal(mine.data.totals.commissionPercent, 10);
    } finally {
      delete process.env.PLATFORM_COMMISSION_PERCENT;
    }

    const listAfter = await raw('/admin/payouts', { token: adminToken });
    assert.equal(listAfter.data.commissionPercent, 0, 'unset env restores the no-deduction default');
  });

  it('AUD-016: finance filters combine server-side and summary totals add up', async () => {
    const dueId = await makeRequest({ price: 1000, paymentStatus: 'offline_due', status: 'completed' });
    const refundId = await makeRequest({
      price: 2000, paymentStatus: 'refund_due', status: 'cancelled',
      paymentMethod: 'online', exception: 'conflicting_refund'
    });
    await makeRequest({
      price: 3000, paymentStatus: 'paid', status: 'completed',
      paymentMethod: 'online', exception: 'payment_amount_currency_mismatch'
    });

    const refundOnly = await raw('/admin/requests?paymentStatus=refund_due', { token: adminToken });
    assert.equal(refundOnly.status, 200, JSON.stringify(refundOnly.data));
    assert.ok(refundOnly.data.requests.length >= 1);
    assert.ok(refundOnly.data.requests.every((item) => item.paymentStatus === 'refund_due'),
      'paymentStatus filter returns only matching rows');
    assert.ok(refundOnly.data.requests.some((item) => item.id === refundId));

    const combined = await raw('/admin/requests?status=completed&paymentStatus=offline_due', { token: adminToken });
    assert.equal(combined.status, 200);
    assert.ok(combined.data.requests.every((item) => item.status === 'completed' && item.paymentStatus === 'offline_due'),
      'status and paymentStatus filters combine');
    assert.ok(combined.data.requests.some((item) => item.id === dueId));

    const exceptionOnly = await raw('/admin/requests?exception=conflicting_refund', { token: adminToken });
    assert.equal(exceptionOnly.status, 200);
    assert.ok(exceptionOnly.data.requests.length >= 1);
    assert.ok(exceptionOnly.data.requests.every((item) => item.paymentDetails?.exceptionCode === 'conflicting_refund'),
      'exception filter returns only matching rows');

    const bogus = await raw('/admin/requests?paymentStatus=bogus', { token: adminToken });
    assert.equal(bogus.status, 200);
    assert.ok(bogus.data.requests.length > refundOnly.data.requests.length,
      'an unknown payment state is ignored rather than emptying the queue');

    const summary = await raw('/admin/finance/summary', { token: adminToken });
    assert.equal(summary.status, 200, JSON.stringify(summary.data));
    assert.equal(summary.data.refundDueTotal, 2000);
    assert.equal(summary.data.refundDueCount, 1);
    assert.equal(summary.data.byPaymentStatus.offline_due.amount, 1000);
    assert.equal(summary.data.byPaymentStatus.offline_due.count, 1);
    assert.equal(summary.data.byException.conflicting_refund.amount, 2000);
    assert.equal(summary.data.byException.payment_amount_currency_mismatch.count, 1);
  });

  it('AUD-043: the assigned driver records the full offline collection on completion', async () => {
    const jobId = await makeRequest({
      price: 1200, status: 'in_progress', paymentStatus: 'offline_due'
    });
    const assignmentId = await makeAssignment(jobId, employeeA);
    const complete = (token, body) => raw(`/employee/assignments/${assignmentId}/complete`, {
      token, method: 'POST', body
    });

    const stranger = await complete(tokenB, { collectedAmount: '1200', collectedMethod: 'cash' });
    assert.equal(stranger.status, 404, "another driver's job is not theirs to complete");

    const missing = await complete(tokenA, undefined);
    assert.equal(missing.status, 400, JSON.stringify(missing.data));
    assert.match(missing.data.error, /Record the offline collection/);

    const partial = await complete(tokenA, { collectedAmount: '1000', collectedMethod: 'cash' });
    assert.equal(partial.status, 400, JSON.stringify(partial.data));
    assert.match(partial.data.error, /Partial payments are not supported/);

    const badMethod = await complete(tokenA, { collectedAmount: '1200', collectedMethod: 'cheque' });
    assert.equal(badMethod.status, 400, JSON.stringify(badMethod.data));
    assert.match(badMethod.data.error, /Choose how the customer paid/);

    const done = await complete(tokenA, { collectedAmount: '1200', collectedMethod: 'upi' });
    assert.equal(done.status, 200, JSON.stringify(done.data));

    const [row] = await query(
      `SELECT status, payment_status, payment_staff_action, payment_staff_reference, payment_staff_user_id
       FROM service_requests WHERE id = ?`,
      [jobId]
    );
    assert.equal(row.status, 'completed');
    assert.equal(row.payment_status, 'paid');
    assert.equal(row.payment_staff_action, 'collection');
    assert.equal(row.payment_staff_reference, 'upi');
    assert.equal(row.payment_staff_user_id, employeeA);

    const onlineJobId = await makeRequest({
      price: 800, status: 'in_progress', paymentStatus: 'paid', paymentMethod: 'online'
    });
    const onlineAssignment = await makeAssignment(onlineJobId, employeeA);
    const withCollection = await raw(`/employee/assignments/${onlineAssignment}/complete`, {
      token: tokenA, method: 'POST', body: { collectedAmount: '800', collectedMethod: 'cash' }
    });
    assert.equal(withCollection.status, 400, JSON.stringify(withCollection.data));
    assert.match(withCollection.data.error, /does not need an offline collection/);

    const plain = await raw(`/employee/assignments/${onlineAssignment}/complete`, {
      token: tokenA, method: 'POST', body: {}
    });
    assert.equal(plain.status, 200, 'a job that is not offline_due completes without a collection');
  });

  it('AUD-028: the invoice is owner-only and carries the pricing breakdown', async () => {
    const invoiceJobId = await makeRequest({
      price: 1500,
      quote: { rateUnit: 'hour', rateAmount: 500, quantity: 3, priceAmount: 1500, durationMinutes: 180 },
      snapshot: {
        choices: { tripArea: { id: 'in_city', label: 'In City' } },
        pricing: { ratePerKmPaise: 1500, status: 'dispatch_confirmation_pending' },
        trip: {
          pickupAddress: '1 Road', destination: '2 Road',
          scheduleAt: '2026-01-01T10:00:00.000Z', approxDistanceKm: 25
        }
      },
      staffAt: '2026-01-02 10:00:00', staffReference: 'cash'
    });

    const mine = await raw(`/customer/requests/${invoiceJobId}/invoice`, { token: customerTokenA });
    assert.equal(mine.status, 200, JSON.stringify(mine.data));
    const { invoice } = mine.data;
    assert.equal(invoice.reference, `REQ-${String(invoiceJobId).padStart(5, '0')}`);
    assert.equal(invoice.customerName, 'MF Customer A');
    assert.equal(invoice.serviceName, 'Driver Assist');
    assert.equal(invoice.priceAmount, 1500);
    assert.equal(invoice.pricing.quote.priceAmount, 1500);
    assert.equal(invoice.pricing.quote.rateAmount, 500);
    assert.equal(invoice.pricing.ratePerKmPaise, 1500);
    assert.equal(invoice.pricing.tripAreaLabel, 'In City');
    assert.equal(invoice.pricing.approxDistanceKm, 25);
    assert.equal(invoice.schedule.pickupAddress, '1 Road');
    assert.equal(invoice.schedule.destination, '2 Road');
    assert.equal(invoice.payment.method, 'offline');
    assert.equal(invoice.payment.status, 'paid');
    assert.ok(invoice.payment.paidAt, 'paid date comes from the recorded collection');

    const other = await raw(`/customer/requests/${invoiceJobId}/invoice`, { token: customerTokenB });
    assert.equal(other.status, 404, "another customer's invoice reads as absent");
  });

  it('AUD-027: an approximate distance snapshots with the trip and bad values fail', () => {
    const choices = {
      timing: { id: 'pickup_now' }, tripType: { id: 'one_way' }, rider: { id: 'for_me' }
    };
    const booker = { display_name: 'MF Customer A' };

    const errors = {};
    const trip = driverTrip.validateDriverTrip(
      { pickupAddress: '1 Road', destination: '2 Road', approxDistanceKm: 42.5 },
      choices, booker, '+91 90000 00000', errors
    );
    assert.equal(errors['driverBooking.trip.approxDistanceKm'], undefined);
    assert.equal(trip.approxDistanceKm, 42.5);

    const badErrors = {};
    driverTrip.validateDriverTrip(
      { pickupAddress: '1 Road', destination: '2 Road', approxDistanceKm: -5 },
      choices, booker, '+91 90000 00000', badErrors
    );
    assert.match(badErrors['driverBooking.trip.approxDistanceKm'], /approximate distance/);
  });

  it('reconciles a Hyderabad calendar month between employee and admin payouts', async () => {
    const seeds = [
      { paidAt: '2026-11-30T18:29:59.000Z', amount: 100 },
      { paidAt: '2026-11-30T18:30:00.000Z', amount: 300 },
      { paidAt: '2026-12-31T18:29:59.000Z', amount: 400 },
      { paidAt: '2026-12-31T18:30:00.000Z', amount: 200 },
      { paidAt: '2026-12-15T12:00:00.000Z', amount: 500, voided: true }
    ];
    for (const seed of seeds) {
      seed.id = await makeRequest();
      const record = await raw(`/admin/payouts/${seed.id}`, {
        token: adminToken, method: 'POST', body: { amount: seed.amount }
      });
      assert.equal(record.status, 201, JSON.stringify(record.data));
      await query(
        'UPDATE employee_payouts SET paid_at = FROM_UNIXTIME(?), voided_at = ? WHERE request_id = ?',
        [Date.parse(seed.paidAt) / 1000, seed.voided ? '2026-12-16 12:00:00' : null, seed.id]
      );
    }
    const ids = new Set(seeds.map(({ id }) => id));
    const start = Date.parse('2026-12-01T00:00:00+05:30');
    const end = Date.parse('2027-01-01T00:00:00+05:30');
    for (const [route, token] of [['/admin/payouts', adminToken], ['/employee/payouts', tokenA]]) {
      const response = await raw(route, { token });
      assert.equal(response.status, 200, JSON.stringify(response.data));
      const rows = response.data.payouts.filter(({ id }) => ids.has(id));
      assert.equal(rows.length, seeds.length);
      const december = rows.filter(({ paidAt, voidedAt }) => !voidedAt && Date.parse(paidAt) >= start && Date.parse(paidAt) < end);
      assert.equal(december.reduce((sum, row) => sum + Number(row.amount), 0), 700);
    }
  });
});
