// Durable regression coverage for employee service eligibility (spec 0012).
//
//   cd server && npm test
//
// The suite builds its own database from server/sql/schema.sql and seeds only
// fixtures, so it never touches the developer's local database. Point it at any
// disposable MySQL 8+ server with the OMA_TEST_DB_* variables (defaults below).
// Driver Assist and an isolated Home Help fixture service sit side by side so
// cross service dispatch, filtering, and acceptance can be pinned directly.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { once } from 'node:events';
import { after, before, describe, it } from 'node:test';
import { promisify } from 'node:util';
import mysql from 'mysql2/promise';

const execFileAsync = promisify(execFile);

const TEST_DB = {
  host: process.env.OMA_TEST_DB_HOST || '127.0.0.1',
  port: Number(process.env.OMA_TEST_DB_PORT || 3399),
  user: process.env.OMA_TEST_DB_USER || 'root',
  password: process.env.OMA_TEST_DB_PASSWORD || 'oma-test',
  database: `onmyassist_test_${randomUUID().replaceAll('-', '')}`
};

// The app reads DB_* at import time. Set them before the first dynamic import
// so server/.env can never redirect the suite at a real database.
for (const [key, value] of Object.entries({
  DB_HOST: TEST_DB.host,
  DB_PORT: String(TEST_DB.port),
  DB_USER: TEST_DB.user,
  DB_PASSWORD: TEST_DB.password,
  DB_NAME: TEST_DB.database,
  DB_POOL_SIZE: '10',
  DRIVER_ASSIST_STRUCTURED_BOOKING: 'false',
  NODE_ENV: 'test'
})) process.env[key] = value;

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.join(here, '..');
const load = (file) => import(pathToFileURL(path.join(serverRoot, 'src', file)));

const [{ createApp }, { pool, query }, { hashPassword }] = await Promise.all([
  load('app.js'), load('db.js'), load('auth.js')
]);

let app, origin, admin, customer, areaId, customerId, adminId;
let daId, hhId, dormantId, databaseCreated;
let fixtureCounter = 0;

const uniq = (prefix) => `${prefix}${++fixtureCounter}`;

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

async function seedService(slug, name, isActive, sortOrder) {
  await query(
    `INSERT INTO services
      (slug, name, category, tagline, description, rate_amount, rate_unit, duration_minutes,
       payment_timing, image_url, includes, form_fields, sort_order, is_active)
     VALUES (?, ?, 'Drivers', 'Fixture service.', 'Fixture service description.', 349, 'hour', 120,
       'Pay at booking', '/images/service-driver.jpg', ?, ?, ?, ?)`,
    [
      slug, name,
      JSON.stringify(['Licence and background checked']),
      JSON.stringify([{ key: 'contact_phone', label: 'Contact phone', type: 'phone', required: true }]),
      sortOrder, isActive
    ]
  );
  return (await query('SELECT id FROM services WHERE slug = ?', [slug]))[0].id;
}

async function seed() {
  await query("INSERT INTO areas (name) VALUES ('Eligibility Area')");
  areaId = (await query('SELECT id FROM areas LIMIT 1'))[0].id;
  for (const { username, password, role } of [
    { username: 'admin', password: 'admin123', role: 'admin' },
    { username: 'customer', password: 'customer123', role: 'customer' }
  ]) {
    await query(
      'INSERT INTO users (username, password_hash, role, display_name, area_id) VALUES (?, ?, ?, ?, ?)',
      [username, await hashPassword(password), role, `Test ${role}`, areaId]
    );
  }
  adminId = (await query("SELECT id FROM users WHERE username = 'admin'"))[0].id;
  customerId = (await query("SELECT id FROM users WHERE username = 'customer'"))[0].id;
  daId = await seedService('driver-assist', 'Driver Assist', 1, 1);
  hhId = await seedService('home-help', 'Home Help', 1, 2);
  dormantId = await seedService('dormant-help', 'Dormant Help', 0, 3);
}

async function request(pathName, status, { token, method = 'GET', body } = {}) {
  const response = await fetch(`${origin}/api${pathName}`, {
    method,
    headers: {
      ...(token && { authorization: `Bearer ${token}` }),
      ...(body !== undefined && { 'content-type': 'application/json' })
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  assert.equal(response.status, status, `${method} ${pathName} → ${response.status} ${text}`);
  return data;
}

// Like request(), but keeps whatever status came back so lock races can assert
// on the outcome instead of failing inside the helper.
async function rawRequest(pathName, { token, method = 'GET', body } = {}) {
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

const login = (role, username, password) =>
  request('/auth/login', 200, { method: 'POST', body: { role, username, password } });

// Direct fixture writer: one employee account plus, unless serviceId is null,
// its single employee_services row.
async function makeEmployee(username, serviceId, { online = false, active = true } = {}) {
  const result = await query(
    'INSERT INTO users (username, password_hash, role, display_name, area_id, is_active) VALUES (?, ?, ?, ?, ?, ?)',
    [username, await hashPassword('employee123'), 'employee', `Fixture ${username}`, areaId, active ? 1 : 0]
  );
  const id = result.insertId;
  if (serviceId != null) {
    await query('INSERT INTO employee_services (employee_id, service_id, is_online) VALUES (?, ?, ?)',
      [id, serviceId, online ? 1 : 0]);
  }
  return id;
}

const employeeToken = async (username) =>
  (await login('employee', username, 'employee123')).token;

const serviceRows = (employeeId) =>
  query('SELECT employee_id, service_id, is_online FROM employee_services WHERE employee_id = ? ORDER BY service_id', [employeeId]);

const setOnlineDb = (employeeId, online) =>
  query('UPDATE employee_services SET is_online = ? WHERE employee_id = ?', [online ? 1 : 0, employeeId]);

// Rewrites the single service row directly, the way a committed admin edit
// lands it. Used to set up races and stale eligibility states.
async function setServiceDb(employeeId, serviceId, online = false) {
  await query('DELETE FROM employee_services WHERE employee_id = ?', [employeeId]);
  await query('INSERT INTO employee_services (employee_id, service_id, is_online) VALUES (?, ?, ?)',
    [employeeId, serviceId, online ? 1 : 0]);
}

async function makeRequest({ serviceId = daId, status = 'new' } = {}) {
  const service = serviceId == null ? null : (await query('SELECT name FROM services WHERE id = ?', [serviceId]))[0];
  const result = await query(
    `INSERT INTO service_requests
       (service_id, customer_id, service_name, price_amount, duration_minutes, answers, area_id, status)
     VALUES (?, ?, ?, 698, 120, '[]', ?, ?)`,
    [serviceId, customerId, service?.name || 'No Service', areaId, status]
  );
  return result.insertId;
}

const requestRow = async (id) =>
  (await query('SELECT * FROM service_requests WHERE id = ?', [id]))[0];

const assignmentRows = (requestId) =>
  query('SELECT * FROM request_assignments WHERE request_id = ? ORDER BY id', [requestId]);

// Seeds an offer exactly as dispatch leaves it: the assignment row plus the
// request flipped to the matching status and current employee.
async function seedOffer({ requestId, employeeId, status = 'pending', assignedDaysAgo = 0 }) {
  const result = await query(
    `INSERT INTO request_assignments (request_id, employee_id, assigned_by, status)
     VALUES (?, ?, ?, ?)`,
    [requestId, employeeId, adminId, status]
  );
  const assignmentId = result.insertId;
  if (assignedDaysAgo) {
    await query(`UPDATE request_assignments SET assigned_at = NOW() - INTERVAL ${Number(assignedDaysAgo)} DAY WHERE id = ?`,
      [assignmentId]);
  }
  if (status === 'pending') {
    await query("UPDATE service_requests SET status = 'assigned', assigned_employee_id = ? WHERE id = ?", [employeeId, requestId]);
  } else if (status === 'accepted') {
    await query("UPDATE service_requests SET status = 'accepted', assigned_employee_id = ? WHERE id = ?", [employeeId, requestId]);
    await query('UPDATE request_assignments SET responded_at = NOW() WHERE id = ?', [assignmentId]);
  }
  return assignmentId;
}

const eligibleIds = async (requestId) => {
  const { employees } = await request(`/admin/requests/${requestId}/eligible-employees`, 200, { token: admin });
  return employees.map(({ id }) => id).sort((a, b) => a - b);
};

const assign = (requestId, employeeId, status, token = admin) =>
  request(`/admin/requests/${requestId}/assign`, status, { token, method: 'POST', body: { employeeId } });

const returnToQueue = (requestId) =>
  request(`/admin/requests/${requestId}`, 200, { token: admin, method: 'PATCH', body: { status: 'new' } });

const editEmployee = (id, body, status, token = admin) =>
  request(`/admin/employees/${id}`, status, { token, method: 'PUT', body });

const loadAdminEmployee = (id) =>
  request('/admin/employees', 200, { token: admin }).then(({ employees }) => employees.find(({ id: rowId }) => rowId === id));

// A checked external connection, so tests can hold the exact row locks the
// API transactions contend on and prove the interleaving.
const lockConnection = () => mysql.createConnection({
  host: TEST_DB.host, port: TEST_DB.port, user: TEST_DB.user, password: TEST_DB.password,
  database: TEST_DB.database
});

function stillPending(promise, ms = 300) {
  let settled = false;
  promise.then(() => { settled = true; }, () => { settled = true; });
  return new Promise((resolve) => setTimeout(resolve, ms)).then(() => !settled);
}

// Runs the demo setup script against this suite database in a child process,
// with the same DB_* values the app imported. DEMO_SEED=true opts the child
// into demo employees (AUD-001: setup seeds none without it).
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

describe('Employee service eligibility (spec 0012)', () => {
  before(async () => {
    await createSchema();
    await seed();
    app = createApp().listen(0, '127.0.0.1');
    await once(app, 'listening');
    origin = `http://127.0.0.1:${app.address().port}`;
    admin = (await login('admin', 'admin', 'admin123')).token;
    customer = (await login('customer', 'customer', 'customer123')).token;
  });

  after(async () => {
    if (app) {
      app.closeAllConnections();
      await new Promise((resolve) => app.close(resolve));
    }
    await pool.end();
    if (databaseCreated) {
      const db = await lockConnection();
      try {
        await db.query(`DROP DATABASE \`${TEST_DB.database}\``);
      } finally {
        await db.end();
      }
    }
  });

  it('AC-1: the database rejects a second employee_services row for one employee', async () => {
    const employeeId = await makeEmployee(uniq('eligpk'), daId, { online: true });
    await assert.rejects(
      query('INSERT INTO employee_services (employee_id, service_id, is_online) VALUES (?, ?, 1)', [employeeId, hhId]),
      (error) => error.code === 'ER_DUP_ENTRY',
      'a second service row must fail on the employee_id primary key'
    );
    assert.deepEqual(await serviceRows(employeeId), [
      { employee_id: employeeId, service_id: daId, is_online: 1 }
    ]);
  });

  it('AC-1: creating an employee rejects missing, empty, duplicate, multiple, and unknown services', async () => {
    const profile = { displayName: 'Valid Person', password: 'secret123', loginMobile: '9000012345' };
    const rejected = [
      ['missing field', {}],
      ['empty list', { serviceIds: [] }],
      ['duplicate service', { serviceIds: [daId, daId] }],
      ['multiple services', { serviceIds: [daId, hhId] }],
      ['unknown service', { serviceIds: [999999] }],
      ['invalid service id', { serviceIds: ['not-a-number'] }],
      ['service not in a list', { serviceIds: daId }]
    ];
    for (const [label, serviceField] of rejected) {
      const failure = await request('/admin/employees', 400, {
        token: admin, method: 'POST',
        body: { ...profile, username: uniq('eligpost'), ...serviceField }
      });
      assert.ok(failure.details?.serviceIds, `${label} must report a serviceIds field error`);
    }

    const created = await request('/admin/employees', 201, {
      token: admin, method: 'POST',
      body: { ...profile, username: uniq('eligpostok'), serviceIds: [daId] }
    });
    assert.deepEqual(created.employee.serviceIds, [daId]);
    assert.deepEqual(created.employee.onlineServiceIds, []);
    assert.deepEqual(await serviceRows(created.employee.id), [
      { employee_id: created.employee.id, service_id: daId, is_online: 0 }
    ]);
    const createdToken = (await login('employee', created.employee.username, 'secret123')).token;
    assert.ok(createdToken, 'the new employee can sign in with the submitted password');
  });

  it('AC-1: editing rejects empty, duplicate, multiple, and unknown service selections', async () => {
    const employeeId = await makeEmployee(uniq('eligputbad'), daId, { online: true });
    const base = { displayName: 'Fixture Person', phone: '', areaId, isActive: true };
    for (const serviceIds of [[], [daId, daId], [daId, hhId], [999999]]) {
      const failure = await editEmployee(employeeId, { ...base, serviceIds }, 400);
      assert.ok(failure.details?.serviceIds, `${JSON.stringify(serviceIds)} must report a serviceIds field error`);
    }
    assert.deepEqual(await serviceRows(employeeId), [
      { employee_id: employeeId, service_id: daId, is_online: 1 }
    ], 'rejected edits leave the stored service untouched');

    // An employee with no service row cannot be saved by omitting the field.
    const servicelessId = await makeEmployee(uniq('eligputnone'), null);
    const failure = await editEmployee(servicelessId, base, 400);
    assert.ok(failure.details?.serviceIds);
  });

  it('AC-1: omitting serviceIds keeps the service and availability, and keeping the same service preserves availability', async () => {
    const employeeId = await makeEmployee(uniq('eligkeep'), daId, { online: true });
    const base = { displayName: 'Kept Person', phone: '', areaId, isActive: true };

    const omitted = await editEmployee(employeeId, base, 200);
    assert.deepEqual(omitted.employee.serviceIds, [daId]);
    assert.deepEqual(omitted.employee.onlineServiceIds, [daId]);

    const same = await editEmployee(employeeId, { ...base, serviceIds: [daId] }, 200);
    assert.deepEqual(same.employee.serviceIds, [daId]);
    assert.deepEqual(same.employee.onlineServiceIds, [daId]);
    assert.equal((await loadAdminEmployee(employeeId)).services[0].isOnline, true);
  });

  it('AC-1: switching service starts the employee offline for the new service', async () => {
    const employeeId = await makeEmployee(uniq('eligswitch'), daId, { online: true });
    const switched = await editEmployee(employeeId, {
      displayName: 'Switched Person', phone: '', areaId, isActive: true, serviceIds: [hhId]
    }, 200);
    assert.deepEqual(switched.employee.serviceIds, [hhId]);
    assert.deepEqual(switched.employee.onlineServiceIds, []);
    assert.deepEqual(await serviceRows(employeeId), [
      { employee_id: employeeId, service_id: hhId, is_online: 0 }
    ]);
  });

  it('AC-1: a pending offer blocks a service switch until the request returns to the queue', async () => {
    const employeeId = await makeEmployee(uniq('eligguard'), daId, { online: true });
    const requestId = await makeRequest({ serviceId: daId });
    await assign(requestId, employeeId, 200);

    const blocked = await editEmployee(employeeId, {
      displayName: 'Guarded Person', phone: '', areaId, isActive: true, serviceIds: [hhId]
    }, 409);
    assert.equal(blocked.error, 'Return the pending job offer to the queue before changing this service.');
    assert.deepEqual((await serviceRows(employeeId)).map(({ service_id }) => service_id), [daId]);

    await returnToQueue(requestId);
    assert.equal((await assignmentRows(requestId))[0].status, 'cancelled');

    const allowed = await editEmployee(employeeId, {
      displayName: 'Guarded Person', phone: '', areaId, isActive: true, serviceIds: [hhId]
    }, 200);
    assert.deepEqual(allowed.employee.serviceIds, [hhId]);
  });

  it('AC-2: eligible employees are the active online staff for the exact request service', async () => {
    // Earlier tests left Driver Assist staff online in the shared fixture
    // database. Take everyone offline so the lists below stay exact.
    await query('UPDATE employee_services SET is_online = 0');
    const daOnline = await makeEmployee(uniq('eligdaon'), daId, { online: true });
    await makeEmployee(uniq('eligdaoff'), daId, { online: false });
    await makeEmployee(uniq('eligdainact'), daId, { online: true, active: false });
    const hhOnline = await makeEmployee(uniq('elighhon'), hhId, { online: true });
    await makeEmployee(uniq('eligdorm'), dormantId, { online: true });

    const daRequest = await makeRequest({ serviceId: daId });
    const hhRequest = await makeRequest({ serviceId: hhId });
    const nullRequest = await makeRequest({ serviceId: null });
    const dormantRequest = await makeRequest({ serviceId: dormantId });

    assert.deepEqual(await eligibleIds(daRequest), [daOnline],
      'offline, inactive, and other service employees stay out of the Driver Assist list');
    assert.deepEqual(await eligibleIds(hhRequest), [hhOnline]);
    assert.deepEqual(await eligibleIds(nullRequest), [],
      'a request with no service offers to nobody even while Driver Assist staff are online');
    assert.deepEqual(await eligibleIds(dormantRequest), [],
      'an inactive service offers to nobody');

    await setOnlineDb(hhOnline, false);
    assert.deepEqual(await eligibleIds(hhRequest), [],
      'with Home Help staff offline the list is empty, Driver Assist staff included or not');

    const completedRequest = await makeRequest({ serviceId: daId, status: 'completed' });
    assert.deepEqual(await eligibleIds(completedRequest), []);
  });

  it('AC-2: a direct mismatched assign returns 409 and leaves the request and offers untouched', async () => {
    const daEmployee = await makeEmployee(uniq('eligassignda'), daId, { online: true });
    const hhEmployee = await makeEmployee(uniq('eligassignhh'), hhId, { online: true });

    for (const serviceId of [hhId, null]) {
      const requestId = await makeRequest({ serviceId });
      const beforeRequest = await requestRow(requestId);
      const beforeAssignments = await assignmentRows(requestId);
      const refused = await assign(requestId, daEmployee, 409);
      assert.ok(refused.error);
      assert.deepEqual(await requestRow(requestId), beforeRequest,
        'the request row must not move on a mismatched assign');
      assert.deepEqual(await assignmentRows(requestId), beforeAssignments,
        'no offer row may appear on a mismatched assign');
    }

    const dormantRequest = await makeRequest({ serviceId: dormantId });
    const dormantEmployee = (await query(
      'SELECT employee_id FROM employee_services WHERE service_id = ?', [dormantId]
    ))[0].employee_id;
    await assign(dormantRequest, dormantEmployee, 409);
    assert.equal((await assignmentRows(dormantRequest)).length, 0);

    const matchingRequest = await makeRequest({ serviceId: hhId });
    const assigned = await assign(matchingRequest, hhEmployee, 200);
    assert.equal(assigned.request.status, 'assigned');
    assert.equal(assigned.request.employee.id, hhEmployee);
    const offers = await assignmentRows(matchingRequest);
    assert.equal(offers.length, 1);
    assert.equal(offers[0].status, 'pending');
    assert.equal(offers[0].employee_id, hhEmployee);
  });

  it('AC-2: the same employee retry returns the offer offline, then refuses once the service no longer matches', async () => {
    const employeeId = await makeEmployee(uniq('eligretry'), daId, { online: true });
    const requestId = await makeRequest({ serviceId: daId });
    await assign(requestId, employeeId, 200);
    const [firstOffer] = await assignmentRows(requestId);

    await setOnlineDb(employeeId, false);
    const retried = await assign(requestId, employeeId, 200);
    assert.equal(retried.request.status, 'assigned');
    assert.deepEqual((await assignmentRows(requestId)).map(({ id }) => id), [firstOffer.id],
      'the retry returns the existing offer instead of writing a second one');

    await setServiceDb(employeeId, hhId, true);
    const refused = await assign(requestId, employeeId, 409);
    assert.ok(refused.error);
    const after = await requestRow(requestId);
    assert.equal(after.status, 'assigned');
    assert.equal(after.assigned_employee_id, employeeId);
    assert.equal((await assignmentRows(requestId))[0].status, 'pending');
  });

  it('AC-3: mismatched and service free pending offers stay out of the employee lists while accepted and past offers remain', async () => {
    const username = uniq('eligfilter');
    const employeeId = await makeEmployee(username, daId, { online: true });
    const token = await employeeToken(username);

    const matchingRequest = await makeRequest({ serviceId: daId });
    const matchingOffer = await seedOffer({ requestId: matchingRequest, employeeId });
    const hhRequest = await makeRequest({ serviceId: hhId });
    const hhOffer = await seedOffer({ requestId: hhRequest, employeeId });
    const nullRequest = await makeRequest({ serviceId: null });
    const nullOffer = await seedOffer({ requestId: nullRequest, employeeId });
    const acceptedRequest = await makeRequest({ serviceId: hhId });
    const acceptedOffer = await seedOffer({ requestId: acceptedRequest, employeeId, status: 'accepted' });
    const declinedRequest = await makeRequest({ serviceId: hhId });
    const declinedOffer = await seedOffer({ requestId: declinedRequest, employeeId, status: 'declined' });

    const groups = await request('/employee/assignments', 200, { token });
    assert.deepEqual(groups.pending.map(({ id }) => id), [matchingOffer],
      'only the matching pending offer is listed as pending');
    assert.deepEqual(groups.active.map(({ id }) => id), [acceptedOffer],
      'an accepted mismatched job stays on its current display path');
    assert.deepEqual(groups.history.map(({ id }) => id), [declinedOffer]);

    const listedIds = [...groups.pending, ...groups.active, ...groups.history].map(({ id }) => id);
    assert.ok(!listedIds.includes(hhOffer), 'the Home Help pending offer is hidden everywhere');
    assert.ok(!listedIds.includes(nullOffer), 'the service free pending offer is hidden everywhere');
  });

  it('AC-3: the pending filter applies before the assignment list limit', async () => {
    const username = uniq('eliglimit');
    const employeeId = await makeEmployee(username, daId, { online: true });

    const matchingRequest = await makeRequest({ serviceId: daId });
    const matchingOffer = await seedOffer({
      requestId: matchingRequest, employeeId, assignedDaysAgo: 2
    });
    for (let index = 0; index < 105; index += 1) {
      const requestId = await makeRequest({ serviceId: hhId });
      await seedOffer({ requestId, employeeId, assignedDaysAgo: 1 });
    }

    const groups = await request('/employee/assignments', 200, { token: await employeeToken(username) });
    assert.deepEqual(groups.pending.map(({ id }) => id), [matchingOffer],
      'the oldest matching offer survives a full page of newer mismatched offers');
    assert.equal(groups.active.length + groups.history.length, 0);
  });

  it('AC-3: accepting a mismatched or service free offer returns 409 unchanged, another employee gets 404, and a matching offer accepts offline', async () => {
    const username = uniq('eligaccept');
    const employeeId = await makeEmployee(username, daId, { online: true });
    const token = await employeeToken(username);
    const otherUsername = uniq('eligacceptother');
    const otherId = await makeEmployee(otherUsername, daId, { online: true });
    const otherToken = await employeeToken(otherUsername);
    assert.ok(otherId);

    const hhRequest = await makeRequest({ serviceId: hhId });
    const hhOffer = await seedOffer({ requestId: hhRequest, employeeId });
    const nullRequest = await makeRequest({ serviceId: null });
    const nullOffer = await seedOffer({ requestId: nullRequest, employeeId });

    for (const [offerId, requestId] of [[hhOffer, hhRequest], [nullOffer, nullRequest]]) {
      const beforeRequest = await requestRow(requestId);
      const refused = await request(`/employee/assignments/${offerId}/accept`, 409, { token, method: 'POST' });
      assert.equal(refused.error, 'This job offer is no longer available for your service.');
      assert.deepEqual(await requestRow(requestId), beforeRequest);
      assert.equal((await assignmentRows(requestId))[0].status, 'pending');
    }

    const matchingRequest = await makeRequest({ serviceId: daId });
    const matchingOffer = await seedOffer({ requestId: matchingRequest, employeeId });
    await request(`/employee/assignments/${matchingOffer}/accept`, 404, { token: otherToken, method: 'POST' });
    await request('/employee/assignments/999999/accept', 404, { token, method: 'POST' });
    assert.equal((await assignmentRows(matchingRequest))[0].status, 'pending');

    await setOnlineDb(employeeId, false);
    const accepted = await request(`/employee/assignments/${matchingOffer}/accept`, 200, { token, method: 'POST' });
    assert.equal(accepted.status, 'accepted');
    assert.equal((await assignmentRows(matchingRequest))[0].status, 'accepted');
    assert.equal((await requestRow(matchingRequest)).status, 'accepted');
  });

  it('AC-4: demo setup seeds one Driver Assist service per demo employee and rerunning preserves saved availability', async () => {
    await runSetup();
    const demoService = async (username) => {
      const user = (await query('SELECT id FROM users WHERE username = ?', [username]))[0];
      assert.ok(user, `${username} exists after setup`);
      return { user, rows: await serviceRows(user.id) };
    };
    for (const username of ['employee', 'ravi', 'sana']) {
      const { rows } = await demoService(username);
      assert.deepEqual(rows.map(({ service_id }) => service_id), [daId],
        `${username} starts with exactly one Driver Assist service row`);
    }

    const demoToken = await login('employee', 'employee', 'employee123').then(({ token }) => token);
    const refused = await request('/employee/availability', 409, {
      token: demoToken, method: 'PUT', body: { serviceId: hhId, isOnline: true }
    });
    assert.ok(refused.error);
    const allowed = await request('/employee/availability', 200, {
      token: demoToken, method: 'PUT', body: { serviceId: daId, isOnline: true }
    });
    assert.deepEqual(allowed.services.map(({ id }) => id), [daId]);
    assert.equal(allowed.services[0].isOnline, true);

    for (const username of ['ravi', 'sana']) {
      const token = await login('employee', username, `${username}123`).then(({ token: t }) => t);
      const saved = await request('/employee/availability', 200, {
        token, method: 'PUT', body: { serviceId: daId, isOnline: true }
      });
      assert.equal(saved.services[0].isOnline, true);
    }

    await runSetup();
    for (const username of ['employee', 'ravi', 'sana']) {
      const { rows } = await demoService(username);
      assert.deepEqual(rows, [{ employee_id: rows[0].employee_id, service_id: daId, is_online: 1 }],
        `${username} keeps the saved Driver Assist service and online availability after rerunning setup`);
    }
    const afterRerun = await login('employee', 'employee', 'employee123');
    const availability = await request('/employee/availability', 200, { token: afterRerun.token });
    assert.equal(availability.services[0].isOnline, true);
  });

  it('AC-1/AC-2 Critical 5: dispatch holding the locks first makes the competing service edit return 409', async () => {
    const employeeId = await makeEmployee(uniq('eliglockdisp'), daId, { online: true });
    const requestId = await makeRequest({ serviceId: daId });

    const external = await lockConnection();
    let committed = false;
    try {
      // Hold the locks in dispatch order and land the pending offer, exactly
      // as a winning assign transaction commits it.
      await external.beginTransaction();
      await external.execute('SELECT id FROM service_requests WHERE id = ? FOR UPDATE', [requestId]);
      await external.execute('SELECT id FROM users WHERE id = ? FOR UPDATE', [employeeId]);
      await external.execute('SELECT service_id FROM employee_services WHERE employee_id = ? FOR UPDATE', [employeeId]);
      await external.execute(
        'INSERT INTO request_assignments (request_id, employee_id, assigned_by) VALUES (?, ?, ?)',
        [requestId, employeeId, adminId]
      );
      await external.execute(
        "UPDATE service_requests SET status = 'assigned', assigned_employee_id = ? WHERE id = ?",
        [employeeId, requestId]
      );

      const edit = rawRequest(`/admin/employees/${employeeId}`, {
        token: admin, method: 'PUT',
        body: { displayName: 'Losing Edit', phone: '', areaId, isActive: true, serviceIds: [hhId] }
      });
      assert.ok(await stillPending(edit), 'the service edit must wait for the dispatch locks');

      await external.commit();
      committed = true;
      const refused = await edit;
      assert.equal(refused.status, 409, JSON.stringify(refused.data));
      assert.equal(refused.data.error, 'Return the pending job offer to the queue before changing this service.');
    } finally {
      if (!committed) await external.rollback().catch(() => {});
      await external.end();
    }
    assert.deepEqual(await serviceRows(employeeId), [
      { employee_id: employeeId, service_id: daId, is_online: 1 }
    ]);
    assert.equal((await assignmentRows(requestId))[0].status, 'pending');
    await returnToQueue(requestId);
  });

  it('AC-1/AC-2 Critical 5: a service edit holding the employee lock first makes dispatch return 409, never 500', async () => {
    const employeeId = await makeEmployee(uniq('eliglockedit'), daId, { online: true });
    const requestId = await makeRequest({ serviceId: daId });
    const beforeRequest = await requestRow(requestId);

    const external = await lockConnection();
    let committed = false;
    try {
      // Hold the employee lock and rewrite the service row uncommitted, the
      // way a winning admin edit commits it. Dispatch reads a snapshot first,
      // so MariaDB may abort it with ER_CHECKREAD and the retry must land the
      // clean 409 instead of a 500.
      await external.beginTransaction();
      await external.execute('SELECT id FROM users WHERE id = ? FOR UPDATE', [employeeId]);
      await external.execute('DELETE FROM employee_services WHERE employee_id = ?', [employeeId]);
      await external.execute('INSERT INTO employee_services (employee_id, service_id) VALUES (?, ?)', [employeeId, hhId]);

      const attempt = rawRequest(`/admin/requests/${requestId}/assign`, {
        token: admin, method: 'POST', body: { employeeId }
      });
      assert.ok(await stillPending(attempt), 'dispatch must wait for the employee lock');

      await external.commit();
      committed = true;
      const refused = await attempt;
      assert.notEqual(refused.status, 500, `dispatch must not fail with ER_CHECKREAD: ${JSON.stringify(refused.data)}`);
      assert.equal(refused.status, 409, JSON.stringify(refused.data));
    } finally {
      if (!committed) await external.rollback().catch(() => {});
      await external.end();
    }
    assert.deepEqual(await requestRow(requestId), beforeRequest);
    assert.equal((await assignmentRows(requestId)).length, 0);
    assert.deepEqual((await serviceRows(employeeId)).map(({ service_id }) => service_id), [hhId]);
  });

  it('AC-1/AC-2 Critical 5: concurrent service edits and assigns never produce a 500 or a mismatched pending offer', async () => {
    const employeeId = await makeEmployee(uniq('eligrace'), daId, { online: true });
    let requestId = null;
    for (let round = 0; round < 8; round += 1) {
      if (requestId != null && (await requestRow(requestId)).status === 'assigned') {
        await returnToQueue(requestId);
      }
      await setServiceDb(employeeId, daId, true);
      requestId = await makeRequest({ serviceId: daId });

      const [edit, attempt] = await Promise.all([
        rawRequest(`/admin/employees/${employeeId}`, {
          token: admin, method: 'PUT',
          body: { displayName: 'Race Edit', phone: '', areaId, isActive: true, serviceIds: [hhId] }
        }),
        rawRequest(`/admin/requests/${requestId}/assign`, {
          token: admin, method: 'POST', body: { employeeId }
        })
      ]);
      assert.notEqual(edit.status, 500, `round ${round} edit: ${JSON.stringify(edit.data)}`);
      assert.notEqual(attempt.status, 500, `round ${round} assign: ${JSON.stringify(attempt.data)}`);
      assert.ok([200, 409].includes(edit.status), `round ${round} edit status ${edit.status}`);
      assert.ok([200, 409].includes(attempt.status), `round ${round} assign status ${attempt.status}`);

      const services = await serviceRows(employeeId);
      assert.equal(services.length, 1);
      const offers = await assignmentRows(requestId);
      const pending = offers.filter(({ status }) => status === 'pending');
      const stored = await requestRow(requestId);
      if (services[0].service_id === hhId) {
        assert.equal(pending.length, 0, `round ${round}: no pending Driver Assist offer may survive the switch`);
        assert.equal(stored.status, 'new');
        assert.equal(stored.assigned_employee_id, null);
        assert.equal(edit.status, 200);
        assert.equal(attempt.status, 409);
      } else {
        assert.equal(services[0].service_id, daId);
        assert.equal(edit.status, 409, `round ${round}: the losing edit sees the pending offer`);
        assert.equal(attempt.status, 200);
        assert.equal(pending.length, 1);
        assert.equal(stored.status, 'assigned');
        assert.equal(stored.assigned_employee_id, employeeId);
      }
    }
    if (requestId != null && (await requestRow(requestId)).status === 'assigned') {
      await returnToQueue(requestId);
    }
    await setServiceDb(employeeId, daId, true);
  });

  it('AC-3 Critical 5: a service rewrite committed while accept waits makes accept return 409, never 500', async () => {
    const username = uniq('eliglockaccept');
    const employeeId = await makeEmployee(username, daId, { online: true });
    const token = await employeeToken(username);
    const requestId = await makeRequest({ serviceId: daId });
    await assign(requestId, employeeId, 200);
    const [offer] = await assignmentRows(requestId);

    const external = await lockConnection();
    let committed = false;
    try {
      // The edit write section, committed under the waiting accept. Accept
      // rechecks the stored service after its locks, on a fresh snapshot if
      // MariaDB aborts the first pass with ER_CHECKREAD.
      await external.beginTransaction();
      await external.execute('SELECT id FROM users WHERE id = ? FOR UPDATE', [employeeId]);
      await external.execute('DELETE FROM employee_services WHERE employee_id = ?', [employeeId]);
      await external.execute('INSERT INTO employee_services (employee_id, service_id) VALUES (?, ?)', [employeeId, hhId]);

      const attempt = rawRequest(`/employee/assignments/${offer.id}/accept`, { token, method: 'POST' });
      assert.ok(await stillPending(attempt), 'accept must wait for the employee lock');

      await external.commit();
      committed = true;
      const refused = await attempt;
      assert.notEqual(refused.status, 500, `accept must not fail with ER_CHECKREAD: ${JSON.stringify(refused.data)}`);
      assert.equal(refused.status, 409, JSON.stringify(refused.data));
      assert.equal(refused.data.error, 'This job offer is no longer available for your service.');
    } finally {
      if (!committed) await external.rollback().catch(() => {});
      await external.end();
    }
    assert.equal((await assignmentRows(requestId))[0].status, 'pending');
    const stored = await requestRow(requestId);
    assert.equal(stored.status, 'assigned');
    assert.equal(stored.assigned_employee_id, employeeId);
    await returnToQueue(requestId);
  });

  it('AC-1/AC-3 Critical 5: concurrent accepts and service edits never produce a 500', async () => {
    const username = uniq('eligacceptrace');
    const employeeId = await makeEmployee(username, daId, { online: true });
    const token = await employeeToken(username);
    for (let round = 0; round < 5; round += 1) {
      await setServiceDb(employeeId, daId, true);
      const requestId = await makeRequest({ serviceId: daId });
      await assign(requestId, employeeId, 200);
      const [offer] = await assignmentRows(requestId);

      const [edit, accepted] = await Promise.all([
        rawRequest(`/admin/employees/${employeeId}`, {
          token: admin, method: 'PUT',
          body: { displayName: 'Accept Race Edit', phone: '', areaId, isActive: true, serviceIds: [hhId] }
        }),
        rawRequest(`/employee/assignments/${offer.id}/accept`, { token, method: 'POST' })
      ]);
      assert.notEqual(edit.status, 500, `round ${round} edit: ${JSON.stringify(edit.data)}`);
      assert.notEqual(accepted.status, 500, `round ${round} accept: ${JSON.stringify(accepted.data)}`);
      assert.equal(accepted.status, 200, `round ${round} accept: ${JSON.stringify(accepted.data)}`);
      assert.ok([200, 409].includes(edit.status), `round ${round} edit status ${edit.status}`);
      assert.equal((await assignmentRows(requestId))[0].status, 'accepted');
      assert.equal((await serviceRows(employeeId))[0].service_id, edit.status === 200 ? hhId : daId);
    }
    await setServiceDb(employeeId, daId, true);
  });

  it('security: employee routes need an employee account and admin routes need an admin account', async () => {
    const username = uniq('eligrole');
    await makeEmployee(username, daId, { online: true });
    const employeeTok = await employeeToken(username);

    await request('/employee/availability', 401, {});
    await request('/employee/assignments', 401, {});
    await request('/employee/availability', 403, { token: customer });
    await request('/employee/availability', 403, { token: admin });
    await request('/admin/employees', 403, {
      token: employeeTok, method: 'POST',
      body: { displayName: 'Sneaky Person', username: uniq('eligsneak'), password: 'secret123', serviceIds: [daId] }
    });
    await request('/admin/employees', 401, {
      method: 'POST',
      body: { displayName: 'Sneaky Person', username: uniq('eligsneak'), password: 'secret123', serviceIds: [daId] }
    });
    const malformed = await request('/employee/availability', 400, {
      token: employeeTok, method: 'PUT', body: { serviceId: daId }
    });
    assert.ok(malformed.error);
  });
});
