import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import mysql from 'mysql2/promise';
import { config } from '../src/config.js';
import { pool } from '../src/db.js';
import { hashPassword } from '../src/auth.js';
import { DRIVER_ASSIST_SLUG } from '../src/driver-booking.js';
import { inTransaction } from '../src/requests.js';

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

const driverAssist = {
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
};

const contactFields = [
  { key: 'contact_phone', label: 'Contact phone', type: 'phone', required: true },
  { key: 'service_date', label: 'Date', type: 'date', required: true },
  { key: 'start_time', label: 'Start time', type: 'time', required: true }
];

const pickupAddressFields = [
  { key: 'pickup_address', label: 'Pickup / street address', type: 'text', required: true },
  { key: 'pickup_apartment', label: 'Apartment / home name and floor', type: 'text', required: false },
  { key: 'pickup_landmark', label: 'Landmark', type: 'text', required: false }
];

const defaultFormFields = [
  ...contactFields,
  { key: 'pickup_location', label: 'Pickup location', type: 'location', required: true },
  ...pickupAddressFields,
  { key: 'destination', label: 'Destination', type: 'text', required: false },
  {
    key: 'transmission',
    label: 'Your car',
    type: 'select',
    required: true,
    options: ['Manual', 'Automatic']
  }
];
const defaultDuration = 120;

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
    const [result] = await pool.execute(
      'UPDATE services SET form_fields = ?, duration_minutes = ? WHERE slug = ? AND form_fields IS NULL',
      [JSON.stringify(defaultFormFields), defaultDuration, DRIVER_ASSIST_SLUG]
    );
    if (result.affectedRows) console.log('Added starter request fields to Driver Assist');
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

  // Split the old single Pickup address textarea into street, apartment, and
  // landmark fields. Idempotent: only the exact legacy entry is replaced, and
  // only when the two new keys are not already present.
  const [[driverAssistRow]] = await pool.execute(
    'SELECT form_fields FROM services WHERE slug = ?',
    [DRIVER_ASSIST_SLUG]
  );
  let currentFormFields = driverAssistRow?.form_fields;
  if (typeof currentFormFields === 'string') {
    try {
      currentFormFields = JSON.parse(currentFormFields);
    } catch {
      currentFormFields = null;
    }
  }
  if (Array.isArray(currentFormFields)) {
    const legacyIndex = currentFormFields.findIndex((field) => field
      && field.key === 'pickup_address'
      && field.label === 'Pickup address'
      && field.type === 'textarea'
      && field.required === true);
    const hasPickupApartment = currentFormFields.some((field) => field?.key === 'pickup_apartment');
    const hasPickupLandmark = currentFormFields.some((field) => field?.key === 'pickup_landmark');
    if (legacyIndex >= 0 && !hasPickupApartment && !hasPickupLandmark) {
      currentFormFields.splice(legacyIndex, 1, ...pickupAddressFields);
      await pool.execute(
        'UPDATE services SET form_fields = ? WHERE slug = ?',
        [JSON.stringify(currentFormFields), DRIVER_ASSIST_SLUG]
      );
      console.log('Split the Pickup address textarea into street, apartment, and landmark fields');
    }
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
  for (const [column, type] of [['login_mobile', 'VARCHAR(20)'], ['login_email', 'VARCHAR(190)']]) {
    if (!users.has(column)) {
      await pool.query(`ALTER TABLE users ADD COLUMN ${column} ${type} NULL AFTER is_active`);
      console.log(`Added users.${column}`);
    }
  }
  const [indexes] = await pool.query(
    `SELECT DISTINCT INDEX_NAME AS name FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'users'`,
    [config.db.database]
  );
  const presentIndexes = new Set(indexes.map((index) => index.name));
  for (const [index, column] of [['uniq_users_login_mobile', 'login_mobile'], ['uniq_users_login_email', 'login_email']]) {
    if (!presentIndexes.has(index)) {
      await pool.query(`ALTER TABLE users ADD UNIQUE KEY ${index} (${column})`);
      console.log(`Added users.${index}`);
    }
  }

  const requests = await columnsOf('service_requests');
  if (!requests.has('payment_method')) {
    const migration = await readFile(path.join(here, '..', 'sql', 'driver-assist-payment.sql'), 'utf8');
    for (const statement of migration.split(';').map((sql) => sql.trim()).filter(Boolean)) {
      await pool.query(statement);
    }
  }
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

  const tripContacts = await columnsOf('customer_trip_contacts');
  if (!tripContacts.has('updated_at')) {
    await pool.query(
      'ALTER TABLE customer_trip_contacts ADD COLUMN updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP AFTER created_at'
    );
    console.log('Added customer_trip_contacts.updated_at');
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

  const [[driverService]] = await pool.execute('SELECT id FROM services WHERE slug = ?', [DRIVER_ASSIST_SLUG]);
  for (const employee of demoEmployees) {
    const [[area]] = await pool.query('SELECT id FROM areas WHERE name = ?', [employee.area]);
    const [[existing]] = await pool.query('SELECT id, password_hash, area_id FROM users WHERE username = ?', [employee.username]);
    if (!existing) {
      const passwordHash = await hashPassword(employee.password);
      await inTransaction(async (db) => {
        const [result] = await db.execute(
          `INSERT INTO users (username, password_hash, role, display_name, phone, area_id)
           VALUES (?, ?, 'employee', ?, ?, ?)`,
          [employee.username, passwordHash, employee.displayName, employee.phone, area?.id ?? null]
        );
        await db.execute('INSERT INTO employee_services (employee_id, service_id) VALUES (?, ?)',
          [result.insertId, driverService.id]);
      });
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
  { username: 'admin', password: 'admin123', role: 'admin', displayName: 'Demo Admin' }
];

async function seed() {
  const [[existing]] = await pool.execute('SELECT id FROM services WHERE slug = ?', [DRIVER_ASSIST_SLUG]);
  if (existing) {
    console.log('Service seed skipped, Driver Assist already present');
    return;
  }

  await pool.execute(
    `INSERT INTO services
      (slug, name, category, tagline, description, rate_amount, rate_unit, duration_minutes,
       payment_timing, image_url, includes, form_fields, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      DRIVER_ASSIST_SLUG,
      driverAssist.name,
      driverAssist.category,
      driverAssist.tagline,
      driverAssist.description,
      driverAssist.rate_amount,
      driverAssist.rate_unit,
      defaultDuration,
      driverAssist.payment_timing,
      driverAssist.image_url,
      JSON.stringify(driverAssist.includes),
      JSON.stringify(defaultFormFields),
      driverAssist.sort_order
    ]
  );
  console.log('Seeded Driver Assist');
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
  await migrate();
  await seed();
  await seedUsers();
  await migrateStaff();
} catch (error) {
  console.error(`Setup failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
