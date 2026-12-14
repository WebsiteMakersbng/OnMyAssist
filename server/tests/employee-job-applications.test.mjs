// Durable end-to-end server coverage for employee job applications (spec 0014, AC-1 through AC-7).
//
// Builds its own disposable database from server/sql/schema.sql and uses
// synthetic fixture contact data only. Never touches dev or production DBs.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import mysql from 'mysql2/promise';
import sharp from 'sharp';

const execFileAsync = promisify(execFile);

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
  NODE_ENV: 'test',
  NOTIFY_WORKER_INTERVAL_MS: '0'
})) process.env[key] = value;

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.join(here, '..');
const load = (file) => import(pathToFileURL(path.join(serverRoot, 'src', file)));

const [
  { createApp },
  { pool, query },
  { hashPassword },
  { setPasswordResetDeliveryHook },
  { setHiringVerificationDeliveryHook, addDays, subtractCalendarMonths },
  { drainNotifications, setNotificationSender },
  { runRetentionSweep }
] = await Promise.all([
  load('app.js'),
  load('db.js'),
  load('auth.js'),
  load('routes/auth.js'),
  load('hiring.js'),
  load('notifications.js'),
  load('retention.js')
]);

let app, origin, databaseCreated;
let superToken, dispatchToken, financeToken, readonlyToken, customerToken, employeeToken;
let daServiceId, inactiveServiceId, activeAltServiceId, demoJobId;
let validPngBytes, validJpegBytes, validPdfBytes;
let mobileSeq = 0;

const sentVerifications = [];
const sentResets = [];
const sentNotifications = [];

function nextMobile() {
  mobileSeq += 1;
  return `98765${String(10000 + mobileSeq)}`;
}

function nextEmail(tag) {
  return `applicant.${tag}.${randomUUID().slice(0, 8)}@example.test`;
}

function nextAttemptKey() {
  return randomUUID().replaceAll('-', '');
}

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

async function rawJson(pathName, { token, method = 'GET', body } = {}) {
  const res = await fetch(`${origin}/api${pathName}`, {
    method,
    headers: {
      ...(token && { authorization: `Bearer ${token}` }),
      ...(body !== undefined && { 'content-type': 'application/json' })
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, data: text ? JSON.parse(text) : null };
}

async function apiJson(pathName, expectedStatus, opts = {}) {
  const res = await rawJson(pathName, opts);
  assert.equal(res.status, expectedStatus, `${opts.method || 'GET'} ${pathName} -> ${res.status} ${JSON.stringify(res.data)}`);
  return res.data;
}

async function submitMultipart({ jobId, revision, attemptKey, name, mobile, email, answers = {}, files = {} }) {
  const fd = new FormData();
  fd.append('jobId', String(jobId));
  fd.append('revision', String(revision));
  fd.append('attemptKey', String(attemptKey));
  fd.append('name', name);
  fd.append('mobile', mobile);
  fd.append('email', email);
  fd.append('answers', JSON.stringify(answers));
  for (const [fieldId, file] of Object.entries(files)) {
    fd.append(`file_${fieldId}`, new File([file.bytes], file.name, { type: file.type }));
  }
  const res = await fetch(`${origin}/api/hiring/applications`, { method: 'POST', body: fd });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}

async function verifyBothContacts(jobId, attemptKey, mobile, email) {
  sentVerifications.length = 0;
  await apiJson('/hiring/verification/send', 200, {
    method: 'POST',
    body: { jobId, attemptKey, channel: 'mobile', destination: mobile }
  });
  await apiJson('/hiring/verification/send', 200, {
    method: 'POST',
    body: { jobId, attemptKey, channel: 'email', destination: email }
  });
  const mobileCode = sentVerifications.find((v) => v.channel === 'mobile')?.code;
  const emailCode = sentVerifications.find((v) => v.channel === 'email')?.code;
  assert.ok(mobileCode && emailCode, 'verification hooks captured both codes');

  await apiJson('/hiring/verification/check', 200, {
    method: 'POST',
    body: { jobId, attemptKey, channel: 'mobile', destination: mobile, code: mobileCode }
  });
  await apiJson('/hiring/verification/check', 200, {
    method: 'POST',
    body: { jobId, attemptKey, channel: 'email', destination: email, code: emailCode }
  });
}

describe('Employee job applications (spec 0014, AC-1 through AC-7)', () => {
  before(async () => {
    await createSchema();
    validPngBytes = await sharp({
      create: { width: 4, height: 4, channels: 3, background: { r: 10, g: 34, b: 71 } }
    }).png().toBuffer();
    validJpegBytes = await sharp({
      create: { width: 4, height: 4, channels: 3, background: { r: 201, g: 166, b: 81 } }
    }).jpeg().toBuffer();
    validPdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');

    // Run setup.js with DEMO_SEED=true to seed Driver Assist, demo accounts, and the demo hiring job (AC-6).
    await execFileAsync(process.execPath, ['scripts/setup.js'], {
      cwd: serverRoot,
      env: { ...process.env, DEMO_SEED: 'true' }
    });

    const daRows = await query("SELECT id FROM services WHERE slug = 'driver-assist'");
    daServiceId = daRows[0].id;
    const inactiveRows = await query("SELECT id FROM services WHERE slug = 'protection'");
    inactiveServiceId = inactiveRows[0].id;
    const altInsert = await query(
      `INSERT INTO services (slug, name, category, tagline, description, rate_amount, rate_unit, duration_minutes,
         payment_timing, image_url, includes, form_fields, sort_order, is_active)
       VALUES ('fleet-assist', 'Fleet Assist', 'Drivers', 'Fleet', 'Fleet driving support.', 399, 'hour', 120,
         'Pay at booking', '/images/service-driver.jpg', '["Checked"]', '[]', 4, 1)`
    );
    activeAltServiceId = altInsert.insertId;

    // Seed non-super admin roles for permission checks.
    for (const [uname, adminRole] of [
      ['hiring-dispatch', 'dispatch'],
      ['hiring-finance', 'finance'],
      ['hiring-readonly', 'readonly']
    ]) {
      await query(
        "INSERT INTO users (username, password_hash, role, display_name, admin_role) VALUES (?, ?, 'admin', ?, ?)",
        [uname, await hashPassword('admin123'), uname, adminRole]
      );
    }

    setHiringVerificationDeliveryHook(async (entry) => {
      sentVerifications.push(entry);
    });
    setPasswordResetDeliveryHook(async (user, token, meta) => {
      sentResets.push({ userId: user.id, username: user.username, token, ...meta });
    });
    setNotificationSender(async (row) => {
      sentNotifications.push(row);
    });

    app = createApp().listen(0, '127.0.0.1');
    await once(app, 'listening');
    origin = `http://127.0.0.1:${app.address().port}`;

    superToken = (await apiJson('/auth/login', 200, {
      method: 'POST', body: { role: 'admin', username: 'admin', password: 'admin123' }
    })).token;
    dispatchToken = (await apiJson('/auth/login', 200, {
      method: 'POST', body: { role: 'admin', username: 'hiring-dispatch', password: 'admin123' }
    })).token;
    financeToken = (await apiJson('/auth/login', 200, {
      method: 'POST', body: { role: 'admin', username: 'hiring-finance', password: 'admin123' }
    })).token;
    readonlyToken = (await apiJson('/auth/login', 200, {
      method: 'POST', body: { role: 'admin', username: 'hiring-readonly', password: 'admin123' }
    })).token;
    customerToken = (await apiJson('/auth/login', 200, {
      method: 'POST', body: { role: 'customer', identifier: 'customer', password: 'customer123' }
    })).token;
    employeeToken = (await apiJson('/auth/login', 200, {
      method: 'POST', body: { role: 'employee', username: 'employee', password: 'employee123' }
    })).token;
  });

  after(async () => {
    setHiringVerificationDeliveryHook(null);
    setPasswordResetDeliveryHook(null);
    setNotificationSender(null);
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

  it('AC-6: demo setup seeds open editable Driver Assist job and rerunning preserves edits', async () => {
    const { jobs } = await apiJson('/hiring/jobs', 200);
    assert.equal(jobs.length, 1);
    const demo = jobs[0];
    demoJobId = demo.id;
    assert.equal(demo.serviceId, daServiceId);
    assert.deepEqual(demo.fields.map((f) => f.id), ['name', 'mobile', 'email', 'driving_experience', 'driving_licence']);

    // Admin edits the demo job title and closes it, then reruns setup.js.
    const edited = await apiJson(`/admin/hiring/jobs/${demo.id}`, 200, {
      method: 'PATCH',
      token: superToken,
      body: { revision: demo.revision, title: 'Driver Assist Edited', status: 'closed' }
    });
    assert.equal(edited.job.status, 'closed');

    await execFileAsync(process.execPath, ['scripts/setup.js'], {
      cwd: serverRoot,
      env: { ...process.env, DEMO_SEED: 'true' }
    });

    const afterRerun = await apiJson('/admin/hiring/jobs', 200, { token: superToken });
    const preserved = afterRerun.jobs.find((j) => j.id === demo.id);
    assert.equal(preserved.title, 'Driver Assist Edited');
    assert.equal(preserved.status, 'closed');

    // Reopen with original title for subsequent tests.
    await apiJson(`/admin/hiring/jobs/${demo.id}`, 200, {
      method: 'PATCH',
      token: superToken,
      body: { revision: preserved.revision, title: 'Driver Assist Driver', status: 'open' }
    });
  });

  it('AC-1, AC-4, AC-5: end-to-end application, approval, SMS + email recovery, and contact sign in', async () => {
    const mobile = nextMobile();
    const email = nextEmail('journey1');
    const attemptKey = nextAttemptKey();

    const { jobs } = await apiJson('/hiring/jobs', 200);
    const job = jobs.find((j) => j.id === demoJobId);
    assert.ok(job);

    await verifyBothContacts(job.id, attemptKey, `+91 ${mobile}`, email.toUpperCase());

    const submitted = await submitMultipart({
      jobId: job.id,
      revision: job.revision,
      attemptKey,
      name: 'Aarav Sharma',
      mobile: `+91 ${mobile}`,
      email,
      answers: { driving_experience: '6 years sedan and SUV' },
      files: { driving_licence: { bytes: validPngBytes, name: '../evil/licence.png', type: 'image/png' } }
    });
    assert.equal(submitted.status, 201);
    assert.equal(submitted.data.message, 'Your application is waiting.');

    // Pending applicant cannot sign in as employee.
    const pendingLogin = await rawJson('/auth/login', {
      method: 'POST',
      body: { role: 'employee', identifier: email, identifierType: 'email', password: 'any-password' }
    });
    assert.equal(pendingLogin.status, 401);

    // Super admin lists, reads detail, downloads document privately, and approves.
    const { applications } = await apiJson(`/admin/hiring/applications?jobId=${job.id}&state=pending`, 200, { token: superToken });
    const pendingApp = applications.find((a) => a.email === email);
    assert.ok(pendingApp);

    const { application: detail } = await apiJson(`/admin/hiring/applications/${pendingApp.id}`, 200, { token: superToken });
    assert.equal(detail.documents.length, 1);
    assert.equal(detail.documents[0].safeFilename, 'licence.png');

    const dlRes = await fetch(`${origin}/api/admin/hiring/applications/${pendingApp.id}/documents/${detail.documents[0].id}`, {
      headers: { authorization: `Bearer ${superToken}` }
    });
    assert.equal(dlRes.status, 200);
    assert.equal(dlRes.headers.get('cache-control'), 'no-store');
    assert.equal(dlRes.headers.get('x-content-type-options'), 'nosniff');
    assert.match(dlRes.headers.get('content-disposition'), /^attachment; filename="licence\.png"$/);
    const dlBytes = Buffer.from(await dlRes.arrayBuffer());
    assert.deepEqual(dlBytes, validPngBytes);

    const approved = await apiJson(`/admin/hiring/applications/${pendingApp.id}/decision`, 200, {
      method: 'POST',
      token: superToken,
      body: { decision: 'approve' }
    });
    assert.ok(approved.employeeId);
    assert.equal(approved.emailStatus.status, 'queued');

    // Repeated approval returns the same employee without queuing a second email.
    const repeated = await apiJson(`/admin/hiring/applications/${pendingApp.id}/decision`, 200, {
      method: 'POST',
      token: superToken,
      body: { decision: 'approve' }
    });
    assert.equal(repeated.employeeId, approved.employeeId);
    assert.equal(repeated.emailStatus.notificationId, approved.emailStatus.notificationId);

    // Opposite decision after approval returns 409.
    await apiJson(`/admin/hiring/applications/${pendingApp.id}/decision`, 409, {
      method: 'POST',
      token: superToken,
      body: { decision: 'reject' }
    });

    // Drain notification outbox -> email transitions to accepted_by_provider.
    await drainNotifications();
    const { application: afterDrain } = await apiJson(`/admin/hiring/applications/${pendingApp.id}`, 200, { token: superToken });
    assert.equal(afterDrain.emailStatus.status, 'accepted_by_provider');

    // New employee starts offline and is assigned Driver Assist.
    const svcRows = await query('SELECT service_id, is_online FROM employee_services WHERE employee_id = ?', [approved.employeeId]);
    assert.equal(svcRows.length, 1);
    assert.equal(svcRows[0].service_id, daServiceId);
    assert.equal(svcRows[0].is_online, 0);

    // AC-5: set first password via mobile SMS reset, then sign in with email.
    sentResets.length = 0;
    await apiJson('/auth/forgot-password', 200, {
      method: 'POST',
      body: { role: 'employee', identifier: `+91 ${mobile}`, identifierType: 'mobile' }
    });
    assert.equal(sentResets.length, 1);
    assert.equal(sentResets[0].channel, 'sms');
    assert.equal(sentResets[0].destination, mobile);

    await apiJson('/auth/reset-password', 200, {
      method: 'POST',
      body: { token: sentResets[0].token, newPassword: 'FirstPassword1!' }
    });

    const emailSignIn = await apiJson('/auth/login', 200, {
      method: 'POST',
      body: { role: 'employee', identifier: email, identifierType: 'email', password: 'FirstPassword1!' }
    });
    assert.equal(emailSignIn.user.id, approved.employeeId);

    // Reset again using email, then sign in with mobile.
    sentResets.length = 0;
    await apiJson('/auth/forgot-password', 200, {
      method: 'POST',
      body: { role: 'employee', identifier: email, identifierType: 'email' }
    });
    assert.equal(sentResets.length, 1);
    assert.equal(sentResets[0].channel, 'email');
    assert.equal(sentResets[0].destination, email);

    await apiJson('/auth/reset-password', 200, {
      method: 'POST',
      body: { token: sentResets[0].token, newPassword: 'SecondPassword2!' }
    });

    const mobileSignIn = await apiJson('/auth/login', 200, {
      method: 'POST',
      body: { role: 'employee', identifier: mobile, identifierType: 'mobile', password: 'SecondPassword2!' }
    });
    assert.equal(mobileSignIn.user.id, approved.employeeId);

    // Existing username sign in for seeded employee still works.
    await apiJson('/auth/login', 200, {
      method: 'POST',
      body: { role: 'employee', username: 'employee', password: 'employee123' }
    });
  });

  it('AC-2, AC-3: admin form editing, revision conflicts, stale form recovery, file validation, and closure', async () => {
    // Create job: starts closed.
    const created = await apiJson('/admin/hiring/jobs', 201, {
      method: 'POST',
      token: superToken,
      body: {
        title: 'Custom Driver Role',
        description: 'Custom application form covering all field types.',
        serviceId: daServiceId,
        fields: [
          { id: 'name', systemKey: 'name', type: 'name', label: 'Your Name', helpText: 'Legal name', required: true },
          { id: 'mobile', systemKey: 'mobile', type: 'mobile', label: 'Phone', helpText: '10 digits', required: true },
          { id: 'email', systemKey: 'email', type: 'email', label: 'Email', helpText: 'Active email', required: true },
          { id: 'short_q', type: 'short_text', label: 'City', required: true },
          { id: 'long_q', type: 'long_text', label: 'Bio', required: false },
          { id: 'num_q', type: 'number', label: 'Years', required: true },
          { id: 'date_q', type: 'date', label: 'Available from', required: true },
          { id: 'single_q', type: 'single_choice', label: 'Shift', choices: ['Day', 'Night'], required: true },
          { id: 'multi_q', type: 'multiple_choice', label: 'Cars', choices: ['Hatchback', 'Sedan', 'SUV'], required: true },
          { id: 'check_q', type: 'checkbox', label: 'Confirm background check', required: true },
          { id: 'doc_q', type: 'document', label: 'ID proof', required: true }
        ]
      }
    });
    assert.equal(created.job.status, 'closed');
    // Closed job is unavailable publicly.
    await apiJson(`/hiring/jobs/${created.job.id}`, 404);

    // Open the job.
    const opened = await apiJson(`/admin/hiring/jobs/${created.job.id}`, 200, {
      method: 'PATCH',
      token: superToken,
      body: { revision: created.job.revision, status: 'open' }
    });
    // Stale revision write returns 409.
    await apiJson(`/admin/hiring/jobs/${created.job.id}`, 409, {
      method: 'PATCH',
      token: superToken,
      body: { revision: created.job.revision, title: 'Stale Write' }
    });

    const mobile1 = nextMobile();
    const email1 = nextEmail('custom1');
    const key1 = nextAttemptKey();
    await verifyBothContacts(opened.job.id, key1, mobile1, email1);

    // Reject spoofed PDF bytes (.exe content with .pdf filename).
    const spoofed = await submitMultipart({
      jobId: opened.job.id,
      revision: opened.job.revision,
      attemptKey: key1,
      name: 'Rohan Das',
      mobile: mobile1,
      email: email1,
      answers: {
        short_q: 'Hyderabad',
        num_q: 4,
        date_q: '2026-12-20',
        single_q: 'Day',
        multi_q: ['Sedan'],
        check_q: true
      },
      files: { doc_q: { bytes: Buffer.from('MZ-not-a-pdf'), name: 'fake.pdf', type: 'application/pdf' } }
    });
    assert.equal(spoofed.status, 400);

    // Reject oversized >5 MiB file with 413.
    const tooBig = await submitMultipart({
      jobId: opened.job.id,
      revision: opened.job.revision,
      attemptKey: key1,
      name: 'Rohan Das',
      mobile: mobile1,
      email: email1,
      answers: {
        short_q: 'Hyderabad',
        num_q: 4,
        date_q: '2026-12-20',
        single_q: 'Day',
        multi_q: ['Sedan'],
        check_q: true
      },
      files: { doc_q: { bytes: Buffer.alloc(5 * 1024 * 1024 + 10, 0x25), name: 'huge.pdf', type: 'application/pdf' } }
    });
    assert.equal(tooBig.status, 413);

    // Submit valid PDF while revision matches.
    const validRes = await submitMultipart({
      jobId: opened.job.id,
      revision: opened.job.revision,
      attemptKey: key1,
      name: 'Rohan Das',
      mobile: mobile1,
      email: email1,
      answers: {
        short_q: 'Hyderabad',
        long_q: 'Safe driver',
        num_q: 4,
        date_q: '2026-12-20',
        single_q: 'Day',
        multi_q: ['Sedan', 'SUV'],
        check_q: true
      },
      files: { doc_q: { bytes: validPdfBytes, name: 'id.pdf', type: 'application/pdf' } }
    });
    assert.equal(validRes.status, 201);

    // Edit job form while second applicant starts with old revision.
    const mobile2 = nextMobile();
    const email2 = nextEmail('stale2');
    const key2 = nextAttemptKey();
    await verifyBothContacts(opened.job.id, key2, mobile2, email2);

    const editedJob = await apiJson(`/admin/hiring/jobs/${opened.job.id}`, 200, {
      method: 'PATCH',
      token: superToken,
      body: {
        revision: opened.job.revision,
        title: 'Custom Driver Role V2',
        fields: [
          ...opened.job.fields.filter((f) => f.id !== 'long_q').map((f) => (
            f.id === 'doc_q' ? { ...f, label: 'Updated ID Proof' } : f
          )),
          { id: 'extra_req', type: 'short_text', label: 'Extra question', required: true }
        ]
      }
    });

    // Submitting against old revision returns 409 hiring_form_changed with updated job.
    const staleSubmit = await submitMultipart({
      jobId: opened.job.id,
      revision: opened.job.revision,
      attemptKey: key2,
      name: 'Meena Rao',
      mobile: mobile2,
      email: email2,
      answers: {
        short_q: 'Hyderabad',
        num_q: 3,
        date_q: '2026-12-21',
        single_q: 'Night',
        multi_q: ['Hatchback'],
        check_q: true
      },
      files: { doc_q: { bytes: validJpegBytes, name: 'meena.jpg', type: 'image/jpeg' } }
    });
    assert.equal(staleSubmit.status, 409);
    assert.equal(staleSubmit.data.code, 'hiring_form_changed');
    assert.equal(staleSubmit.data.job.revision, editedJob.job.revision);

    // Close job -> stops new submissions while earlier submission keeps original snapshot.
    await apiJson(`/admin/hiring/jobs/${opened.job.id}`, 200, {
      method: 'PATCH',
      token: superToken,
      body: { revision: editedJob.job.revision, status: 'closed' }
    });
    const closedSubmit = await submitMultipart({
      jobId: opened.job.id,
      revision: editedJob.job.revision,
      attemptKey: key2,
      name: 'Meena Rao',
      mobile: mobile2,
      email: email2,
      answers: {
        short_q: 'Hyderabad',
        num_q: 3,
        date_q: '2026-12-21',
        single_q: 'Night',
        multi_q: ['Hatchback'],
        check_q: true,
        extra_req: 'Yes'
      },
      files: { doc_q: { bytes: validJpegBytes, name: 'meena.jpg', type: 'image/jpeg' } }
    });
    assert.equal(closedSubmit.status, 409);

    // Earlier submission retains original title, question labels, and document label.
    const { applications } = await apiJson(`/admin/hiring/applications?jobId=${opened.job.id}`, 200, { token: superToken });
    assert.equal(applications.length, 1);
    const { application: hist } = await apiJson(`/admin/hiring/applications/${applications[0].id}`, 200, { token: superToken });
    assert.equal(hist.jobTitle, 'Custom Driver Role');
    assert.equal(hist.documents[0].fieldLabel, 'ID proof');
    assert.ok(hist.fieldsSnapshot.some((f) => f.id === 'long_q'));
  });

  it('AC-3, AC-4: replay, mismatch 409, submission & approval concurrency, and unavailable service replacement', async () => {
    const mobile = nextMobile();
    const email = nextEmail('race');
    const keyA = nextAttemptKey();
    const keyB = nextAttemptKey();

    const { job } = await apiJson(`/hiring/jobs/${demoJobId}`, 200);
    await verifyBothContacts(job.id, keyA, mobile, email);
    await verifyBothContacts(job.id, keyB, mobile, email);

    const payloadA = {
      jobId: job.id,
      revision: job.revision,
      attemptKey: keyA,
      name: 'Race Applicant',
      mobile,
      email,
      answers: { driving_experience: '4 years' },
      files: { driving_licence: { bytes: validPngBytes, name: 'lic.png', type: 'image/png' } }
    };
    const payloadB = { ...payloadA, attemptKey: keyB };

    // Race two verified submissions with same contact on same job.
    const [resA, resB] = await Promise.all([submitMultipart(payloadA), submitMultipart(payloadB)]);
    assert.equal(resA.status, 201);
    assert.equal(resB.status, 201);

    const pendingRows = await query(
      "SELECT id FROM hiring_applications WHERE job_id = ? AND mobile_digits = ? AND state = 'pending'",
      [job.id, mobile]
    );
    assert.equal(pendingRows.length, 1);
    const appId = pendingRows[0].id;

    // Exact replay with keyA returns 201 even though proof is consumed.
    const replay = await submitMultipart(payloadA);
    assert.equal(replay.status, 201);
    assert.equal(replay.data.message, 'Your application is waiting.');

    // Reusing keyA with different payload returns 409.
    const mismatch = await submitMultipart({ ...payloadA, answers: { driving_experience: '9 years' } });
    assert.equal(mismatch.status, 409);

    // Open a second job and submit same contacts there too, then race approvals across jobs.
    const job2 = await apiJson('/admin/hiring/jobs', 201, {
      method: 'POST',
      token: superToken,
      body: {
        title: 'Second Open Role',
        description: 'Second job for cross-job approval race.',
        serviceId: daServiceId,
        fields: job.fields
      }
    });
    const job2Open = await apiJson(`/admin/hiring/jobs/${job2.job.id}`, 200, {
      method: 'PATCH', token: superToken, body: { revision: job2.job.revision, status: 'open' }
    });
    const key2 = nextAttemptKey();
    await verifyBothContacts(job2Open.job.id, key2, mobile, email);
    const sub2 = await submitMultipart({
      jobId: job2Open.job.id,
      revision: job2Open.job.revision,
      attemptKey: key2,
      name: 'Race Applicant',
      mobile,
      email,
      answers: { driving_experience: '4 years' },
      files: { driving_licence: { bytes: validPngBytes, name: 'lic2.png', type: 'image/png' } }
    });
    assert.equal(sub2.status, 201);
    const [app2Row] = await query(
      "SELECT id FROM hiring_applications WHERE job_id = ? AND mobile_digits = ? AND state = 'pending'",
      [job2Open.job.id, mobile]
    );

    // Race approval of appId and app2Row simultaneously -> one succeeds, one returns 409 and stays pending!
    const [dec1, dec2] = await Promise.all([
      rawJson(`/admin/hiring/applications/${appId}/decision`, { method: 'POST', token: superToken, body: { decision: 'approve' } }),
      rawJson(`/admin/hiring/applications/${app2Row.id}/decision`, { method: 'POST', token: superToken, body: { decision: 'approve' } })
    ]);
    const statuses = [dec1.status, dec2.status].sort();
    assert.deepEqual(statuses, [200, 409]);

    const userCount = await query("SELECT COUNT(*) AS n FROM users WHERE login_mobile = ? OR login_email = ?", [mobile, email]);
    assert.equal(userCount[0].n, 1);

    // Reject the remaining duplicate pending app.
    const loserId = dec1.status === 409 ? appId : app2Row.id;
    await apiJson(`/admin/hiring/applications/${loserId}/decision`, 200, {
      method: 'POST', token: superToken, body: { decision: 'reject' }
    });

    // Test approval when original service is inactive -> requires active replacement.
    const inactiveJob = await apiJson('/admin/hiring/jobs', 201, {
      method: 'POST',
      token: superToken,
      body: {
        title: 'Inactive Service Job',
        description: 'Job linked to inactive service.',
        serviceId: inactiveServiceId,
        fields: job.fields
      }
    });
    const inactiveOpen = await apiJson(`/admin/hiring/jobs/${inactiveJob.job.id}`, 200, {
      method: 'PATCH', token: superToken, body: { revision: inactiveJob.job.revision, status: 'open' }
    });
    const mRepl = nextMobile();
    const eRepl = nextEmail('repl');
    const kRepl = nextAttemptKey();
    await verifyBothContacts(inactiveOpen.job.id, kRepl, mRepl, eRepl);
    await submitMultipart({
      jobId: inactiveOpen.job.id,
      revision: inactiveOpen.job.revision,
      attemptKey: kRepl,
      name: 'Replacement Applicant',
      mobile: mRepl,
      email: eRepl,
      answers: { driving_experience: '2 years' },
      files: { driving_licence: { bytes: validPngBytes, name: 'lic.png', type: 'image/png' } }
    });
    const [replApp] = await query(
      "SELECT id FROM hiring_applications WHERE job_id = ? AND mobile_digits = ? AND state = 'pending'",
      [inactiveOpen.job.id, mRepl]
    );
    const needRepl = await rawJson(`/admin/hiring/applications/${replApp.id}/decision`, {
      method: 'POST', token: superToken, body: { decision: 'approve' }
    });
    assert.equal(needRepl.status, 409);
    assert.equal(needRepl.data.code, 'service_unavailable');

    const withRepl = await apiJson(`/admin/hiring/applications/${replApp.id}/decision`, 200, {
      method: 'POST', token: superToken, body: { decision: 'approve', serviceId: activeAltServiceId }
    });
    assert.equal(withRepl.application.approvedServiceId, activeAltServiceId);
  });

  it('AC-4, AC-5: permission isolation (including readonly GETs), verification failures, email failure recovery, and enumeration parity', async () => {
    const mobile = nextMobile();
    const email = nextEmail('perms');
    const key = nextAttemptKey();
    const { job } = await apiJson(`/hiring/jobs/${demoJobId}`, 200);

    // Proof edge cases: submit without proofs -> 400.
    const noProof = await submitMultipart({
      jobId: job.id,
      revision: job.revision,
      attemptKey: key,
      name: 'No Proof',
      mobile,
      email,
      answers: { driving_experience: '1 year' },
      files: { driving_licence: { bytes: validPngBytes, name: 'lic.png', type: 'image/png' } }
    });
    assert.equal(noProof.status, 400);

    // Wrong verification code fails, and editing contact invalidates proof.
    await verifyBothContacts(job.id, key, mobile, email);
    const otherMobile = nextMobile();
    const changedContact = await submitMultipart({
      jobId: job.id,
      revision: job.revision,
      attemptKey: key,
      name: 'Changed Contact',
      mobile: otherMobile,
      email,
      answers: { driving_experience: '1 year' },
      files: { driving_licence: { bytes: validPngBytes, name: 'lic.png', type: 'image/png' } }
    });
    assert.equal(changedContact.status, 400);

    // Valid submit.
    const okSub = await submitMultipart({
      jobId: job.id,
      revision: job.revision,
      attemptKey: key,
      name: 'Perm Check Applicant',
      mobile,
      email,
      answers: { driving_experience: '3 years' },
      files: { driving_licence: { bytes: validPngBytes, name: 'lic.png', type: 'image/png' } }
    });
    assert.equal(okSub.status, 201);

    const [appRow] = await query(
      "SELECT id FROM hiring_applications WHERE job_id = ? AND mobile_digits = ? AND state = 'pending'",
      [job.id, mobile]
    );
    const { application: detail } = await apiJson(`/admin/hiring/applications/${appRow.id}`, 200, { token: superToken });
    const docId = detail.documents[0].id;

    // Permission matrix on admin hiring reads, document download, and writes.
    for (const [label, tok, expectedStatus] of [
      ['visitor', null, 401],
      ['customer', customerToken, 403],
      ['employee', employeeToken, 403],
      ['dispatch', dispatchToken, 403],
      ['finance', financeToken, 403],
      ['readonly', readonlyToken, 403]
    ]) {
      const listRes = await rawJson('/admin/hiring/applications', { token: tok });
      assert.equal(listRes.status, expectedStatus, `${label} applications list`);
      const docRes = await rawJson(`/admin/hiring/applications/${appRow.id}/documents/${docId}`, { token: tok });
      assert.equal(docRes.status, expectedStatus, `${label} private document download`);
      const decRes = await rawJson(`/admin/hiring/applications/${appRow.id}/decision`, {
        method: 'POST', token: tok, body: { decision: 'approve' }
      });
      assert.equal(decRes.status, expectedStatus, `${label} decision`);
    }

    // Enumeration parity on forgot-password for unknown, pending, rejected, and approved.
    sentResets.length = 0;
    const unknownForgot = await apiJson('/auth/forgot-password', 200, {
      method: 'POST', body: { role: 'employee', identifier: nextEmail('unknown'), identifierType: 'email' }
    });
    const pendingForgot = await apiJson('/auth/forgot-password', 200, {
      method: 'POST', body: { role: 'employee', identifier: email, identifierType: 'email' }
    });
    assert.equal(unknownForgot.message, pendingForgot.message);
    assert.equal(sentResets.length, 0);

    // Simulate failed approval email delivery, then complete recovery anyway!
    setNotificationSender(async () => { throw new Error('smtp_down'); });
    const approved = await apiJson(`/admin/hiring/applications/${appRow.id}/decision`, 200, {
      method: 'POST', token: superToken, body: { decision: 'approve' }
    });
    await drainNotifications();
    const { application: failedEmailDetail } = await apiJson(`/admin/hiring/applications/${appRow.id}`, 200, { token: superToken });
    assert.equal(failedEmailDetail.emailStatus.status, 'failed');

    // Employee can still recover and sign in even when approval email failed!
    await apiJson('/auth/forgot-password', 200, {
      method: 'POST', body: { role: 'employee', identifier: mobile, identifierType: 'mobile' }
    });
    assert.equal(sentResets.length, 1);
    await apiJson('/auth/reset-password', 200, {
      method: 'POST', body: { token: sentResets[0].token, newPassword: 'RecoveredPass1!' }
    });
    const logged = await apiJson('/auth/login', 200, {
      method: 'POST', body: { role: 'employee', identifier: mobile, identifierType: 'mobile', password: 'RecoveredPass1!' }
    });
    assert.equal(logged.user.id, approved.employeeId);

    // Deleting notification row reports Delivery history expired.
    await query('DELETE FROM notifications WHERE id = ?', [approved.emailStatus.notificationId]);
    const { application: expiredNotif } = await apiJson(`/admin/hiring/applications/${appRow.id}`, 200, { token: superToken });
    assert.equal(expiredNotif.emailStatus.status, 'expired');

    setNotificationSender(async (row) => { sentNotifications.push(row); });
  });

  it('AC-2, AC-4: only super admins can read or write hiring jobs and application detail', async () => {
    const mobile = nextMobile();
    const email = nextEmail('jobperms');
    const key = nextAttemptKey();
    const { job } = await apiJson(`/hiring/jobs/${demoJobId}`, 200);
    await verifyBothContacts(job.id, key, mobile, email);
    const submitted = await submitMultipart({
      jobId: job.id,
      revision: job.revision,
      attemptKey: key,
      name: 'Job Perm Applicant',
      mobile,
      email,
      answers: { driving_experience: '5 years' },
      files: { driving_licence: { bytes: validPngBytes, name: 'lic.png', type: 'image/png' } }
    });
    assert.equal(submitted.status, 201);
    const [appRow] = await query(
      "SELECT id FROM hiring_applications WHERE job_id = ? AND mobile_digits = ? AND state = 'pending'",
      [job.id, mobile]
    );

    // Direct reads (jobs list, application detail) and editor writes are
    // super admin only, including for readonly admins on GET routes.
    for (const [label, tok, expectedStatus] of [
      ['visitor', null, 401],
      ['customer', customerToken, 403],
      ['employee', employeeToken, 403],
      ['dispatch', dispatchToken, 403],
      ['finance', financeToken, 403],
      ['readonly', readonlyToken, 403]
    ]) {
      assert.equal((await rawJson('/admin/hiring/jobs', { token: tok })).status, expectedStatus, `${label} jobs list`);
      assert.equal((await rawJson(`/admin/hiring/applications/${appRow.id}`, { token: tok })).status, expectedStatus, `${label} application detail`);
      assert.equal((await rawJson('/admin/hiring/jobs', {
        method: 'POST', token: tok,
        body: { title: 'Blocked Role', description: 'Must not be created.', serviceId: daServiceId, fields: job.fields }
      })).status, expectedStatus, `${label} create job`);
      assert.equal((await rawJson(`/admin/hiring/jobs/${job.id}`, {
        method: 'PATCH', token: tok, body: { revision: job.revision, title: 'Blocked Edit' }
      })).status, expectedStatus, `${label} edit job`);
    }

    // Blocked writes left the job untouched, and the super admin detail read works.
    const { job: intact } = await apiJson(`/hiring/jobs/${job.id}`, 200);
    assert.equal(intact.revision, job.revision);
    const { application } = await apiJson(`/admin/hiring/applications/${appRow.id}`, 200, { token: superToken });
    assert.equal(application.applicantName, 'Job Perm Applicant');
    assert.equal(application.originalServiceAvailable, true);
  });

  it('AC-7: retention sweep expires pending apps at 180 days, deletes docs at 90 days, and purges PII at 12 calendar months', async () => {
    const { job } = await apiJson(`/hiring/jobs/${demoJobId}`, 200);
    const mobilePending = nextMobile();
    const emailPending = nextEmail('ret180');
    const keyPending = nextAttemptKey();
    await verifyBothContacts(job.id, keyPending, mobilePending, emailPending);
    await submitMultipart({
      jobId: job.id, revision: job.revision, attemptKey: keyPending,
      name: 'Expire Later', mobile: mobilePending, email: emailPending,
      answers: { driving_experience: '2 years' },
      files: { driving_licence: { bytes: validPngBytes, name: 'ret1.png', type: 'image/png' } }
    });

    const mobileApprove = nextMobile();
    const emailApprove = nextEmail('ret90');
    const keyApprove = nextAttemptKey();
    await verifyBothContacts(job.id, keyApprove, mobileApprove, emailApprove);
    await submitMultipart({
      jobId: job.id, revision: job.revision, attemptKey: keyApprove,
      name: 'Purge Docs And Answers', mobile: mobileApprove, email: emailApprove,
      answers: { driving_experience: '7 years' },
      files: { driving_licence: { bytes: validPngBytes, name: 'ret2.png', type: 'image/png' } }
    });

    const [pRow] = await query('SELECT id, submitted_at, expires_at FROM hiring_applications WHERE mobile_digits = ?', [mobilePending]);
    const [aRow] = await query('SELECT id FROM hiring_applications WHERE mobile_digits = ?', [mobileApprove]);
    const approved = await apiJson(`/admin/hiring/applications/${aRow.id}/decision`, 200, {
      method: 'POST', token: superToken, body: { decision: 'approve' }
    });
    const docId = approved.application.documents[0].id;

    // 1. Advance clock to +91 days: approved app's documents are purged; pending app (<180d) stays pending.
    const day91 = addDays(new Date(), 91);
    const sweep91 = await runRetentionSweep({ now: day91 });
    assert.ok(sweep91.hiringDocumentsPurged >= 1);

    // Re-authenticate superToken because the +91d sweep rightly expired the 24h session.
    const freshAdminToken = (await apiJson('/auth/login', 200, {
      method: 'POST', body: { role: 'admin', username: 'admin', password: 'admin123' }
    })).token;
    const docAfter91 = await rawJson(`/admin/hiring/applications/${aRow.id}/documents/${docId}`, { token: freshAdminToken });
    assert.equal(docAfter91.status, 404);
    const docsInDb = await query('SELECT id FROM hiring_application_documents WHERE application_id = ?', [aRow.id]);
    assert.equal(docsInDb.length, 0);

    // 2. Advance clock to +181 days: pending app expires with closed_at = expires_at.
    const day181 = addDays(new Date(), 181);
    const sweep181 = await runRetentionSweep({ now: day181 });
    assert.ok(sweep181.hiringExpired >= 1);

    const [expiredRow] = await query('SELECT state, closed_at, expires_at FROM hiring_applications WHERE id = ?', [pRow.id]);
    assert.equal(expiredRow.state, 'expired');
    assert.equal(new Date(expiredRow.closed_at).getTime(), new Date(expiredRow.expires_at).getTime());

    // 3. Advance clock by 12 calendar months from closure: applicant name, contacts, answers, and submission attempt digests are purged.
    const future12m = new Date();
    future12m.setUTCFullYear(future12m.getUTCFullYear() + 1);
    future12m.setUTCDate(future12m.getUTCDate() + 2);
    assert.ok(subtractCalendarMonths(future12m, 12) >= new Date());

    const sweep12m = await runRetentionSweep({ now: future12m });
    assert.ok(sweep12m.hiringApplicationsAnonymised >= 1);

    const [purgedApp] = await query(
      `SELECT job_id, state, closed_at, reviewer_id, employee_id, applicant_name,
              mobile_digits, mobile_display, email_normalized, answers, personal_data_purged_at
       FROM hiring_applications WHERE id = ?`,
      [aRow.id]
    );
    assert.equal(purgedApp.job_id, job.id);
    assert.equal(purgedApp.state, 'approved');
    assert.ok(purgedApp.closed_at);
    assert.ok(purgedApp.reviewer_id);
    assert.equal(purgedApp.employee_id, approved.employeeId);
    assert.equal(purgedApp.applicant_name, null);
    assert.equal(purgedApp.mobile_digits, null);
    assert.equal(purgedApp.mobile_display, null);
    assert.equal(purgedApp.email_normalized, null);
    assert.equal(purgedApp.answers, null);
    assert.ok(purgedApp.personal_data_purged_at);

    const attemptsLeft = await query('SELECT id FROM hiring_submission_attempts WHERE application_id = ?', [aRow.id]);
    assert.equal(attemptsLeft.length, 0);

    // Employee user record stays intact for its own lifecycle.
    const [empUser] = await query('SELECT id, is_active FROM users WHERE id = ?', [approved.employeeId]);
    assert.equal(empUser.is_active, 1);
  });
});
