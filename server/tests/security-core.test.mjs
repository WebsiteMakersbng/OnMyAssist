// Durable regression coverage for the Batch 1 security core
// (AUD-001/002/005/032/033/034/036).
//
//   cd server && npm run test -- tests/security-core.test.mjs
//   (or: node --test tests/security-core.test.mjs)
//
// The suite builds its own database from server/sql/schema.sql and seeds only
// fixtures, so it never touches the developer's local database. Point it at any
// disposable MySQL 8+ server with the OMA_TEST_DB_* variables (defaults below).

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { once } from 'node:events';
import { after, before, describe, it } from 'node:test';
import mysql from 'mysql2/promise';

const TEST_DB = {
  host: process.env.OMA_TEST_DB_HOST || '127.0.0.1',
  port: Number(process.env.OMA_TEST_DB_PORT || 3399),
  user: process.env.OMA_TEST_DB_USER || 'root',
  // ?? keeps an explicitly empty password (passwordless local test instance).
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

const [{ createApp }, { pool, query }, { hashPassword }, demoSeedModule] = await Promise.all([
  load('app.js'), load('db.js'), load('auth.js'), load('demo-seed.js')
]);
const { demoSeedEnabled, generateOneTimePassword, resolveAdminSeedPassword } = demoSeedModule;

let app, origin, databaseCreated, admin, adminId, serviceId, employeeId, customerId;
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

async function seed() {
  const service = await query(
    `INSERT INTO services (slug, name, category, tagline, description, rate_amount, rate_unit,
       payment_timing, image_url, includes, sort_order)
     VALUES ('driver-assist', 'Driver Assist', 'Drivers', 'tag', 'desc', 349, 'hour',
       'Pay at booking', '/images/service-driver.jpg', ?, 1)`,
    [JSON.stringify(['Checked'])]
  );
  serviceId = service.insertId;

  const seedUser = async (username, password, role, displayName, extra = {}) => {
    const result = await query(
      `INSERT INTO users (username, password_hash, role, display_name, phone, login_mobile, login_email)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [username, await hashPassword(password), role, displayName,
        extra.phone ?? null, extra.loginMobile ?? null, extra.loginEmail ?? null]
    );
    return result.insertId;
  };
  adminId = await seedUser('sec-admin', 'admin123', 'admin', 'Sec Admin');
  employeeId = await seedUser('sec-employee', FIXTURE_PASSWORD, 'employee', 'Sec Employee');
  customerId = await seedUser('sec-customer', FIXTURE_PASSWORD, 'customer', 'Sec Customer');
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

const loginRaw = (body) => raw('/auth/login', { method: 'POST', body });

function importConfig(env) {
  const target = pathToFileURL(path.join(serverRoot, 'src', 'config.js')).href;
  const script = `import(${JSON.stringify(target)}).then(() => process.exit(0)).catch((e) => { console.error(e.message); process.exit(1); })`;
  return new Promise((resolve) => {
    execFile(process.execPath, ['--input-type=module', '-e', script], {
      cwd: tmpdir(),
      env: { ...process.env, DB_HOST: '127.0.0.1', DB_USER: 'u', DB_NAME: 'd', ...env }
    }, (error, stdout, stderr) => {
      resolve({ code: error ? 1 : 0, stderr: String(stderr || '') });
    });
  });
}

async function makeBooking({ paymentStatus = 'paid', price = 1000 } = {}) {
  const result = await query(
    `INSERT INTO service_requests
       (customer_id, service_name, price_amount, duration_minutes, answers,
        payment_method, payment_status, assigned_employee_id, status)
     VALUES (?, 'Driver Assist', ?, 120, '{}', 'offline', ?, ?, 'completed')`,
    [customerId, price, paymentStatus, employeeId]
  );
  return result.insertId;
}

describe('Batch 1 security core', () => {
  before(async () => {
    await createSchema();
    await seed();
    app = createApp().listen(0, '127.0.0.1');
    await once(app, 'listening');
    origin = `http://127.0.0.1:${app.address().port}`;
    const signed = await loginRaw({ role: 'admin', username: 'sec-admin', password: 'admin123' });
    assert.equal(signed.status, 200, JSON.stringify(signed.data));
    admin = signed.data.token;
    adminId = signed.data.user.id;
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

  it('AUD-001: demo seeding stays off in production and one-time passwords are random', () => {
    assert.equal(demoSeedEnabled({ DEMO_SEED: 'true', NODE_ENV: 'development' }), true);
    assert.equal(demoSeedEnabled({ DEMO_SEED: 'true', NODE_ENV: 'production' }), false);
    assert.equal(demoSeedEnabled({ DEMO_SEED: 'false', NODE_ENV: 'development' }), false);
    assert.equal(demoSeedEnabled({ NODE_ENV: 'development' }), false);

    const first = generateOneTimePassword();
    assert.match(first, /^[0-9a-f]{36}$/);
    assert.notEqual(first, generateOneTimePassword());

    assert.deepEqual(
      resolveAdminSeedPassword({ ADMIN_PASSWORD: 'chosen-pass-1' }),
      { password: 'chosen-pass-1', source: 'env' }
    );
    const generated = resolveAdminSeedPassword({});
    assert.equal(generated.source, 'generated');
    assert.match(generated.password, /^[0-9a-f]{36}$/);
  });

  it('AUD-036: production config fails fast without DB_PASSWORD', async () => {
    const missing = await importConfig({ NODE_ENV: 'production', DB_PASSWORD: '' });
    assert.equal(missing.code, 1, 'production without DB_PASSWORD must fail');
    assert.match(missing.stderr, /DB_PASSWORD/);

    assert.equal((await importConfig({ NODE_ENV: 'production', DB_PASSWORD: 'present' })).code, 0);
    assert.equal((await importConfig({ NODE_ENV: 'development', DB_PASSWORD: '' })).code, 0);
  });

  it('AUD-033: health is readiness while live stays trivial', async () => {
    const ready = await raw('/health');
    assert.equal(ready.status, 200);
    assert.deepEqual(ready.data, { status: 'ok', database: 'up' });
    const live = await raw('/health/live');
    assert.equal(live.status, 200);
    assert.deepEqual(live.data, { status: 'ok' });
  });

  it('CORS: same-origin passes, cross-origin keeps the 403 shape', async () => {
    const get = (headers) => new Promise((resolve, reject) => {
      const req = http.get(`${origin}/api/health/live`, { headers }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => resolve({
          status: res.statusCode,
          headers: res.headers,
          data: body ? JSON.parse(body) : null
        }));
      });
      req.on('error', reject);
    });

    const sameOrigin = await get({ origin });
    assert.equal(sameOrigin.status, 200);
    assert.equal(sameOrigin.headers['access-control-allow-origin'], origin);
    assert.deepEqual(sameOrigin.data, { status: 'ok' });

    const crossOrigin = await get({ origin: 'https://evil.example' });
    assert.equal(crossOrigin.status, 403);
    assert.deepEqual(crossOrigin.data, { error: 'Origin not allowed' });
  });

  it('body-parser errors: malformed JSON is 400 and oversize is 413 on every route', async () => {
    const postRaw = async (pathname, body) => {
      const response = await fetch(`${origin}${pathname}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body
      });
      const text = await response.text();
      return { status: response.status, data: text ? JSON.parse(text) : null };
    };

    for (const pathname of ['/api/enquiries', '/api/auth/login', '/api/booking/check']) {
      const malformed = await postRaw(pathname, '{not json');
      assert.equal(malformed.status, 400, pathname);
      assert.deepEqual(malformed.data, { error: 'Invalid request body.' }, pathname);
    }

    const oversize = JSON.stringify({ padding: 'x'.repeat(70 * 1024) });
    for (const pathname of ['/api/enquiries', '/api/booking/check']) {
      const tooLarge = await postRaw(pathname, oversize);
      assert.equal(tooLarge.status, 413, pathname);
      assert.deepEqual(tooLarge.data, { error: 'Request body too large.' }, pathname);
    }
  });

  it('AUD-032: unknown, wrong-password, and wrong-role logins share one generic error', async () => {
    const unknown = await loginRaw({ role: 'customer', identifier: 'nobody-sec', password: 'whatever-1' });
    assert.equal(unknown.status, 401);
    assert.deepEqual(unknown.data, { error: 'Invalid username or password.' });

    const wrong = await loginRaw({ role: 'customer', identifier: 'sec-customer', password: 'wrong-pass-1' });
    assert.equal(wrong.status, 401);
    assert.deepEqual(wrong.data, unknown.data, 'wrong password must not differ from unknown account');

    const wrongRole = await loginRaw({ role: 'employee', username: 'sec-admin', password: 'admin123' });
    assert.equal(wrongRole.status, 401);
    assert.deepEqual(wrongRole.data, unknown.data, 'wrong role must not name the real role');

    const tooLong = await loginRaw({ role: 'admin', username: 'sec-admin', password: 'x'.repeat(65) });
    assert.equal(tooLong.status, 400);
    assert.ok(tooLong.data.details?.password, 'login passwords are capped at 64 characters');
  });

  it('AUD-002/AUD-032: common passwords are rejected and duplicate registration is generic', async () => {
    const created = await raw('/auth/register', {
      method: 'POST',
      body: { name: 'Reg Person', mobile: '+91 98111 10001', email: 'sec-reg@example.com', password: 'reg-pass-123' }
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));

    const dupMobile = await raw('/auth/register', {
      method: 'POST',
      body: { name: 'Reg Person', mobile: '+919811110001', password: 'reg-pass-123' }
    });
    assert.equal(dupMobile.status, created.status, 'duplicate mobile must match the created status (AUD-032)');
    assert.deepEqual(dupMobile.data, created.data, 'duplicate mobile must match the created response');

    const dupEmail = await raw('/auth/register', {
      method: 'POST',
      body: { name: 'Reg Person', mobile: '+91 98111 10002', email: 'SEC-REG@example.com', password: 'reg-pass-123' }
    });
    assert.equal(dupEmail.status, created.status);
    assert.deepEqual(dupEmail.data, created.data, 'duplicate email must match the created response');

    const common = await raw('/auth/register', {
      method: 'POST',
      body: { name: 'Reg Person', mobile: '+91 98111 10003', password: 'password123' }
    });
    assert.equal(common.status, 400);
    assert.ok(common.data.details?.password, 'common passwords are rejected on register');
  });

  it('AUD-002: employee creation needs 8+ characters and rejects common passwords', async () => {
    const post = (body) => raw('/admin/employees', { token: admin, method: 'POST', body });

    const short = await post({ displayName: 'Short Pass', username: 'secshort7', password: 'short12', serviceIds: [serviceId] });
    assert.equal(short.status, 400, JSON.stringify(short.data));
    assert.match(short.data.details?.password || '', /8/);

    const common = await post({ displayName: 'Common Pass', username: 'seccommon1', password: 'password123', serviceIds: [serviceId] });
    assert.equal(common.status, 400, JSON.stringify(common.data));
    assert.ok(common.data.details?.password);

    const valid = await post({ displayName: 'Valid Pass', loginEmail: 'secvalid@example.test', password: 'secret123', serviceIds: [serviceId] });
    assert.equal(valid.status, 201, JSON.stringify(valid.data));
    // Spec 0015: the internal username is server generated, never chosen.
    assert.match(valid.data.employee.username, /^emp_[0-9a-f]+$/);
    assert.equal(valid.data.employee.loginEmail, 'secvalid@example.test');
  });

  it('AUD-005: payout needs a paid booking and an override reason above the price', async () => {
    const pay = (id, body) => raw(`/admin/payouts/${id}`, { token: admin, method: 'POST', body });
    const payoutCount = async (id) => (await query('SELECT COUNT(*) AS n FROM employee_payouts WHERE request_id = ?', [id]))[0].n;

    const unpaidId = await makeBooking({ paymentStatus: 'offline_due' });
    const unpaid = await pay(unpaidId, { amount: '500' });
    assert.equal(unpaid.status, 409, JSON.stringify(unpaid.data));
    assert.match(unpaid.data.error, /collected/);
    assert.equal(await payoutCount(unpaidId), 0, 'unpaid jobs record no payout');

    const paidId = await makeBooking({ paymentStatus: 'paid', price: 1000 });
    const paid = await pay(paidId, { amount: '800' });
    assert.equal(paid.status, 201, JSON.stringify(paid.data));
    const [paidRow] = await query('SELECT employee_id, recorded_by, amount, override_reason FROM employee_payouts WHERE request_id = ?', [paidId]);
    assert.equal(paidRow.employee_id, employeeId);
    assert.equal(paidRow.recorded_by, adminId);
    assert.equal(String(paidRow.amount), '800.00');
    assert.equal(paidRow.override_reason, null);

    const again = await pay(paidId, { amount: '800' });
    assert.equal(again.status, 409);
    assert.match(again.data.error, /already recorded/);

    const overId = await makeBooking({ paymentStatus: 'paid', price: 1000 });
    const blocked = await pay(overId, { amount: '1500' });
    assert.equal(blocked.status, 400, JSON.stringify(blocked.data));
    assert.match(blocked.data.error, /override reason/);
    assert.equal(await payoutCount(overId), 0);

    const allowed = await pay(overId, { amount: '1500', overrideReason: 'Overtime approved by office' });
    assert.equal(allowed.status, 201, JSON.stringify(allowed.data));
    const [overRow] = await query('SELECT override_reason FROM employee_payouts WHERE request_id = ?', [overId]);
    assert.equal(overRow.override_reason, 'Overtime approved by office');

    const missing = await pay(999999999, { amount: '10' });
    assert.equal(missing.status, 404);

    const list = await raw('/admin/payouts', { token: admin });
    assert.equal(list.status, 200, JSON.stringify(list.data));
    const listedOver = list.data.payouts.find((job) => job.id === overId);
    assert.equal(listedOver.paymentStatus, 'paid');
    assert.equal(listedOver.overrideReason, 'Overtime approved by office');
    const listedUnpaid = list.data.payouts.find((job) => job.id === unpaidId);
    assert.equal(listedUnpaid.paymentStatus, 'offline_due');
    assert.equal(listedUnpaid.amount, null);
  });

  it('AUD-002: repeated failed logins for one identifier get a generic 429', async () => {
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      const failed = await loginRaw({ role: 'customer', identifier: 'limit-victim', password: 'wrong-pass-1' });
      assert.equal(failed.status, 401, `attempt ${attempt}: ${JSON.stringify(failed.data)}`);
    }
    const blocked = await loginRaw({ role: 'customer', identifier: 'limit-victim', password: 'wrong-pass-1' });
    assert.equal(blocked.status, 429, JSON.stringify(blocked.data));
    assert.deepEqual(blocked.data, { error: 'Too many attempts. Try again in a moment.' });

    const stillWorks = await loginRaw({ role: 'customer', identifier: 'sec-customer', password: FIXTURE_PASSWORD });
    assert.equal(stillWorks.status, 200, 'a different identifier is not locked out');
  });

  it('AUD-034: enquiries drop honeypot posts and throttle repeats', async () => {
    const enquiryCount = async () => (await query('SELECT COUNT(*) AS n FROM enquiries'))[0].n;
    const base = { name: 'Enquiry Person', phone: '', serviceSlug: '', message: 'Please call me about a driver booking.' };
    const beforeCount = await enquiryCount();

    const human = await raw('/enquiries', { method: 'POST', body: { ...base, email: 'human@example.com' } });
    assert.equal(human.status, 201, JSON.stringify(human.data));
    assert.equal(await enquiryCount(), beforeCount + 1);

    const bot = await raw('/enquiries', {
      method: 'POST',
      body: { ...base, email: 'bot@example.com', website: 'https://spam.example' }
    });
    assert.equal(bot.status, 201, 'honeypot posts still look successful');
    assert.equal(bot.data.ok, true);
    assert.equal(await enquiryCount(), beforeCount + 1, 'honeypot posts store nothing');

    let throttled = false;
    for (let attempt = 0; attempt < 4 && !throttled; attempt += 1) {
      const extra = await raw('/enquiries', {
        method: 'POST',
        body: { ...base, email: `extra${attempt}@example.com` }
      });
      throttled = extra.status === 429;
      if (throttled) assert.deepEqual(extra.data, { error: 'Too many enquiries. Try again in a moment.' });
    }
    assert.equal(throttled, true, 'the sixth enquiry in a minute is throttled');
  });

  it('AUD-034: booking checks throttle at about 600 per minute per IP', async () => {
    // Bounded loop until the limiter trips: the default limit is 600/min
    // (BOOKING_CHECK_RATE_LIMIT), so allow headroom above it.
    let blocked = null;
    for (let attempt = 1; attempt <= 700 && !blocked; attempt += 1) {
      const checked = await raw('/booking/check', { method: 'POST', body: {} });
      if (checked.status === 429) blocked = checked;
    }
    assert.ok(blocked, 'booking checks must eventually throttle within the minute');
    assert.deepEqual(blocked.data, { error: 'Too many booking checks. Try again in a moment.' });
  });
});

