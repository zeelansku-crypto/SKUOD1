-- ============================================================================
-- Sri Krishnadevaraya University, Ananthapuramu, Andhra Pradesh
-- Original Degree (OD) / Convocation Certificate Application Portal
-- Migration 001: Initial Normalized MySQL Schema (InnoDB, utf8mb4)
-- Optimized for 15,000+ student applications on Hostinger MySQL
-- ============================================================================

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

-- 1. University Admin Users (Single authorized University Administrator; no public signup)
CREATE TABLE IF NOT EXISTS admin_users (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    username VARCHAR(60) NOT NULL,
    email VARCHAR(150) NOT NULL,
    full_name VARCHAR(150) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role ENUM('UNIVERSITY_ADMIN') NOT NULL DEFAULT 'UNIVERSITY_ADMIN',
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    last_login_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_admin_username (username),
    UNIQUE KEY uq_admin_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Student Users (Independent registration & login)
CREATE TABLE IF NOT EXISTS student_users (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    student_login_id VARCHAR(30) NOT NULL,
    email VARCHAR(150) NOT NULL,
    mobile VARCHAR(15) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    is_email_verified TINYINT(1) NOT NULL DEFAULT 0,
    email_otp_hash VARCHAR(255) NULL,
    email_otp_expires_at DATETIME NULL,
    reset_token_hash VARCHAR(255) NULL,
    reset_token_expires_at DATETIME NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    last_login_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_student_login_id (student_login_id),
    UNIQUE KEY uq_student_email (email),
    UNIQUE KEY uq_student_mobile (mobile),
    KEY idx_student_created_at (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Student Profiles
CREATE TABLE IF NOT EXISTS student_profiles (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    student_user_id BIGINT UNSIGNED NOT NULL,
    full_name VARCHAR(150) NOT NULL,
    dob DATE NOT NULL,
    mobile VARCHAR(15) NOT NULL,
    email VARCHAR(150) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_profile_student_user (student_user_id),
    CONSTRAINT fk_profile_student_user
        FOREIGN KEY (student_user_id) REFERENCES student_users(id)
        ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Modes of Study (Source: Excel Sheet 'MODE OF STUDY')
CREATE TABLE IF NOT EXISTS modes_of_study (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    mode_name VARCHAR(50) NOT NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_mode_name (mode_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Courses per Mode of Study (Source: Excel Sheet 'MODE OF STUDY')
CREATE TABLE IF NOT EXISTS courses (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    mode_id INT UNSIGNED NOT NULL,
    course_code VARCHAR(50) NOT NULL,
    course_label VARCHAR(120) NOT NULL,
    fee_schedule_group VARCHAR(50) NOT NULL COMMENT 'UG/PG for all 6 Regular courses; exact course_code for Distance',
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_mode_course (mode_id, course_code),
    KEY idx_course_active (mode_id, is_active),
    CONSTRAINT fk_course_mode
        FOREIGN KEY (mode_id) REFERENCES modes_of_study(id)
        ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. OD Fee Structure (Source: Excel Sheet 'OD_FEE_COLLECTING' - 44 initial records)
CREATE TABLE IF NOT EXISTS od_fee_structure (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    slno INT UNSIGNED NULL,
    mode_id INT UNSIGNED NOT NULL,
    mode_of_study VARCHAR(50) NOT NULL,
    course_group VARCHAR(50) NOT NULL COMMENT 'UG/PG for Regular; UG/BED/PG/MPHIL for Distance',
    passed_year SMALLINT UNSIGNED NOT NULL,
    od_fee DECIMAL(10, 2) NOT NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    source_tag VARCHAR(40) NOT NULL DEFAULT 'EXCEL_IMPORT',
    updated_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_fee_mode_course_year (mode_of_study, course_group, passed_year),
    KEY idx_fee_lookup (mode_of_study, course_group, passed_year, is_active),
    KEY idx_fee_year (passed_year),
    CONSTRAINT fk_fee_mode
        FOREIGN KEY (mode_id) REFERENCES modes_of_study(id)
        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_fee_updated_by
        FOREIGN KEY (updated_by) REFERENCES admin_users(id)
        ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6b. Fee Structure Modification History
CREATE TABLE IF NOT EXISTS fee_change_history (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    fee_structure_id INT UNSIGNED NOT NULL,
    action_type ENUM('CREATED', 'UPDATED', 'ACTIVATED', 'DEACTIVATED') NOT NULL,
    old_fee DECIMAL(10, 2) NULL,
    new_fee DECIMAL(10, 2) NULL,
    old_is_active TINYINT(1) NULL,
    new_is_active TINYINT(1) NULL,
    remarks VARCHAR(500) NULL,
    changed_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_fee_history_fee_id (fee_structure_id, created_at),
    CONSTRAINT fk_fee_hist_structure
        FOREIGN KEY (fee_structure_id) REFERENCES od_fee_structure(id)
        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_fee_hist_admin
        FOREIGN KEY (changed_by) REFERENCES admin_users(id)
        ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. Student Applications (Preserves all 40 exact columns from Excel 'Student_Details' + technical fields)
CREATE TABLE IF NOT EXISTS student_applications (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    student_user_id BIGINT UNSIGNED NULL COMMENT 'NULL allowed only for legacy admin bulk imports until linked',

    -- === 40 Exact Reference Fields from Excel Sheet 'Student_Details' ===
    application_id VARCHAR(32) NOT NULL,
    MODE_OF_STUDY VARCHAR(50) NOT NULL,
    COURSE VARCHAR(50) NOT NULL,
    student_htno VARCHAR(50) NOT NULL,
    MONTH_PASS VARCHAR(20) NOT NULL,
    YEAR_PASS SMALLINT UNSIGNED NOT NULL,
    OD_AMOUNT DECIMAL(10, 2) NOT NULL,
    NAME VARCHAR(150) NOT NULL,
    GENDER VARCHAR(20) NOT NULL,
    DOB DATE NOT NULL,
    FATHER_NAME VARCHAR(150) NOT NULL,
    STUDENT_AADHAR VARCHAR(255) NULL COMMENT 'Encrypted or masked per University policy',
    CATEGORY VARCHAR(50) NOT NULL,
    MOBILE VARCHAR(15) NOT NULL,
    MAILID VARCHAR(150) NOT NULL,
    POSTAL_ADDRESS TEXT NOT NULL,
    COLLEGE VARCHAR(200) NOT NULL,
    GROUPNAME VARCHAR(150) NULL,
    SECOND_LANGUAGE VARCHAR(100) NULL,
    MEDIUM VARCHAR(50) NULL,
    PART1_CLASS VARCHAR(50) NULL,
    PART1_MONTH VARCHAR(20) NULL,
    PART1_YEAR VARCHAR(10) NULL,
    PART1_GRADE VARCHAR(30) NULL,
    PART2_CLASS VARCHAR(50) NULL,
    PART2_MONTH VARCHAR(20) NULL,
    PART2_YEAR VARCHAR(10) NULL,
    PART2_GRADE VARCHAR(30) NULL,
    PART3_CLASS VARCHAR(50) NULL,
    PART3_MONTH VARCHAR(20) NULL,
    PART3_YEAR VARCHAR(10) NULL,
    PART3_GRADE VARCHAR(30) NULL,
    gateway_order_id VARCHAR(100) NULL,
    gateway_payment_id VARCHAR(100) NULL,
    Amount DECIMAL(10, 2) NULL,
    payment_status ENUM(
        'PENDING',
        'PAYMENT_PENDING',
        'PAYMENT_FAILED',
        'PAYMENT_SUCCESSFUL'
    ) NOT NULL DEFAULT 'PENDING',
    payment_date DATETIME NULL,
    transaction_reference VARCHAR(120) NULL,
    Student_photo VARCHAR(255) NULL,
    Remarks TEXT NULL,

    -- === Technical / Lifecycle / Audit Fields ===
    aadhaar_last4 CHAR(4) NULL,
    student_signature VARCHAR(255) NULL COMMENT 'Optional admin-configurable field',
    application_status ENUM(
        'DRAFT',
        'SUBMITTED',
        'PAYMENT_PENDING',
        'PAYMENT_FAILED',
        'PAYMENT_SUCCESSFUL',
        'APPLICATION_LOCKED',
        'UNDER_VERIFICATION',
        'APPROVED',
        'REJECTED'
    ) NOT NULL DEFAULT 'DRAFT',
    payment_locked TINYINT(1) NOT NULL DEFAULT 0,
    fee_snapshot_at DATETIME NULL,
    submitted_at DATETIME NULL,
    verified_at DATETIME NULL,
    verified_by INT UNSIGNED NULL,
    rejection_reason TEXT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    -- === Constraints & Performance Indexes (15,000+ Applications) ===
    UNIQUE KEY uq_application_id (application_id),
    KEY idx_app_student_user (student_user_id),
    KEY idx_app_htno (student_htno),
    KEY idx_app_name (NAME),
    KEY idx_app_mode_course_year (MODE_OF_STUDY, COURSE, YEAR_PASS),
    KEY idx_app_payment_status (payment_status),
    KEY idx_app_status (application_status),
    KEY idx_app_college (COLLEGE(100)),
    KEY idx_app_gateway_order (gateway_order_id),
    KEY idx_app_gateway_payment (gateway_payment_id),
    KEY idx_app_created_at (created_at),
    KEY idx_app_payment_date (payment_date),
    CONSTRAINT fk_app_student_user
        FOREIGN KEY (student_user_id) REFERENCES student_users(id)
        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_app_verified_by
        FOREIGN KEY (verified_by) REFERENCES admin_users(id)
        ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. Application Payments (Immutable payment ledger - never delete payment history)
CREATE TABLE IF NOT EXISTS application_payments (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    application_db_id BIGINT UNSIGNED NOT NULL,
    application_id VARCHAR(32) NOT NULL,
    student_user_id BIGINT UNSIGNED NULL,
    gateway VARCHAR(30) NOT NULL DEFAULT 'RAZORPAY',
    gateway_order_id VARCHAR(100) NOT NULL,
    gateway_payment_id VARCHAR(100) NULL,
    gateway_signature VARCHAR(255) NULL,
    amount DECIMAL(10, 2) NOT NULL,
    currency CHAR(3) NOT NULL DEFAULT 'INR',
    status ENUM('CREATED', 'ATTEMPTED', 'CAPTURED', 'PAID', 'FAILED') NOT NULL DEFAULT 'CREATED',
    payment_method VARCHAR(50) NULL,
    transaction_reference VARCHAR(120) NULL,
    failure_code VARCHAR(80) NULL,
    failure_reason VARCHAR(500) NULL,
    verified_via ENUM('CHECKOUT_VERIFY', 'WEBHOOK', 'RECONCILE') NULL,
    paid_at DATETIME NULL,
    raw_response_json JSON NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_pay_order_id (gateway_order_id),
    UNIQUE KEY uq_pay_payment_id (gateway_payment_id),
    KEY idx_pay_app_status (application_db_id, status),
    KEY idx_pay_app_code (application_id),
    KEY idx_pay_paid_at (paid_at),
    CONSTRAINT fk_pay_application
        FOREIGN KEY (application_db_id) REFERENCES student_applications(id)
        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_pay_student
        FOREIGN KEY (student_user_id) REFERENCES student_users(id)
        ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 9. Razorpay Webhook Events (Idempotency & Audit)
CREATE TABLE IF NOT EXISTS razorpay_webhook_events (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    event_id VARCHAR(120) NOT NULL,
    event_type VARCHAR(80) NOT NULL,
    gateway_order_id VARCHAR(100) NULL,
    gateway_payment_id VARCHAR(100) NULL,
    signature_valid TINYINT(1) NOT NULL DEFAULT 0,
    processing_status ENUM('RECEIVED', 'PROCESSED', 'IGNORED', 'ERROR') NOT NULL DEFAULT 'RECEIVED',
    error_message VARCHAR(500) NULL,
    payload_json JSON NOT NULL,
    received_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    processed_at DATETIME NULL,
    UNIQUE KEY uq_webhook_event_id (event_id),
    KEY idx_webhook_order (gateway_order_id),
    KEY idx_webhook_payment (gateway_payment_id),
    KEY idx_webhook_type_time (event_type, received_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 10. Student Documents (Photos & optional Signatures)
CREATE TABLE IF NOT EXISTS student_documents (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    application_db_id BIGINT UNSIGNED NOT NULL,
    doc_type ENUM('PHOTO', 'SIGNATURE') NOT NULL,
    original_filename VARCHAR(255) NOT NULL,
    stored_filename VARCHAR(255) NOT NULL,
    file_path VARCHAR(500) NOT NULL,
    mime_type VARCHAR(60) NOT NULL,
    file_size_bytes INT UNSIGNED NOT NULL,
    is_current TINYINT(1) NOT NULL DEFAULT 1,
    uploaded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_doc_app_type (application_db_id, doc_type, is_current),
    CONSTRAINT fk_doc_application
        FOREIGN KEY (application_db_id) REFERENCES student_applications(id)
        ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 11. Application Status History
CREATE TABLE IF NOT EXISTS application_status_history (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    application_db_id BIGINT UNSIGNED NOT NULL,
    old_status VARCHAR(40) NULL,
    new_status VARCHAR(40) NOT NULL,
    changed_by_role ENUM('STUDENT', 'ADMIN', 'SYSTEM', 'WEBHOOK') NOT NULL,
    changed_by_id BIGINT UNSIGNED NULL,
    remarks VARCHAR(500) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_status_hist_app (application_db_id, created_at),
    CONSTRAINT fk_status_hist_app
        FOREIGN KEY (application_db_id) REFERENCES student_applications(id)
        ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 12. Admin Audit Logs (All administrative actions & post-payment corrections)
CREATE TABLE IF NOT EXISTS admin_audit_logs (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    admin_user_id INT UNSIGNED NULL,
    action VARCHAR(80) NOT NULL,
    entity_type VARCHAR(60) NOT NULL,
    entity_id VARCHAR(64) NOT NULL,
    reason VARCHAR(500) NULL,
    before_json JSON NULL,
    after_json JSON NULL,
    ip_address VARCHAR(64) NULL,
    user_agent VARCHAR(255) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_audit_admin_time (admin_user_id, created_at),
    KEY idx_audit_entity (entity_type, entity_id),
    KEY idx_audit_action (action),
    CONSTRAINT fk_audit_admin
        FOREIGN KEY (admin_user_id) REFERENCES admin_users(id)
        ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 13. University Settings (Admin-configurable policies)
CREATE TABLE IF NOT EXISTS university_settings (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    setting_key VARCHAR(80) NOT NULL,
    setting_value TEXT NOT NULL,
    description VARCHAR(255) NULL,
    updated_by INT UNSIGNED NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_setting_key (setting_key),
    CONSTRAINT fk_setting_admin
        FOREIGN KEY (updated_by) REFERENCES admin_users(id)
        ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Default University Settings
INSERT INTO university_settings (setting_key, setting_value, description) VALUES
    ('require_aadhaar', 'false', 'Whether Aadhaar Number is mandatory on OD application form'),
    ('require_signature', 'false', 'Whether Student Signature upload is required on OD application form'),
    ('allowed_passing_year_min', '1980', 'Earliest selectable passing year in application form'),
    ('allowed_passing_year_max', '2026', 'Latest selectable passing year in application form'),
    ('portal_accepting_applications', 'true', 'Master switch to open or close new OD applications'),
    ('convocation_year_prefix', '2026', 'Year prefix used in generated Application IDs (SKUOD2026XXXXXXXX)')
ON DUPLICATE KEY UPDATE description = VALUES(description);

-- Migration Tracking Table
CREATE TABLE IF NOT EXISTS schema_migrations (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    migration_name VARCHAR(150) NOT NULL,
    executed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_migration_name (migration_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;
