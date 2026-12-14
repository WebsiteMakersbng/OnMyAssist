// Seeds demo dashboard content for the three demo personas so the customer,
// employee, and admin dashboards look alive on a fresh local database.
// Idempotent: every insert checks for its existing row first.
// Local-only: refuses to touch a non-local or non-dev database.
import { config } from '../src/config.js';
import { pool } from '../src/db.js';

const localHosts = ['localhost', '127.0.0.1', '::1'];
if (!localHosts.includes(config.db.host) || config.db.database !== 'onmyassist') {
  throw new Error(
    `seed-dashboards only runs against the local dev database (got ${config.db.host}/${config.db.database}).`
  );
}

const [[customer]] = await pool.query("SELECT id, display_name FROM users WHERE username = 'customer'");
const [[admin]] = await pool.query("SELECT id FROM users WHERE username = 'admin'");
const [staff] = await pool.query(
  "SELECT id, username, display_name, area_id FROM users WHERE username IN ('employee', 'ravi', 'sana') ORDER BY id"
);
if (!customer || !admin || staff.length !== 3) {
  throw new Error('Run "npm run db:setup" with DEMO_SEED=true first; demo users or employees are missing.');
}
const staffByName = Object.fromEntries(staff.map((row) => [row.username, row]));

// ---------- Employee availability ----------

for (const member of staff) {
  const [[existing]] = await pool.execute(
    'SELECT id FROM employee_availability_windows WHERE employee_id = ? LIMIT 1',
    [member.id]
  );
  if (existing) continue;
  for (let weekday = 1; weekday <= 6; weekday += 1) {
    const [startTime, endTime] = weekday === 6 ? ['10:00', '14:00'] : ['09:00', '18:00'];
    await pool.execute(
      'INSERT INTO employee_availability_windows (employee_id, weekday, start_time, end_time, area_id) VALUES (?, ?, ?, ?, ?)',
      [member.id, weekday, startTime, endTime, member.area_id]
    );
  }
  console.log(`Availability windows seeded for ${member.username}`);
}

// ---------- Dispatch work for the employee dashboards ----------

// Offer one open request to each employee and move two more into active jobs.
const offers = [
  { submissionOrder: 'newest-3', username: 'employee', assignment: 'pending', requestStatus: 'new' },
  { submissionOrder: 'newest-2', username: 'ravi', assignment: 'accepted', requestStatus: 'assigned' },
  { submissionOrder: 'newest-1', username: 'sana', assignment: 'accepted', requestStatus: 'in_progress' }
];

const [newRequests] = await pool.query(
  `SELECT id FROM service_requests
    WHERE status = 'new' AND customer_id = ? AND assigned_employee_id IS NULL
    ORDER BY id DESC LIMIT 3`,
  [customer.id]
);

for (const offer of offers) {
  const index = Number(offer.submissionOrder.split('-')[1]) - 1;
  const request = newRequests[index];
  if (!request) continue;
  const member = staffByName[offer.username];
  const [[existing]] = await pool.execute(
    'SELECT id FROM request_assignments WHERE request_id = ? LIMIT 1',
    [request.id]
  );
  if (existing) continue;
  await pool.execute(
    `INSERT INTO request_assignments (request_id, employee_id, assigned_by, status, note, responded_at)
     VALUES (?, ?, ?, ?, 'Demo seed offer', IF(? = 'pending', NULL, NOW()))`,
    [request.id, member.id, admin.id, offer.assignment, offer.assignment]
  );
  await pool.execute(
    'UPDATE service_requests SET status = ?, assigned_employee_id = ? WHERE id = ?',
    [offer.requestStatus, member.id, request.id]
  );
  console.log(`Request ${request.id} offered to ${offer.username} (${offer.assignment})`);
}

// ---------- Payouts for completed trips (employee earnings, admin finance) ----------

const [completed] = await pool.query(
  `SELECT sr.id, sr.price_amount, sr.assigned_employee_id
     FROM service_requests sr
     LEFT JOIN employee_payouts ep ON ep.request_id = sr.id
    WHERE sr.status = 'completed' AND sr.assigned_employee_id IS NOT NULL AND ep.request_id IS NULL`
);
for (const job of completed) {
  const amount = (job.price_amount * 0.6).toFixed(2);
  await pool.execute(
    `INSERT INTO employee_payouts (request_id, employee_id, recorded_by, amount, payment_method, payment_reference)
     VALUES (?, ?, ?, ?, 'upi', ?)`,
    [job.id, job.assigned_employee_id, admin.id, amount, `DEMO-PAYOUT-${job.id}`]
  );
  console.log(`Payout ₹${amount} recorded for request ${job.id}`);
}

// ---------- Ratings so completed trips carry customer feedback ----------

const [unrated] = await pool.query(
  `SELECT sr.id, sr.assigned_employee_id
     FROM service_requests sr
     LEFT JOIN ratings r ON r.request_id = sr.id
    WHERE sr.status = 'completed' AND sr.assigned_employee_id IS NOT NULL AND r.id IS NULL`
);
for (const job of unrated) {
  await pool.execute(
    `INSERT INTO ratings (request_id, customer_id, employee_id, stars, tags, note)
     VALUES (?, ?, ?, 5, ?, 'Demo seed: punctual, polite, and the car came back spotless.')`,
    [job.id, customer.id, job.assigned_employee_id, JSON.stringify(['punctual', 'polite', 'careful'])]
  );
  console.log(`Rating seeded for request ${job.id}`);
}

// ---------- Customer trip contacts ----------

const contacts = [
  { id: '00000000-0000-4000-8000-000000000101', name: 'Asha Demo Rider', phone: '+91 90000 10001', city: 'Hyderabad' },
  { id: '00000000-0000-4000-8000-000000000102', name: 'Kiran Demo Rider', phone: '+91 90000 10002', city: 'Hyderabad' },
  { id: '00000000-0000-4000-8000-000000000103', name: 'Meera Demo Rider', phone: '+91 90000 10003', city: 'Secunderabad' }
];
for (const contact of contacts) {
  const [[saved]] = await pool.execute('SELECT id FROM customer_trip_contacts WHERE id = ?', [contact.id]);
  const [[removed]] = await pool.execute(
    'SELECT contact_id FROM customer_trip_contact_removals WHERE customer_id = ? AND contact_id = ?',
    [customer.id, contact.id]
  );
  if (saved || removed) continue;
  await pool.execute(
    'INSERT INTO customer_trip_contacts (id, customer_id, name, phone, city) VALUES (?, ?, ?, ?, ?)',
    [contact.id, customer.id, contact.name, contact.phone, contact.city]
  );
}
console.log('Trip contacts seeded');

// ---------- Enquiries (admin requests panel) ----------

const enquiries = [
  ['Demo seed: Priya Nair', 'priya.demo@example.com', '+91 90000 20001', 'driver-assist', 'Need a driver for a wedding on Saturday evening.', 'new'],
  ['Demo seed: Rahul Verma', 'rahul.demo@example.com', '+91 90000 20002', 'driver-assist', 'Monthly office runs; asking about a weekly rate.', 'new'],
  ['Demo seed: Lakshmi Rao', 'lakshmi.demo@example.com', '+91 90000 20003', 'home-help', 'Interested in the Home Help waiting list.', 'contacted'],
  ['Demo seed: Imran Khan', 'imran.demo@example.com', '+91 90000 20004', 'protection', 'Event security quote for a family function.', 'closed']
];
for (const [name, email, phone, slug, message, status] of enquiries) {
  const [[existing]] = await pool.execute('SELECT id FROM enquiries WHERE name = ? LIMIT 1', [name]);
  if (existing) continue;
  await pool.execute(
    'INSERT INTO enquiries (name, email, phone, service_slug, message, status, contacted_at) VALUES (?, ?, ?, ?, ?, ?, IF(? = "new", NULL, NOW()))',
    [name, email, phone, slug, message, status, status]
  );
}
console.log('Enquiries seeded');

// ---------- Hiring applications (admin hiring panel) ----------

const [[job]] = await pool.query(
  "SELECT id, revision, title, service_id, fields, (SELECT name FROM services WHERE id = service_id) AS service_name FROM hiring_jobs WHERE status = 'open' ORDER BY id LIMIT 1"
);
if (job) {
  const applicants = [
    ['Vikram Demo', '9000004444', '+91 90000 04444', 'vikram.demo@example.com', '9 years driving sedans and SUVs in Hyderabad.'],
    ['Deepa Demo', '9000005555', '+91 90000 05555', 'deepa.demo@example.com', '5 years of airport runs and night shifts.'],
    ['Anil Demo', '9000006666', '+91 90000 06666', 'anil.demo@example.com', '3 years corporate chauffeur experience.']
  ];
  for (const [name, digits, display, email, experience] of applicants) {
    const [[existing]] = await pool.execute(
      'SELECT id FROM hiring_applications WHERE mobile_digits = ? LIMIT 1',
      [digits]
    );
    if (existing) continue;
    await pool.execute(
      `INSERT INTO hiring_applications
         (job_id, submitted_revision, job_title_snapshot, original_service_id, original_service_label,
          fields_snapshot, applicant_name, mobile_digits, mobile_display, email_normalized,
          answers, state, submitted_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NOW(6), DATE_ADD(NOW(6), INTERVAL 180 DAY))`,
      [job.id, job.revision, job.title, job.service_id, job.service_name, job.fields,
        name, digits, display, email, JSON.stringify({ driving_experience: experience })]
    );
    console.log(`Hiring application seeded for ${name}`);
  }
}

// ---------- Notifications for all three personas ----------

const notifications = [
  [customer.id, 'booking_updated', 'Your driver is confirmed', 'Your Driver Assist booking is confirmed. The coordinator will share the driver details before pickup.', 'sent'],
  [customer.id, 'booking_updated', 'Trip completed', 'Thanks for riding with OnMyAssist. Rate your driver from your dashboard.', 'sent'],
  [staffByName.employee.id, 'booking_updated', 'New job offer', 'A Driver Assist job was offered to you. Accept it from your dashboard.', 'sent'],
  [staffByName.ravi.id, 'booking_updated', 'Job assigned', 'A Driver Assist job has been assigned to you.', 'sent'],
  [admin.id, 'enquiry_received', 'New enquiry', 'A new enquiry came in from the contact form.', 'sent'],
  [admin.id, 'payment_deadline_reminder', 'Payment deadline reminder', 'An online payment is close to its deadline.', 'sent']
];
for (const [userId, type, subject, body, status] of notifications) {
  const [[existing]] = await pool.execute(
    'SELECT id FROM notifications WHERE user_id = ? AND subject = ? LIMIT 1',
    [userId, subject]
  );
  if (existing) continue;
  await pool.execute(
    `INSERT INTO notifications (user_id, type, channel, subject, body, status, attempts, created_at, sent_at)
     VALUES (?, ?, 'email', ?, ?, ?, 1, UTC_TIMESTAMP(6), IF(? = 'sent', UTC_TIMESTAMP(6), NULL))`,
    [userId, type, subject, body, status, status]
  );
}
console.log('Notifications seeded');

console.log('Dashboard demo data seeded.');
await pool.end();
