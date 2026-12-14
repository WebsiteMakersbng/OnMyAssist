import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import mysql from 'mysql2/promise';
import { config } from '../src/config.js';
import { pool } from '../src/db.js';
import { hashPassword } from '../src/auth.js';
import { demoSeedEnabled, resolveAdminSeedPassword } from '../src/demo-seed.js';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../../shared/account.mjs';
import { defaultDemoHiringFields } from '../../shared/hiring.mjs';
import { DRIVER_ASSIST_SLUG } from '../src/driver-booking.js';
import { inTransaction } from '../src/requests.js';

const here = path.dirname(fileURLToPath(import.meta.url));

// Known demo passwords seed only outside production with DEMO_SEED=true.
// Demo accounts sign in straight to their dashboard (owner demo decision).
// A generated admin password (non-demo path) still forces a rotation (AUD-001).
const demoSeed = demoSeedEnabled(process.env);
if (process.env.DEMO_SEED === 'true' && process.env.NODE_ENV === 'production') {
  console.error('WARNING: DEMO_SEED=true is ignored in production; demo accounts with known passwords will not be seeded.');
}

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

  // Batch 2 sessions + self-service (AUD-003/007/031). Runs inside migrate()
  // so the seed paths below can rely on these columns existing.
  const userColumns = await columnsOf('users');
  for (const [column, definition] of [
    ['email', 'VARCHAR(190) NULL'],
    ['session_version', 'INT UNSIGNED NOT NULL DEFAULT 1'],
    ['must_change_password', 'TINYINT(1) NOT NULL DEFAULT 0'],
    ['phone_verified', 'TINYINT(1) NOT NULL DEFAULT 0'],
    ['notify_prefs', 'JSON NULL'],
    // Batch 8 (AUD-010) driver licence/verification.
    ['licence_number', 'VARCHAR(64) NULL'],
    ['verification_status', "ENUM('pending', 'verified', 'rejected') NOT NULL DEFAULT 'pending'"],
    ['verified_at', 'DATETIME(6) NULL'],
    // Batch 10 (AUD-038) admin sub-roles; NULL for non-admins.
    ['admin_role', "ENUM('super', 'dispatch', 'finance', 'readonly') NULL"]
  ]) {
    if (!userColumns.has(column)) {
      await pool.query(`ALTER TABLE users ADD COLUMN ${column} ${definition}`);
      console.log(`Added users.${column}`);
    }
  }
  // AUD-038: every existing admin becomes super (full access) until an
  // owner deliberately assigns a narrower sub-role.
  const [promoted] = await pool.query(
    "UPDATE users SET admin_role = 'super' WHERE role = 'admin' AND admin_role IS NULL"
  );
  if (promoted.affectedRows) console.log(`Set ${promoted.affectedRows} existing admin(s) to super`);
  const [userIndexes] = await pool.query(
    `SELECT DISTINCT INDEX_NAME AS name FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'users'`,
    [config.db.database]
  );
  if (!new Set(userIndexes.map((index) => index.name)).has('uniq_users_email')) {
    await pool.query('ALTER TABLE users ADD UNIQUE KEY uniq_users_email (email)');
    console.log('Added users.uniq_users_email');
  }
  for (const statement of [
    `CREATE TABLE IF NOT EXISTS sessions (
       token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
       user_id INT UNSIGNED NOT NULL,
       session_version INT UNSIGNED NOT NULL DEFAULT 1,
       created_at DATETIME(6) NOT NULL,
       expires_at DATETIME(6) NOT NULL,
       PRIMARY KEY (token_hash),
       KEY idx_sessions_user_created (user_id, created_at),
       KEY idx_sessions_expires (expires_at),
       CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS password_resets (
       id INT UNSIGNED NOT NULL AUTO_INCREMENT,
       user_id INT UNSIGNED NOT NULL,
       token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
       expires_at DATETIME(6) NOT NULL,
       used_at DATETIME(6) NULL,
       created_at DATETIME(6) NOT NULL,
       PRIMARY KEY (id),
       UNIQUE KEY uniq_password_resets_token (token_hash),
       KEY idx_password_resets_user (user_id, expires_at),
       CONSTRAINT fk_password_resets_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS phone_otps (
       id INT UNSIGNED NOT NULL AUTO_INCREMENT,
       mobile VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
       code_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
       expires_at DATETIME(6) NOT NULL,
       attempts INT UNSIGNED NOT NULL DEFAULT 0,
       consumed_at DATETIME(6) NULL,
       verified_token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
       verified_expires_at DATETIME(6) NULL,
       created_at DATETIME(6) NOT NULL,
       PRIMARY KEY (id),
       KEY idx_phone_otps_mobile_created (mobile, created_at),
       KEY idx_phone_otps_verified (verified_token_hash)
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    // Batch 3 notification outbox (AUD-004). request_id is a plain indexed
    // column (no FK) so reminder/refund dedupe checks stay cheap.
    `CREATE TABLE IF NOT EXISTS notifications (
       id INT UNSIGNED NOT NULL AUTO_INCREMENT,
       user_id INT UNSIGNED NULL,
       request_id INT UNSIGNED NULL,
       type VARCHAR(64) NOT NULL,
       channel VARCHAR(32) NOT NULL DEFAULT 'email',
       destination VARCHAR(190) NULL,
       subject VARCHAR(255) NULL,
       body TEXT NULL,
       status ENUM('queued', 'sent', 'failed', 'skipped') NOT NULL DEFAULT 'queued',
       error VARCHAR(255) NULL,
       attempts INT UNSIGNED NOT NULL DEFAULT 0,
       created_at DATETIME(6) NOT NULL,
       sent_at DATETIME(6) NULL,
       PRIMARY KEY (id),
       KEY idx_notifications_status_created (status, created_at, id),
       KEY idx_notifications_user_created (user_id, created_at),
       KEY idx_notifications_request_type (request_id, type),
       CONSTRAINT fk_notifications_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    // Batch 6 (AUD-019) audit trail. No FK on the actor: name/role are
    // snapshotted so system rows and departed staff stay readable.
    `CREATE TABLE IF NOT EXISTS admin_audit_log (
       id INT UNSIGNED NOT NULL AUTO_INCREMENT,
       actor_id INT UNSIGNED NULL,
       actor_name VARCHAR(120) NULL,
       actor_role VARCHAR(32) NULL,
       action VARCHAR(64) NOT NULL,
       entity_type VARCHAR(64) NOT NULL,
       entity_id INT UNSIGNED NULL,
       detail JSON NULL,
       created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
       PRIMARY KEY (id),
       KEY idx_audit_created (created_at, id),
       KEY idx_audit_actor (actor_id, created_at),
       KEY idx_audit_entity (entity_type, entity_id),
       KEY idx_audit_action (action, created_at)
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    // Batch 6 (AUD-042) issue flags. service_requests is created by
    // schema.sql before migrate() runs, so the FK targets exist here.
    `CREATE TABLE IF NOT EXISTS request_issues (
       id INT UNSIGNED NOT NULL AUTO_INCREMENT,
       request_id INT UNSIGNED NOT NULL,
       reporter_id INT UNSIGNED NULL,
       reporter_role ENUM('customer', 'employee', 'admin') NOT NULL,
       category ENUM('complaint', 'no_show', 'late', 'unsafe', 'payment', 'other') NOT NULL,
       detail TEXT NOT NULL,
       status ENUM('open', 'resolved') NOT NULL DEFAULT 'open',
       resolution_note VARCHAR(2000) NULL,
       resolved_by INT UNSIGNED NULL,
       created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
       resolved_at TIMESTAMP NULL,
       PRIMARY KEY (id),
       KEY idx_issues_status_created (status, created_at, id),
       KEY idx_issues_request (request_id),
       CONSTRAINT fk_issues_request FOREIGN KEY (request_id) REFERENCES service_requests (id) ON DELETE CASCADE,
       CONSTRAINT fk_issues_reporter FOREIGN KEY (reporter_id) REFERENCES users (id) ON DELETE CASCADE,
       CONSTRAINT fk_issues_resolved_by FOREIGN KEY (resolved_by) REFERENCES users (id) ON DELETE SET NULL
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    // Batch 7 (AUD-040) internal booking notes. Author name is snapshotted;
    // no FK on the author, like the audit trail.
    `CREATE TABLE IF NOT EXISTS request_notes (
       id INT UNSIGNED NOT NULL AUTO_INCREMENT,
       request_id INT UNSIGNED NOT NULL,
       author_id INT UNSIGNED NULL,
       author_name VARCHAR(120) NULL,
       body TEXT NOT NULL,
       created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
       PRIMARY KEY (id),
       KEY idx_request_notes_request (request_id, created_at, id),
       CONSTRAINT fk_request_notes_request FOREIGN KEY (request_id) REFERENCES service_requests (id) ON DELETE CASCADE
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
  ]) {
    await pool.query(statement);
  }
  console.log('Ensured sessions, password_resets, phone_otps, and notifications tables');

  // Batch 6 (AUD-014/039): enquiry contacted_at and offer expiry. Existing
  // tables keep their rows; older code paths probe for these columns and
  // degrade to null until this migration runs.
  const assignmentColumns = await columnsOf('request_assignments');
  if (!assignmentColumns.has('expires_at')) {
    await pool.query(
      'ALTER TABLE request_assignments ADD COLUMN expires_at DATETIME(6) NULL AFTER assigned_at, ADD KEY idx_assignments_expires (status, expires_at)'
    );
    console.log('Added request_assignments.expires_at');
  }
  const enquiryColumns = await columnsOf('enquiries');
  if (!enquiryColumns.has('contacted_at')) {
    await pool.query('ALTER TABLE enquiries ADD COLUMN contacted_at TIMESTAMP NULL AFTER status');
    console.log('Added enquiries.contacted_at');
  }
  if (!enquiryColumns.has('service_slug')) {
    await pool.query('ALTER TABLE enquiries ADD COLUMN service_slug VARCHAR(64) NULL AFTER phone');
    console.log('Added enquiries.service_slug');
  }
  // Batch 10 (AUD-035): retention anonymisation nulls email/message on
  // old closed enquiries, so both columns must accept NULL.
  await pool.query('ALTER TABLE enquiries MODIFY COLUMN email VARCHAR(190) NULL, MODIFY COLUMN message TEXT NULL');
  console.log('Ensured admin_audit_log, request_issues, and request_notes tables');

  // Batch 8 (AUD-011/013/052/075): availability windows, assignment
  // timestamps, trip OTP, and push subscriptions. Older code probes for
  // these and degrades gracefully until this migration runs.
  for (const statement of [
    `CREATE TABLE IF NOT EXISTS employee_availability_windows (
       id INT UNSIGNED NOT NULL AUTO_INCREMENT,
       employee_id INT UNSIGNED NOT NULL,
       weekday TINYINT UNSIGNED NOT NULL,
       start_time TIME NOT NULL,
       end_time TIME NOT NULL,
       area_id INT UNSIGNED NULL,
       created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
       updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
       PRIMARY KEY (id),
       KEY idx_avail_windows_employee (employee_id, weekday),
       CONSTRAINT fk_avail_windows_employee FOREIGN KEY (employee_id) REFERENCES users (id) ON DELETE CASCADE,
       CONSTRAINT fk_avail_windows_area FOREIGN KEY (area_id) REFERENCES areas (id) ON DELETE SET NULL
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS push_subscriptions (
       id INT UNSIGNED NOT NULL AUTO_INCREMENT,
       employee_id INT UNSIGNED NOT NULL,
       endpoint VARCHAR(512) NOT NULL,
       p256dh VARCHAR(255) NOT NULL,
       auth VARCHAR(255) NOT NULL,
       user_agent VARCHAR(255) NULL,
       created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
       updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
       PRIMARY KEY (id),
       UNIQUE KEY uniq_push_endpoint (endpoint),
       KEY idx_push_employee (employee_id),
       CONSTRAINT fk_push_employee FOREIGN KEY (employee_id) REFERENCES users (id) ON DELETE CASCADE
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
  ]) {
    await pool.query(statement);
  }
  for (const [table, column, definition] of [
    ['request_assignments', 'arrived_at', 'DATETIME(6) NULL'],
    ['request_assignments', 'started_at', 'DATETIME(6) NULL'],
    ['request_assignments', 'completed_at', 'DATETIME(6) NULL'],
    ['request_assignments', 'is_favorite_priority', 'TINYINT(1) NOT NULL DEFAULT 0'],
    ['service_requests', 'trip_otp_hash', 'CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL'],
    ['service_requests', 'trip_otp_code', 'VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NULL'],
    ['service_requests', 'trip_otp_expires_at', 'DATETIME(6) NULL']
  ]) {
    const existing = await columnsOf(table);
    if (!existing.has(column)) {
      await pool.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      console.log(`Added ${table}.${column}`);
    }
  }
  console.log('Ensured employee_availability_windows and push_subscriptions');

  // Batch 9 (AUD-044/045): trip ratings and favourite drivers. Older code
  // probes for these tables and degrades gracefully until this runs.
  for (const statement of [
    `CREATE TABLE IF NOT EXISTS ratings (
       id INT UNSIGNED NOT NULL AUTO_INCREMENT,
       request_id INT UNSIGNED NOT NULL,
       customer_id INT UNSIGNED NOT NULL,
       employee_id INT UNSIGNED NOT NULL,
       stars TINYINT UNSIGNED NOT NULL,
       tags JSON NULL,
       note VARCHAR(500) NULL,
       created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
       updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
       PRIMARY KEY (id),
       UNIQUE KEY uniq_ratings_request (request_id),
       KEY idx_ratings_employee (employee_id, created_at),
       CONSTRAINT fk_ratings_request FOREIGN KEY (request_id) REFERENCES service_requests (id) ON DELETE CASCADE,
       CONSTRAINT fk_ratings_customer FOREIGN KEY (customer_id) REFERENCES users (id) ON DELETE CASCADE,
       CONSTRAINT fk_ratings_employee FOREIGN KEY (employee_id) REFERENCES users (id) ON DELETE CASCADE
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS customer_favourites (
       customer_id INT UNSIGNED NOT NULL,
       employee_id INT UNSIGNED NOT NULL,
       created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
       PRIMARY KEY (customer_id, employee_id),
       KEY idx_favourites_employee (employee_id),
       CONSTRAINT fk_favourites_customer FOREIGN KEY (customer_id) REFERENCES users (id) ON DELETE CASCADE,
       CONSTRAINT fk_favourites_employee FOREIGN KEY (employee_id) REFERENCES users (id) ON DELETE CASCADE
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
  ]) {
    await pool.query(statement);
  }
  await pool.query('SELECT 1');
  console.log('Ensured ratings and customer_favourites tables');

  // Employee job applications (spec 0014): ensure hiring tables exist on
  // existing databases (also created by schema.sql on fresh setup).
  for (const statement of [
    `CREATE TABLE IF NOT EXISTS hiring_jobs (
       id INT UNSIGNED NOT NULL AUTO_INCREMENT,
       title VARCHAR(160) NOT NULL,
       description TEXT NOT NULL,
       status ENUM('open', 'closed') NOT NULL DEFAULT 'closed',
       service_id INT UNSIGNED NOT NULL,
       revision INT UNSIGNED NOT NULL DEFAULT 1,
       fields JSON NOT NULL,
       demo_key VARCHAR(64) NULL,
       created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
       updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
       PRIMARY KEY (id),
       UNIQUE KEY uq_hiring_jobs_demo_key (demo_key),
       KEY idx_hiring_jobs_status (status, id),
       CONSTRAINT fk_hiring_jobs_service FOREIGN KEY (service_id) REFERENCES services (id) ON DELETE RESTRICT
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS hiring_applications (
       id INT UNSIGNED NOT NULL AUTO_INCREMENT,
       job_id INT UNSIGNED NOT NULL,
       submitted_revision INT UNSIGNED NOT NULL,
       job_title_snapshot VARCHAR(160) NOT NULL,
       original_service_id INT UNSIGNED NULL,
       original_service_label VARCHAR(120) NOT NULL,
       fields_snapshot JSON NOT NULL,
       applicant_name VARCHAR(120) NULL,
       mobile_digits VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NULL,
       mobile_display VARCHAR(32) NULL,
       email_normalized VARCHAR(190) NULL,
       pending_mobile_key VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin GENERATED ALWAYS AS (IF(state = 'pending', mobile_digits, NULL)) STORED,
       pending_email_key VARCHAR(190) GENERATED ALWAYS AS (IF(state = 'pending', email_normalized, NULL)) STORED,
       answers JSON NULL,
       state ENUM('pending', 'approved', 'rejected', 'expired') NOT NULL DEFAULT 'pending',
       submitted_at DATETIME(6) NOT NULL,
       expires_at DATETIME(6) NOT NULL,
       closed_at DATETIME(6) NULL,
       reviewer_id INT UNSIGNED NULL,
       approved_service_id INT UNSIGNED NULL,
       employee_id INT UNSIGNED NULL,
       approval_notification_id INT UNSIGNED NULL,
       documents_purged_at DATETIME(6) NULL,
       personal_data_purged_at DATETIME(6) NULL,
       PRIMARY KEY (id),
       UNIQUE KEY uq_hiring_app_pending_mobile (job_id, pending_mobile_key),
       UNIQUE KEY uq_hiring_app_pending_email (job_id, pending_email_key),
       UNIQUE KEY uq_hiring_app_employee (employee_id),
       KEY idx_hiring_app_state_expires (state, expires_at),
       KEY idx_hiring_app_closed_docs (state, documents_purged_at, closed_at),
       KEY idx_hiring_app_closed_personal (state, personal_data_purged_at, closed_at),
       KEY idx_hiring_app_job_state (job_id, state, submitted_at),
       CONSTRAINT fk_hiring_app_job FOREIGN KEY (job_id) REFERENCES hiring_jobs (id) ON DELETE CASCADE,
       CONSTRAINT fk_hiring_app_orig_service FOREIGN KEY (original_service_id) REFERENCES services (id) ON DELETE SET NULL,
       CONSTRAINT fk_hiring_app_reviewer FOREIGN KEY (reviewer_id) REFERENCES users (id) ON DELETE SET NULL,
       CONSTRAINT fk_hiring_app_appr_service FOREIGN KEY (approved_service_id) REFERENCES services (id) ON DELETE SET NULL,
       CONSTRAINT fk_hiring_app_employee FOREIGN KEY (employee_id) REFERENCES users (id) ON DELETE SET NULL
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS hiring_application_documents (
       id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
       application_id INT UNSIGNED NOT NULL,
       field_id VARCHAR(64) NOT NULL,
       field_label VARCHAR(120) NOT NULL,
       safe_filename VARCHAR(255) NOT NULL,
       media_type VARCHAR(64) NOT NULL,
       byte_count INT UNSIGNED NOT NULL,
       sha256_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
       contents MEDIUMBLOB NOT NULL,
       created_at DATETIME(6) NOT NULL,
       PRIMARY KEY (id),
       UNIQUE KEY uq_hiring_doc_app_field (application_id, field_id),
       CONSTRAINT fk_hiring_doc_app FOREIGN KEY (application_id) REFERENCES hiring_applications (id) ON DELETE CASCADE
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS hiring_contact_verifications (
       id INT UNSIGNED NOT NULL AUTO_INCREMENT,
       job_id INT UNSIGNED NOT NULL,
       attempt_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
       channel ENUM('mobile', 'email') NOT NULL,
       destination VARCHAR(190) NOT NULL,
       code_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
       expires_at DATETIME(6) NOT NULL,
       attempts INT UNSIGNED NOT NULL DEFAULT 0,
       verified_at DATETIME(6) NULL,
       consumed_at DATETIME(6) NULL,
       send_count INT UNSIGNED NOT NULL DEFAULT 1,
       last_sent_at DATETIME(6) NOT NULL,
       created_at DATETIME(6) NOT NULL,
       PRIMARY KEY (id),
       UNIQUE KEY uq_hiring_verif_scope (job_id, attempt_key, channel),
       KEY idx_hiring_verif_expires (expires_at),
       CONSTRAINT fk_hiring_verif_job FOREIGN KEY (job_id) REFERENCES hiring_jobs (id) ON DELETE CASCADE
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS hiring_submission_attempts (
       id INT UNSIGNED NOT NULL AUTO_INCREMENT,
       job_id INT UNSIGNED NOT NULL,
       attempt_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
       payload_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
       application_id INT UNSIGNED NOT NULL,
       response_status SMALLINT UNSIGNED NOT NULL DEFAULT 201,
       response_body JSON NOT NULL,
       created_at DATETIME(6) NOT NULL,
       PRIMARY KEY (id),
       UNIQUE KEY uq_hiring_attempt (job_id, attempt_key),
       KEY idx_hiring_attempt_app (application_id),
       CONSTRAINT fk_hiring_attempt_job FOREIGN KEY (job_id) REFERENCES hiring_jobs (id) ON DELETE CASCADE,
       CONSTRAINT fk_hiring_attempt_app FOREIGN KEY (application_id) REFERENCES hiring_applications (id) ON DELETE CASCADE
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
  ]) {
    await pool.query(statement);
  }
  console.log('Ensured hiring job application tables');
}

const demoAreas = ['Banjara Hills', 'Jubilee Hills', 'Gachibowli', 'Madhapur', 'Secunderabad'];

const demoEmployees = [
  { username: 'employee', password: 'employee123', displayName: 'Demo Employee', phone: '+91 90000 11111', loginMobile: '9000011111', area: 'Banjara Hills' },
  { username: 'ravi', password: 'ravi123', displayName: 'Ravi Kumar', phone: '+91 90000 22222', loginMobile: '9000022222', area: 'Gachibowli' },
  { username: 'sana', password: 'sana123', displayName: 'Sana Begum', phone: '+91 90000 33333', loginMobile: '9000033333', area: 'Jubilee Hills' },
  { username: 'vikram', password: 'vikram123', displayName: 'Vikram Reddy', phone: '+91 90000 44444', loginMobile: '9000044444', area: 'Madhapur' },
  { username: 'kavya', password: 'kavya123', displayName: 'Kavya Nair', phone: '+91 90000 55555', loginMobile: '9000055555', area: 'Secunderabad' }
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
  // Driver preference (spec 0016): favorite dispatch phase, shared
  // deadline, and Open jobs release time. Null state keeps ordinary and
  // older bookings on their existing path; no backfill.
  for (const [column, definition] of [
    ['favorite_dispatch_state', "ENUM('waiting', 'priority', 'open', 'finished') NULL"],
    ['favorite_dispatch_expires_at', 'DATETIME(6) NULL'],
    ['favorite_dispatch_opened_at', 'DATETIME(6) NULL']
  ]) {
    if (!requests.has(column)) {
      await pool.query(`ALTER TABLE service_requests ADD COLUMN ${column} ${definition}`);
      console.log(`Added service_requests.${column}`);
    }
  }
  const [[{ dispatchIndex }]] = await pool.query(
    `SELECT COUNT(*) AS dispatchIndex FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'service_requests' AND INDEX_NAME = 'idx_requests_favorite_dispatch'`,
    [config.db.database]
  );
  if (!Number(dispatchIndex)) {
    await pool.query(
      'ALTER TABLE service_requests ADD KEY idx_requests_favorite_dispatch (favorite_dispatch_state, favorite_dispatch_expires_at, id)'
    );
    console.log('Added idx_requests_favorite_dispatch');
  }
  // Typed pickup coverage review (spec 0017): the trimmed unmatched
  // area text plus its staff decision. Null state keeps ordinary and
  // older bookings on their existing routing; no backfill.
  for (const [column, definition] of [
    ['pickup_area_text', 'VARCHAR(120) NULL'],
    ['pickup_coverage_state', "ENUM('pending', 'approved', 'declined') NULL"]
  ]) {
    if (!requests.has(column)) {
      await pool.query(`ALTER TABLE service_requests ADD COLUMN ${column} ${definition}`);
      console.log(`Added service_requests.${column}`);
    }
  }
  const [[{ coverageIndex }]] = await pool.query(
    `SELECT COUNT(*) AS coverageIndex FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'service_requests' AND INDEX_NAME = 'idx_requests_pickup_coverage'`,
    [config.db.database]
  );
  if (!Number(coverageIndex)) {
    await pool.query(
      'ALTER TABLE service_requests ADD KEY idx_requests_pickup_coverage (pickup_coverage_state, status, id)'
    );
    console.log('Added idx_requests_pickup_coverage');
  }
  // PIN-code coverage (spec 0019): the verified code saved on PIN
  // mode bookings, the per-area code mapping, and the admin edit
  // revision. Existing rows keep null codes and zero revisions.
  if (!requests.has('pickup_postal_code')) {
    await pool.query(
      'ALTER TABLE service_requests ADD COLUMN pickup_postal_code CHAR(6) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER pickup_coverage_state'
    );
    console.log('Added service_requests.pickup_postal_code');
  }
  const areaColumns = await columnsOf('areas');
  if (!areaColumns.has('postal_coverage_revision')) {
    await pool.query('ALTER TABLE areas ADD COLUMN postal_coverage_revision INT UNSIGNED NOT NULL DEFAULT 0 AFTER name');
    console.log('Added areas.postal_coverage_revision');
  }
  await pool.query(
    `CREATE TABLE IF NOT EXISTS area_postal_codes (
       postal_code CHAR(6) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
       area_id INT UNSIGNED NOT NULL,
       PRIMARY KEY (postal_code),
       KEY idx_area_postal_codes_area (area_id),
       CONSTRAINT fk_area_postal_codes_area FOREIGN KEY (area_id) REFERENCES areas (id) ON DELETE CASCADE
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
  );

  const tripContacts = await columnsOf('customer_trip_contacts');
  if (!tripContacts.has('updated_at')) {
    await pool.query(
      'ALTER TABLE customer_trip_contacts ADD COLUMN updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP AFTER created_at'
    );
    console.log('Added customer_trip_contacts.updated_at');
  }
  const payouts = await columnsOf('employee_payouts');
  if (!payouts.has('override_reason')) {
    await pool.query('ALTER TABLE employee_payouts ADD COLUMN override_reason VARCHAR(255) NULL AFTER amount');
    console.log('Added employee_payouts.override_reason');
  }
  for (const [column, definition] of [
    ['payment_method', 'VARCHAR(32) NULL'],
    ['payment_reference', 'VARCHAR(120) NULL'],
    ['voided_at', 'DATETIME(6) NULL'],
    ['void_reason', 'VARCHAR(255) NULL']
  ]) {
    if (!payouts.has(column)) {
      await pool.query(`ALTER TABLE employee_payouts ADD COLUMN ${column} ${definition}`);
      console.log(`Added employee_payouts.${column}`);
    }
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

  if (!demoSeed) {
    console.log('Demo employee seeding skipped (set DEMO_SEED=true outside production to enable)');
    return;
  }

  const [[driverService]] = await pool.execute('SELECT id FROM services WHERE slug = ?', [DRIVER_ASSIST_SLUG]);
  for (const employee of demoEmployees) {
    const [[area]] = await pool.query('SELECT id FROM areas WHERE name = ?', [employee.area]);
    const [[existing]] = await pool.query('SELECT id, password_hash, area_id, login_email, login_mobile FROM users WHERE username = ?', [employee.username]);
    if (!existing) {
      const passwordHash = await hashPassword(employee.password);
      await inTransaction(async (db) => {
        const [result] = await db.execute(
          `INSERT INTO users (username, password_hash, role, display_name, phone, area_id, login_mobile, must_change_password)
           VALUES (?, ?, 'employee', ?, ?, ?, ?, 0)`,
          [employee.username, passwordHash, employee.displayName, employee.phone, area?.id ?? null, employee.loginMobile]
        );
        await db.execute('INSERT INTO employee_services (employee_id, service_id) VALUES (?, ?)',
          [result.insertId, driverService.id]);
      });
      console.log(`Seeded employee ${employee.username}`);
    } else if (employee.username === 'employee' && existing.area_id == null) {
      await pool.execute('UPDATE users SET password_hash = ?, phone = ?, area_id = ?, must_change_password = 0 WHERE id = ?', [
        await hashPassword(employee.password),
        employee.phone,
        area?.id ?? null,
        existing.id
      ]);
      console.log('Gave the demo employee an area and the password employee123');
    }
    // Existing demo databases: fill the seeded login mobile where the row
    // has no login contact yet, preserving password and first-sign-in state.
    // A fixture number already held by another account is left intact.
    if (existing && !existing.login_email && !existing.login_mobile) {
      const [[holder]] = await pool.query('SELECT id FROM users WHERE login_mobile = ? AND id <> ?', [
        employee.loginMobile, existing.id
      ]);
      if (holder) {
        console.log(`Demo employee ${employee.username} login mobile ${employee.loginMobile} is already held by account ${holder.id}; left unchanged`);
      } else {
        try {
          await pool.execute(
            'UPDATE users SET login_mobile = ? WHERE id = ? AND login_email IS NULL AND login_mobile IS NULL',
            [employee.loginMobile, existing.id]
          );
          console.log(`Set login mobile for demo employee ${employee.username}`);
        } catch (error) {
          if (error.code !== 'ER_DUP_ENTRY') throw error;
          console.log(`Demo employee ${employee.username} login mobile ${employee.loginMobile} conflicts with another account; left unchanged`);
        }
      }
    }
  }
}

const demoUsers = [
  { username: 'customer', password: 'customer123', role: 'customer', displayName: 'Demo Customer' },
  { username: 'priya', password: 'priya123', role: 'customer', displayName: 'Priya Sharma' },
  { username: 'arjun', password: 'arjun123', role: 'customer', displayName: 'Arjun Mehta' },
  { username: 'admin', password: 'admin123', role: 'admin', displayName: 'Demo Admin' }
];

// Paused services (AUD-021): advertised but not yet bookable. They are
// seeded inactive so the public list can show them with bookable: false
// (waitlist via /contact?service=<slug>) while booking rejects them.
const pausedServices = [
  {
    slug: 'protection',
    name: 'Protection',
    category: 'Safety',
    tagline: 'Trained protection staff for events, travel, and family needs.',
    description: 'Licensed, background-checked protection professionals in Hyderabad. This service is launching soon — join the waitlist and we will let you know when booking opens.',
    image_url: '/images/service-bodyguard.jpg',
    includes: ['Vetted and trained protection staff', 'Short-notice availability in Hyderabad'],
    sort_order: 2
  },
  {
    slug: 'home-help',
    name: 'Home Help',
    category: 'Home',
    tagline: 'Reliable household help for cooking, cleaning, and daily chores.',
    description: 'Background-checked home help for everyday household work in Hyderabad. This service is launching soon — join the waitlist and we will let you know when booking opens.',
    image_url: '/images/service-homehelp.jpg',
    includes: ['Background-checked household staff', 'Flexible hours around your routine'],
    sort_order: 3
  }
];

async function seedPausedServices() {
  for (const service of pausedServices) {
    await pool.execute(
      `INSERT IGNORE INTO services
        (slug, name, category, tagline, description, rate_amount, rate_unit,
         payment_timing, image_url, includes, sort_order, is_active)
       VALUES (?, ?, ?, ?, ?, 0, 'hour', 'Pay at booking', ?, ?, ?, 0)`,
      [
        service.slug, service.name, service.category, service.tagline,
        service.description, service.image_url,
        JSON.stringify(service.includes), service.sort_order
      ]
    );
  }
  console.log(`Ensured ${pausedServices.length} paused services (Protection, Home Help)`);
}

async function seed() {
  const [[existing]] = await pool.execute('SELECT id FROM services WHERE slug = ?', [DRIVER_ASSIST_SLUG]);
  if (existing) {
    console.log('Service seed skipped, Driver Assist already present');
    await seedPausedServices();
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
  await seedPausedServices();
}

async function seedHiringDemo() {
  if (!demoSeed) {
    console.log('Demo hiring job seeding skipped (set DEMO_SEED=true outside production to enable)');
    return;
  }
  const [[driverService]] = await pool.execute('SELECT id FROM services WHERE slug = ?', [DRIVER_ASSIST_SLUG]);
  if (!driverService) return;
  const [[existing]] = await pool.execute('SELECT id FROM hiring_jobs WHERE demo_key = ?', ['driver-assist-demo']);
  if (existing) {
    console.log('Demo hiring job seed skipped, driver-assist-demo already present');
    return;
  }
  await pool.execute(
    `INSERT INTO hiring_jobs (title, description, status, service_id, revision, fields, demo_key)
     VALUES (?, ?, 'open', ?, 1, ?, 'driver-assist-demo')`,
    [
      'Driver Assist Driver',
      'Drive customers safely in their own cars across Hyderabad. Verify your mobile and email, share your experience, and upload your driving licence.',
      driverService.id,
      JSON.stringify(defaultDemoHiringFields())
    ]
  );
  console.log('Seeded open demo hiring job (driver-assist-demo)');
}

async function seedUsers() {
  if (demoSeed) {
    const [rows] = await pool.query('SELECT COUNT(*) AS count FROM users');
    if (rows[0].count > 0) {
      console.log(`User seed skipped, ${rows[0].count} users already present`);
      return;
    }

    for (const user of demoUsers) {
      const passwordHash = await hashPassword(user.password);
      await pool.execute(
        `INSERT INTO users (username, password_hash, role, display_name, must_change_password, admin_role)
         VALUES (?, ?, ?, ?, 0, ?)`,
        [user.username, passwordHash, user.role, user.displayName, user.role === 'admin' ? 'super' : null]
      );
    }

    console.log(`Seeded ${demoUsers.length} demo users`);
    console.error('WARNING: demo accounts use well-known passwords. Never enable DEMO_SEED outside local development.');
    return;
  }

  const [[admin]] = await pool.query("SELECT id FROM users WHERE role = 'admin' LIMIT 1");
  if (admin) {
    console.log('Admin seed skipped, an admin account already present');
    return;
  }

  const { password, source } = resolveAdminSeedPassword(process.env);
  if (password.length < PASSWORD_MIN_LENGTH || password.length > PASSWORD_MAX_LENGTH) {
    throw new Error(`ADMIN_PASSWORD must be ${PASSWORD_MIN_LENGTH} to ${PASSWORD_MAX_LENGTH} characters`);
  }
  await pool.execute(
    `INSERT INTO users (username, password_hash, role, display_name, must_change_password, admin_role)
     VALUES ('admin', ?, 'admin', 'Administrator', ?, 'super')`,
    [await hashPassword(password), source === 'generated' ? 1 : 0]
  );
  if (source === 'env') {
    console.log('Seeded admin account "admin" from ADMIN_PASSWORD');
  } else {
    console.log('Seeded admin account "admin" with a one-time password. Store it now; it will not be shown again:');
    console.log(password);
    console.error('WARNING: sign in and change this password immediately; anyone with it can take the admin account.');
  }
}

try {
  await runSchema();
  await migrate();
  await seed();
  await seedHiringDemo();
  await seedUsers();
  await migrateStaff();
} catch (error) {
  console.error(`Setup failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
