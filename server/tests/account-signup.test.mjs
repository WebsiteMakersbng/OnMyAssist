// Durable regression coverage for booking popup sign up (spec 0009).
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
  NODE_ENV: 'test'
})) process.env[key] = value;

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.join(here, '..');
const load = (file) => import(pathToFileURL(path.join(serverRoot, 'src', file)));

const [{ createApp }, { pool, query }, { hashPassword }] = await Promise.all([
  load('app.js'), load('db.js'), load('auth.js')
]);

let app, origin, databaseCreated, admin;
const state = {};
const PASSWORD = 'account-pass-1';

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
  for (const { username, password, role, displayName, phone } of [
    { username: 'admin', password: 'admin123', role: 'admin', displayName: 'Test admin' },
    { username: 'customer', password: 'customer123', role: 'customer', displayName: 'Legacy customer', phone: '+91 90000 00001' },
    { username: '9000012345', password: 'legacy123', role: 'customer', displayName: 'Mobile named legacy' }
  ]) {
    await query(
      'INSERT INTO users (username, password_hash, role, display_name, phone) VALUES (?, ?, ?, ?, ?)',
      [username, await hashPassword(password), role, displayName, phone ?? null]
    );
  }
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
const register = (body, status = 201) => json('/auth/register', status, { method: 'POST', body });
const signIn = (body, status = 200) => json('/auth/login', status, { method: 'POST', body });
const account = (mobile, extra = {}) => ({
  name: 'New Customer', mobile, password: PASSWORD, ...extra
});

describe('Booking popup sign up (spec 0009)', () => {
  before(async () => {
    await createSchema();
    await seed();
    app = createApp().listen(0, '127.0.0.1');
    await once(app, 'listening');
    origin = `http://127.0.0.1:${app.address().port}`;
    admin = (await signIn({ role: 'admin', username: 'admin', password: 'admin123' })).token;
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

  it('AC-2: every required field validates before anything is created', async () => {
    const count = async () => (await query("SELECT COUNT(*) AS count FROM users WHERE role = 'customer'"))[0].count;
    const start = await count();

    const blank = await register({ name: ' ', mobile: '', email: '', password: '' }, 400);
    assert.ok(blank.details.name);
    assert.ok(blank.details.mobile);
    assert.ok(blank.details.password);

    assert.ok((await register(account('123456'), 400)).details.mobile, 'too few digits');
    assert.ok((await register(account('+91 98765 43210', { password: 'short' }), 400)).details.password);
    assert.ok((await register(account('+91 98765 43210', { password: 'x'.repeat(65) }), 400)).details.password);
    assert.ok((await register(account('+91 98765 43210', { email: 'not-an-email' }), 400)).details.email);
    assert.ok((await register(account('+91 98765 43210', { email: 'two @at.com' }), 400)).details.email);

    assert.equal(await count(), start, 'no partial account on validation failure');
  });

  it('AC-3/AC-6: a create makes one active customer with a generated username, a live session, and no contact rows', async () => {
    const created = await register(account('  +91 98765 11111  ', { name: '  Asha Rao  ', email: '  Asha@Example.COM ' }));
    assert.match(created.user.username, /^customer_[0-9a-f]{32}$/);
    assert.equal(created.user.displayName, 'Asha Rao');
    assert.equal(created.user.role, 'customer');
    assert.equal(created.user.phone, '+91 98765 11111');

    const [row] = await query('SELECT login_mobile, login_email, is_active FROM users WHERE id = ?', [created.user.id]);
    assert.equal(row.login_mobile, '919876511111');
    assert.equal(row.login_email, 'asha@example.com');
    assert.equal(row.is_active, 1);

    assert.equal((await json('/auth/me', 200, { token: created.token })).user.id, created.user.id);
    assert.deepEqual((await json('/customer/trip-contacts', 200, { token: created.token })).contacts, []);
    assert.equal((await query('SELECT COUNT(*) AS count FROM service_requests WHERE customer_id = ?', [created.user.id]))[0].count, 0);

    // A second create for the same mobile, in another format, is a field error and creates nothing.
    const twice = await register(account('+919876511111'), 409);
    assert.ok(twice.details.mobile);
    const emailTwice = await register(account('+91 90000 55555', { email: 'ASHA@example.com' }), 409);
    assert.ok(emailTwice.details.email);
    assert.equal((await query("SELECT COUNT(*) AS count FROM users WHERE role = 'customer'"))[0].count, 3);
  });

  it('AC-5: a legacy username or a profile contact is not silently merged', async () => {
    // A mobile like legacy username reserves that key.
    const clash = await register(account('90000 12345'), 409);
    assert.ok(clash.details.mobile);
    assert.equal((await query("SELECT COUNT(*) AS count FROM users WHERE display_name = 'New Customer' AND login_mobile IS NOT NULL"))[0].count, 0);

    // A profile phone on an existing account does not reserve it.
    const allowed = await register(account('90000 00001', { email: 'fresh@example.com' }));
    assert.equal(allowed.user.role, 'customer');
  });

  it('AC-4: sign in resolves mobile, email, or username and fails generically otherwise', async () => {
    const created = await register(account('+91 98765 22222', { name: 'Ravi', email: 'ravi@example.com' }));

    for (const identifier of ['+91 98765 22222', '+919876522222', '+91-98765-22222', 'ravi@example.com', 'RAVI@Example.com ']) {
      const signed = await signIn({ role: 'customer', identifier, password: PASSWORD });
      assert.equal(signed.user.id, created.user.id, `${identifier} resolves to the created account`);
    }
    assert.equal(
      (await signIn({ role: 'customer', identifier: 'customer', password: 'customer123' })).user.username,
      'customer',
      'legacy username sign in keeps working'
    );
    const roleMismatch = await json('/auth/login', 403, {
      method: 'POST', body: { role: 'employee', username: 'admin', password: 'admin123' }
    });
    assert.match(roleMismatch.error, /admin/, 'staff tabs stay on username and role checks');

    const missing = await signIn({ role: 'customer', identifier: 'nobody-here', password: PASSWORD }, 401);
    assert.equal(missing.error, 'Invalid username or password.');
    const wrong = await signIn({ role: 'customer', identifier: 'ravi@example.com', password: 'wrong-pass' }, 401);
    assert.equal(wrong.error, missing.error, 'the response never reveals which field failed');

    // Staff accounts are unreachable through the customer identifier lookup.
    const staffMobile = '+91 90000 00001';
    assert.equal((await query('SELECT username FROM users WHERE phone = ?', [staffMobile]))[0].username, 'customer');
    assert.equal((await signIn({ role: 'customer', identifier: staffMobile, password: 'customer123' }, 401)).error,
      missing.error, 'a profile phone is not a sign in key');

    // Both sign in shapes at once is rejected.
    const both = await json('/auth/login', 400, {
      method: 'POST', body: { role: 'customer', identifier: 'ravi@example.com', username: 'customer', password: PASSWORD }
    });
    assert.ok(both.details.identifier);
  });

  it('AC-3/AC-7: the new account sees only its own session and contacts', async () => {
    const first = await register(account('+91 98765 33333', { name: 'First' }));
    const second = await register(account('+91 98765 44444', { name: 'Second' }));
    const contact = { id: randomUUID(), name: 'Shared contact', phone: '98765 99999', city: 'Hyderabad' };

    await json('/customer/trip-contacts', 201, {
      method: 'POST', token: first.token, account: first.user.id, body: contact
    });
    const firstContacts = await json('/customer/trip-contacts', 200, { token: first.token, account: first.user.id });
    assert.equal(firstContacts.contacts.length, 1);
    const secondContacts = await json('/customer/trip-contacts', 200, { token: second.token, account: second.user.id });
    assert.deepEqual(secondContacts.contacts, []);
    assert.equal((await json('/auth/me', 200, { token: second.token })).user.id, second.user.id);

    // Chaos guard: the first session still resolves to the first account only.
    assert.equal((await json('/auth/me', 200, { token: first.token })).user.id, first.user.id);
  });

  it('AC-4: an admin page cannot mint an identifier sign in for staff accounts', async () => {
    const adminByMobile = await json('/auth/login', 400, {
      method: 'POST', body: { role: 'admin', identifier: 'admin', password: 'admin123' }
    });
    assert.ok(adminByMobile.details.identifier);
    await json('/auth/login', 400, {
      method: 'POST', body: { role: 'admin', identifier: 'admin@example.com', password: 'admin123' }
    });
    assert.equal((await json('/auth/me', 200, { token: admin })).user.role, 'admin');
  });
});
