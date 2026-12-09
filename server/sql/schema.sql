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
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uniq_areas_name (name)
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
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uniq_users_username (username),
  UNIQUE KEY uniq_users_login_mobile (login_mobile),
  UNIQUE KEY uniq_users_login_email (login_email)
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
  email VARCHAR(190) NOT NULL,
  phone VARCHAR(32) NULL,
  service_slug VARCHAR(64) NULL,
  message TEXT NOT NULL,
  status ENUM('new', 'contacted', 'closed') NOT NULL DEFAULT 'new',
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
  responded_at TIMESTAMP NULL,
  PRIMARY KEY (id),
  KEY idx_assignments_employee (employee_id, status),
  KEY idx_assignments_request (request_id),
  CONSTRAINT fk_assignments_request FOREIGN KEY (request_id) REFERENCES service_requests (id) ON DELETE CASCADE,
  CONSTRAINT fk_assignments_employee FOREIGN KEY (employee_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS employee_services (
  employee_id INT UNSIGNED NOT NULL,
  service_id INT UNSIGNED NOT NULL,
  is_online TINYINT(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (employee_id, service_id),
  KEY idx_employee_services_available (service_id, is_online),
  CONSTRAINT fk_employee_services_employee FOREIGN KEY (employee_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_employee_services_service FOREIGN KEY (service_id) REFERENCES services (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS employee_payouts (
  request_id INT UNSIGNED PRIMARY KEY,
  employee_id INT UNSIGNED NOT NULL,
  recorded_by INT UNSIGNED NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  paid_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (request_id) REFERENCES service_requests(id),
  FOREIGN KEY (employee_id) REFERENCES users(id),
  FOREIGN KEY (recorded_by) REFERENCES users(id)
) ENGINE=InnoDB;
