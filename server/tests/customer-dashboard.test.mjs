// Durable regression coverage for Customer dashboard redesign (spec 0010).
// Covers PATCH /api/customer/trip-contacts/:id persistence, guards, and conflicts
// against disposable MySQL plus pure client chart, URL, filter, and hash helpers.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import mysql from 'mysql2/promise';
import {
  buildMonthlyBarData,
  buildStatusDonutData,
  clearSectionQueryParams,
  CURRENT_PARAM_KEYS,
  customerGreeting,
  filterAndSortContacts,
  filterCurrentBookings,
  filterHistoryBookings,
  initialsOf,
  kolkataMonthKey,
  parseContactFilters,
  parseCurrentFilters,
  parseHistoryFilters,
  reconcileCustomerHash,
  recentKolkataMonths,
  summarizeOverview
} from '../../client/src/dashboards/customer/customerUtils.js';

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
  DRIVER_ASSIST_STRUCTURED_BOOKING: 'false',
  NODE_ENV: 'test'
})) process.env[key] = value;

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.join(here, '..');
const load = (file) => import(pathToFileURL(path.join(serverRoot, 'src', file)));

const [{ createApp }, { pool, query }, { hashPassword }] = await Promise.all([
  load('app.js'), load('db.js'), load('auth.js')
]);

let app, origin, databaseCreated, adminToken, customerToken, otherToken, customerId, otherId, areaId;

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
  await query("INSERT INTO areas (name) VALUES ('Banjara Hills')");
  areaId = (await query('SELECT id FROM areas LIMIT 1'))[0].id;
  for (const { username, password, role, displayName, phone } of [
    { username: 'admin', password: 'admin123', role: 'admin', displayName: 'Test Admin' },
    { username: 'customer', password: 'customer123', role: 'customer', displayName: 'Primary Customer', phone: '+91 90000 00001' },
    { username: 'second', password: 'second123', role: 'customer', displayName: 'Second Customer', phone: '+91 90000 00002' }
  ]) {
    await query(
      'INSERT INTO users (username, password_hash, role, display_name, phone) VALUES (?, ?, ?, ?, ?)',
      [username, await hashPassword(password), role, displayName, phone ?? null]
    );
  }
  await query(
    `INSERT INTO services
      (slug, name, category, tagline, description, rate_amount, rate_unit, duration_minutes,
       payment_timing, image_url, includes, form_fields, sort_order)
     VALUES ('driver-assist', 'Driver Assist', 'Drivers', 'A checked driver for your own car.',
       'A checked driver for your own car, billed by the hour.', 349, 'hour', 120,
       'Pay at booking', '/images/service-driver.jpg', ?, ?, 1)`,
    [
      JSON.stringify(['Licence and background checked']),
      JSON.stringify([{ key: 'pickup_address', label: 'Pickup address', type: 'textarea', required: true }])
    ]
  );
}

async function apiCall(pathName, expectedStatus, { token, method = 'GET', body, account } = {}) {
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
  assert.equal(response.status, expectedStatus, `${method} ${pathName} -> ${response.status} ${text}`);
  return { data, headers: response.headers };
}

describe('Customer dashboard contact edit API (spec 0010)', () => {
  before(async () => {
    await createSchema();
    await seed();
    app = createApp().listen(0, '127.0.0.1');
    await once(app, 'listening');
    origin = `http://127.0.0.1:${app.address().port}`;
    adminToken = (await apiCall('/auth/login', 200, {
      method: 'POST', body: { role: 'admin', username: 'admin', password: 'admin123' }
    })).data.token;
    const primary = (await apiCall('/auth/login', 200, {
      method: 'POST', body: { role: 'customer', username: 'customer', password: 'customer123' }
    })).data;
    customerToken = primary.token;
    customerId = primary.user.id;
    const second = (await apiCall('/auth/login', 200, {
      method: 'POST', body: { role: 'customer', username: 'second', password: 'second123' }
    })).data;
    otherToken = second.token;
    otherId = second.user.id;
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

  it('AC-7/AC-8: persists createdAt/updatedAt on POST/GET/PATCH, handles no-op, and validates full payload', async () => {
    const id = randomUUID().toUpperCase();
    const { data: created, headers: postHeaders } = await apiCall('/customer/trip-contacts', 201, {
      token: customerToken,
      method: 'POST',
      account: customerId,
      body: { id, name: '  Asha Rao  ', phone: ' 98765 11111 ', city: '  Hyderabad  ' }
    });
    assert.equal(postHeaders.get('cache-control'), 'no-store');
    assert.equal(created.contact.id, id.toLowerCase());
    assert.equal(created.contact.name, 'Asha Rao');
    assert.equal(created.contact.phone, '98765 11111');
    assert.equal(created.contact.city, 'Hyderabad');
    assert.ok(Number.isFinite(Date.parse(created.contact.createdAt)));
    assert.ok(Number.isFinite(Date.parse(created.contact.updatedAt)));

    // Set deterministic older timestamps so we can assert no-op preserves updatedAt and real edit advances it.
    const backdated = new Date('2026-01-10T08:00:00.000Z');
    await query(
      'UPDATE customer_trip_contacts SET created_at = ?, updated_at = ? WHERE id = ?',
      [backdated, backdated, id.toLowerCase()]
    );

    const { data: noopRes, headers: patchHeaders } = await apiCall(`/customer/trip-contacts/${id}`, 200, {
      token: customerToken,
      method: 'PATCH',
      account: customerId,
      body: { name: 'Asha Rao', phone: '98765 11111', city: 'Hyderabad' }
    });
    assert.equal(patchHeaders.get('cache-control'), 'no-store');
    assert.equal(noopRes.contact.createdAt, '2026-01-10T08:00:00.000Z');
    assert.equal(noopRes.contact.updatedAt, '2026-01-10T08:00:00.000Z');

    // Validation requires valid UUID param and full { name, phone, city } body.
    const { data: badId } = await apiCall('/customer/trip-contacts/not-a-uuid', 400, {
      token: customerToken,
      method: 'PATCH',
      account: customerId,
      body: { name: 'Asha Rao', phone: '98765 11111', city: 'Hyderabad' }
    });
    assert.ok(badId.details.id);

    const { data: partialBody } = await apiCall(`/customer/trip-contacts/${id}`, 400, {
      token: customerToken,
      method: 'PATCH',
      account: customerId,
      body: { name: 'Asha Rao', phone: '98765 11111' }
    });
    assert.ok(partialBody.details.city);

    const { data: badFields } = await apiCall(`/customer/trip-contacts/${id}`, 400, {
      token: customerToken,
      method: 'PATCH',
      account: customerId,
      body: { name: 'A\nB', phone: '123', city: '' }
    });
    assert.ok(badFields.details.name);
    assert.ok(badFields.details.phone);
    assert.ok(badFields.details.city);

    // Real update modifies name/phone/city and advances updatedAt while preserving createdAt.
    const { data: edited } = await apiCall(`/customer/trip-contacts/${id}`, 200, {
      token: customerToken,
      method: 'PATCH',
      account: customerId,
      body: { name: '  Asha Reddy  ', phone: '98765 22222', city: 'Secunderabad' }
    });
    assert.equal(edited.contact.id, id.toLowerCase());
    assert.equal(edited.contact.name, 'Asha Reddy');
    assert.equal(edited.contact.phone, '98765 22222');
    assert.equal(edited.contact.city, 'Secunderabad');
    assert.equal(edited.contact.createdAt, '2026-01-10T08:00:00.000Z');
    assert.ok(Date.parse(edited.contact.updatedAt) > Date.parse(edited.contact.createdAt));

    const { data: listed, headers: getHeaders } = await apiCall('/customer/trip-contacts', 200, {
      token: customerToken,
      account: customerId
    });
    assert.equal(getHeaders.get('cache-control'), 'no-store');
    assert.deepEqual(listed.contacts.find((c) => c.id === id.toLowerCase()), edited.contact);
  });

  it('AC-7/AC-8: enforces ownership 404, X-Booking-Customer-Id guard, 409 trip_contact_removed, and immutable snapshots', async () => {
    const service = (await apiCall('/services', 200)).data.services.find((s) => s.slug === 'driver-assist');
    const id = randomUUID();
    const { data: created } = await apiCall('/customer/trip-contacts', 201, {
      token: customerToken,
      method: 'POST',
      account: customerId,
      body: { id, name: 'Vikram', phone: '98765 33333', city: 'Hyderabad' }
    });

    // Book a request using this contact's copy.
    const { data: booked } = await apiCall('/customer/requests', 201, {
      token: customerToken,
      method: 'POST',
      account: customerId,
      body: {
        serviceId: service.id,
        areaId,
        quantity: 2,
        answers: { pickup_address: 'Road No 12' },
        vehicle: {
          revision: service.driverVehicleOptions.revision,
          carTypeId: 'hatchback',
          transmissionId: 'manual',
          reviewedRateAmount: service.rateAmount
        },
        rider: {
          kind: 'contact',
          name: created.contact.name,
          phone: created.contact.phone,
          city: created.contact.city
        }
      }
    });

    // Role & account header guards on PATCH.
    await apiCall(`/customer/trip-contacts/${id}`, 401, {
      method: 'PATCH', account: customerId, body: { name: 'X', phone: '98765 33333', city: 'Hyd' }
    });
    await apiCall(`/customer/trip-contacts/${id}`, 403, {
      token: adminToken, method: 'PATCH', account: customerId, body: { name: 'X', phone: '98765 33333', city: 'Hyd' }
    });
    await apiCall(`/customer/trip-contacts/${id}`, 400, {
      token: customerToken, method: 'PATCH', body: { name: 'X', phone: '98765 33333', city: 'Hyd' }
    });
    const { data: changed } = await apiCall(`/customer/trip-contacts/${id}`, 403, {
      token: customerToken, method: 'PATCH', account: otherId, body: { name: 'X', phone: '98765 33333', city: 'Hyd' }
    });
    assert.equal(changed.code, 'booking_account_changed');

    // Another customer gets 404 for existing ID and nonexistent ID.
    await apiCall(`/customer/trip-contacts/${id}`, 404, {
      token: otherToken, method: 'PATCH', account: otherId, body: { name: 'Hijack', phone: '98765 44444', city: 'Hyd' }
    });
    await apiCall(`/customer/trip-contacts/${randomUUID()}`, 404, {
      token: customerToken, method: 'PATCH', account: customerId, body: { name: 'Missing', phone: '98765 44444', city: 'Hyd' }
    });

    // Edit contact and confirm submitted booking snapshot stays unchanged.
    await apiCall(`/customer/trip-contacts/${id}`, 200, {
      token: customerToken,
      method: 'PATCH',
      account: customerId,
      body: { name: 'Vikram Updated', phone: '98765 99999', city: 'Warangal' }
    });
    const storedRequest = (await apiCall('/customer/requests', 200, { token: customerToken })).data.requests
      .find((r) => r.id === booked.request.id);
    assert.deepEqual(storedRequest.driverBookingSnapshot.trip.riderContact, {
      name: 'Vikram', phone: '98765 33333', city: 'Hyderabad'
    });

    // Delete contact: owner PATCH returns 409 trip_contact_removed; another customer still gets 404.
    await apiCall(`/customer/trip-contacts/${id}`, 204, {
      token: customerToken, method: 'DELETE', account: customerId
    });
    const { data: removedPatch } = await apiCall(`/customer/trip-contacts/${id}`, 409, {
      token: customerToken,
      method: 'PATCH',
      account: customerId,
      body: { name: 'Vikram Again', phone: '98765 33333', city: 'Hyderabad' }
    });
    assert.equal(removedPatch.code, 'trip_contact_removed');
    await apiCall(`/customer/trip-contacts/${id}`, 404, {
      token: otherToken, method: 'PATCH', account: otherId, body: { name: 'Other', phone: '98765 33333', city: 'Hyderabad' }
    });
  });
});

describe('Customer dashboard pure helpers (spec 0010)', () => {
  it('AC-3/AC-4: aggregates 6 status donut slices and 6 month Asia/Kolkata bars including out of window bookings', () => {
    // 2026-06-30T18:45:00Z is 2026-07-01T00:15:00 in Asia/Kolkata (July, not June).
    assert.equal(kolkataMonthKey('2026-06-30T18:45:00.000Z'), '2026-07');
    assert.equal(kolkataMonthKey('2026-06-30T18:15:00.000Z'), '2026-06');

    const now = new Date('2026-02-15T10:00:00.000Z');
    const windowMonths = recentKolkataMonths(now);
    assert.deepEqual(windowMonths.map((m) => m.key), [
      '2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02'
    ]);

    const sampleRequests = [
      { id: 1, status: 'new', paymentStatus: 'online_pending', createdAt: '2026-02-01T10:00:00.000Z' },
      { id: 2, status: 'accepted', paymentStatus: 'paid', createdAt: '2026-02-02T10:00:00.000Z' },
      { id: 3, status: 'completed', paymentStatus: 'paid', createdAt: '2026-02-03T10:00:00.000Z' },
      { id: 4, status: 'cancelled', paymentStatus: 'refunded', createdAt: '2025-12-31T19:00:00.000Z' }, // 2026-01 IST
      { id: 5, status: 'in_progress', paymentStatus: 'offline_due', createdAt: '2025-10-15T10:00:00.000Z' }
    ];

    const donut = buildStatusDonutData(sampleRequests);
    assert.equal(donut.total, 5);
    assert.deepEqual(donut.slices.map((s) => [s.status, s.count, s.share, s.to]), [
      ['new', 1, 20, '/dashboard/customer/current?status=new'],
      ['assigned', 0, 0, '/dashboard/customer/current?status=assigned'],
      ['accepted', 1, 20, '/dashboard/customer/current?status=accepted'],
      ['in_progress', 1, 20, '/dashboard/customer/current?status=in_progress'],
      ['completed', 1, 20, '/dashboard/customer/history?status=completed'],
      ['cancelled', 1, 20, '/dashboard/customer/history?status=cancelled']
    ]);
    assert.equal(buildStatusDonutData([]).total, 0);

    const bars = buildMonthlyBarData(sampleRequests, now);
    assert.equal(bars.maxCount, 3);
    assert.equal(bars.hasOlderBookingsOnly, false);
    const feb = bars.months.find((m) => m.key === '2026-02');
    assert.equal(feb.active, 2);
    assert.equal(feb.completed, 1);
    assert.equal(feb.cancelled, 0);
    assert.equal(feb.to, '/dashboard/customer/history?month=2026-02');
    assert.equal(feb.currentTo, '/dashboard/customer/current?month=2026-02');

    const oct = bars.months.find((m) => m.key === '2025-10');
    assert.equal(oct.to, '/dashboard/customer/current?month=2025-10');
    assert.equal(bars.months.find((m) => m.key === '2025-09').to, '/dashboard/customer/history?month=2025-09');

    const olderOnly = buildMonthlyBarData([
      { id: 9, status: 'completed', createdAt: '2024-01-01T10:00:00.000Z' }
    ], now);
    assert.equal(olderOnly.maxCount, 1);
    assert.equal(olderOnly.inWindowTotal, 0);
    assert.equal(olderOnly.hasOlderBookingsOnly, true);

    const summary = summarizeOverview(sampleRequests, [
      { id: 'a', name: 'A', phone: '9000011111', city: 'Hyderabad' },
      { id: 'b', name: 'B', phone: '9000022222', city: ' hyderabad ' },
      { id: 'c', name: 'C', phone: '9000033333', city: 'Secunderabad' }
    ]);
    assert.equal(summary.currentCount, 3);
    assert.equal(summary.confirmedCount, 2);
    assert.equal(summary.awaitingPaymentCount, 1);
    assert.equal(summary.historyCount, 2);
    assert.equal(summary.completedCount, 1);
    assert.equal(summary.cancelledCount, 1);
    assert.equal(summary.contactsCount, 3);
    assert.equal(summary.distinctCitiesCount, 2);
  });

  it('AC-5/AC-6: parses URL params strictly, searches snapshot and legacy fields, and computes pre-status chip counts', () => {
    const firstWins = new URLSearchParams('q=%20%20%20&status=new&status=completed&month=2026-13&payment=bogus');
    const parsedCurrent = parseCurrentFilters(firstWins);
    assert.equal(parsedCurrent.q, '');
    assert.equal(parsedCurrent.status, 'new');
    assert.equal(parsedCurrent.month, '');
    assert.equal(parsedCurrent.payment, '');

    assert.equal(parseCurrentFilters('month=2026-00').month, '');
    assert.equal(parseHistoryFilters('status=new&month=2026-11').status, '');
    assert.equal(parseHistoryFilters('status=completed&month=2026-11').month, '2026-11');

    const requests = [
      {
        id: 10, reference: 'REQ-00010', serviceName: 'Driver Assist', status: 'new',
        paymentStatus: 'online_pending', createdAt: '2026-11-10T10:00:00.000Z',
        area: { name: 'Jubilee Hills' },
        driverBookingSnapshot: { trip: { pickupAddress: 'Road 36', destination: 'Airport', riderContact: { name: 'Meera', phone: '98765 00000' } } },
        answers: [], employee: null
      },
      {
        id: 11, reference: 'REQ-00011', serviceName: 'Driver Assist', status: 'accepted',
        paymentStatus: 'paid', createdAt: '2026-11-11T10:00:00.000Z',
        area: { name: 'Madhapur' },
        driverBookingSnapshot: null,
        answers: [
          { key: 'pickup_address', value: 'HITEC Metro' },
          { key: 'destination', value: 'Gachibowli Stadium' }
        ],
        employee: { displayName: 'Ravi Kumar' }
      },
      {
        id: 12, reference: 'REQ-00012', serviceName: 'Driver Assist', status: 'completed',
        paymentStatus: 'paid', createdAt: '2026-10-05T10:00:00.000Z',
        area: { name: 'Secunderabad' },
        driverBookingSnapshot: null, answers: [], employee: { displayName: 'Sana' }
      }
    ];

    const byLegacyDest = filterCurrentBookings(requests, parseCurrentFilters('q=gachibowli&status=new'));
    assert.equal(byLegacyDest.counts.all, 1);
    assert.equal(byLegacyDest.counts.accepted, 1);
    assert.equal(byLegacyDest.counts.new, 0);
    assert.equal(byLegacyDest.visible.length, 0);

    const byDriver = filterCurrentBookings(requests, parseCurrentFilters('q=ravi'));
    assert.equal(byDriver.visible.map((r) => r.id)[0], 11);

    const byRider = filterCurrentBookings(requests, parseCurrentFilters('q=meera'));
    assert.equal(byRider.visible.map((r) => r.id)[0], 10);

    const historyUnmatchedMonth = filterHistoryBookings(requests, parseHistoryFilters('month=2026-11'));
    assert.equal(historyUnmatchedMonth.visible.length, 0);
    assert.equal(historyUnmatchedMonth.activeInSelectedMonth, 2);
    assert.deepEqual(historyUnmatchedMonth.monthOptions.map((o) => o.value), ['2026-11', '2026-10']);

    const { next, changed } = clearSectionQueryParams(new URLSearchParams('status=new&q=abc&keep=1'), CURRENT_PARAM_KEYS);
    assert.equal(changed, true);
    assert.equal(next.toString(), 'keep=1');
  });

  it('AC-7: filters contacts case insensitively by city and sorts with id tie breaks', () => {
    const contacts = [
      { id: 'b-id', name: 'Anil', phone: '90000 11111', city: 'hyderabad', createdAt: '2026-01-01T10:00:00.000Z' },
      { id: 'a-id', name: 'Anil', phone: '90000 22222', city: 'Hyderabad', createdAt: '2026-01-02T10:00:00.000Z' },
      { id: 'c-id', name: 'Zoya', phone: '90000 33333', city: 'Warangal', createdAt: '2026-01-02T10:00:00.000Z' }
    ];

    const defaultView = filterAndSortContacts(contacts, parseContactFilters(''));
    assert.deepEqual(defaultView.contacts.map((c) => c.id), ['a-id', 'b-id', 'c-id']);
    assert.deepEqual(defaultView.cityOptions, [
      { value: 'hyderabad', label: 'Hyderabad' },
      { value: 'warangal', label: 'Warangal' }
    ]);

    const descView = filterAndSortContacts(contacts, parseContactFilters('sort=name_desc'));
    assert.deepEqual(descView.contacts.map((c) => c.id), ['c-id', 'a-id', 'b-id']);

    const newestView = filterAndSortContacts(contacts, parseContactFilters('sort=newest'));
    assert.deepEqual(newestView.contacts.map((c) => c.id), ['a-id', 'c-id', 'b-id']);

    const unmatchedCity = filterAndSortContacts(contacts, parseContactFilters('city=Mumbai'));
    assert.equal(unmatchedCity.contacts.length, 0);
    assert.equal(unmatchedCity.cityOptions.some((o) => o.value === 'mumbai' && o.label === 'Mumbai'), true);
  });

  it('AC-1: reconciles legacy hashes, filter clearing, and missing IDs without looping', () => {
    const requests = [
      { id: 4, status: 'new', createdAt: '2026-11-01T00:00:00Z' },
      { id: 5, status: 'completed', createdAt: '2026-10-01T00:00:00Z' }
    ];

    assert.equal(reconcileCustomerHash({ hash: '#booking-4', section: '', searchParams: '', requests: null }).action, 'none');
    assert.deepEqual(reconcileCustomerHash({ hash: '#current-bookings', section: '', searchParams: '', requests }), {
      action: 'redirect', to: '/dashboard/customer/current', clearMissing: true
    });
    assert.deepEqual(reconcileCustomerHash({ hash: '#booking-history', section: '', searchParams: '', requests }), {
      action: 'redirect', to: '/dashboard/customer/history', clearMissing: true
    });
    assert.deepEqual(reconcileCustomerHash({ hash: '#booking-5', section: 'current', searchParams: '', requests }), {
      action: 'redirect', to: '/dashboard/customer/history#booking-5', clearMissing: true
    });
    assert.equal(reconcileCustomerHash({
      hash: '#booking-4', section: 'current', searchParams: 'status=accepted', requests
    }).action, 'clear-filters');
    assert.deepEqual(reconcileCustomerHash({
      hash: '#booking-4', section: 'current', searchParams: '', requests
    }), { action: 'focus', id: 4 });
    assert.deepEqual(reconcileCustomerHash({
      hash: '#booking-999', section: 'current', searchParams: '', requests
    }), { action: 'missing', id: 999 });
  });

  it('formats IST time-of-day greetings and contact initials cleanly', () => {
    // 03:00 UTC = 08:30 IST (morning); 09:00 UTC = 14:30 IST (afternoon); 14:00 UTC = 19:30 IST (evening)
    assert.equal(customerGreeting('Priya Sharma', new Date('2026-12-09T03:00:00Z')), 'Good morning, Priya');
    assert.equal(customerGreeting('Priya Sharma', new Date('2026-12-09T09:00:00Z')), 'Good afternoon, Priya');
    assert.equal(customerGreeting('  ', new Date('2026-12-09T14:00:00Z')), 'Good evening');

    assert.equal(initialsOf('Ananya Rao'), 'AR');
    assert.equal(initialsOf('Karthik'), 'KA');
    assert.equal(initialsOf('  '), '?');
  });
});
