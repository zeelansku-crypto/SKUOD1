/**
 * Generates database/seed_excel_and_admin.sql directly from sku_convocation_fee_structure.xlsx
 * for 1-click import in Hostinger phpMyAdmin.
 */
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const { parseWorkbook } = require('./import_excel');

async function generate() {
  const wbPath = path.resolve(process.cwd(), 'sku_convocation_fee_structure.xlsx');
  const p = await parseWorkbook(wbPath);
  const adminHash = await bcrypt.hash(process.env.ADMIN_INITIAL_PASSWORD || 'SkuAdmin@2026!#', 12);

  const lines = [
    '-- ============================================================================',
    '-- Sri Krishnadevaraya University — Original Degree (OD) Portal',
    '-- Exact Seed from sku_convocation_fee_structure.xlsx + Initial Admin',
    '-- Import this file directly in Hostinger phpMyAdmin -> Import tab',
    '-- ============================================================================',
    'SET NAMES utf8mb4;',
    '',
    '-- 1. Modes of Study (2 rows)'
  ];

  for (const m of p.modes) {
    lines.push(`INSERT INTO modes_of_study (mode_name, is_active) VALUES ('${m}', 1) ON DUPLICATE KEY UPDATE is_active = 1;`);
  }

  lines.push('', '-- 2. Supported Mode + Course Combinations (10 rows)');
  for (const mc of p.modeCourses) {
    lines.push(
      `INSERT INTO courses (mode_id, course_code, course_label, fee_schedule_group, is_active) ` +
        `SELECT id, '${mc.course_code}', '${mc.course_label}', '${mc.fee_schedule_group}', 1 ` +
        `FROM modes_of_study WHERE mode_name = '${mc.mode_name}' ` +
        `ON DUPLICATE KEY UPDATE course_label = VALUES(course_label), fee_schedule_group = VALUES(fee_schedule_group), is_active = 1;`
    );
  }

  lines.push('', '-- 3. Exact 44 OD Fee Records from OD_FEE_COLLECTING (unchanged amounts)');
  for (const f of p.feeRecords) {
    lines.push(
      `INSERT INTO od_fee_structure (slno, mode_id, mode_of_study, course_group, passed_year, od_fee, is_active, source_tag) ` +
        `SELECT ${f.slno}, id, '${f.mode_of_study}', '${f.course_group}', ${f.passed_year}, ${f.od_fee}.00, 1, 'EXCEL_IMPORT' ` +
        `FROM modes_of_study WHERE mode_name = '${f.mode_of_study}' ` +
        `ON DUPLICATE KEY UPDATE slno = VALUES(slno);`
    );
  }

  lines.push(
    '',
    '-- 4. Single Authorized University Administrator',
    '-- Login: sku_admin | Email: odadmin@skuniversity.ac.in | Password: SkuAdmin@2026!#',
    `INSERT INTO admin_users (username, email, full_name, password_hash, role, is_active) ` +
      `VALUES ('sku_admin', 'odadmin@skuniversity.ac.in', 'Controller of Examinations, SKU', '${adminHash}', 'UNIVERSITY_ADMIN', 1) ` +
      `ON DUPLICATE KEY UPDATE is_active = 1;`,
    '',
    `INSERT IGNORE INTO schema_migrations (migration_name) VALUES ('001_initial_schema.sql');`
  );

  const outPath = path.resolve(process.cwd(), 'database', 'seed_excel_and_admin.sql');
  fs.writeFileSync(outPath, lines.join('\n') + '\n', 'utf8');
  console.log(`Generated ${outPath}: ${p.modes.length} modes, ${p.modeCourses.length} courses, ${p.feeRecords.length} fee records, 1 admin.`);
}

generate().catch((err) => {
  console.error(err);
  process.exit(1);
});
