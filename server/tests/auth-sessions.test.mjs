// Durable regression coverage for Batch 2 sessions + account self-service
// (AUD-003 sessions/CSP, AUD-001 deferred rotation, AUD-007 self-service,
// AUD-031 mobile/OTP).
//
//   cd server && OMA_TEST_DB_PASSWORD= npm run test -- tests/auth-sessions.test.mjs
//
// The suite builds its own database from server/sql/schema.sql and seeds only
// fixtures. Reset/OTP secrets are captured through the delivery hooks the
// routes expose for the (Batch 3) providers; the database only ever holds
// their hashes, which is asserted directly.

import assert from 'node:assert/strict';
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
delete process.env.OTP_ENABLED;

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.join(here, '..');
const load = (file) => import(pathToFileURL(path.join(serverRoot, 'src', file)));

const [{ createApp }, { pool, query }, { hashPassword, hashToken }, authRoutes] = await Promise.all([
  load('app.js'), load('db.js'), load('auth.js'), load('routes/auth.js')
]);

// Capture delivered secrets the way the Batch 3 providers will receive them.
const resetDeliveries = [];
const otpDeliveries = [];
authRoutes.setPasswordResetDeliveryHook(async (user, token) => {
  resetDeliveries.push({ userId: user.id, username: user.username, token });
});
authRoutes.setPhoneOtpDeliveryHook(async (mobile, code) => {
  otpDeliveries.push({ mobile, code });
});

let app, origin, databaseCreated, adminToken, serviceId;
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

async function seedUser({ username, password = FIXTURE_PASSWORD, role = 'customer', displayName, phone = null, loginMobile = null, loginEmail = null, mustChangePassword = 0 }) {
  const result = await query(
    `INSERT INTO users (username, password_hash, role, display_name, phone, login_mobile, login_email, must_change_password)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [username, await hashPassword(password), role, displayName,
      phone, loginMobile, loginEmail, mustChangePassword]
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
}

async function raw(pathName, { token, cookie, method = 'GET', body } = {}) {
  const response = await fetch(`${origin}/api${pathName}`, {
    method,
    headers: {
      ...(token && { authorization: `Bearer ${token}` }),
      ...(cookie && { cookie }),
      ...(body !== undefined && { 'content-type': 'application/json' })
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await response.text();
  return {
    status: response.status,
    headers: response.headers,
    data: text ? JSON.parse(text) : null
  };
}

async function loginCustomer(identifier, password = FIXTURE_PASSWORD) {
  const result = await raw('/auth/login', { method: 'POST', body: { role: 'customer', identifier, password } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data;
}

const me = (token) => raw('/auth/me', { token });

describe('Batch 2 sessions and account self-service', () => {
  before(async () => {
    await createSchema();
    await seed();
    app = createApp().listen(0, '127.0.0.1');
    await once(app, 'listening');
    origin = `http://127.0.0.1:${app.address().port}`;

    await seedUser({ username: 'sess-admin', password: 'admin-pass-1', role: 'admin', displayName: 'Sess Admin' });
    const admin = await raw('/auth/login', {
      method: 'POST',
      body: { role: 'admin', username: 'sess-admin', password: 'admin-pass-1' }
    });
    assert.equal(admin.status, 200, JSON.stringify(admin.data));
    adminToken = admin.data.token;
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

  it('AUD-003: login sets an httpOnly cookie, Bearer still works, CSP allows Razorpay', async () => {
    const userId = await seedUser({
      username: 'sess-cookie', displayName: 'Cookie User',
      loginEmail: 'cookie@example.com', loginMobile: '919000077770', phone: '+91 90000 77770'
    });
    const login = await raw('/auth/login', {
      method: 'POST',
      body: { role: 'customer', identifier: 'cookie@example.com', password: FIXTURE_PASSWORD }
    });
    assert.equal(login.status, 200);
    assert.ok(login.data.token, 'JSON token retained for API compatibility');
    const setCookie = login.headers.get('set-cookie') || '';
    assert.match(setCookie, /oma_session=[0-9a-f]{64}/);
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
    assert.match(setCookie, /Path=\//i);

    assert.equal((await me(login.data.token)).status, 200, 'Bearer authenticates');
    const byCookie = await raw('/auth/me', { cookie: `oma_session=${login.data.token}` });
    assert.equal(byCookie.status, 200, 'cookie authenticates');
    assert.equal(byCookie.data.user.id, userId);

    const health = await raw('/health');
    const csp = health.headers.get('content-security-policy') || '';
    assert.match(csp, /script-src 'self' https:\/\/checkout\.razorpay\.com/);
    assert.match(csp, /frame-src https:\/\/api\.razorpay\.com/);
    assert.match(csp, /img-src 'self' data: blob: https:\/\/\*\.locationiq\.com/);
  });

  it('AUD-003: change-password kills the old Bearer and cookie, new session lives', async () => {
    const userId = await seedUser({
      username: 'sess-changer', displayName: 'Changer User',
      loginEmail: 'changer@example.com', loginMobile: '919000077771', phone: '+91 90000 77771'
    });
    const { token: tokenA } = await loginCustomer('changer@example.com');

    const wrong = await raw('/auth/change-password', {
      method: 'POST', token: tokenA,
      body: { currentPassword: 'not-the-password', newPassword: 'changer-new-1' }
    });
    assert.equal(wrong.status, 400);
    assert.ok(wrong.data.details.currentPassword);

    const changed = await raw('/auth/change-password', {
      method: 'POST', token: tokenA,
      body: { currentPassword: FIXTURE_PASSWORD, newPassword: 'changer-new-1' }
    });
    assert.equal(changed.status, 200, JSON.stringify(changed.data));
    const tokenB = changed.data.token;
    assert.notEqual(tokenB, tokenA);

    assert.equal((await me(tokenA)).status, 401, 'old Bearer dies');
    assert.equal((await raw('/auth/me', { cookie: `oma_session=${tokenA}` })).status, 401, 'old cookie dies');
    assert.equal((await me(tokenB)).status, 200, 'new Bearer lives');
    assert.equal((await raw('/auth/me', { cookie: `oma_session=${tokenB}` })).data.user.id, userId);

    const [row] = await query('SELECT session_version FROM users WHERE id = ?', [userId]);
    assert.ok(Number(row.session_version) > 1, 'session_version bumped');
    const [sessions] = await query('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?', [userId]);
    assert.equal(Number(sessions.n), 1, 'only the replacement session remains');

    const oldLogin = await raw('/auth/login', {
      method: 'POST',
      body: { role: 'customer', identifier: 'changer@example.com', password: FIXTURE_PASSWORD }
    });
    assert.equal(oldLogin.status, 401, 'old password no longer signs in');
  });

  it('AUD-003: admin employee password reset kills the employee token', async () => {
    const employeeId = await seedUser({
      username: 'sess-employee', role: 'employee', displayName: 'Sess Employee', phone: '+91 90000 77772'
    });
    await query('INSERT INTO employee_services (employee_id, service_id) VALUES (?, ?)', [employeeId, serviceId]);

    const login = await raw('/auth/login', {
      method: 'POST',
      body: { role: 'employee', username: 'sess-employee', password: FIXTURE_PASSWORD }
    });
    assert.equal(login.status, 200);
    const employeeToken = login.data.token;
    assert.equal((await me(employeeToken)).status, 200);

    const updated = await raw(`/admin/employees/${employeeId}`, {
      method: 'PUT', token: adminToken,
      body: {
        displayName: 'Sess Employee', phone: '+91 90000 77772', areaId: null,
        isActive: true, password: 'admin-reset-1'
      }
    });
    assert.equal(updated.status, 200, JSON.stringify(updated.data));

    assert.equal((await me(employeeToken)).status, 401, 'employee token dies on admin reset');
    const relogin = await raw('/auth/login', {
      method: 'POST',
      body: { role: 'employee', username: 'sess-employee', password: 'admin-reset-1' }
    });
    assert.equal(relogin.status, 200, 'new password signs in');
  });

  it('AUD-007: forgot then reset via the delivered token; single use, expiry enforced', async () => {
    const userId = await seedUser({
      username: 'sess-reset', displayName: 'Reset User',
      loginEmail: 'reset@example.com', loginMobile: '919000077773', phone: '+91 90000 77773'
    });
    const { token: liveToken } = await loginCustomer('reset@example.com');
    const before = resetDeliveries.length;

    const forgot = await raw('/auth/forgot-password', {
      method: 'POST', body: { identifier: 'reset@example.com' }
    });
    assert.equal(forgot.status, 200);
    assert.match(forgot.data.message, /password reset code has been sent/i);
    assert.equal(forgot.data.token, undefined, 'token never rides the response');
    assert.equal(resetDeliveries.length, before + 1);
    const { token } = resetDeliveries[resetDeliveries.length - 1];

    const [stored] = await query('SELECT token_hash FROM password_resets WHERE user_id = ?', [userId]);
    assert.equal(stored.token_hash, hashToken(token), 'DB holds only the hash');
    assert.notEqual(stored.token_hash, token);

    const unknown = await raw('/auth/forgot-password', {
      method: 'POST', body: { identifier: 'nobody@example.com' }
    });
    assert.equal(unknown.status, 200);
    assert.equal(unknown.data.message, forgot.data.message, 'unknown identifiers get the same answer');
    assert.equal(resetDeliveries.length, before + 1, 'nothing delivered for unknown accounts');

    const reset = await raw('/auth/reset-password', {
      method: 'POST', body: { token, newPassword: 'reset-new-pass-1' }
    });
    assert.equal(reset.status, 200, JSON.stringify(reset.data));
    assert.equal((await me(liveToken)).status, 401, 'reset revokes live sessions');
    await loginCustomer('reset@example.com', 'reset-new-pass-1');

    const reuse = await raw('/auth/reset-password', {
      method: 'POST', body: { token, newPassword: 'reset-new-pass-2' }
    });
    assert.equal(reuse.status, 400, 'reset token is single-use');

    await raw('/auth/forgot-password', { method: 'POST', body: { identifier: 'reset@example.com' } });
    const second = resetDeliveries[resetDeliveries.length - 1].token;
    await query('UPDATE password_resets SET expires_at = ? WHERE token_hash = ?', ['2000-01-01 00:00:00', hashToken(second)]);
    const expired = await raw('/auth/reset-password', {
      method: 'POST', body: { token: second, newPassword: 'reset-new-pass-3' }
    });
    assert.equal(expired.status, 400, 'expired token rejected');
  });

  it('AUD-007: PATCH /auth/me updates phone and rejects invalid Indian mobiles', async () => {
    const userId = await seedUser({
      username: 'sess-patch', displayName: 'Patch User',
      loginEmail: 'patch@example.com', loginMobile: '919000077774', phone: '+91 90000 77774'
    });
    const { token } = await loginCustomer('patch@example.com');

    const nineDigit = await raw('/auth/me', {
      method: 'PATCH', token, body: { phone: '987650001' }
    });
    assert.equal(nineDigit.status, 400);
    assert.ok(nineDigit.data.details.phone);

    const badStart = await raw('/auth/me', {
      method: 'PATCH', token, body: { phone: '1234567890' }
    });
    assert.equal(badStart.status, 400);
    assert.ok(badStart.data.details.phone);

    const updated = await raw('/auth/me', {
      method: 'PATCH', token,
      body: { displayName: 'Patched Name', phone: '98765 00001', email: 'patched@example.com' }
    });
    assert.equal(updated.status, 200, JSON.stringify(updated.data));
    assert.equal(updated.data.user.displayName, 'Patched Name');
    assert.equal(updated.data.user.phone, '98765 00001');
    assert.equal(updated.data.user.email, 'patched@example.com');

    const [row] = await query('SELECT login_mobile FROM users WHERE id = ?', [userId]);
    assert.equal(row.login_mobile, '9876500001', 'customer login mobile follows the new phone');
    await loginCustomer('patched@example.com');
  });

  it('AUD-010: driver updates own licence via PATCH /auth/me; verification and customer licence use rejected', async () => {
    const employeeId = await seedUser({
      username: 'sess-driver', role: 'employee', displayName: 'Driver User', phone: '+91 90000 77778'
    });
    await query('INSERT INTO employee_services (employee_id, service_id) VALUES (?, ?)', [employeeId, serviceId]);
    const login = await raw('/auth/login', {
      method: 'POST',
      body: { role: 'employee', username: 'sess-driver', password: FIXTURE_PASSWORD }
    });
    assert.equal(login.status, 200, JSON.stringify(login.data));
    const driverToken = login.data.token;

    const tooLong = await raw('/auth/me', {
      method: 'PATCH', token: driverToken, body: { licenceNumber: 'x'.repeat(65) }
    });
    assert.equal(tooLong.status, 400);
    assert.ok(tooLong.data.details.licenceNumber, 'same 64-char rule as the admin path');

    const updated = await raw('/auth/me', {
      method: 'PATCH', token: driverToken, body: { licenceNumber: '  TS09AB1234  ' }
    });
    assert.equal(updated.status, 200, JSON.stringify(updated.data));
    assert.equal(updated.data.user.licenceNumber, 'TS09AB1234');
    assert.equal(updated.data.user.verificationStatus, 'pending');
    const [row] = await query('SELECT licence_number, verification_status, verified_at FROM users WHERE id = ?', [employeeId]);
    assert.equal(row.licence_number, 'TS09AB1234');
    assert.equal(row.verification_status, 'pending');
    assert.equal(row.verified_at, null);

    const sneaky = await raw('/auth/me', {
      method: 'PATCH', token: driverToken,
      body: { licenceNumber: 'TS09ZZ9999', verificationStatus: 'verified', verifiedAt: '2026-01-01 00:00:00' }
    });
    assert.equal(sneaky.status, 400);
    assert.ok(sneaky.data.details.verificationStatus);
    const [after] = await query('SELECT licence_number, verification_status, verified_at FROM users WHERE id = ?', [employeeId]);
    assert.equal(after.licence_number, 'TS09AB1234', 'rejected request writes nothing');
    assert.equal(after.verification_status, 'pending', 'drivers cannot self-verify');
    assert.equal(after.verified_at, null);

    const customerId = await seedUser({
      username: 'sess-licence-customer', displayName: 'Licence Customer',
      loginEmail: 'licence-customer@example.com', loginMobile: '919000077779', phone: '+91 90000 77779'
    });
    const { token: customerToken } = await loginCustomer('licence-customer@example.com');
    const customerPatch = await raw('/auth/me', {
      method: 'PATCH', token: customerToken, body: { licenceNumber: 'TS09CU0001' }
    });
    assert.equal(customerPatch.status, 400);
    assert.ok(customerPatch.data.details.licenceNumber);
    const [customerRow] = await query('SELECT licence_number FROM users WHERE id = ?', [customerId]);
    assert.equal(customerRow.licence_number, null);
  });

  it('AUD-007: close-account needs the password and blocks later sign-in', async () => {
    await seedUser({
      username: 'sess-close', displayName: 'Close User',
      loginEmail: 'close@example.com', loginMobile: '919000077775', phone: '+91 90000 77775'
    });
    const { token } = await loginCustomer('close@example.com');

    const wrong = await raw('/auth/close-account', {
      method: 'POST', token, body: { password: 'not-the-password' }
    });
    assert.equal(wrong.status, 400);
    assert.equal((await me(token)).status, 200, 'wrong password leaves the account live');

    const closed = await raw('/auth/close-account', {
      method: 'POST', token, body: { password: FIXTURE_PASSWORD }
    });
    assert.equal(closed.status, 200, JSON.stringify(closed.data));
    assert.equal((await me(token)).status, 401, 'sessions purged on close');

    const relogin = await raw('/auth/login', {
      method: 'POST',
      body: { role: 'customer', identifier: 'close@example.com', password: FIXTURE_PASSWORD }
    });
    assert.equal(relogin.status, 403, 'closed account cannot sign in');
  });

  it('AUD-031: OTP request/verify marks signup phone_verified; bad codes count attempts', async () => {
    const mobile = '+91 98111 22223';
    const before = otpDeliveries.length;

    const badMobile = await raw('/auth/phone-otp/request', {
      method: 'POST', body: { mobile: '1234567890' }
    });
    assert.equal(badMobile.status, 400);
    assert.ok(badMobile.data.details.mobile);

    const requested = await raw('/auth/phone-otp/request', {
      method: 'POST', body: { mobile }
    });
    assert.equal(requested.status, 200, JSON.stringify(requested.data));
    assert.equal(otpDeliveries.length, before + 1);
    const delivered = otpDeliveries[otpDeliveries.length - 1];
    assert.equal(delivered.mobile, '9811122223');
    assert.match(delivered.code, /^\d{6}$/);

    const [stored] = await query(
      'SELECT code_hash, attempts FROM phone_otps WHERE mobile = ? ORDER BY id DESC LIMIT 1',
      ['9811122223']
    );
    assert.equal(stored.code_hash, hashToken(`9811122223:${delivered.code}`), 'DB holds only the code hash');

    const wrongCode = delivered.code === '000000' ? '111111' : '000000';
    const wrong = await raw('/auth/phone-otp/verify', {
      method: 'POST', body: { mobile, code: wrongCode }
    });
    assert.equal(wrong.status, 400);
    const [afterWrong] = await query(
      'SELECT attempts FROM phone_otps WHERE mobile = ? ORDER BY id DESC LIMIT 1',
      ['9811122223']
    );
    assert.equal(Number(afterWrong.attempts), 1, 'wrong code increments attempts');

    const verified = await raw('/auth/phone-otp/verify', {
      method: 'POST', body: { mobile, code: delivered.code }
    });
    assert.equal(verified.status, 200, JSON.stringify(verified.data));
    assert.equal(verified.data.phoneVerified, true);
    const verifiedMobileToken = verified.data.verifiedMobileToken;
    assert.match(verifiedMobileToken, /^[0-9a-f]{64}$/);

    const registered = await raw('/auth/register', {
      method: 'POST',
      body: {
        name: 'Otp User', mobile, password: 'otp-pass-123',
        verifiedMobileToken
      }
    });
    assert.equal(registered.status, 201, JSON.stringify(registered.data));
    const registeredSignIn = await loginCustomer(mobile, 'otp-pass-123');
    assert.equal(registeredSignIn.user.phoneVerified, true);
    const [row] = await query('SELECT phone_verified FROM users WHERE id = ?', [registeredSignIn.user.id]);
    assert.equal(Number(row.phone_verified), 1);

    // The token is single-use and bound to its mobile: reusing it for a
    // different number verifies nothing (legacy signup still works here
    // because OTP_ENABLED is off in this suite).
    const reused = await raw('/auth/register', {
      method: 'POST',
      body: {
        name: 'Otp Reuse', mobile: '+91 98111 22224', password: 'otp-pass-124',
        verifiedMobileToken
      }
    });
    assert.equal(reused.status, 201, JSON.stringify(reused.data));
    const reusedSignIn = await loginCustomer('+91 98111 22224', 'otp-pass-124');
    const [reuseRow] = await query('SELECT phone_verified FROM users WHERE id = ?', [reusedSignIn.user.id]);
    assert.equal(Number(reuseRow.phone_verified), 0);

    const badRegister = await raw('/auth/register', {
      method: 'POST',
      body: { name: 'Bad Mobile', mobile: '1234567890', password: 'otp-pass-125' }
    });
    assert.equal(badRegister.status, 400);
    assert.ok(badRegister.data.details.mobile, 'register enforces the Indian mobile rule');
  });

  it('AUD-001: must_change_password surfaces at login/me and clears on change', async () => {
    await seedUser({
      username: 'sess-forced', displayName: 'Forced User',
      loginEmail: 'forced@example.com', loginMobile: '919000077776', phone: '+91 90000 77776',
      mustChangePassword: 1
    });
    const login = await loginCustomer('forced@example.com');
    assert.equal(login.user.mustChangePassword, true);
    assert.equal((await me(login.token)).data.user.mustChangePassword, true);

    const changed = await raw('/auth/change-password', {
      method: 'POST', token: login.token,
      body: { currentPassword: FIXTURE_PASSWORD, newPassword: 'forced-new-1' }
    });
    assert.equal(changed.status, 200, JSON.stringify(changed.data));
    assert.equal(changed.data.user.mustChangePassword, false);
    assert.equal((await me(changed.data.token)).data.user.mustChangePassword, false);
  });

  it('AUD-003: sessions per user are capped, oldest evicted', async () => {
    const userId = await seedUser({
      username: 'sess-cap', displayName: 'Cap User',
      loginEmail: 'cap@example.com', loginMobile: '919000077777', phone: '+91 90000 77777'
    });
    const tokens = [];
    for (let index = 0; index < 11; index += 1) {
      tokens.push((await loginCustomer('cap@example.com')).token);
    }
    const [row] = await query('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?', [userId]);
    assert.equal(Number(row.n), 10, 'cap holds at 10 sessions');
    assert.equal((await me(tokens[0])).status, 401, 'oldest session evicted');
    assert.equal((await me(tokens[tokens.length - 1])).status, 200, 'newest session lives');
  });
});
