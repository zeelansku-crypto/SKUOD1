/**
 * Excel & CSV Import/Export Service
 * - Downloadable Excel template matching exact 40 Student_Details columns
 * - Transactional Bulk Import (.xlsx and .csv) with row-level validation & duplicate reporting
 * - Filtered Excel (.xlsx) & CSV (.csv) exports for Applications & Payments
 */
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const validator = require('validator');
const { pool, withTransaction } = require('../config/db');
const { encryptAadhaar, maskAadhaar } = require('../utils/crypto');
const { recordAdminAudit } = require('./auditService');

const STUDENT_DETAILS_COLUMNS = [
  'application_id', 'MODE_OF_STUDY', 'COURSE', 'student_htno', 'MONTH_PASS', 'YEAR_PASS',
  'OD_AMOUNT', 'NAME', 'GENDER', 'DOB', 'FATHER_NAME', 'STUDENT_AADHAR', 'CATEGORY',
  'MOBILE', 'MAILID', 'POSTAL_ADDRESS', 'COLLEGE', 'GROUPNAME', 'SECOND_LANGUAGE', 'MEDIUM',
  'PART1_CLASS', 'PART1_MONTH', 'PART1_YEAR', 'PART1_GRADE',
  'PART2_CLASS', 'PART2_MONTH', 'PART2_YEAR', 'PART2_GRADE',
  'PART3_CLASS', 'PART3_MONTH', 'PART3_YEAR', 'PART3_GRADE',
  'gateway_order_id', 'gateway_payment_id', 'Amount', 'payment_status',
  'payment_date', 'transaction_reference', 'Student_photo', 'Remarks'
];

function cleanCell(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) {
    return v.toISOString().slice(0, 10);
  }
  if (typeof v === 'object' && v.text) return String(v.text).trim();
  return String(v).trim();
}

function normalizePaymentStatus(raw) {
  const s = String(raw || '').trim().toUpperCase().replace(/\s+/g, '_');
  if (['PAYMENT_SUCCESSFUL', 'PAID', 'SUCCESS', 'CAPTURED'].includes(s)) return 'PAYMENT_SUCCESSFUL';
  if (['PAYMENT_FAILED', 'FAILED'].includes(s)) return 'PAYMENT_FAILED';
  if (['PAYMENT_PENDING'].includes(s)) return 'PAYMENT_PENDING';
  return 'PENDING';
}

async function streamImportTemplate(res) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Student_Details');

  ws.columns = STUDENT_DETAILS_COLUMNS.map((col) => ({
    header: col,
    key: col,
    width: Math.max(15, col.length + 4)
  }));
  ws.getRow(1).font = { bold: true };

  // Add one clearly labeled sample row
  ws.addRow({
    application_id: 'SKUOD202600000001',
    MODE_OF_STUDY: 'Regular',
    COURSE: 'UG',
    student_htno: '19001A0101',
    MONTH_PASS: 'April',
    YEAR_PASS: 2022,
    OD_AMOUNT: 3000,
    NAME: 'SAMPLE STUDENT NAME',
    GENDER: 'Male',
    DOB: '2000-05-15',
    FATHER_NAME: 'SAMPLE FATHER NAME',
    STUDENT_AADHAR: '',
    CATEGORY: 'OC',
    MOBILE: '9876543210',
    MAILID: 'student@example.com',
    POSTAL_ADDRESS: 'D.No 1-2-3, Main Road, Ananthapuramu, AP - 515001',
    COLLEGE: 'SKU College of Arts, Ananthapuramu',
    GROUPNAME: 'B.Sc (MPCS)',
    SECOND_LANGUAGE: 'Telugu',
    MEDIUM: 'English',
    PART1_CLASS: 'First Class',
    PART1_MONTH: 'April',
    PART1_YEAR: '2022',
    PART1_GRADE: 'A',
    PART2_CLASS: 'First Class',
    PART2_MONTH: 'April',
    PART2_YEAR: '2022',
    PART2_GRADE: 'A',
    PART3_CLASS: 'First Class',
    PART3_MONTH: 'April',
    PART3_YEAR: '2022',
    PART3_GRADE: 'A',
    gateway_order_id: '',
    gateway_payment_id: '',
    Amount: '',
    payment_status: 'PENDING',
    payment_date: '',
    transaction_reference: '',
    Student_photo: '',
    Remarks: 'Sample row — replace with actual records before importing'
  });

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="SKU_Student_Details_Import_Template.xlsx"');
  await wb.xlsx.write(res);
  res.end();
}

/**
 * Bulk import students from .xlsx or .csv inside a MySQL transaction.
 */
async function importStudentDataFile(filePath, adminUserId, req) {
  const ext = path.extname(filePath).toLowerCase();
  const wb = new ExcelJS.Workbook();

  let worksheet;
  if (ext === '.csv') {
    worksheet = await wb.csv.readFile(filePath);
  } else {
    await wb.xlsx.readFile(filePath);
    worksheet = wb.getWorksheet('Student_Details') || wb.worksheets[0];
  }

  if (!worksheet) {
    throw new Error('Could not find a readable worksheet in the uploaded file.');
  }

  // Map normalized header names -> column index
  const headerMap = new Map();
  const headerRow = worksheet.getRow(1);
  headerRow.eachCell((cell, colNumber) => {
    const h = cleanCell(cell.value);
    if (h) headerMap.set(h.toLowerCase(), colNumber);
  });

  const requiredCols = ['application_id', 'mode_of_study', 'course', 'student_htno', 'name', 'year_pass', 'od_amount'];
  const missingCols = requiredCols.filter((c) => !headerMap.has(c));
  if (missingCols.length > 0) {
    throw new Error(`Missing required column(s): ${missingCols.join(', ')}`);
  }

  const getVal = (row, colName) => {
    const idx = headerMap.get(colName.toLowerCase());
    if (!idx) return '';
    return cleanCell(row.getCell(idx).value);
  };

  const rowsToProcess = [];
  worksheet.eachRow((row, rowNum) => {
    if (rowNum === 1) return;
    const appId = getVal(row, 'application_id');
    const name = getVal(row, 'NAME');
    if (!appId && !name) return; // skip blank trailing lines

    rowsToProcess.push({
      rowNum,
      application_id: appId,
      MODE_OF_STUDY: /^regular$/i.test(getVal(row, 'MODE_OF_STUDY'))
        ? 'Regular'
        : /^distance$/i.test(getVal(row, 'MODE_OF_STUDY'))
          ? 'Distance'
          : getVal(row, 'MODE_OF_STUDY'),
      COURSE: getVal(row, 'COURSE').toUpperCase(),
      student_htno: getVal(row, 'student_htno').toUpperCase(),
      MONTH_PASS: getVal(row, 'MONTH_PASS') || 'April',
      YEAR_PASS: Number(getVal(row, 'YEAR_PASS')),
      OD_AMOUNT: Number(getVal(row, 'OD_AMOUNT')),
      NAME: name,
      GENDER: getVal(row, 'GENDER') || 'Other',
      DOB: getVal(row, 'DOB') || '2000-01-01',
      FATHER_NAME: getVal(row, 'FATHER_NAME') || '-',
      STUDENT_AADHAR: getVal(row, 'STUDENT_AADHAR').replace(/\D/g, ''),
      CATEGORY: getVal(row, 'CATEGORY') || 'Other',
      MOBILE: getVal(row, 'MOBILE'),
      MAILID: getVal(row, 'MAILID').toLowerCase(),
      POSTAL_ADDRESS: getVal(row, 'POSTAL_ADDRESS') || '-',
      COLLEGE: getVal(row, 'COLLEGE') || '-',
      GROUPNAME: getVal(row, 'GROUPNAME') || null,
      SECOND_LANGUAGE: getVal(row, 'SECOND_LANGUAGE') || null,
      MEDIUM: getVal(row, 'MEDIUM') || null,
      PART1_CLASS: getVal(row, 'PART1_CLASS') || null,
      PART1_MONTH: getVal(row, 'PART1_MONTH') || null,
      PART1_YEAR: getVal(row, 'PART1_YEAR') || null,
      PART1_GRADE: getVal(row, 'PART1_GRADE') || null,
      PART2_CLASS: getVal(row, 'PART2_CLASS') || null,
      PART2_MONTH: getVal(row, 'PART2_MONTH') || null,
      PART2_YEAR: getVal(row, 'PART2_YEAR') || null,
      PART2_GRADE: getVal(row, 'PART2_GRADE') || null,
      PART3_CLASS: getVal(row, 'PART3_CLASS') || null,
      PART3_MONTH: getVal(row, 'PART3_MONTH') || null,
      PART3_YEAR: getVal(row, 'PART3_YEAR') || null,
      PART3_GRADE: getVal(row, 'PART3_GRADE') || null,
      gateway_order_id: getVal(row, 'gateway_order_id') || null,
      gateway_payment_id: getVal(row, 'gateway_payment_id') || null,
      Amount: getVal(row, 'Amount') ? Number(getVal(row, 'Amount')) : null,
      payment_status: normalizePaymentStatus(getVal(row, 'payment_status')),
      payment_date: getVal(row, 'payment_date') || null,
      transaction_reference: getVal(row, 'transaction_reference') || null,
      Student_photo: getVal(row, 'Student_photo') || null,
      Remarks: getVal(row, 'Remarks') || null
    });
  });

  let importedCount = 0;
  let duplicateCount = 0;
  let invalidCount = 0;
  const errors = [];

  await withTransaction(async (conn) => {
    const seenInFile = new Set();

    for (const r of rowsToProcess) {
      const rowErrs = [];
      if (!r.application_id) rowErrs.push('application_id missing');
      if (!['Regular', 'Distance'].includes(r.MODE_OF_STUDY)) rowErrs.push(`invalid MODE_OF_STUDY '${r.MODE_OF_STUDY}'`);
      if (!r.COURSE) rowErrs.push('COURSE missing');
      if (!r.student_htno) rowErrs.push('student_htno missing');
      if (!r.NAME) rowErrs.push('NAME missing');
      if (!Number.isInteger(r.YEAR_PASS) || r.YEAR_PASS < 1950 || r.YEAR_PASS > 2100) rowErrs.push('invalid YEAR_PASS');
      if (!Number.isFinite(r.OD_AMOUNT) || r.OD_AMOUNT <= 0) rowErrs.push('invalid OD_AMOUNT');
      if (r.MAILID && !validator.isEmail(r.MAILID)) rowErrs.push('invalid MAILID');

      if (rowErrs.length > 0) {
        invalidCount++;
        if (errors.length < 100) {
          errors.push({ row: r.rowNum, application_id: r.application_id, error: rowErrs.join('; ') });
        }
        continue;
      }

      if (seenInFile.has(r.application_id)) {
        duplicateCount++;
        if (errors.length < 100) {
          errors.push({ row: r.rowNum, application_id: r.application_id, error: 'Duplicate application_id in uploaded file' });
        }
        continue;
      }
      seenInFile.add(r.application_id);

      const [existing] = await conn.query(
        'SELECT id FROM student_applications WHERE application_id = ? LIMIT 1',
        [r.application_id]
      );
      if (existing.length > 0) {
        duplicateCount++;
        if (errors.length < 100) {
          errors.push({ row: r.rowNum, application_id: r.application_id, error: 'Already exists in database' });
        }
        continue;
      }

      const { encrypted: encAadhaar, last4 } = encryptAadhaar(r.STUDENT_AADHAR);
      const isPaid = r.payment_status === 'PAYMENT_SUCCESSFUL';
      const appStatus = isPaid ? 'APPLICATION_LOCKED' : 'SUBMITTED';

      await conn.query(
        `INSERT INTO student_applications (
          student_user_id, application_id, MODE_OF_STUDY, COURSE, student_htno,
          MONTH_PASS, YEAR_PASS, OD_AMOUNT, NAME, GENDER, DOB, FATHER_NAME,
          STUDENT_AADHAR, aadhaar_last4, CATEGORY, MOBILE, MAILID, POSTAL_ADDRESS,
          COLLEGE, GROUPNAME, SECOND_LANGUAGE, MEDIUM,
          PART1_CLASS, PART1_MONTH, PART1_YEAR, PART1_GRADE,
          PART2_CLASS, PART2_MONTH, PART2_YEAR, PART2_GRADE,
          PART3_CLASS, PART3_MONTH, PART3_YEAR, PART3_GRADE,
          gateway_order_id, gateway_payment_id, Amount, payment_status, payment_date,
          transaction_reference, Student_photo, Remarks,
          application_status, payment_locked, fee_snapshot_at, submitted_at
        ) VALUES (
          NULL, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?,
          ?, ?, NOW(), NOW()
        )`,
        [
          r.application_id, r.MODE_OF_STUDY, r.COURSE, r.student_htno,
          r.MONTH_PASS, r.YEAR_PASS, r.OD_AMOUNT, r.NAME, r.GENDER, r.DOB, r.FATHER_NAME,
          encAadhaar, last4, r.CATEGORY, r.MOBILE || '0000000000', r.MAILID || 'imported@skuniversity.ac.in',
          r.POSTAL_ADDRESS, r.COLLEGE, r.GROUPNAME, r.SECOND_LANGUAGE, r.MEDIUM,
          r.PART1_CLASS, r.PART1_MONTH, r.PART1_YEAR, r.PART1_GRADE,
          r.PART2_CLASS, r.PART2_MONTH, r.PART2_YEAR, r.PART2_GRADE,
          r.PART3_CLASS, r.PART3_MONTH, r.PART3_YEAR, r.PART3_GRADE,
          r.gateway_order_id, r.gateway_payment_id, r.Amount, r.payment_status, r.payment_date || null,
          r.transaction_reference, r.Student_photo, r.Remarks,
          appStatus, isPaid ? 1 : 0
        ]
      );
      importedCount++;
    }

    await recordAdminAudit(conn, {
      adminUserId,
      action: 'BULK_IMPORT_STUDENTS',
      entityType: 'student_applications',
      entityId: path.basename(filePath),
      afterObj: { totalRecords: rowsToProcess.length, importedCount, duplicateCount, invalidCount },
      req
    });
  });

  // Cleanup temp uploaded file
  try {
    fs.unlinkSync(filePath);
  } catch (_e) {
    // ignore cleanup error
  }

  return {
    totalRecords: rowsToProcess.length,
    importedCount,
    duplicateCount,
    invalidCount,
    errors
  };
}

/**
 * Export filtered applications or payment reports to Excel (.xlsx) or CSV (.csv).
 */
async function streamExportApplications(query, res) {
  const format = String(query.format || 'xlsx').toLowerCase() === 'csv' ? 'csv' : 'xlsx';
  const reportType = String(query.reportType || 'applications').toLowerCase();

  const clauses = [];
  const params = [];
  if (query.mode) {
    clauses.push('MODE_OF_STUDY = ?');
    params.push(String(query.mode).trim());
  }
  if (query.course) {
    clauses.push('COURSE = ?');
    params.push(String(query.course).trim().toUpperCase());
  }
  if (query.yearPass) {
    clauses.push('YEAR_PASS = ?');
    params.push(Number(query.yearPass));
  }
  if (query.paymentStatus) {
    clauses.push('payment_status = ?');
    params.push(String(query.paymentStatus).trim().toUpperCase());
  }
  if (query.applicationStatus) {
    clauses.push('application_status = ?');
    params.push(String(query.applicationStatus).trim().toUpperCase());
  }
  if (query.fromDate) {
    clauses.push('DATE(created_at) >= ?');
    params.push(String(query.fromDate).trim());
  }
  if (query.toDate) {
    clauses.push('DATE(created_at) <= ?');
    params.push(String(query.toDate).trim());
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';

  const [rows] = await pool.query(
    `SELECT * FROM student_applications ${whereSql} ORDER BY created_at DESC`,
    params
  );

  const wb = new ExcelJS.Workbook();
  const sheetName = reportType === 'payments' ? 'Payment_Report' : 'Student_Details';
  const ws = wb.addWorksheet(sheetName);

  if (reportType === 'payments') {
    ws.columns = [
      { header: 'application_id', key: 'application_id', width: 20 },
      { header: 'NAME', key: 'NAME', width: 24 },
      { header: 'student_htno', key: 'student_htno', width: 16 },
      { header: 'MODE_OF_STUDY', key: 'MODE_OF_STUDY', width: 14 },
      { header: 'COURSE', key: 'COURSE', width: 12 },
      { header: 'YEAR_PASS', key: 'YEAR_PASS', width: 12 },
      { header: 'OD_AMOUNT', key: 'OD_AMOUNT', width: 14 },
      { header: 'Amount', key: 'Amount', width: 14 },
      { header: 'payment_status', key: 'payment_status', width: 20 },
      { header: 'gateway_order_id', key: 'gateway_order_id', width: 24 },
      { header: 'gateway_payment_id', key: 'gateway_payment_id', width: 24 },
      { header: 'payment_date', key: 'payment_date', width: 20 },
      { header: 'transaction_reference', key: 'transaction_reference', width: 24 },
      { header: 'application_status', key: 'application_status', width: 20 }
    ];
    for (const r of rows) {
      ws.addRow(r);
    }
  } else {
    ws.columns = [
      ...STUDENT_DETAILS_COLUMNS.map((c) => ({ header: c, key: c, width: 18 })),
      { header: 'application_status', key: 'application_status', width: 20 }
    ];
    for (const r of rows) {
      ws.addRow({
        ...r,
        STUDENT_AADHAR: maskAadhaar(r.aadhaar_last4)
      });
    }
  }

  ws.getRow(1).font = { bold: true };
  const stamp = new Date().toISOString().slice(0, 10);
  const baseName = `SKU_OD_${reportType}_${stamp}`;

  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${baseName}.csv"`);
    await wb.csv.write(res);
    res.end();
  } else {
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${baseName}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  }
}

module.exports = {
  STUDENT_DETAILS_COLUMNS,
  streamImportTemplate,
  importStudentDataFile,
  streamExportApplications
};
