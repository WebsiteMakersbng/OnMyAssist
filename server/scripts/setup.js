import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import mysql from 'mysql2/promise';
import { config } from '../src/config.js';
import { pool } from '../src/db.js';
import { hashPassword } from '../src/auth.js';

const here = path.dirname(fileURLToPath(import.meta.url));

async function runSchema() {
  const sqlPath = path.join(here, '..', 'sql', 'schema.sql');
  const sql = await readFile(sqlPath, 'utf8');

  const admin = await mysql.createConnection({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    multipleStatements: true
  });

  try {
    await admin.query(
      `CREATE DATABASE IF NOT EXISTS \`${config.db.database}\`
       CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
    await admin.changeUser({ database: config.db.database });
    await admin.query(sql);
    console.log(`Schema applied to "${config.db.database}"`);
  } finally {
    await admin.end();
  }
}

const services = [
  {
    slug: 'driver-assist',
    name: 'Driver Assist',
    category: 'Drivers',
    tagline: 'A checked driver for your own car, billed by the hour.',
    description:
      'Use it for a night out, a long drive home, a hospital run, or a day when you would rather sit in the back. The driver meets you at your vehicle and works to your schedule.',
    rate_amount: 349,
    rate_unit: 'hour',
    payment_timing: 'Pay at booking',
    image_url: '/images/service-driver.jpg',
    includes: [
      'Licence and background checked before the first trip',
      'Two hour minimum, with extensions agreed on the road',
      'Fuel and parking billed at actual cost',
      'Most drivers reach you within 45 minutes'
    ],
    sort_order: 1
  },
  {
    slug: 'bodyguard',
    name: 'Personal Protection',
    category: 'Bodyguards',
    tagline: 'Protection officers for events and daily movement.',
    description:
      'Officers who have served in the armed forces or the police. Book them for a wedding, a travel day, a site visit, or a period when the family wants someone steady nearby.',
    rate_amount: 1199,
    rate_unit: 'hour',
    payment_timing: 'Pay after the assignment',
    image_url: '/images/service-bodyguard.jpg',
    includes: [
      'Service or police record verified by a coordinator',
      'Plain clothes or uniformed, at your choice',
      'Advance site visit before the assignment',
      'A named coordinator receives a report each day'
    ],
    sort_order: 2
  },
  {
    slug: 'home-help',
    name: 'Home Help',
    category: 'Household',
    tagline: 'Help with cleaning, cooking, and the daily run of a house.',
    description:
      'Helpers who work to a checklist you set. Book a deep clean before a festival, a weekly slot, or cover while you are away.',
    rate_amount: 199,
    rate_unit: 'hour',
    payment_timing: 'Pay after the visit',
    image_url: '/images/service-homehelp.jpg',
    includes: [
      'One helper, three hour minimum per visit',
      'The helper brings supplies and equipment',
      'The same helper on repeat visits where possible',
      'A supervisor calls you after the first booking'
    ],
    sort_order: 3
  }
];

const contactFields = [
  { key: 'contact_phone', label: 'Contact phone', type: 'phone', required: true },
  { key: 'service_date', label: 'Date', type: 'date', required: true },
  { key: 'start_time', label: 'Start time', type: 'time', required: true }
];

const defaultFormFields = {
  'driver-assist': [
    ...contactFields,
    { key: 'pickup_location', label: 'Pickup location', type: 'location', required: true },
    { key: 'pickup_address', label: 'Pickup address', type: 'textarea', required: true },
    { key: 'destination', label: 'Destination', type: 'text', required: false },
    {
      key: 'transmission',
      label: 'Your car',
      type: 'select',
      required: true,
      options: ['Manual', 'Automatic']
    }
  ],
  bodyguard: [
    ...contactFields,
    { key: 'site_location', label: 'Assignment location', type: 'location', required: true },
    { key: 'site_address', label: 'Address', type: 'textarea', required: true },
    { key: 'officers', label: 'Number of officers', type: 'number', required: true },
    {
      key: 'dress',
      label: 'Dress',
      type: 'select',
      required: true,
      options: ['Plain clothes', 'Uniformed']
    }
  ],
  'home-help': [
    ...contactFields,
    { key: 'home_location', label: 'Home location', type: 'location', required: true },
    { key: 'home_address', label: 'Address', type: 'textarea', required: true },
    { key: 'tasks', label: 'What needs doing', type: 'textarea', required: false }
  ]
};

const defaultDurations = { 'driver-assist': 120, bodyguard: 240, 'home-help': 180 };

// Brings an existing database up to the current schema without touching its rows.
async function migrate() {
  const columns = await pool.query(
    `SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'services'`,
    [config.db.database]
  );
  const present = new Set(columns[0].map((column) => column.name));

  if (!present.has('duration_minutes')) {
    await pool.query(
      `ALTER TABLE services
       ADD COLUMN duration_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 60 AFTER rate_unit`
    );
    console.log('Added services.duration_minutes');
  }
  if (!present.has('form_fields')) {
    await pool.query('ALTER TABLE services ADD COLUMN form_fields JSON NULL AFTER includes');
    console.log('Added services.form_fields');
  }
  if (!present.has('driver_booking_settings')) {
    await pool.query('ALTER TABLE services ADD COLUMN driver_booking_settings JSON NULL');
  }
  for (const column of ['driver_service_revision', 'driver_booking_revision']) {
    if (!present.has(column)) {
      await pool.query(`ALTER TABLE services ADD COLUMN ${column} INT UNSIGNED NOT NULL DEFAULT 1`);
    }
  }

  for (const [slug, fields] of Object.entries(defaultFormFields)) {
    const [result] = await pool.execute(
      'UPDATE services SET form_fields = ?, duration_minutes = ? WHERE slug = ? AND form_fields IS NULL',
      [JSON.stringify(fields), defaultDurations[slug], slug]
    );
    if (result.affectedRows) console.log(`Added starter request fields to "${slug}"`);
  }
}

const demoAreas = ['Banjara Hills', 'Jubilee Hills', 'Gachibowli', 'Madhapur', 'Secunderabad'];

const demoEmployees = [
  { username: 'employee', password: 'employee123', displayName: 'Demo Employee', phone: '+91 90000 11111', area: 'Banjara Hills' },
  { username: 'ravi', password: 'ravi123', displayName: 'Ravi Kumar', phone: '+91 90000 22222', area: 'Gachibowli' },
  { username: 'sana', password: 'sana123', displayName: 'Sana Begum', phone: '+91 90000 33333', area: 'Jubilee Hills' }
];

async function columnsOf(table) {
  const [rows] = await pool.query(
    `SELECT COLUMN_NAME AS name, COLUMN_TYPE AS type FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
    [config.db.database, table]
  );
  return new Map(rows.map((row) => [row.name, row.type]));
}

// Employees, areas, and assignment tracking on top of an existing database.
async function migrateStaff() {
  const users = await columnsOf('users');
  if (users.get('role')?.includes("'driver'")) {
    await pool.query(
      "ALTER TABLE users MODIFY role ENUM('customer', 'driver', 'employee', 'admin') NOT NULL"
    );
    await pool.query("UPDATE users SET role = 'employee' WHERE role = 'driver'");
    await pool.query("ALTER TABLE users MODIFY role ENUM('customer', 'employee', 'admin') NOT NULL");
    console.log('Renamed the driver role to employee');
  }
  if (!users.has('phone')) await pool.query('ALTER TABLE users ADD COLUMN phone VARCHAR(32) NULL AFTER display_name');
  if (!users.has('area_id')) await pool.query('ALTER TABLE users ADD COLUMN area_id INT UNSIGNED NULL AFTER phone');
  if (!users.has('is_active')) {
    await pool.query('ALTER TABLE users ADD COLUMN is_active TINYINT(1) NOT NULL DEFAULT 1 AFTER area_id');
    console.log('Added employee columns to users');
  }

  const requests = await columnsOf('service_requests');
  if (!requests.has('driver_booking_snapshot')) {
    await pool.query('ALTER TABLE service_requests ADD COLUMN driver_booking_snapshot JSON NULL');
  }
  if (!requests.has('quote')) {
    await pool.query('ALTER TABLE service_requests ADD COLUMN quote JSON NULL AFTER duration_minutes');
  }
  if (!requests.has('area_id')) {
    await pool.query('ALTER TABLE service_requests ADD COLUMN area_id INT UNSIGNED NULL AFTER answers');
  }
  if (!requests.has('assigned_employee_id')) {
    await pool.query('ALTER TABLE service_requests ADD COLUMN assigned_employee_id INT UNSIGNED NULL AFTER area_id');
  }
  if (!requests.has('updated_at')) {
    await pool.query(
      'ALTER TABLE service_requests ADD COLUMN updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP AFTER created_at'
    );
  }
  if (requests.get('status')?.includes("'confirmed'")) {
    await pool.query(
      "ALTER TABLE service_requests MODIFY status ENUM('new', 'confirmed', 'assigned', 'accepted', 'in_progress', 'completed', 'cancelled') NOT NULL DEFAULT 'new'"
    );
    await pool.query("UPDATE service_requests SET status = 'accepted' WHERE status = 'confirmed'");
    await pool.query(
      "ALTER TABLE service_requests MODIFY status ENUM('new', 'assigned', 'accepted', 'in_progress', 'completed', 'cancelled') NOT NULL DEFAULT 'new'"
    );
    console.log('Updated request statuses for assignment tracking');
  }

  const [[{ count: areaCount }]] = await pool.query('SELECT COUNT(*) AS count FROM areas');
  if (areaCount === 0) {
    for (const name of demoAreas) await pool.execute('INSERT INTO areas (name) VALUES (?)', [name]);
    console.log(`Seeded ${demoAreas.length} areas`);
  }

  // The old demo "driver" account becomes the demo employee.
  const [[oldDriver]] = await pool.query("SELECT id FROM users WHERE username = 'driver' AND role = 'employee'");
  const [[taken]] = await pool.query("SELECT id FROM users WHERE username = 'employee'");
  if (oldDriver && !taken) {
    await pool.execute("UPDATE users SET username = 'employee', display_name = 'Demo Employee' WHERE id = ?", [oldDriver.id]);
    console.log('Renamed demo account driver -> employee');
  }

  for (const employee of demoEmployees) {
    const [[area]] = await pool.query('SELECT id FROM areas WHERE name = ?', [employee.area]);
    const [[existing]] = await pool.query('SELECT id, password_hash, area_id FROM users WHERE username = ?', [employee.username]);
    if (!existing) {
      await pool.execute(
        `INSERT INTO users (username, password_hash, role, display_name, phone, area_id)
         VALUES (?, ?, 'employee', ?, ?, ?)`,
        [employee.username, await hashPassword(employee.password), employee.displayName, employee.phone, area?.id ?? null]
      );
      console.log(`Seeded employee ${employee.username}`);
    } else if (employee.username === 'employee' && existing.area_id == null) {
      await pool.execute('UPDATE users SET password_hash = ?, phone = ?, area_id = ? WHERE id = ?', [
        await hashPassword(employee.password),
        employee.phone,
        area?.id ?? null,
        existing.id
      ]);
      console.log('Gave the demo employee an area and the password employee123');
    }
  }
}

const demoUsers = [
  { username: 'customer', password: 'customer123', role: 'customer', displayName: 'Demo Customer' },
  { username: 'employee', password: 'employee123', role: 'employee', displayName: 'Demo Employee' },
  { username: 'admin', password: 'admin123', role: 'admin', displayName: 'Demo Admin' }
];

async function seed() {
  const [rows] = await pool.query('SELECT COUNT(*) AS count FROM services');
  if (rows[0].count > 0) {
    console.log(`Seed skipped, ${rows[0].count} services already present`);
    return;
  }

  for (const service of services) {
    await pool.execute(
      `INSERT INTO services
        (slug, name, category, tagline, description, rate_amount, rate_unit,
         payment_timing, image_url, includes, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        service.slug,
        service.name,
        service.category,
        service.tagline,
        service.description,
        service.rate_amount,
        service.rate_unit,
        service.payment_timing,
        service.image_url,
        JSON.stringify(service.includes),
        service.sort_order
      ]
    );
  }

  console.log(`Seeded ${services.length} services`);
}

async function seedUsers() {
  const [rows] = await pool.query('SELECT COUNT(*) AS count FROM users');
  if (rows[0].count > 0) {
    console.log(`User seed skipped, ${rows[0].count} users already present`);
    return;
  }

  for (const user of demoUsers) {
    const passwordHash = await hashPassword(user.password);
    await pool.execute(
      `INSERT INTO users (username, password_hash, role, display_name)
       VALUES (?, ?, ?, ?)`,
      [user.username, passwordHash, user.role, user.displayName]
    );
  }

  console.log(`Seeded ${demoUsers.length} demo users`);
}

try {
  await runSchema();
  await seed();
  await migrate();
  await seedUsers();
  await migrateStaff();
} catch (error) {
  console.error(`Setup failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
