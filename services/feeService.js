/**
 * Authoritative OD Fee Calculation Engine
 * Implements the confirmed Sri Krishnadevaraya University OD Fee Policy:
 *  - Regular (UG, PG, BTECH, BED, MPHIL, PHD): uses shared 'UG/PG' fee schedule by passing year.
 *  - Regular years after 2022: ONLY if explicitly configured by University Admin (no extrapolation).
 *  - Distance (UG, PG, BED, MPHIL): uses exact course & year fee (no fallback to 2025).
 *  - Missing fee: returns exact University error message, never 0, blocks payment.
 */
const { pool } = require('../config/db');

const VALID_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

const MISSING_FEE_MESSAGE =
  'OD fee structure is not configured for the selected Mode of Study, Course and Year of Passing. Please contact the University Administration.';

/**
 * Return active Modes of Study and their supported Courses from MySQL.
 */
async function getModesAndCourses() {
  const [modes] = await pool.query(
    `SELECT id, mode_name FROM modes_of_study WHERE is_active = 1 ORDER BY id ASC`
  );
  const [courses] = await pool.query(
    `SELECT c.id, c.mode_id, m.mode_name, c.course_code, c.course_label, c.fee_schedule_group
     FROM courses c
     INNER JOIN modes_of_study m ON m.id = c.mode_id
     WHERE c.is_active = 1 AND m.is_active = 1
     ORDER BY c.mode_id ASC, c.id ASC`
  );

  // Also fetch configurable year bounds from university_settings
  const [settingsRows] = await pool.query(
    `SELECT setting_key, setting_value FROM university_settings
     WHERE setting_key IN ('allowed_passing_year_min', 'allowed_passing_year_max', 'require_aadhaar', 'require_signature', 'portal_accepting_applications')`
  );
  const settings = {};
  for (const row of settingsRows) {
    settings[row.setting_key] = row.setting_value;
  }

  return {
    modes,
    courses,
    months: VALID_MONTHS,
    yearMin: Number(settings.allowed_passing_year_min || 1980),
    yearMax: Number(settings.allowed_passing_year_max || 2026),
    requireAadhaar: settings.require_aadhaar === 'true',
    requireSignature: settings.require_signature === 'true',
    portalAcceptingApplications: settings.portal_accepting_applications !== 'false'
  };
}

/**
 * Calculate authoritative OD Fee from MySQL.
 * @param {{ modeOfStudy: string, course: string, monthPass?: string, yearPass: number|string }} params
 * @param {import('mysql2/promise').PoolConnection} [conn]
 */
async function calculateOdFee({ modeOfStudy, course, monthPass, yearPass }, conn = null) {
  const db = conn || pool;

  const cleanMode = String(modeOfStudy || '').trim();
  const cleanCourse = String(course || '').trim().toUpperCase();
  const numericYear = Number(yearPass);

  if (!cleanMode || !cleanCourse || !Number.isInteger(numericYear)) {
    return {
      found: false,
      statusCode: 400,
      message: 'Please select valid Mode of Study, Course, and Year of Passing.'
    };
  }

  if (monthPass) {
    const cleanMonth = String(monthPass).trim();
    const matchedMonth = VALID_MONTHS.find((m) => m.toLowerCase() === cleanMonth.toLowerCase());
    if (!matchedMonth) {
      return {
        found: false,
        statusCode: 400,
        message: 'Invalid Month of Passing. Please select a month from January to December.'
      };
    }
  }

  // 1. Validate Mode + Course combination against DB master table (MODE OF STUDY)
  const [courseRows] = await db.query(
    `SELECT c.id, m.mode_name, c.course_code, c.course_label, c.fee_schedule_group
     FROM courses c
     INNER JOIN modes_of_study m ON m.id = c.mode_id
     WHERE LOWER(m.mode_name) = LOWER(?)
       AND UPPER(c.course_code) = UPPER(?)
       AND c.is_active = 1
       AND m.is_active = 1
     LIMIT 1`,
    [cleanMode, cleanCourse]
  );

  if (courseRows.length === 0) {
    return {
      found: false,
      statusCode: 400,
      message: `Unsupported combination: ${cleanMode} - ${cleanCourse}. Please select a valid Mode of Study and Course.`
    };
  }

  const courseMeta = courseRows[0];

  // 2. Lookup exact active fee record in od_fee_structure
  // For Regular (all 6 courses), fee_schedule_group is 'UG/PG'.
  // For Distance (UG, PG, BED, MPHIL), fee_schedule_group is the exact course_code.
  const [feeRows] = await db.query(
    `SELECT id, mode_of_study, course_group, passed_year, od_fee
     FROM od_fee_structure
     WHERE LOWER(mode_of_study) = LOWER(?)
       AND UPPER(course_group) = UPPER(?)
       AND passed_year = ?
       AND is_active = 1
     LIMIT 1`,
    [courseMeta.mode_name, courseMeta.fee_schedule_group, numericYear]
  );

  if (feeRows.length === 0) {
    return {
      found: false,
      statusCode: 404,
      message: MISSING_FEE_MESSAGE
    };
  }

  const feeRow = feeRows[0];
  const amount = Number(feeRow.od_fee);

  if (!Number.isFinite(amount) || amount <= 0) {
    return {
      found: false,
      statusCode: 404,
      message: MISSING_FEE_MESSAGE
    };
  }

  return {
    found: true,
    feeStructureId: feeRow.id,
    modeOfStudy: courseMeta.mode_name,
    course: courseMeta.course_code,
    courseLabel: courseMeta.course_label,
    feeScheduleGroup: feeRow.course_group,
    yearPass: numericYear,
    odFee: amount
  };
}

module.exports = {
  VALID_MONTHS,
  MISSING_FEE_MESSAGE,
  getModesAndCourses,
  calculateOdFee
};
