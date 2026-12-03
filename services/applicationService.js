/**
 * Student OD Application Service
 * - Generates unique Application ID (SKUOD2026XXXXXXXX)
 * - Validates all 40 Student_Details fields with conditional academic rules
 * - Calculates & snapshots OD_AMOUNT from MySQL (never trusts client fee)
 * - Enforces payment_locked = 1 immutability for student edits
 */
const crypto = require('crypto');
const validator = require('validator');
const { pool, withTransaction } = require('../config/db');
const { calculateOdFee, VALID_MONTHS } = require('./feeService');
const { encryptAadhaar, maskAadhaar } = require('../utils/crypto');
const { recordStatusHistory } = require('./auditService');

const ALLOWED_GENDERS = new Set(['Male', 'Female', 'Other']);
const ALLOWED_CATEGORIES = new Set(['OC', 'BC-A', 'BC-B', 'BC-C', 'BC-D', 'BC-E', 'SC', 'ST', 'EWS', 'Other']);

function cleanStr(val, maxLen = 255) {
  if (val === null || val === undefined) return '';
  return String(val).trim().slice(0, maxLen);
}

async function getUniversityPolicy(connOrPool = pool) {
  const [rows] = await connOrPool.query(
    `SELECT setting_key, setting_value FROM university_settings`
  );
  const map = {};
  for (const r of rows) map[r.setting_key] = r.setting_value;
  return {
    requireAadhaar: map.require_aadhaar === 'true',
    requireSignature: map.require_signature === 'true',
    portalOpen: map.portal_accepting_applications !== 'false',
    yearPrefix: map.convocation_year_prefix || '2026'
  };
}

async function generateUniqueApplicationId(conn, yearPrefix = '2026') {
  for (let attempt = 0; attempt < 15; attempt++) {
    const rand8 = String(crypto.randomInt(10000000, 99999999));
    const candidate = `SKUOD${yearPrefix}${rand8}`;
    const [rows] = await conn.query(
      'SELECT id FROM student_applications WHERE application_id = ? LIMIT 1',
      [candidate]
    );
    if (rows.length === 0) return candidate;
  }
  throw new Error('Failed to generate a unique Application ID. Please retry.');
}

function validateApplicationPayload(body, policy, isDraft = false) {
  const errors = [];

  const MODE_OF_STUDY = cleanStr(body.MODE_OF_STUDY, 50);
  const COURSE = cleanStr(body.COURSE, 50).toUpperCase();
  const MONTH_PASS = cleanStr(body.MONTH_PASS, 20);
  const YEAR_PASS = Number(body.YEAR_PASS);

  const student_htno = cleanStr(body.student_htno, 50).toUpperCase();
  const NAME = cleanStr(body.NAME, 150);
  const GENDER = cleanStr(body.GENDER, 20);
  const DOB = cleanStr(body.DOB, 20);
  const FATHER_NAME = cleanStr(body.FATHER_NAME, 150);
  const STUDENT_AADHAR_RAW = cleanStr(body.STUDENT_AADHAR, 20).replace(/\s+/g, '');
  const CATEGORY = cleanStr(body.CATEGORY, 50);
  const MOBILE = cleanStr(body.MOBILE, 15);
  const MAILID = cleanStr(body.MAILID, 150).toLowerCase();
  const POSTAL_ADDRESS = cleanStr(body.POSTAL_ADDRESS, 1000);
  const COLLEGE = cleanStr(body.COLLEGE, 200);
  const GROUPNAME = cleanStr(body.GROUPNAME, 150);
  const SECOND_LANGUAGE = cleanStr(body.SECOND_LANGUAGE, 100);
  const MEDIUM = cleanStr(body.MEDIUM, 50);

  const PART1_CLASS = cleanStr(body.PART1_CLASS, 50);
  const PART1_MONTH = cleanStr(body.PART1_MONTH, 20);
  const PART1_YEAR = cleanStr(body.PART1_YEAR, 10);
  const PART1_GRADE = cleanStr(body.PART1_GRADE, 30);

  const PART2_CLASS = cleanStr(body.PART2_CLASS, 50);
  const PART2_MONTH = cleanStr(body.PART2_MONTH, 20);
  const PART2_YEAR = cleanStr(body.PART2_YEAR, 10);
  const PART2_GRADE = cleanStr(body.PART2_GRADE, 30);

  const PART3_CLASS = cleanStr(body.PART3_CLASS, 50);
  const PART3_MONTH = cleanStr(body.PART3_MONTH, 20);
  const PART3_YEAR = cleanStr(body.PART3_YEAR, 10);
  const PART3_GRADE = cleanStr(body.PART3_GRADE, 30);

  const Remarks = cleanStr(body.Remarks, 500);

  // First 4 mandatory fields always validated
  if (!MODE_OF_STUDY) errors.push('Mode of Study is required.');
  if (!COURSE) errors.push('Course is required.');
  const matchedMonth = VALID_MONTHS.find((m) => m.toLowerCase() === MONTH_PASS.toLowerCase());
  if (!matchedMonth) errors.push('Month of Passing must be January to December.');
  if (!Number.isInteger(YEAR_PASS) || YEAR_PASS < 1950 || YEAR_PASS > 2100) {
    errors.push('Valid Year of Passing is required.');
  }

  // Personal & academic fields
  if (!student_htno) errors.push('Student Hall Ticket Number is required.');
  if (!NAME || NAME.length < 2) errors.push('Student Name is required.');
  if (!ALLOWED_GENDERS.has(GENDER)) errors.push('Please select a valid Gender.');
  if (!DOB || !validator.isDate(DOB, { format: 'YYYY-MM-DD', strictMode: true })) {
    errors.push('Valid Date of Birth (YYYY-MM-DD) is required.');
  }
  if (!FATHER_NAME || FATHER_NAME.length < 2) errors.push("Father's Name is required.");

  if (STUDENT_AADHAR_RAW) {
    if (!/^\d{12}$/.test(STUDENT_AADHAR_RAW)) {
      errors.push('Aadhaar Number must be exactly 12 digits.');
    }
  } else if (policy.requireAadhaar && !isDraft) {
    errors.push('Aadhaar Number is required as per University policy.');
  }

  if (!ALLOWED_CATEGORIES.has(CATEGORY)) errors.push('Please select a valid Category.');
  if (!/^[6-9]\d{9}$/.test(MOBILE)) errors.push('Valid 10-digit Mobile Number is required.');
  if (!validator.isEmail(MAILID)) errors.push('Valid Email Address is required.');
  if (!POSTAL_ADDRESS || POSTAL_ADDRESS.length < 10) {
    errors.push('Complete Postal Address (at least 10 characters) is required.');
  }
  if (!COLLEGE || COLLEGE.length < 2) errors.push('College Name is required.');

  // Conditional academic validation:
  // Part 1 is required for all courses when submitting;
  // Part 2 & Part 3 are required for UG courses when submitting, optional for PG/BTECH/BED/MPHIL/PHD.
  if (!isDraft) {
    if (!PART1_CLASS || !PART1_MONTH || !PART1_YEAR) {
      errors.push('Part 1 Class, Month, and Year are required.');
    }
    if (COURSE === 'UG') {
      if (!GROUPNAME) errors.push('Group Name is required for UG courses.');
      if (!PART2_CLASS || !PART2_MONTH || !PART2_YEAR) {
        errors.push('Part 2 Class, Month, and Year are required for UG courses.');
      }
      if (!PART3_CLASS || !PART3_MONTH || !PART3_YEAR) {
        errors.push('Part 3 Class, Month, and Year are required for UG courses.');
      }
    }
  }

  return {
    errors,
    data: {
      MODE_OF_STUDY,
      COURSE,
      student_htno,
      MONTH_PASS: matchedMonth || MONTH_PASS,
      YEAR_PASS,
      NAME,
      GENDER,
      DOB,
      FATHER_NAME,
      STUDENT_AADHAR_RAW,
      CATEGORY,
      MOBILE,
      MAILID,
      POSTAL_ADDRESS,
      COLLEGE,
      GROUPNAME: GROUPNAME || null,
      SECOND_LANGUAGE: SECOND_LANGUAGE || null,
      MEDIUM: MEDIUM || null,
      PART1_CLASS: PART1_CLASS || null,
      PART1_MONTH: PART1_MONTH || null,
      PART1_YEAR: PART1_YEAR || null,
      PART1_GRADE: PART1_GRADE || null,
      PART2_CLASS: PART2_CLASS || null,
      PART2_MONTH: PART2_MONTH || null,
      PART2_YEAR: PART2_YEAR || null,
      PART2_GRADE: PART2_GRADE || null,
      PART3_CLASS: PART3_CLASS || null,
      PART3_MONTH: PART3_MONTH || null,
      PART3_YEAR: PART3_YEAR || null,
      PART3_GRADE: PART3_GRADE || null,
      Remarks: Remarks || null
    }
  };
}

/**
 * Strip encrypted Aadhaar ciphertext and present safe masked Aadhaar to clients.
 */
function sanitizeApplicationForClient(row, includeFullAadhaar = false) {
  if (!row) return null;
  const copy = { ...row };
  const masked = maskAadhaar(copy.aadhaar_last4);
  if (!includeFullAadhaar) {
    copy.STUDENT_AADHAR = masked;
  }
  copy.aadhaar_masked = masked;
  return copy;
}

async function createStudentApplication(studentUserId, body) {
  const isDraft = body.saveAs === 'DRAFT';

  return withTransaction(async (conn) => {
    const policy = await getUniversityPolicy(conn);
    if (!policy.portalOpen) {
      const err = new Error('The University portal is currently not accepting new OD applications.');
      err.statusCode = 403;
      throw err;
    }

    const { errors, data } = validateApplicationPayload(body, policy, isDraft);
    if (errors.length > 0) {
      const err = new Error(errors.join(' '));
      err.statusCode = 400;
      throw err;
    }

    // Authoritative backend OD fee calculation
    const feeResult = await calculateOdFee(
      {
        modeOfStudy: data.MODE_OF_STUDY,
        course: data.COURSE,
        monthPass: data.MONTH_PASS,
        yearPass: data.YEAR_PASS
      },
      conn
    );

    if (!feeResult.found) {
      const err = new Error(feeResult.message);
      err.statusCode = feeResult.statusCode || 422;
      throw err;
    }

    const applicationId = await generateUniqueApplicationId(conn, policy.yearPrefix);
    const { encrypted: encAadhaar, last4 } = encryptAadhaar(data.STUDENT_AADHAR_RAW);
    const initialStatus = isDraft ? 'DRAFT' : 'SUBMITTED';

    const [insertRes] = await conn.query(
      `INSERT INTO student_applications (
        student_user_id, application_id, MODE_OF_STUDY, COURSE, student_htno,
        MONTH_PASS, YEAR_PASS, OD_AMOUNT, NAME, GENDER, DOB, FATHER_NAME,
        STUDENT_AADHAR, aadhaar_last4, CATEGORY, MOBILE, MAILID, POSTAL_ADDRESS,
        COLLEGE, GROUPNAME, SECOND_LANGUAGE, MEDIUM,
        PART1_CLASS, PART1_MONTH, PART1_YEAR, PART1_GRADE,
        PART2_CLASS, PART2_MONTH, PART2_YEAR, PART2_GRADE,
        PART3_CLASS, PART3_MONTH, PART3_YEAR, PART3_GRADE,
        payment_status, Remarks, application_status, payment_locked, fee_snapshot_at, submitted_at
      ) VALUES (
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        'PENDING', ?, ?, 0, NOW(), ?
      )`,
      [
        studentUserId,
        applicationId,
        feeResult.modeOfStudy,
        feeResult.course,
        data.student_htno,
        data.MONTH_PASS,
        feeResult.yearPass,
        feeResult.odFee,
        data.NAME,
        data.GENDER,
        data.DOB,
        data.FATHER_NAME,
        encAadhaar,
        last4,
        data.CATEGORY,
        data.MOBILE,
        data.MAILID,
        data.POSTAL_ADDRESS,
        data.COLLEGE,
        data.GROUPNAME,
        data.SECOND_LANGUAGE,
        data.MEDIUM,
        data.PART1_CLASS,
        data.PART1_MONTH,
        data.PART1_YEAR,
        data.PART1_GRADE,
        data.PART2_CLASS,
        data.PART2_MONTH,
        data.PART2_YEAR,
        data.PART2_GRADE,
        data.PART3_CLASS,
        data.PART3_MONTH,
        data.PART3_YEAR,
        data.PART3_GRADE,
        data.Remarks,
        initialStatus,
        isDraft ? null : new Date()
      ]
    );

    const dbId = insertRes.insertId;
    await recordStatusHistory(conn, {
      applicationDbId: dbId,
      oldStatus: null,
      newStatus: initialStatus,
      changedByRole: 'STUDENT',
      changedById: studentUserId,
      remarks: isDraft ? 'Application draft saved' : 'Application submitted by student'
    });

    const [rows] = await conn.query('SELECT * FROM student_applications WHERE id = ?', [dbId]);
    return sanitizeApplicationForClient(rows[0], false);
  });
}

async function updateStudentApplication(studentUserId, applicationId, body) {
  const isDraft = body.saveAs === 'DRAFT';

  return withTransaction(async (conn) => {
    const [existingRows] = await conn.query(
      'SELECT * FROM student_applications WHERE application_id = ? AND student_user_id = ? FOR UPDATE',
      [applicationId, studentUserId]
    );

    if (existingRows.length === 0) {
      const err = new Error('Application not found.');
      err.statusCode = 404;
      throw err;
    }

    const existing = existingRows[0];
    if (existing.payment_locked === 1 || existing.payment_status === 'PAYMENT_SUCCESSFUL') {
      const err = new Error(
        'This application is locked after successful payment and cannot be edited. Please contact University Administration for authorized corrections.'
      );
      err.statusCode = 403;
      throw err;
    }

    const policy = await getUniversityPolicy(conn);
    const { errors, data } = validateApplicationPayload(body, policy, isDraft);
    if (errors.length > 0) {
      const err = new Error(errors.join(' '));
      err.statusCode = 400;
      throw err;
    }

    // Re-calculate authoritative OD fee from MySQL
    const feeResult = await calculateOdFee(
      {
        modeOfStudy: data.MODE_OF_STUDY,
        course: data.COURSE,
        monthPass: data.MONTH_PASS,
        yearPass: data.YEAR_PASS
      },
      conn
    );

    if (!feeResult.found) {
      const err = new Error(feeResult.message);
      err.statusCode = feeResult.statusCode || 422;
      throw err;
    }

    // Preserve existing encrypted Aadhaar if student did not re-enter a new 12-digit value
    let encAadhaar = existing.STUDENT_AADHAR;
    let last4 = existing.aadhaar_last4;
    if (data.STUDENT_AADHAR_RAW) {
      const enc = encryptAadhaar(data.STUDENT_AADHAR_RAW);
      encAadhaar = enc.encrypted;
      last4 = enc.last4;
    }

    const newStatus = isDraft ? 'DRAFT' : 'SUBMITTED';

    await conn.query(
      `UPDATE student_applications SET
        MODE_OF_STUDY = ?, COURSE = ?, student_htno = ?, MONTH_PASS = ?, YEAR_PASS = ?,
        OD_AMOUNT = ?, fee_snapshot_at = NOW(),
        NAME = ?, GENDER = ?, DOB = ?, FATHER_NAME = ?,
        STUDENT_AADHAR = ?, aadhaar_last4 = ?, CATEGORY = ?, MOBILE = ?, MAILID = ?,
        POSTAL_ADDRESS = ?, COLLEGE = ?, GROUPNAME = ?, SECOND_LANGUAGE = ?, MEDIUM = ?,
        PART1_CLASS = ?, PART1_MONTH = ?, PART1_YEAR = ?, PART1_GRADE = ?,
        PART2_CLASS = ?, PART2_MONTH = ?, PART2_YEAR = ?, PART2_GRADE = ?,
        PART3_CLASS = ?, PART3_MONTH = ?, PART3_YEAR = ?, PART3_GRADE = ?,
        Remarks = ?, application_status = ?,
        submitted_at = COALESCE(submitted_at, ?)
       WHERE id = ?`,
      [
        feeResult.modeOfStudy,
        feeResult.course,
        data.student_htno,
        data.MONTH_PASS,
        feeResult.yearPass,
        feeResult.odFee,
        data.NAME,
        data.GENDER,
        data.DOB,
        data.FATHER_NAME,
        encAadhaar,
        last4,
        data.CATEGORY,
        data.MOBILE,
        data.MAILID,
        data.POSTAL_ADDRESS,
        data.COLLEGE,
        data.GROUPNAME,
        data.SECOND_LANGUAGE,
        data.MEDIUM,
        data.PART1_CLASS,
        data.PART1_MONTH,
        data.PART1_YEAR,
        data.PART1_GRADE,
        data.PART2_CLASS,
        data.PART2_MONTH,
        data.PART2_YEAR,
        data.PART2_GRADE,
        data.PART3_CLASS,
        data.PART3_MONTH,
        data.PART3_YEAR,
        data.PART3_GRADE,
        data.Remarks,
        newStatus,
        isDraft ? null : new Date(),
        existing.id
      ]
    );

    if (existing.application_status !== newStatus) {
      await recordStatusHistory(conn, {
        applicationDbId: existing.id,
        oldStatus: existing.application_status,
        newStatus,
        changedByRole: 'STUDENT',
        changedById: studentUserId,
        remarks: isDraft ? 'Application draft updated' : 'Application updated and submitted for payment'
      });
    }

    const [updatedRows] = await conn.query('SELECT * FROM student_applications WHERE id = ?', [existing.id]);
    return sanitizeApplicationForClient(updatedRows[0], false);
  });
}

module.exports = {
  getUniversityPolicy,
  sanitizeApplicationForClient,
  createStudentApplication,
  updateStudentApplication
};
