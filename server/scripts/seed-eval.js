// Seeds realistic Hyderabad evaluation data into the local `onmyassist` database.
// Idempotent: fixed submission UUIDs, fixed contact IDs, and existence checks make
// re-runs safe. Existing demo accounts (customer/employee/ravi/sana/admin) and the
// five seeded areas are preserved; nothing here touches their passwords or roles.
import { pool } from '../src/db.js';
import { hashPassword } from '../src/auth.js';
import { inTransaction } from '../src/requests.js';
import { quoteBooking, serviceFromRow, validateAnswers } from '../src/services.js';

if (process.env.NODE_ENV === 'production') {
  throw new Error('seed-eval.js is for local evaluation data only; refusing to run in production.');
}

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

function dateIn(days) {
  return new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);
}
function at(hoursFromNow) {
  return new Date(Date.now() + hoursFromNow * HOUR_MS).toISOString().slice(0, 19).replace('T', ' ');
}
// Deterministic UUIDs in the eval namespace so re-runs can find earlier rows.
const submissionUuid = (n) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;
const CONTACT_IDS = [
  '00000000-0000-4000-8000-000000000201',
  '00000000-0000-4000-8000-000000000202',
  '00000000-0000-4000-8000-000000000203'
];

const extraAreas = ['Kondapur', 'Kukatpally', 'Begumpet'];

const extraCustomers = [
  {
    username: 'priya', password: 'priya123', displayName: 'Priya Sharma',
    phone: '+91 98490 11223', loginMobile: '9849011223', loginEmail: 'priya.sharma@example.com', area: 'Banjara Hills'
  },
  {
    username: 'arjun', password: 'arjun123', displayName: 'Arjun Reddy',
    phone: '+91 99481 44556', loginMobile: '9948144556', loginEmail: 'arjun.reddy@example.com', area: 'Madhapur'
  }
];

// [username, service slug, isOnline]
const employeeServices = [
  ['employee', 'driver-assist', 1],
  ['ravi', 'driver-assist', 1],
  ['sana', 'driver-assist', 1]
];

const tripContacts = [
  { id: CONTACT_IDS[0], name: 'Asha Verma', phone: '+91 98490 22334', city: 'Hyderabad' },
  { id: CONTACT_IDS[1], name: 'Kiran Patel', phone: '+91 99481 55667', city: 'Hyderabad' },
  { id: CONTACT_IDS[2], name: 'Meera Iyer', phone: '+91 90004 77889', city: 'Secunderabad' }
];

// Request blueprints. `assignment` is the current offer (employee username + status);
// `declinedBy` adds a prior declined offer; `collect` records a cash collection;
// `attempt`/`refund` create Razorpay-style attempt rows honouring fk_request_capture.
const requests = [
  { n: 1, service: 'driver-assist', customer: 'customer', area: 'Banjara Hills', status: 'new',
    quantity: 2, createdHoursAgo: 26, payment: { method: 'offline', status: 'offline_due' },
    declinedBy: 'sana', car: ['sedan', 'automatic'],
    answers: { contact_phone: '+91 98490 00101', service_date: dateIn(1), start_time: '19:30',
      pickup_location: { lat: 17.4126, lng: 78.4482, accuracy: 18 },
      pickup_address: 'GVK One Mall entrance, Banjara Hills Road No. 1', destination: 'KBR Park' } },
  { n: 2, service: 'driver-assist', customer: 'customer', area: 'Gachibowli', status: 'new',
    quantity: 3, createdHoursAgo: 0.2, onlinePending: true,
    payment: { method: 'online', status: 'online_pending' }, car: ['suv', 'automatic'],
    answers: { contact_phone: '+91 98490 00101', service_date: dateIn(1), start_time: '08:00',
      pickup_location: { lat: 17.4401, lng: 78.3489, accuracy: 25 },
      pickup_address: 'DLF Cyber City, Gachibowli', destination: 'Sarath City Capital Mall' } },
  { n: 3, service: 'driver-assist', customer: 'customer', area: 'Madhapur', status: 'assigned',
    quantity: 2, createdHoursAgo: 3, payment: { method: 'offline', status: 'offline_due' },
    assignment: { employee: 'employee', status: 'pending' }, car: ['hatchback', 'manual'],
    answers: { contact_phone: '+91 98490 00101', service_date: dateIn(0), start_time: '21:00',
      pickup_location: { lat: 17.4485, lng: 78.3915, accuracy: 20 },
      pickup_address: 'Cyber Towers, Madhapur', destination: 'Kondapur' } },
  { n: 4, service: 'driver-assist', customer: 'customer', area: 'Jubilee Hills', status: 'accepted',
    quantity: 4, createdHoursAgo: 5, payment: { method: 'offline', status: 'offline_due' },
    assignment: { employee: 'employee', status: 'accepted' }, car: ['sedan', 'automatic'],
    answers: { contact_phone: '+91 98490 00101', service_date: dateIn(0), start_time: '18:30',
      pickup_location: { lat: 17.4314, lng: 78.4072, accuracy: 15 },
      pickup_address: 'Road No. 36, Jubilee Hills', destination: 'Shilparamam, Madhapur' } },
  { n: 5, service: 'driver-assist', customer: 'customer', area: 'Gachibowli', status: 'in_progress',
    quantity: 2, createdHoursAgo: 1, payment: { method: 'offline', status: 'offline_due' },
    assignment: { employee: 'ravi', status: 'accepted' }, car: ['suv', 'manual'],
    answers: { contact_phone: '+91 98490 00101', service_date: dateIn(0), start_time: '17:00',
      pickup_location: { lat: 17.4339, lng: 78.3795, accuracy: 22 },
      pickup_address: 'Raidurgam Junction, Gachibowli', destination: 'Film Nagar' } },
  { n: 6, service: 'driver-assist', customer: 'customer', area: 'Madhapur', status: 'completed',
    quantity: 3, createdHoursAgo: 50, payment: { method: 'offline', status: 'paid' }, collect: true,
    assignment: { employee: 'ravi', status: 'accepted' }, car: ['sedan', 'automatic'],
    answers: { contact_phone: '+91 98490 00101', service_date: dateIn(-2), start_time: '09:00',
      pickup_location: { lat: 17.4499, lng: 78.3888, accuracy: 19 },
      pickup_address: 'Cyber Towers, Madhapur', destination: 'Kondapur, near Botanical Garden' } },
  { n: 7, service: 'driver-assist', customer: 'customer', area: 'Secunderabad', status: 'completed',
    quantity: 2, createdHoursAgo: 74, payment: { method: 'online', status: 'paid' },
    attempt: { status: 'captured' }, assignment: { employee: 'sana', status: 'accepted' }, car: ['sedan', 'manual'],
    answers: { contact_phone: '+91 98490 00101', service_date: dateIn(-3), start_time: '11:00',
      pickup_location: { lat: 17.4399, lng: 78.4983, accuracy: 21 },
      pickup_address: 'Begumpet Railway Station', destination: 'Nampally Exhibition Grounds' } },
  { n: 8, service: 'driver-assist', customer: 'customer', area: 'Banjara Hills', status: 'completed',
    quantity: 2, createdHoursAgo: 122, payment: { method: 'offline', status: 'offline_due' },
    assignment: { employee: 'employee', status: 'accepted' }, car: ['hatchback', 'automatic'],
    answers: { contact_phone: '+91 98490 00101', service_date: dateIn(-5), start_time: '20:00',
      pickup_location: { lat: 17.4126, lng: 78.4482, accuracy: 17 },
      pickup_address: 'Film Nagar, Banjara Hills', destination: 'Necklace Road' } },
  { n: 9, service: 'driver-assist', customer: 'customer', area: 'Jubilee Hills', status: 'cancelled',
    quantity: 3, createdHoursAgo: 98, payment: { method: 'online', status: 'refunded' },
    attempt: { status: 'refunded' }, refund: { id: 'rfnd_eval9', status: 'processed' },
    assignment: { employee: 'employee', status: 'cancelled' }, car: ['suv', 'automatic'],
    answers: { contact_phone: '+91 98490 00101', service_date: dateIn(-4), start_time: '16:00',
      pickup_location: { lat: 17.4314, lng: 78.4072, accuracy: 16 },
      pickup_address: 'Jubilee Hills Check Post', destination: 'Kokapet Lake' } },
  { n: 10, service: 'driver-assist', customer: 'customer', area: 'Gachibowli', status: 'cancelled',
    quantity: 2, createdHoursAgo: 30, payment: { method: 'offline', status: 'closed_unpaid' }, car: ['hatchback', 'manual'],
    answers: { contact_phone: '+91 98490 00101', service_date: dateIn(-1), start_time: '10:00',
      pickup_location: { lat: 17.4401, lng: 78.3489, accuracy: 24 },
      pickup_address: 'Kokapet, Financial District side', destination: 'Narsingi' } },
  { n: 11, service: 'driver-assist', customer: 'priya', area: 'Banjara Hills', status: 'new',
    quantity: 2, createdHoursAgo: 4, payment: { method: 'offline', status: 'offline_due' }, car: ['sedan', 'automatic'],
    answers: { contact_phone: '+91 98490 11223', service_date: dateIn(2), start_time: '07:30',
      pickup_location: { lat: 17.4126, lng: 78.4482, accuracy: 18 },
      pickup_address: 'Road No. 12, Banjara Hills', destination: 'Rajiv Gandhi International Airport' } },
  { n: 12, service: 'driver-assist', customer: 'priya', area: 'Banjara Hills', status: 'completed',
    quantity: 3, createdHoursAgo: 28, payment: { method: 'offline', status: 'paid' }, collect: true,
    assignment: { employee: 'sana', status: 'accepted' }, car: ['sedan', 'automatic'],
    answers: { contact_phone: '+91 98490 11223', service_date: dateIn(-1), start_time: '10:00',
      pickup_location: { lat: 17.4157, lng: 78.4424, accuracy: 14 },
      pickup_address: 'Flat 4B, Sri Sai Enclave, Banjara Hills Road No. 10',
      destination: 'Paradise Circle, Secunderabad' } },
  { n: 13, service: 'driver-assist', customer: 'customer', area: 'Jubilee Hills', status: 'accepted',
    quantity: 4, createdHoursAgo: 6, payment: { method: 'offline', status: 'offline_due' },
    assignment: { employee: 'sana', status: 'accepted' }, car: ['suv', 'automatic'],
    answers: { contact_phone: '+91 98490 00101', service_date: dateIn(1), start_time: '18:00',
      pickup_location: { lat: 17.4314, lng: 78.4072, accuracy: 12 },
      pickup_address: 'Jubilee Hills, Road No. 45, private residence gate',
      destination: 'Begumpet' } },
  { n: 14, service: 'driver-assist', customer: 'customer', area: 'Banjara Hills', status: 'new',
    quantity: 4, createdHoursAgo: 8, payment: { method: 'offline', status: 'offline_due' },
    declinedBy: 'sana', car: ['sedan', 'manual'],
    answers: { contact_phone: '+91 98490 00101', service_date: dateIn(3), start_time: '09:00',
      pickup_location: { lat: 17.4126, lng: 78.4482, accuracy: 12 },
      pickup_address: 'Banjara Hills Road No. 1, office building lobby',
      destination: 'Kondapur' } },
  { n: 15, service: 'driver-assist', customer: 'customer', area: 'Madhapur', status: 'completed',
    quantity: 3, createdHoursAgo: 52, payment: { method: 'online', status: 'paid' },
    attempt: { status: 'captured' },
    assignment: { employee: 'employee', status: 'accepted' }, car: ['hatchback', 'manual'],
    answers: { contact_phone: '+91 98490 00101', service_date: dateIn(-2), start_time: '09:00',
      pickup_location: { lat: 17.4485, lng: 78.3915, accuracy: 15 },
      pickup_address: 'House 8-2-293, Madhapur, near Cyber Towers',
      destination: 'Kukatpally' } },
  { n: 16, service: 'driver-assist', customer: 'priya', area: 'Secunderabad', status: 'new',
    quantity: 3, createdHoursAgo: 2, onlinePending: true,
    payment: { method: 'online', status: 'online_pending' }, car: ['suv', 'automatic'],
    answers: { contact_phone: '+91 98490 11223', service_date: dateIn(1), start_time: '09:30',
      pickup_location: { lat: 17.4399, lng: 78.4983, accuracy: 16 },
      pickup_address: 'MG Road, Secunderabad, apartment block B',
      destination: 'Banjara Hills' } },
  { n: 17, service: 'driver-assist', customer: 'customer', area: 'Gachibowli', status: 'in_progress',
    quantity: 4, createdHoursAgo: 1.5, payment: { method: 'offline', status: 'offline_due' },
    assignment: { employee: 'employee', status: 'accepted' }, car: ['sedan', 'automatic'],
    answers: { contact_phone: '+91 98490 00101', service_date: dateIn(0), start_time: '11:00',
      pickup_location: { lat: 17.4401, lng: 78.3489, accuracy: 15 },
      pickup_address: 'Lanco Hills, Gachibowli, Tower 3',
      destination: 'Madhapur' } },
  { n: 18, service: 'driver-assist', customer: 'arjun', area: 'Madhapur', status: 'completed',
    quantity: 2, createdHoursAgo: 55, payment: { method: 'offline', status: 'paid' }, collect: true,
    assignment: { employee: 'ravi', status: 'accepted' }, car: ['sedan', 'manual'],
    answers: { contact_phone: '+91 99481 44556', service_date: dateIn(-2), start_time: '08:00',
      pickup_location: { lat: 17.4485, lng: 78.3915, accuracy: 18 },
      pickup_address: 'Madhapur main road, near Cyber Towers',
      destination: 'Gachibowli' } },
  { n: 19, service: 'driver-assist', customer: 'arjun', area: 'Jubilee Hills', status: 'new',
    quantity: 3, createdHoursAgo: 7, payment: { method: 'offline', status: 'offline_due' }, car: ['suv', 'automatic'],
    answers: { contact_phone: '+91 99481 44556', service_date: dateIn(4), start_time: '07:00',
      pickup_location: { lat: 17.4314, lng: 78.4072, accuracy: 16 },
      pickup_address: 'Jubilee Hills Road No. 36',
      destination: 'Rajiv Gandhi International Airport' } },
  { n: 20, service: 'driver-assist', customer: 'priya', area: 'Banjara Hills', status: 'completed',
    quantity: 2, createdHoursAgo: 26, payment: { method: 'offline', status: 'paid' }, collect: true,
    assignment: { employee: 'employee', status: 'accepted' }, car: ['sedan', 'automatic'],
    answers: { contact_phone: '+91 98490 11223', service_date: dateIn(-1), start_time: '12:00',
      pickup_location: { lat: 17.4157, lng: 78.4424, accuracy: 14 },
      pickup_address: 'Sri Sai Enclave parking, Banjara Hills Road No. 10 (white Honda City)',
      destination: 'Necklace Road' } },
  { n: 21, service: 'driver-assist', customer: 'customer', area: 'Secunderabad', status: 'assigned',
    quantity: 2, createdHoursAgo: 3, payment: { method: 'offline', status: 'offline_due' },
    assignment: { employee: 'sana', status: 'pending' }, car: ['suv', 'manual'],
    answers: { contact_phone: '+91 98490 00101', service_date: dateIn(1), start_time: '09:00',
      pickup_location: { lat: 17.4399, lng: 78.4983, accuracy: 18 },
      pickup_address: 'Clock Tower, Secunderabad; car parked by the main gate',
      destination: 'Banjara Hills' } },
  { n: 22, service: 'driver-assist', customer: 'arjun', area: 'Madhapur', status: 'assigned',
    quantity: 2, createdHoursAgo: 4, payment: { method: 'offline', status: 'offline_due' },
    assignment: { employee: 'ravi', status: 'pending' }, car: ['hatchback', 'automatic'],
    answers: { contact_phone: '+91 99481 44556', service_date: dateIn(0), start_time: '16:00',
      pickup_location: { lat: 17.4485, lng: 78.3915, accuracy: 17 },
      pickup_address: '100 Feet Road, Madhapur',
      destination: 'Kondapur' } }
];

// validateAnswers rejects past pickups against real `now`, but these fixtures
// include completed/cancelled history (down to dateIn(-5)). Anchor validation
// one day before the earliest fixture date so history seeds as-is.
const VALIDATION_NOW = new Date(
  Math.min(...requests.map((r) => Date.parse(`${r.answers.service_date}T00:00:00Z`))) - DAY_MS
);

// [submission number, payout amount] — other completed jobs stay unpaid on purpose.
const payouts = [[6, 600], [20, 250]];

const enquiries = [
  { name: 'Divya Nair', email: 'divya.nair@example.com', phone: '+91 98490 66778', slug: 'driver-assist', status: 'new', createdHoursAgo: 5,
    message: 'Need a driver tomorrow evening from Kukatpally to the airport for a 7am flight. Sedan, automatic preferred.' },
  { name: 'Mohammed Imran', email: 'imran.m.hyd@example.com', phone: '+91 99481 99001', slug: 'driver-assist', status: 'new', createdHoursAgo: 20,
    message: 'Looking for a driver for night-shift office drops in Kukatpally from next Monday. Sedan preferred.' },
  { name: 'Sravani Kulkarni', email: 'sravani.k@example.com', phone: '+91 90004 33445', slug: 'driver-assist', status: 'contacted', createdHoursAgo: 50,
    message: 'Need a regular evening driver for a 3BHK family in Kondapur. Please share pricing.' },
  { name: 'Venkatesh Rao', email: 'v.rao@example.com', phone: '+91 98490 77889', slug: 'driver-assist', status: 'contacted', createdHoursAgo: 96,
    message: 'Want a driver for a weekend trip to Vikarabad next month in my own car. What do you need from me?' },
  { name: 'Farah Ahmed', email: 'farah.ahmed@example.com', phone: null, slug: 'driver-assist', status: 'closed', createdHoursAgo: 150,
    message: 'Booked a driver in Begumpet last week and very happy with the trip. Thank you!' },
  { name: 'Nikhil Bansal', email: 'nikhil.b@example.com', phone: '+91 99481 11223', slug: 'driver-assist', status: 'closed', createdHoursAgo: 220,
    message: 'Asked about a monthly driver for office commutes in HITEC City. Decided to hire in-house for now.' }
];

async function seedAssignment(db, requestId, employeeId, adminId, status, note, responded) {
  const [[existing]] = await db.execute(
    'SELECT id FROM request_assignments WHERE request_id = ? AND employee_id = ? LIMIT 1',
    [requestId, employeeId]
  );
  if (existing) return existing.id;
  const [result] = await db.execute(
    `INSERT INTO request_assignments (request_id, employee_id, assigned_by, status, note, responded_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [requestId, employeeId, adminId, status, note, responded ? at(-1) : null]
  );
  return result.insertId;
}

await inTransaction(async (db) => {
  const [serviceRows] = await db.query('SELECT * FROM services ORDER BY id');
  const servicesBySlug = new Map(serviceRows.map((row) => [row.slug, row]));
  const [areaRows] = await db.query('SELECT id, name FROM areas');
  const areasByName = new Map(areaRows.map((row) => [row.id, row.name]));
  const areaIdByName = new Map(areaRows.map((row) => [row.name, row.id]));

  for (const name of extraAreas) {
    if (!areaIdByName.has(name)) {
      const [result] = await db.execute('INSERT INTO areas (name) VALUES (?)', [name]);
      areaIdByName.set(name, result.insertId);
      areasByName.set(result.insertId, name);
      console.log(`Added area: ${name}`);
    }
  }

  const [[admin]] = await db.query("SELECT id FROM users WHERE username = 'admin'");
  const usersByUsername = new Map();
  const wantedUsernames = ['customer', 'employee', 'ravi', 'sana', 'admin', ...extraCustomers.map((c) => c.username)];
  const [userRows] = await db.query(
    `SELECT id, username FROM users WHERE username IN (${wantedUsernames.map(() => '?').join(', ')})`,
    wantedUsernames
  );
  for (const row of userRows) usersByUsername.set(row.username, row.id);

  for (const extra of extraCustomers) {
    if (usersByUsername.has(extra.username)) continue;
    const [result] = await db.execute(
      `INSERT INTO users (username, password_hash, role, display_name, phone, area_id, login_mobile, login_email)
       VALUES (?, ?, 'customer', ?, ?, ?, ?, ?)`,
      [extra.username, await hashPassword(extra.password), extra.displayName, extra.phone,
        areaIdByName.get(extra.area) ?? null, extra.loginMobile, extra.loginEmail]
    );
    usersByUsername.set(extra.username, result.insertId);
    console.log(`Added customer: ${extra.username} / ${extra.password}`);
  }

  for (const [username, slug, isOnline] of employeeServices) {
    const employeeId = usersByUsername.get(username);
    const serviceId = servicesBySlug.get(slug)?.id;
    if (!employeeId || !serviceId) throw new Error(`Missing seed link: ${username} + ${slug}`);
    await db.execute(
      `INSERT INTO employee_services (employee_id, service_id, is_online) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE service_id = VALUES(service_id), is_online = VALUES(is_online)`,
      [employeeId, serviceId, isOnline]
    );
  }
  console.log(`Set ${employeeServices.length} employee service rows (demo employees online for Driver Assist)`);

  const customerId = usersByUsername.get('customer');
  let contactsInserted = 0;
  for (const contact of tripContacts) {
    const [[saved]] = await db.execute('SELECT id FROM customer_trip_contacts WHERE id = ?', [contact.id]);
    const [[removed]] = await db.execute(
      'SELECT contact_id FROM customer_trip_contact_removals WHERE customer_id = ? AND contact_id = ?',
      [customerId, contact.id]
    );
    if (saved || removed) continue;
    await db.execute(
      'INSERT INTO customer_trip_contacts (id, customer_id, name, phone, city) VALUES (?, ?, ?, ?, ?)',
      [contact.id, customerId, contact.name, contact.phone, contact.city]
    );
    contactsInserted += 1;
  }
  console.log(`Trip contacts for customer: inserted ${contactsInserted} new (eval total ${tripContacts.length}, removals respected)`);

  const requestIdByNumber = new Map();
  let inserted = 0;
  for (const spec of requests) {
    const custId = usersByUsername.get(spec.customer);
    const uuid = submissionUuid(spec.n);
    const [[existing]] = await db.execute(
      'SELECT id FROM service_requests WHERE customer_id = ? AND submission_uuid = ?', [custId, uuid]
    );
    if (existing) { requestIdByNumber.set(spec.n, existing.id); continue; }

    const serviceRow = servicesBySlug.get(spec.service);
    const service = serviceFromRow(serviceRow);
    const { quote, error: quoteError } = quoteBooking(service, spec.quantity);
    if (quoteError) throw new Error(`Request ${spec.n} (${spec.service}): ${quoteError}`);
    // Driver Assist stores answers without `transmission` (kept in the vehicle snapshot).
    const fields = service.formFields;
    const { errors, values } = validateAnswers(fields, spec.answers, VALIDATION_NOW);
    if (Object.keys(errors).length) throw new Error(`Request ${spec.n} answers invalid: ${JSON.stringify(errors)}`);

    let snapshot = null;
    if (spec.car) {
      const [carTypeId, transmissionId] = spec.car;
      const carType = service.driverVehicleOptions.carTypes.find(({ id }) => id === carTypeId);
      const transmission = service.driverVehicleOptions.transmissions.find(({ id }) => id === transmissionId);
      snapshot = { vehicle: { carType: { id: carType.id, label: carType.label }, transmission: { id: transmission.id, label: transmission.label } } };
    }

    const assignedEmployeeId = spec.assignment && !['new', 'cancelled'].includes(spec.status)
      ? usersByUsername.get(spec.assignment.employee)
      : spec.status === 'cancelled' && spec.assignment
        ? usersByUsername.get(spec.assignment.employee)
        : null;

    const createdAt = at(-spec.createdHoursAgo);
    const paymentDeadline = spec.onlinePending ? at(0.5) : null;
    const [result] = await db.execute(
      `INSERT INTO service_requests
        (service_id, customer_id, service_name, price_amount, duration_minutes, quote, answers,
         driver_booking_snapshot, payment_method, payment_status, submission_uuid, payment_deadline,
         provider_receipt, area_id, assigned_employee_id, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [service.id, custId, service.name, quote.priceAmount, quote.durationMinutes, JSON.stringify(quote),
        JSON.stringify(values), snapshot ? JSON.stringify(snapshot) : null,
        spec.payment.method, spec.payment.status, uuid, paymentDeadline,
        spec.onlinePending ? `rcpt_eval${spec.n}` : null,
        areaIdByName.get(spec.area) ?? null, assignedEmployeeId, spec.status, createdAt]
    );
    const requestId = result.insertId;
    requestIdByNumber.set(spec.n, requestId);
    inserted += 1;

    if (spec.collect) {
      await db.execute(
        `UPDATE service_requests
         SET payment_staff_action = 'collection', payment_staff_user_id = ?,
             payment_staff_reference = ?, payment_staff_at = ?
         WHERE id = ?`,
        [admin.id, `EVAL-CASH-${String(spec.n).padStart(4, '0')}`, createdAt, requestId]
      );
    }
    if (spec.attempt) {
      const paymentId = `pay_eval${spec.n}`;
      await db.execute(
        `INSERT INTO driver_payment_attempts
          (payment_id, request_id, amount_paise, currency, status, provider_created_at, capture_verified_at)
         VALUES (?, ?, ?, 'INR', ?, ?, ?)`,
        [paymentId, requestId, quote.priceAmount * 100, spec.attempt.status, createdAt,
          spec.attempt.status === 'refunded' ? createdAt : createdAt]
      );
      await db.execute(
        `UPDATE service_requests
         SET provider_order_id = ?, captured_payment_id = ?, provider_refund_id = ?,
             provider_refund_status = ?, provider_refund_amount_paise = ?
         WHERE id = ?`,
        [`order_eval${spec.n}`, paymentId, spec.refund?.id ?? null, spec.refund?.status ?? null,
          spec.refund ? quote.priceAmount * 100 : null, requestId]
      );
    }
    if (spec.declinedBy) {
      await seedAssignment(db, requestId, usersByUsername.get(spec.declinedBy), admin.id,
        'declined', 'Already booked that evening; please offer to another driver.', true);
    }
    if (spec.assignment) {
      await seedAssignment(db, requestId, usersByUsername.get(spec.assignment.employee), admin.id,
        spec.assignment.status, null, spec.assignment.status !== 'pending');
    }
  }
  console.log(`Service requests: inserted ${inserted}, reused ${requests.length - inserted} existing (total ${requests.length} eval rows)`);

  let payoutInserted = 0;
  for (const [n, amount] of payouts) {
    const requestId = requestIdByNumber.get(n);
    const [[job]] = await db.execute(
      'SELECT assigned_employee_id FROM service_requests WHERE id = ?', [requestId]
    );
    const [result] = await db.execute(
      'INSERT IGNORE INTO employee_payouts (request_id, employee_id, recorded_by, amount) VALUES (?, ?, ?, ?)',
      [requestId, job.assigned_employee_id, admin.id, amount]
    );
    payoutInserted += result.affectedRows;
  }
  console.log(`Employee payouts recorded: ${payoutInserted} new (eval total ${payouts.length}; other completed jobs left unpaid)`);

  let enquiriesInserted = 0;
  for (const enquiry of enquiries) {
    const [[existing]] = await db.execute(
      'SELECT id FROM enquiries WHERE email = ? AND phone <=> ? AND message = ?',
      [enquiry.email, enquiry.phone, enquiry.message]
    );
    if (existing) continue;
    await db.execute(
      `INSERT INTO enquiries (name, email, phone, service_slug, message, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [enquiry.name, enquiry.email, enquiry.phone, enquiry.slug, enquiry.message, enquiry.status, at(-enquiry.createdHoursAgo)]
    );
    enquiriesInserted += 1;
  }
  console.log(`Enquiries: inserted ${enquiriesInserted} new (eval total ${enquiries.length})`);
});

console.log('Eval seed complete.');
await pool.end();
