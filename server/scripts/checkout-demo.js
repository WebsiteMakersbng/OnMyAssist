import { spawnSync } from 'node:child_process';
import { access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const database = 'onmyassist_checkout_demo';
const host = process.env.DB_HOST ?? '127.0.0.1';
if (process.env.NODE_ENV === 'production' || process.env.DB_NAME !== database ||
    !['localhost', '127.0.0.1', '::1'].includes(host)) {
  throw new Error(`Use DB_NAME=${database} and a local database host for the checkout demo.`);
}

const url = 'http://127.0.0.1:4498';
Object.assign(process.env, {
  DB_HOST: host,
  CORS_ORIGIN: url,
  DRIVER_ASSIST_STRUCTURED_BOOKING: 'true',
  DRIVER_ASSIST_CHECKOUT: 'sandbox',
  RAZORPAY_TEST_KEY_ID: ''
});

await access(new URL('../../client/dist/index.html', import.meta.url));
const setup = spawnSync(process.execPath, [fileURLToPath(new URL('./setup.js', import.meta.url))], { stdio: 'inherit' });
if (setup.error) throw setup.error;
if (setup.status !== 0) throw new Error('Could not set up the checkout demo database.');

const { pool } = await import('../src/db.js');
const { driverBookingSettingsFromRow } = await import('../src/driver-booking.js');
const { serviceFromRow, quoteBooking } = await import('../src/services.js');
const { checkBooking, inTransaction } = await import('../src/requests.js');
const { createApp } = await import('../src/app.js');

// [area, pickup, destination, hours, carTypeId, transmissionId, status, method, paymentStatus, riderContact?]
// Submission numbers 1-5 are the original samples. Numbers 6-13 add assigned / accepted /
// in_progress progression, a collected offline payment, closed-unpaid and refund states,
// and completed jobs with and without an employee payout. All people and trips are synthetic.
const samples = [
  ['Banjara Hills', 'GVK One Mall', 'KBR Park', 2, 'sedan', 'automatic', 'new', 'offline', 'offline_due'],
  ['Madhapur', 'HITEC City Metro', 'Durgam Cheruvu', 3, 'hatchback', 'manual', 'completed', 'offline', 'offline_due'],
  ['Gachibowli', 'DLF Cyber City', 'Sarath City Capital Mall', 2, 'suv', 'automatic', 'new', 'online', 'online_pending'],
  ['Jubilee Hills', 'Road No. 36', 'Shilparamam', 4, 'sedan', 'automatic', 'new', 'online', 'paid'],
  ['Secunderabad', 'Secunderabad Junction', 'Hussain Sagar', 3, 'sedan', 'manual', 'cancelled', 'online', 'refunded'],
  ['Gachibowli', 'Raidurgam Junction (synthetic pickup)', 'Film Nagar', 2, 'sedan', 'automatic', 'assigned', 'offline', 'offline_due'],
  ['Banjara Hills', 'Road No. 12, Banjara Hills (synthetic pickup)', 'Necklace Road', 3, 'suv', 'manual', 'accepted', 'online', 'paid',
    { name: 'Asha Demo Rider', phone: '+91 90000 10001', city: 'Hyderabad' }],
  ['Jubilee Hills', 'Jubilee Hills Check Post (synthetic pickup)', 'Kokapet Lake', 2, 'hatchback', 'automatic', 'in_progress', 'offline', 'offline_due'],
  ['Madhapur', 'Cyber Towers, Madhapur (synthetic pickup)', 'Kondapur', 3, 'sedan', 'automatic', 'completed', 'offline', 'paid'],
  ['Secunderabad', 'Begumpet Railway Station (synthetic pickup)', 'Nampally Exhibition Grounds', 2, 'sedan', 'manual', 'completed', 'online', 'paid',
    { name: 'Kiran Demo Rider', phone: '+91 90000 10002', city: 'Hyderabad' }],
  ['Gachibowli', 'Kokapet (synthetic pickup)', 'Financial District', 2, 'hatchback', 'manual', 'cancelled', 'offline', 'closed_unpaid'],
  ['Banjara Hills', 'Film Nagar (synthetic pickup)', 'Ameerpet Metro', 2, 'sedan', 'automatic', 'cancelled', 'online', 'refund_due'],
  ['Jubilee Hills', 'HITEC City Metro (synthetic pickup)', 'Durgam Cheruvu Cable Bridge', 3, 'suv', 'automatic', 'cancelled', 'online', 'refund_pending']
];

// Saved trip contacts for the demo customer. Fixed IDs keep reseeding idempotent;
// a contact the customer deleted (removal row present) is not restored.
const demoContacts = [
  { id: '00000000-0000-4000-8000-000000000101', name: 'Asha Demo Rider', phone: '+91 90000 10001', city: 'Hyderabad' },
  { id: '00000000-0000-4000-8000-000000000102', name: 'Kiran Demo Rider', phone: '+91 90000 10002', city: 'Hyderabad' },
  { id: '00000000-0000-4000-8000-000000000103', name: 'Meera Demo Rider', phone: '+91 90000 10003', city: 'Secunderabad' }
];

// Current employee per submission number for the added progression samples.
const assignedBySubmission = { 6: 'employee', 7: 'employee', 8: 'ravi', 9: 'employee', 10: 'sana' };

await inTransaction(async (db) => {
  const [[row]] = await db.query("SELECT * FROM services WHERE slug = 'driver-assist' FOR UPDATE");
  if (!row.driver_booking_settings) {
    const { vehicleOptions, revision, ...settings } = driverBookingSettingsFromRow(row, true);
    const descriptions = ['Within Hyderabad.', 'A short trip outside Hyderabad.', 'A longer trip outside Hyderabad.'];
    for (const [index, choice] of settings.tripArea.choices.entries()) {
      Object.assign(choice, { description: descriptions[index], ratePerKmPaise: 1000 * (index + 1) });
    }
    row.driver_booking_settings = JSON.stringify(settings);
    await db.execute('UPDATE services SET driver_booking_settings = ? WHERE id = ?', [row.driver_booking_settings, row.id]);
  }
  const service = serviceFromRow(row);
  if (!service.checkout) throw new Error('Driver Assist settings in the demo database do not support structured checkout.');
  const [[booker]] = await db.query("SELECT id, display_name FROM users WHERE username = 'customer'");
  const [[admin]] = await db.query("SELECT id FROM users WHERE username = 'admin'");
  const [employeeRows] = await db.query(
    "SELECT id, username FROM users WHERE username IN ('employee', 'ravi', 'sana')"
  );
  const employeesByUsername = Object.fromEntries(employeeRows.map(({ username, id }) => [username, id]));
  const [areas] = await db.query('SELECT id, name FROM areas');

  for (const [index, sample] of samples.entries()) {
    const [area, pickupAddress, destination, quantity, carTypeId, transmissionId, status, method, paymentStatus, riderContact] = sample;
    const submissionId = `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`;
    const [[existing]] = await db.execute(
      'SELECT id FROM service_requests WHERE customer_id = ? AND submission_uuid = ?', [booker.id, submissionId]
    );
    if (existing) continue;
    const { quote } = quoteBooking(service, quantity);
    const checked = await checkBooking({
      serviceId: service.id, areaId: areas.find(({ name }) => name === area).id, quantity,
      quote, answers: { contact_phone: '9000000000' }, paymentMethod: 'offline',
      pricingVersion: service.checkout.pricingVersion, checkoutTerms: service.checkout.terms,
      driverBooking: {
        revision: service.driverBookingSettings.revision,
        choices: {
          timing: 'pickup_now', tripType: 'one_way', rider: riderContact ? 'add_contact' : 'for_me',
          tripArea: 'in_city', driverPreference: 'on_demand'
        },
        trip: { pickupAddress, destination, ...(riderContact && { riderContact }) }
      },
      vehicle: { revision: service.driverVehicleOptions.revision, reviewedRateAmount: service.rateAmount, carTypeId, transmissionId }
    }, { db, booker });
    if (checked.failure) throw new Error(JSON.stringify(checked.failure.body));

    const assignedUsername = assignedBySubmission[index + 1];
    const assignedEmployeeId = assignedUsername ? employeesByUsername[assignedUsername] : null;
    const [result] = await db.execute(
      `INSERT INTO service_requests
        (service_id, customer_id, service_name, price_amount, duration_minutes, quote, answers, area_id,
         assigned_employee_id, driver_booking_snapshot, status, payment_method, payment_status, submission_uuid, payment_deadline)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
         IF(? = 'online_pending', UTC_TIMESTAMP() + INTERVAL 30 MINUTE, NULL))`,
      [service.id, booker.id, service.name, quote.priceAmount, quote.durationMinutes, JSON.stringify(quote),
        JSON.stringify(checked.values), checked.areaId, assignedEmployeeId, JSON.stringify(checked.driverBookingSnapshot),
        status, method, paymentStatus, submissionId, paymentStatus]
    );
    if (method === 'offline' && paymentStatus === 'paid') {
      // Offline trip already collected in cash, recorded by dispatch.
      await db.execute(
        `UPDATE service_requests
         SET payment_staff_action = 'collection', payment_staff_user_id = ?,
             payment_staff_reference = ?, payment_staff_at = UTC_TIMESTAMP()
         WHERE id = ?`,
        [admin.id, `DEMO-CASH-${String(index + 1).padStart(4, '0')}`, result.insertId]
      );
      continue;
    }
    if (method !== 'online' || !['paid', 'refund_due', 'refund_pending', 'refunded'].includes(paymentStatus)) continue;

    const paymentId = `pay_demo${index}`;
    const refundId = paymentStatus === 'refund_pending' || paymentStatus === 'refunded' ? `rfnd_demo${index}` : null;
    const refundStatus = paymentStatus === 'refunded' ? 'processed' : paymentStatus === 'refund_pending' ? 'pending' : null;
    await db.execute(
      `INSERT INTO driver_payment_attempts
        (payment_id, request_id, amount_paise, currency, status, provider_created_at, capture_verified_at)
        VALUES (?, ?, ?, 'INR', ?, UTC_TIMESTAMP(), UTC_TIMESTAMP())`,
      [paymentId, result.insertId, quote.priceAmount * 100, paymentStatus === 'refunded' ? 'refunded' : 'captured']
    );
    await db.execute(
      `UPDATE service_requests
       SET provider_order_id = ?, captured_payment_id = ?, provider_refund_id = ?, provider_refund_status = ?,
           provider_refund_amount_paise = ?, payment_staff_action = ?, payment_staff_user_id = ?,
           payment_staff_reference = ?, payment_staff_at = IF(? IS NULL, NULL, UTC_TIMESTAMP())
       WHERE id = ?`,
      [`order_demo${index}`, paymentId, refundId, refundStatus,
        refundId ? quote.priceAmount * 100 : null,
        paymentStatus === 'refunded' ? 'refund' : null, paymentStatus === 'refunded' ? admin.id : null,
        paymentStatus === 'refunded' ? refundId : null, paymentStatus === 'refunded' ? refundId : null,
        result.insertId]
    );
  }

  // Dispatch availability: every demo employee can be offered Driver Assist.
  for (const employeeId of Object.values(employeesByUsername)) {
    await db.execute(
      `INSERT INTO employee_services (employee_id, service_id, is_online) VALUES (?, ?, 1)
       ON DUPLICATE KEY UPDATE is_online = IF(service_id = ?, 1, is_online)`,
      [employeeId, service.id, service.id]
    );
  }

  // Saved trip contacts for the demo customer (skip IDs already saved or removed).
  for (const contact of demoContacts) {
    const [[saved]] = await db.execute(
      'SELECT id FROM customer_trip_contacts WHERE id = ?', [contact.id]
    );
    const [[removed]] = await db.execute(
      'SELECT contact_id FROM customer_trip_contact_removals WHERE customer_id = ? AND contact_id = ?',
      [booker.id, contact.id]
    );
    if (saved || removed) continue;
    await db.execute(
      'INSERT INTO customer_trip_contacts (id, customer_id, name, phone, city) VALUES (?, ?, ?, ?, ?)',
      [contact.id, booker.id, contact.name, contact.phone, contact.city]
    );
  }

  // Assignment history and job progression. Existing pair rows are left untouched,
  // so an evaluator reply (accept/decline) is never overwritten by reseeding.
  async function seedAssignment(submissionNumber, username, assignmentStatus, note = null) {
    const submissionId = `00000000-0000-4000-8000-${String(submissionNumber).padStart(12, '0')}`;
    const [[request]] = await db.execute(
      'SELECT id FROM service_requests WHERE customer_id = ? AND submission_uuid = ?', [booker.id, submissionId]
    );
    if (!request) return;
    const employeeId = employeesByUsername[username];
    const [[existing]] = await db.execute(
      'SELECT id FROM request_assignments WHERE request_id = ? AND employee_id = ? LIMIT 1',
      [request.id, employeeId]
    );
    if (existing) return;
    await db.execute(
      `INSERT INTO request_assignments (request_id, employee_id, assigned_by, status, note, responded_at)
       VALUES (?, ?, ?, ?, ?, IF(? = 'pending', NULL, NOW()))`,
      [request.id, employeeId, admin.id, assignmentStatus, note, assignmentStatus]
    );
    return request.id;
  }

  // Sana declined booking 1; it stays new for dispatch to another employee.
  await seedAssignment(1, 'sana', 'declined', 'Synthetic demo decline: already booked that day.');
  // Booking 2 already completed offline; record who drove it so payout and history show.
  const completedId = await seedAssignment(2, 'ravi', 'accepted');
  if (completedId) {
    await db.execute(
      'UPDATE service_requests SET assigned_employee_id = ? WHERE id = ? AND assigned_employee_id IS NULL',
      [employeesByUsername.ravi, completedId]
    );
  }
  await seedAssignment(6, 'employee', 'pending');
  await seedAssignment(7, 'employee', 'accepted');
  await seedAssignment(8, 'ravi', 'accepted');
  await seedAssignment(9, 'employee', 'accepted');
  await seedAssignment(10, 'sana', 'accepted');

  // Booking 9 payout is recorded; booking 10 (and booking 2) remain to pay.
  const [[payoutJob]] = await db.execute(
    `SELECT id, assigned_employee_id FROM service_requests
     WHERE customer_id = ? AND submission_uuid = '00000000-0000-4000-8000-000000000009'`,
    [booker.id]
  );
  if (payoutJob) {
    await db.execute(
      `INSERT IGNORE INTO employee_payouts (request_id, employee_id, recorded_by, amount)
       VALUES (?, ?, ?, 500.00)`,
      [payoutJob.id, payoutJob.assigned_employee_id, admin.id]
    );
  }
});

if (process.env.CHECKOUT_DEMO_SEED_ONLY === '1') {
  // Seed an already-running demo server's database without taking its port.
  console.log('Checkout demo data seeded.');
  await pool.end();
} else {
  const app = createApp();
  app.listen(4498, '127.0.0.1', () => console.log(`Driver Assist checkout demo at ${url}`));
}
