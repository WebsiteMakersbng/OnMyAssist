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
  // ?? keeps an explicitly empty password (passwordless local test instance),
  // matching security-core.test.mjs.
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
  NODE_ENV: 'test',
  // Scope 13: the whole suite runs with signup OTP switched on, yet every
  // registration below sends no mobile verification token.
  OTP_ENABLED: 'true'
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
const GENERIC_REGISTER = {
  message: 'If that mobile number and email are available, an account has been created. Sign in with your mobile number or email to continue.'
};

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

  it('AC-3/AC-6: a create makes one active customer with a generated username, a live session after sign in, and no contact rows', async () => {
    // AUD-032: a genuine create gets the generic 201 with no token or user,
    // exactly like a duplicate. Sign in mints the session.
    const created = await register(account('  +91 98765 11111  ', { name: '  Asha Rao  ', email: '  Asha@Example.COM ' }));
    assert.deepEqual(created, GENERIC_REGISTER, 'a genuine create gets only the generic message');
    const signedIn = await signIn({ role: 'customer', identifier: '+91 98765 11111', password: PASSWORD });
    assert.match(signedIn.user.username, /^customer_[0-9a-f]{32}$/);
    assert.equal(signedIn.user.displayName, 'Asha Rao');
    assert.equal(signedIn.user.role, 'customer');
    assert.equal(signedIn.user.phone, '+91 98765 11111');

    const [row] = await query('SELECT login_mobile, login_email, is_active FROM users WHERE id = ?', [signedIn.user.id]);
    assert.equal(row.login_mobile, '919876511111');
    assert.equal(row.login_email, 'asha@example.com');
    assert.equal(row.is_active, 1);

    assert.equal((await json('/auth/me', 200, { token: signedIn.token })).user.id, signedIn.user.id);
    assert.deepEqual((await json('/customer/trip-contacts', 200, { token: signedIn.token })).contacts, []);
    assert.equal((await query('SELECT COUNT(*) AS count FROM service_requests WHERE customer_id = ?', [signedIn.user.id]))[0].count, 0);

    // A second create for the same mobile, in another format, is
    // indistinguishable from the genuine create (AUD-032) and makes nothing.
    const twice = await register(account('+919876511111'));
    assert.deepEqual(twice, created, 'duplicate mobile gets the genuine generic response');
    const emailTwice = await register(account('+91 90000 55555', { email: 'ASHA@example.com' }));
    assert.deepEqual(emailTwice, created, 'duplicate email gets the same generic response');
    assert.equal((await query("SELECT COUNT(*) AS count FROM users WHERE role = 'customer'"))[0].count, 3);

    // The duplicate answer carries no session cookie either.
    const dupResponse = await fetch(`${origin}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(account('+919876511111'))
    });
    assert.equal(dupResponse.status, 201);
    assert.equal(dupResponse.headers.get('set-cookie'), null, 'duplicate registration sets no session cookie');
    assert.deepEqual(await dupResponse.json(), GENERIC_REGISTER);
  });

  it('AC-5: a legacy username or a profile contact is not silently merged', async () => {
    // A mobile like legacy username reserves that key (generic 201, AUD-032).
    const clash = await register(account('90000 12345'));
    assert.deepEqual(clash, GENERIC_REGISTER, 'reserved mobile gets the generic response');
    assert.equal((await query("SELECT COUNT(*) AS count FROM users WHERE display_name = 'New Customer' AND login_mobile IS NOT NULL"))[0].count, 0);

    // A profile phone on an existing account does not reserve it: the new
    // account registers generically and signs in.
    const allowed = await register(account('90000 00001', { email: 'fresh@example.com' }));
    assert.deepEqual(allowed, GENERIC_REGISTER);
    const allowedSignIn = await signIn({ role: 'customer', identifier: 'fresh@example.com', password: PASSWORD });
    assert.equal(allowedSignIn.user.role, 'customer');
  });

  it('AC-4: sign in resolves mobile, email, or username and fails generically otherwise', async () => {
    const created = await register(account('+91 98765 22222', { name: 'Ravi', email: 'ravi@example.com' }));
    assert.deepEqual(created, GENERIC_REGISTER);
    const createdSignIn = await signIn({ role: 'customer', identifier: '+91 98765 22222', password: PASSWORD });

    for (const identifier of ['+91 98765 22222', '+919876522222', '+91-98765-22222', 'ravi@example.com', 'RAVI@Example.com ']) {
      const signed = await signIn({ role: 'customer', identifier, password: PASSWORD });
      assert.equal(signed.user.id, createdSignIn.user.id, `${identifier} resolves to the created account`);
    }
    assert.equal(
      (await signIn({ role: 'customer', identifier: 'customer', password: 'customer123' })).user.username,
      'customer',
      'legacy username sign in keeps working'
    );
    const roleMismatch = await json('/auth/login', 401, {
      method: 'POST', body: { role: 'employee', username: 'admin', password: 'admin123' }
    });
    assert.equal(roleMismatch.error, 'Invalid username or password.', 'wrong role gets the generic credential error (AUD-032)');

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
    assert.deepEqual(await register(account('+91 98765 33333', { name: 'First' })), GENERIC_REGISTER);
    assert.deepEqual(await register(account('+91 98765 44444', { name: 'Second' })), GENERIC_REGISTER);
    const first = await signIn({ role: 'customer', identifier: '+91 98765 33333', password: PASSWORD });
    const second = await signIn({ role: 'customer', identifier: '+91 98765 44444', password: PASSWORD });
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

  it('scope 13: registration accepts a valid mobile with no verification token while OTP is enabled', async () => {
    // This suite imports the app with OTP_ENABLED=true (see the env above).
    const created = await register(account('+91 98765 66666', { name: 'No Token' }));
    assert.deepEqual(created, GENERIC_REGISTER, 'no-token signup is accepted');
    const signedIn = await signIn({ role: 'customer', identifier: '+91 98765 66666', password: PASSWORD });
    const [row] = await query('SELECT phone_verified FROM users WHERE id = ?', [signedIn.user.id]);
    assert.equal(Number(row.phone_verified), 0, 'no token means the mobile stays unverified');

    // The mobile itself is still required and validated.
    assert.ok((await register(account('1234567890'), 400)).details.mobile, 'invalid mobile still rejected');
    assert.ok((await register(account(''), 400)).details.mobile, 'blank mobile still rejected');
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
