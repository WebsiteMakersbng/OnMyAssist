CREATE TABLE IF NOT EXISTS services (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  slug VARCHAR(64) NOT NULL,
  name VARCHAR(120) NOT NULL,
  category VARCHAR(64) NOT NULL,
  tagline VARCHAR(255) NOT NULL,
  description TEXT NOT NULL,
  rate_amount INT UNSIGNED NOT NULL,
  rate_unit VARCHAR(32) NOT NULL DEFAULT 'hour',
  duration_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 60,
  payment_timing VARCHAR(64) NOT NULL,
  image_url VARCHAR(255) NOT NULL,
  includes JSON NOT NULL,
  form_fields JSON NULL,
  driver_booking_settings JSON NULL,
  driver_service_revision INT UNSIGNED NOT NULL DEFAULT 1,
  driver_booking_revision INT UNSIGNED NOT NULL DEFAULT 1,
  sort_order TINYINT UNSIGNED NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uniq_services_slug (slug)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS driver_vehicle_images (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  service_id INT UNSIGNED NOT NULL,
  contents MEDIUMBLOB NOT NULL,
  PRIMARY KEY (id),
  CONSTRAINT fk_driver_vehicle_images_service FOREIGN KEY (service_id) REFERENCES services (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS areas (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(80) NOT NULL,
  postal_coverage_revision INT UNSIGNED NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uniq_areas_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Spec 0019: each PIN code belongs to one dispatch area. The code is
-- the primary key, so a second claim on the same code cannot insert.
CREATE TABLE IF NOT EXISTS area_postal_codes (
  postal_code CHAR(6) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  area_id INT UNSIGNED NOT NULL,
  PRIMARY KEY (postal_code),
  KEY idx_area_postal_codes_area (area_id),
  CONSTRAINT fk_area_postal_codes_area FOREIGN KEY (area_id) REFERENCES areas (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS users (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  username VARCHAR(64) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('customer', 'employee', 'admin') NOT NULL,
  display_name VARCHAR(120) NOT NULL,
  phone VARCHAR(32) NULL,
  area_id INT UNSIGNED NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  login_mobile VARCHAR(20) NULL,
  login_email VARCHAR(190) NULL,
  email VARCHAR(190) NULL,
  session_version INT UNSIGNED NOT NULL DEFAULT 1,
  must_change_password TINYINT(1) NOT NULL DEFAULT 0,
  phone_verified TINYINT(1) NOT NULL DEFAULT 0,
  notify_prefs JSON NULL,
  licence_number VARCHAR(64) NULL,
  verification_status ENUM('pending', 'verified', 'rejected') NOT NULL DEFAULT 'pending',
  verified_at DATETIME(6) NULL,
  admin_role ENUM('super', 'dispatch', 'finance', 'readonly') NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uniq_users_username (username),
  UNIQUE KEY uniq_users_login_mobile (login_mobile),
  UNIQUE KEY uniq_users_login_email (login_email),
  UNIQUE KEY uniq_users_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sessions (
  token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  user_id INT UNSIGNED NOT NULL,
  session_version INT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(6) NOT NULL,
  expires_at DATETIME(6) NOT NULL,
  PRIMARY KEY (token_hash),
  KEY idx_sessions_user_created (user_id, created_at),
  KEY idx_sessions_expires (expires_at),
  CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS password_resets (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS phone_otps (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS notifications (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS customer_trip_contacts (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  customer_id INT UNSIGNED NOT NULL,
  name VARCHAR(120) NOT NULL,
  phone VARCHAR(20) NOT NULL,
  city VARCHAR(120) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_trip_contacts_customer (customer_id),
  CONSTRAINT fk_trip_contacts_customer FOREIGN KEY (customer_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS customer_trip_contact_removals (
  customer_id INT UNSIGNED NOT NULL,
  contact_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  removed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (customer_id, contact_id),
  CONSTRAINT fk_trip_contact_removals_customer FOREIGN KEY (customer_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS enquiries (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(190) NULL,
  phone VARCHAR(32) NULL,
  service_slug VARCHAR(64) NULL,
  message TEXT NULL,
  status ENUM('new', 'contacted', 'closed') NOT NULL DEFAULT 'new',
  contacted_at TIMESTAMP NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_enquiries_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS service_requests (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  service_id INT UNSIGNED NULL,
  customer_id INT UNSIGNED NOT NULL,
  service_name VARCHAR(120) NOT NULL,
  price_amount INT UNSIGNED NOT NULL,
  duration_minutes SMALLINT UNSIGNED NOT NULL,
  quote JSON NULL,
  answers JSON NOT NULL,
  driver_booking_snapshot JSON NULL,
  payment_method ENUM('offline', 'online') NULL,
  payment_status ENUM('offline_due', 'online_pending', 'paid', 'closed_unpaid', 'refund_due', 'refund_pending', 'refunded') NULL,
  submission_uuid CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  submission_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  payment_deadline DATETIME(6) NULL,
  provider_receipt VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NULL,
  provider_order_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  order_claim_token CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  order_claim_expires_at DATETIME(6) NULL,
  captured_payment_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  payment_closed_at DATETIME(6) NULL,
  next_payment_check_at DATETIME(6) NULL,
  payment_exception_code VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NULL,
  provider_refund_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  provider_refund_status ENUM('pending', 'processed', 'failed') NULL,
  provider_refund_amount_paise BIGINT UNSIGNED NULL,
  superseded_refund_ids JSON NULL,
  payment_staff_action ENUM('collection', 'refund') NULL,
  payment_staff_user_id INT UNSIGNED NULL,
  payment_staff_at DATETIME(6) NULL,
  payment_staff_reference VARCHAR(120) COLLATE utf8mb4_bin NULL,
  refund_audit JSON NULL,
  staff_refund_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  cancelled_by INT UNSIGNED NULL,
  trip_otp_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  trip_otp_code VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NULL,
  trip_otp_expires_at DATETIME(6) NULL,
  favorite_dispatch_state ENUM('waiting', 'priority', 'open', 'finished') NULL,
  favorite_dispatch_expires_at DATETIME(6) NULL,
  favorite_dispatch_opened_at DATETIME(6) NULL,
  pickup_area_text VARCHAR(120) NULL,
  pickup_coverage_state ENUM('pending', 'approved', 'declined') NULL,
  pickup_postal_code CHAR(6) CHARACTER SET ascii COLLATE ascii_bin NULL,
  area_id INT UNSIGNED NULL,
  assigned_employee_id INT UNSIGNED NULL,
  status ENUM('new', 'assigned', 'accepted', 'in_progress', 'completed', 'cancelled') NOT NULL DEFAULT 'new',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_requests_customer (customer_id),
  KEY idx_requests_created (created_at),
  UNIQUE KEY uq_requests_submission (customer_id, submission_uuid),
  UNIQUE KEY uq_requests_provider_receipt (provider_receipt),
  UNIQUE KEY uq_requests_provider_order (provider_order_id),
  UNIQUE KEY uq_requests_staff_refund (staff_refund_id),
  KEY idx_requests_payment_check (next_payment_check_at, id),
  KEY idx_requests_payment_deadline (payment_status, payment_deadline, id),
  KEY idx_requests_favorite_dispatch (favorite_dispatch_state, favorite_dispatch_expires_at, id),
  KEY idx_requests_pickup_coverage (pickup_coverage_state, status, id),
  CONSTRAINT fk_requests_service FOREIGN KEY (service_id) REFERENCES services (id) ON DELETE SET NULL,
  CONSTRAINT fk_requests_customer FOREIGN KEY (customer_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS driver_payment_attempts (
  payment_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  request_id INT UNSIGNED NOT NULL,
  amount_paise BIGINT UNSIGNED NOT NULL,
  currency CHAR(3) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  status ENUM('created', 'authorized', 'captured', 'failed', 'refunded') NOT NULL,
  provider_created_at DATETIME(6) NOT NULL,
  capture_verified_at DATETIME(6) NULL,
  PRIMARY KEY (payment_id),
  UNIQUE KEY uq_payment_attempt_request (request_id, payment_id),
  CONSTRAINT fk_payment_attempt_request FOREIGN KEY (request_id) REFERENCES service_requests (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The reference is added after both tables exist, including on repeated setup.
SET @payment_capture_fk = IF(
  EXISTS(SELECT 1 FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'service_requests' AND COLUMN_NAME = 'captured_payment_id')
  AND NOT EXISTS(SELECT 1 FROM information_schema.TABLE_CONSTRAINTS
                 WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'service_requests' AND CONSTRAINT_NAME = 'fk_request_capture'),
  'ALTER TABLE service_requests ADD CONSTRAINT fk_request_capture FOREIGN KEY (id, captured_payment_id) REFERENCES driver_payment_attempts (request_id, payment_id)',
  'SELECT 1'
);
PREPARE add_capture_fk FROM @payment_capture_fk;
EXECUTE add_capture_fk;
DEALLOCATE PREPARE add_capture_fk;

CREATE TABLE IF NOT EXISTS request_assignments (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  request_id INT UNSIGNED NOT NULL,
  employee_id INT UNSIGNED NOT NULL,
  assigned_by INT UNSIGNED NULL,
  status ENUM('pending', 'accepted', 'declined', 'cancelled') NOT NULL DEFAULT 'pending',
  note VARCHAR(255) NULL,
  assigned_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME(6) NULL,
  arrived_at DATETIME(6) NULL,
  started_at DATETIME(6) NULL,
  completed_at DATETIME(6) NULL,
  is_favorite_priority TINYINT(1) NOT NULL DEFAULT 0,
  responded_at TIMESTAMP NULL,
  PRIMARY KEY (id),
  KEY idx_assignments_employee (employee_id, status),
  KEY idx_assignments_request (request_id),
  KEY idx_assignments_expires (status, expires_at),
  CONSTRAINT fk_assignments_request FOREIGN KEY (request_id) REFERENCES service_requests (id) ON DELETE CASCADE,
  CONSTRAINT fk_assignments_employee FOREIGN KEY (employee_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS employee_services (
  employee_id INT UNSIGNED NOT NULL,
  service_id INT UNSIGNED NOT NULL,
  is_online TINYINT(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (employee_id),
  KEY idx_employee_services_available (service_id, is_online),
  CONSTRAINT fk_employee_services_employee FOREIGN KEY (employee_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_employee_services_service FOREIGN KEY (service_id) REFERENCES services (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS employee_payouts (
  request_id INT UNSIGNED PRIMARY KEY,
  employee_id INT UNSIGNED NOT NULL,
  recorded_by INT UNSIGNED NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  override_reason VARCHAR(255) NULL,
  payment_method VARCHAR(32) NULL,
  payment_reference VARCHAR(120) NULL,
  voided_at DATETIME(6) NULL,
  void_reason VARCHAR(255) NULL,
  paid_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (request_id) REFERENCES service_requests(id),
  FOREIGN KEY (employee_id) REFERENCES users(id),
  FOREIGN KEY (recorded_by) REFERENCES users(id)
) ENGINE=InnoDB;

-- Batch 6 (AUD-019): append-only admin audit trail. Actor name/role are
-- snapshotted so history survives renames; no FK on the actor so system
-- rows (actor null) and departed staff still leave a readable trail.
CREATE TABLE IF NOT EXISTS admin_audit_log (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Batch 6 (AUD-042): dispute/issue flags on a booking, reported by the
-- customer, the assigned driver, or admin, with a resolution note.
CREATE TABLE IF NOT EXISTS request_issues (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Batch 7 (AUD-040): internal staff notes thread on a booking. The author
-- name is snapshotted (no FK on the author) so the thread stays readable
-- after renames or departures, like the audit trail.
CREATE TABLE IF NOT EXISTS request_notes (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  request_id INT UNSIGNED NOT NULL,
  author_id INT UNSIGNED NULL,
  author_name VARCHAR(120) NULL,
  body TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_request_notes_request (request_id, created_at, id),
  CONSTRAINT fk_request_notes_request FOREIGN KEY (request_id) REFERENCES service_requests (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Batch 9 (AUD-044): customer rating per completed trip. One rating per
-- booking (request_id UNIQUE); the author may update it via PUT.
CREATE TABLE IF NOT EXISTS ratings (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Batch 9 (AUD-045): a customer's saved favourite drivers.
CREATE TABLE IF NOT EXISTS customer_favourites (
  customer_id INT UNSIGNED NOT NULL,
  employee_id INT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (customer_id, employee_id),
  KEY idx_favourites_employee (employee_id),
  CONSTRAINT fk_favourites_customer FOREIGN KEY (customer_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_favourites_employee FOREIGN KEY (employee_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Batch 8 (AUD-011): weekly availability windows for drivers. Weekday
-- 0-6 (0 = Sunday, Hyderabad wall time); area_id NULL means every area.
CREATE TABLE IF NOT EXISTS employee_availability_windows (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Batch 8 (AUD-075): Web Push subscriptions per driver device.
CREATE TABLE IF NOT EXISTS push_subscriptions (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- AUD-051 remainder: latest driver location ping per booking, written
-- only by the assigned driver while the job is accepted/in-progress
-- and read only by the booking owner in that same window.
CREATE TABLE IF NOT EXISTS request_locations (
  request_id INT UNSIGNED NOT NULL,
  employee_id INT UNSIGNED NOT NULL,
  lat DECIMAL(10,7) NOT NULL,
  lng DECIMAL(10,7) NOT NULL,
  accuracy_m DECIMAL(12,2) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (request_id),
  KEY idx_request_locations_employee (employee_id),
  CONSTRAINT fk_request_locations_request FOREIGN KEY (request_id) REFERENCES service_requests (id) ON DELETE CASCADE,
  CONSTRAINT fk_request_locations_employee FOREIGN KEY (employee_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Employee job applications (spec 0014): admin-editable jobs/forms,
-- verified submissions, bounded private documents, and retention.
CREATE TABLE IF NOT EXISTS hiring_jobs (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS hiring_applications (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS hiring_application_documents (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS hiring_contact_verifications (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS hiring_submission_attempts (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
