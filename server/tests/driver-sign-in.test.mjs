// Durable regression coverage for simplifying Driver sign in (spec 0015).
//
//   cd server && npm test
//
// The suite builds its own database from server/sql/schema.sql and seeds only
// fixtures, so it never touches the developer's local database. Point it at any
// disposable MySQL 8+ server with the OMA_TEST_DB_* variables (defaults below).

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { after, before, describe, it } from 'node:test';
import mysql from 'mysql2/promise';

const execFileAsync = promisify(execFile);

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

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.join(here, '..');
const load = (file) => import(pathToFileURL(path.join(serverRoot, 'src', file)));

const [{ createApp }, { pool, query }, { hashPassword }] = await Promise.all([
  load('app.js'), load('db.js'), load('auth.js')
]);

let app, origin, databaseCreated, adminToken;
let serviceA, serviceB;
let hiredId, otherId, numericId, offId, legacyId, customerId, custOffId, editDriverId;
const GENERIC_401 = { error: 'Invalid username or password.' };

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

async function seedUser({ username, password, role, displayName, loginEmail = null, loginMobile = null, active = true }) {
  const result = await query(
    `INSERT INTO users (username, password_hash, role, display_name, login_email, login_mobile, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [username, await hashPassword(password), role, displayName, loginEmail, loginMobile, active ? 1 : 0]
  );
  return result.insertId;
}

async function seedService(slug, name, sortOrder) {
  const result = await query(
    `INSERT INTO services
       (slug, name, category, tagline, description, rate_amount, rate_unit,
        payment_timing, image_url, includes, sort_order, is_active)
     VALUES (?, ?, 'Drivers', 'Fixture service.', 'Fixture service description.', 349, 'hour',
       'Pay at booking', '/images/service-driver.jpg', ?, ?, 1)`,
    [slug, name, JSON.stringify(['Checked']), sortOrder]
  );
  return result.insertId;
}

async function seed() {
  serviceA = await seedService('driver-assist', 'Driver Assist', 1);
  serviceB = await seedService('home-help', 'Home Help', 2);
  await seedUser({ username: 'spec15-admin', password: 'admin-pass-1', role: 'admin', displayName: 'Spec15 Admin' });
  hiredId = await seedUser({
    username: 'hired_driver', password: 'driver-pass-1', role: 'employee', displayName: 'Same Name',
    loginEmail: 'driver@example.test', loginMobile: '9812345670'
  });
  otherId = await seedUser({
    username: 'other_driver', password: 'driver-pass-2', role: 'employee', displayName: 'Same Name',
    loginEmail: 'other@example.test', loginMobile: '9812345671'
  });
  numericId = await seedUser({
    username: '9812345670', password: 'driver-pass-3', role: 'employee', displayName: 'Numeric Name',
    loginEmail: 'numeric@example.test', loginMobile: '9812345672'
  });
  offId = await seedUser({
    username: 'off_driver', password: 'driver-pass-4', role: 'employee', displayName: 'Off Driver',
    loginMobile: '9812345673', active: false
  });
  legacyId = await seedUser({
    username: 'legacy_driver', password: 'driver-pass-5', role: 'employee', displayName: 'Legacy Driver'
  });
  customerId = await seedUser({
    username: 'spec15-customer', password: 'cust-pass-1', role: 'customer', displayName: 'Spec15 Customer',
    loginEmail: 'cust@example.test', loginMobile: '9812345674'
  });
  custOffId = await seedUser({
    username: 'spec15-custoff', password: 'cust-pass-2', role: 'customer', displayName: 'Off Customer',
    loginEmail: 'custoff@example.test', active: false
  });
  for (const id of [hiredId, otherId, numericId, offId, legacyId]) {
    await query('INSERT INTO employee_services (employee_id, service_id) VALUES (?, ?)', [id, serviceA]);
  }
}

async function call(pathName, { token, method = 'GET', body } = {}) {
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

async function expectCall(pathName, status, options) {
  const outcome = await call(pathName, options);
  assert.equal(outcome.status, status, `${options?.method || 'GET'} ${pathName} → ${outcome.status} ${JSON.stringify(outcome.data)}`);
  return outcome.data;
}

const login = (body) => call('/auth/login', { method: 'POST', body });
const employeeBody = (extra = {}) => ({
  displayName: 'Fixture Driver', phone: '', areaId: null, isActive: true, serviceIds: [serviceA], ...extra
});

async function runSetup() {
  const { stdout, stderr } = await execFileAsync(
    process.execPath,
    [path.join(serverRoot, 'scripts', 'setup.js')],
    {
      cwd: serverRoot,
      timeout: 120000,
      env: {
        ...process.env,
        DB_HOST: TEST_DB.host, DB_PORT: String(TEST_DB.port), DB_USER: TEST_DB.user,
        DB_PASSWORD: TEST_DB.password, DB_NAME: TEST_DB.database, NODE_ENV: 'test',
        DEMO_SEED: 'true'
      }
    }
  );
  return `${stdout}\n${stderr}`;
}

describe('Simplify Driver sign in (spec 0015): AC-2, AC-3, AC-6', () => {
  before(async () => {
    await createSchema();
    await seed();
    app = createApp().listen(0, '127.0.0.1');
    await once(app, 'listening');
    origin = `http://127.0.0.1:${app.address().port}`;
    adminToken = (await expectCall('/auth/login', 200, {
      method: 'POST', body: { role: 'admin', username: 'spec15-admin', password: 'admin-pass-1' }
    })).token;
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

  it('AC-2: untyped email and mobile sign in resolve the hired driver, formatting aside', async () => {
    const byEmail = await login({ role: 'employee', identifier: '  DRIVER@Example.Test ', password: 'driver-pass-1' });
    assert.equal(byEmail.status, 200, JSON.stringify(byEmail.data));
    assert.equal(byEmail.data.user.id, hiredId);

    for (const identifier of ['9812345670', '+91 98123 45670', '09812345670', '+91-98123-45670']) {
      const byMobile = await login({ role: 'employee', identifier, password: 'driver-pass-1' });
      assert.equal(byMobile.status, 200, `${identifier} → ${JSON.stringify(byMobile.data)}`);
      assert.equal(byMobile.data.user.id, hiredId);
    }
  });

  it('AC-2/AC-3: a matching numeric username cannot shadow the login mobile', async () => {
    const resolved = await login({ role: 'employee', identifier: '9812345670', password: 'driver-pass-1' });
    assert.equal(resolved.status, 200);
    assert.equal(resolved.data.user.id, hiredId, 'the contact owner wins over the numeric username');

    const numeric = await login({ role: 'employee', identifier: '9812345672', password: 'driver-pass-3' });
    assert.equal(numeric.status, 200);
    assert.equal(numeric.data.user.id, numericId);
  });

  it('AC-2: a staff username or display name alone cannot sign in untyped', async () => {
    const byUsername = await login({ role: 'employee', identifier: 'hired_driver', password: 'driver-pass-1' });
    assert.equal(byUsername.status, 401);
    assert.deepEqual(byUsername.data, GENERIC_401);

    const byName = await login({ role: 'employee', identifier: 'Same Name', password: 'driver-pass-1' });
    assert.equal(byName.status, 401);
    assert.deepEqual(byName.data, GENERIC_401);
  });

  it('AC-3: unknown contacts, wrong passwords, and other-role credentials share one 401', async () => {
    const unknown = await login({ role: 'employee', identifier: 'nobody-0015@example.test', password: 'driver-pass-1' });
    assert.equal(unknown.status, 401);
    assert.deepEqual(unknown.data, GENERIC_401);

    const wrong = await login({ role: 'employee', identifier: 'driver@example.test', password: 'wrong-pass-1' });
    assert.equal(wrong.status, 401);
    assert.deepEqual(wrong.data, GENERIC_401);

    const customerAsEmployee = await login({ role: 'employee', identifier: 'cust@example.test', password: 'cust-pass-1' });
    assert.equal(customerAsEmployee.status, 401);
    assert.deepEqual(customerAsEmployee.data, GENERIC_401);

    const employeeAsCustomer = await login({ role: 'customer', identifier: 'driver@example.test', password: 'driver-pass-1' });
    assert.equal(employeeAsCustomer.status, 401);
    assert.deepEqual(employeeAsCustomer.data, GENERIC_401);
  });

  it('AC-3: the role guard runs before account status, even for explicit username calls', async () => {
    const outcome = await login({
      role: 'employee', identifier: 'spec15-custoff', identifierType: 'username', password: 'cust-pass-2'
    });
    assert.equal(outcome.status, 401, 'an inactive customer must not leak the 403 through the employee path');
    assert.deepEqual(outcome.data, GENERIC_401);
  });

  it('AC-3: a deactivated driver with the correct password still gets the 403 office message', async () => {
    const off = await login({ role: 'employee', identifier: '9812345673', password: 'driver-pass-4' });
    assert.equal(off.status, 403);
    assert.equal(off.data.error, 'This account is switched off. Contact the office.');

    const wrongPassword = await login({ role: 'employee', identifier: '9812345673', password: 'wrong-pass-1' });
    assert.equal(wrongPassword.status, 401);
    assert.deepEqual(wrongPassword.data, GENERIC_401);
  });

  it('AC-6: explicit identifierType and legacy username shapes keep working', async () => {
    for (const body of [
      { identifier: 'hired_driver', identifierType: 'username' },
      { identifier: 'driver@example.test', identifierType: 'email' },
      { identifier: '+91 98123 45670', identifierType: 'mobile' }
    ]) {
      const signed = await login({ role: 'employee', ...body, password: 'driver-pass-1' });
      assert.equal(signed.status, 200, `${body.identifierType} → ${JSON.stringify(signed.data)}`);
      assert.equal(signed.data.user.id, hiredId);
    }
    const legacy = await login({ role: 'employee', username: 'hired_driver', password: 'driver-pass-1' });
    assert.equal(legacy.status, 200);
    assert.equal(legacy.data.user.id, hiredId);
  });

  it('AC-6: an empty untyped employee identifier asks for email or mobile', async () => {
    const outcome = await login({ role: 'employee', identifier: '  ', password: 'driver-pass-1' });
    assert.equal(outcome.status, 400);
    assert.equal(outcome.data.details.identifier, 'Enter your email or mobile number');
  });

  it('AC-5: two drivers can share a display name and each sign in with their own contact', async () => {
    const signed = await login({ role: 'employee', identifier: 'other@example.test', password: 'driver-pass-2' });
    assert.equal(signed.status, 200);
    assert.equal(signed.data.user.id, otherId);
    assert.equal(signed.data.user.displayName, 'Same Name');
  });

  it('AC-5: the authorized employee list carries loginEmail and loginMobile', async () => {
    const { employees } = await expectCall('/admin/employees', 200, { token: adminToken });
    const hired = employees.find(({ id }) => id === hiredId);
    assert.equal(hired.loginEmail, 'driver@example.test');
    assert.equal(hired.loginMobile, '9812345670');
    const legacy = employees.find(({ id }) => id === legacyId);
    assert.equal(legacy.loginEmail, null);
    assert.equal(legacy.loginMobile, null);
  });

  it('AC-5: admin create generates the username, stores canonical contacts, and the driver signs in', async () => {
    const created = await expectCall('/admin/employees', 201, {
      token: adminToken, method: 'POST',
      body: {
        displayName: 'Same Name', password: 'new-pass-123',
        loginEmail: '  Edit@Example.Test ', loginMobile: '+91 98123 45680',
        serviceIds: [serviceA]
      }
    });
    editDriverId = created.employee.id;
    assert.match(created.employee.username, /^emp_[0-9a-f]+$/);
    assert.equal(created.employee.displayName, 'Same Name');
    assert.equal(created.employee.loginEmail, 'edit@example.test');
    assert.equal(created.employee.loginMobile, '9812345680');

    const byMobile = await login({ role: 'employee', identifier: '9812345680', password: 'new-pass-123' });
    assert.equal(byMobile.status, 200);
    assert.equal(byMobile.data.user.id, editDriverId);
    const byEmail = await login({ role: 'employee', identifier: 'edit@example.test', password: 'new-pass-123' });
    assert.equal(byEmail.status, 200);
    assert.equal(byEmail.data.user.id, editDriverId);
  });

  it('AC-5: create requires at least one valid login contact and writes nothing without one', async () => {
    const count = async () => (await query("SELECT COUNT(*) AS count FROM users WHERE role = 'employee'"))[0].count;
    const start = await count();

    const missing = await call('/admin/employees', {
      token: adminToken, method: 'POST',
      body: { displayName: 'No Contact', password: 'new-pass-123', serviceIds: [serviceA] }
    });
    assert.equal(missing.status, 400);
    assert.ok(missing.data.details.loginEmail, 'missing contacts report a field error');

    const badEmail = await call('/admin/employees', {
      token: adminToken, method: 'POST',
      body: { displayName: 'Bad Email', password: 'new-pass-123', loginEmail: 'not-an-email', serviceIds: [serviceA] }
    });
    assert.equal(badEmail.status, 400);
    assert.ok(badEmail.data.details.loginEmail);

    const badMobile = await call('/admin/employees', {
      token: adminToken, method: 'POST',
      body: { displayName: 'Bad Mobile', password: 'new-pass-123', loginMobile: '12345', serviceIds: [serviceA] }
    });
    assert.equal(badMobile.status, 400);
    assert.ok(badMobile.data.details.loginMobile);

    const duplicate = await call('/admin/employees', {
      token: adminToken, method: 'POST',
      body: { displayName: 'Copy Cat', password: 'new-pass-123', loginMobile: '+91 98123 45670', serviceIds: [serviceA] }
    });
    assert.equal(duplicate.status, 400);
    assert.ok(duplicate.data.details.loginMobile, 'a formatting variant of a taken mobile reports its field');

    assert.equal(await count(), start, 'failed creates leave no account behind');
  });

  it('AC-5: an edit omitting both login fields can still touch a contactless legacy driver', async () => {
    const updated = await expectCall(`/admin/employees/${legacyId}`, 200, {
      token: adminToken, method: 'PUT',
      body: employeeBody({ displayName: 'Legacy Renamed' })
    });
    assert.equal(updated.employee.displayName, 'Legacy Renamed');
    assert.equal(updated.employee.loginEmail, null);
    assert.equal(updated.employee.loginMobile, null);
  });

  it('AC-5: assigning a login contact later lets the legacy driver sign in untyped', async () => {
    const updated = await expectCall(`/admin/employees/${legacyId}`, 200, {
      token: adminToken, method: 'PUT',
      body: employeeBody({ displayName: 'Legacy Renamed', loginEmail: 'legacy@example.test' })
    });
    assert.equal(updated.employee.loginEmail, 'legacy@example.test');

    const signed = await login({ role: 'employee', identifier: 'legacy@example.test', password: 'driver-pass-5' });
    assert.equal(signed.status, 200);
    assert.equal(signed.data.user.id, legacyId);
  });

  it('AC-5: clearing the last login contact fails and leaves the account unchanged', async () => {
    const outcome = await call(`/admin/employees/${legacyId}`, {
      token: adminToken, method: 'PUT',
      body: employeeBody({ displayName: 'Legacy Renamed', loginEmail: '', loginMobile: '' })
    });
    assert.equal(outcome.status, 400);
    assert.ok(outcome.data.details.loginEmail);

    const [row] = await query('SELECT login_email, login_mobile FROM users WHERE id = ?', [legacyId]);
    assert.equal(row.login_email, 'legacy@example.test');
    assert.equal(row.login_mobile, null);
  });

  it('AC-5: clearing one of two contacts works and the other still signs in', async () => {
    const updated = await expectCall(`/admin/employees/${editDriverId}`, 200, {
      token: adminToken, method: 'PUT',
      body: employeeBody({ displayName: 'Same Name', loginEmail: 'edit@example.test', loginMobile: '' })
    });
    assert.equal(updated.employee.loginMobile, null);
    assert.equal(updated.employee.loginEmail, 'edit@example.test');

    const signed = await login({ role: 'employee', identifier: 'edit@example.test', password: 'new-pass-123' });
    assert.equal(signed.status, 200);
    assert.equal(signed.data.user.id, editDriverId);
  });

  it('AC-5: a duplicate contact on edit rolls the service assignment back too', async () => {
    const outcome = await call(`/admin/employees/${editDriverId}`, {
      token: adminToken, method: 'PUT',
      body: employeeBody({
        displayName: 'Same Name', loginEmail: 'edit@example.test',
        loginMobile: '09812345670', serviceIds: [serviceB]
      })
    });
    assert.equal(outcome.status, 400);
    assert.ok(outcome.data.details.loginMobile);

    const [row] = await query('SELECT login_email, login_mobile FROM users WHERE id = ?', [editDriverId]);
    assert.equal(row.login_mobile, null);
    const services = await query('SELECT service_id FROM employee_services WHERE employee_id = ?', [editDriverId]);
    assert.deepEqual(services.map(({ service_id }) => service_id), [serviceA], 'the service change rolled back with the write');
  });

  it('AC-5: simultaneous creates with the same canonical mobile leave one correct account', async () => {
    const bodies = [
      { displayName: 'Race A', password: 'race-pass-a1', loginMobile: '+91 98123 45681', serviceIds: [serviceA] },
      { displayName: 'Race B', password: 'race-pass-b1', loginMobile: '09812345681', serviceIds: [serviceB] }
    ];
    const results = await Promise.all(bodies.map((body) =>
      call('/admin/employees', { token: adminToken, method: 'POST', body })));
    assert.deepEqual(results.map(({ status }) => status).sort(), [201, 400]);

    const winnerIndex = results.findIndex(({ status }) => status === 201);
    const loserIndex = 1 - winnerIndex;
    assert.ok(results[loserIndex].data.details?.loginMobile, 'the losing write reports the mobile field');

    const rows = await query('SELECT id, display_name FROM users WHERE login_mobile = ?', ['9812345681']);
    assert.equal(rows.length, 1, 'exactly one account holds the canonical mobile');
    assert.equal(rows[0].id, results[winnerIndex].data.employee.id);
    assert.equal(rows[0].display_name, bodies[winnerIndex].displayName);

    const services = await query('SELECT service_id FROM employee_services WHERE employee_id = ?', [rows[0].id]);
    assert.deepEqual(services.map(({ service_id }) => service_id), bodies[winnerIndex].serviceIds);

    const [loser] = await query('SELECT id FROM users WHERE display_name = ?', [bodies[loserIndex].displayName]);
    assert.equal(loser, undefined, 'the losing write left no account behind');

    const signed = await login({ role: 'employee', identifier: '9812345681', password: bodies[winnerIndex].password });
    assert.equal(signed.status, 200);
    assert.equal(signed.data.user.id, rows[0].id);
  });

  it('AC-4: demo setup seeds login mobiles, fills existing rows, and preserves passwords on rerun', async () => {
    await runSetup();
    const demoRow = async (username) =>
      (await query('SELECT id, login_mobile, must_change_password FROM users WHERE username = ?', [username]))[0];
    for (const [username, mobile] of [['employee', '9000011111'], ['ravi', '9000022222'], ['sana', '9000033333']]) {
      const row = await demoRow(username);
      assert.ok(row, `${username} seeded`);
      assert.equal(row.login_mobile, mobile, `${username} login mobile seeded`);
    }

    const signed = await login({ role: 'employee', identifier: '9000011111', password: 'employee123' });
    assert.equal(signed.status, 200, 'the main demo driver signs in with the seeded mobile');

    // Simulate an existing demo database: ravi loses his contact, sana has a
    // rotated password and a cleared first-sign-in flag.
    await query("UPDATE users SET login_mobile = NULL WHERE username = 'ravi'");
    await query('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE username = ?', [
      await hashPassword('sana-changed-1'), 'sana'
    ]);
    const sanaBefore = await demoRow('sana');

    await runSetup();
    assert.equal((await demoRow('ravi')).login_mobile, '9000022222', 'rerun refills a missing demo contact');
    const sanaAfter = (await query('SELECT password_hash, must_change_password, login_mobile FROM users WHERE username = ?', ['sana']))[0];
    assert.equal(sanaAfter.login_mobile, sanaBefore.login_mobile);
    assert.equal(sanaAfter.must_change_password, 0, 'first-sign-in state preserved');
    const sanaSignIn = await login({ role: 'employee', identifier: '9000033333', password: 'sana-changed-1' });
    assert.equal(sanaSignIn.status, 200, 'the rotated demo password survives rerun');

    // A fixture number already held by another account is reported, not stolen.
    await query("UPDATE users SET login_mobile = NULL WHERE username = 'ravi'");
    await query("UPDATE users SET login_mobile = '9000022222' WHERE id = ?", [legacyId]);
    const output = await runSetup();
    assert.match(output, /login mobile 9000022222 is already held by account/);
    assert.equal((await demoRow('ravi')).login_mobile, null, 'the held fixture number stays with its owner');
    const holder = (await query('SELECT login_mobile FROM users WHERE id = ?', [legacyId]))[0];
    assert.equal(holder.login_mobile, '9000022222');
  });
});
