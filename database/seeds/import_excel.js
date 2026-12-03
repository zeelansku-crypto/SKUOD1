/**
 * Excel Workbook Importer for sku_convocation_fee_structure.xlsx
 * - Reads all 3 sheets: OD_FEE_COLLECTING, MODE OF STUDY, Student_Details
 * - Normalizes leading/trailing whitespace in headers and cell values
 * - Imports all 10 valid Mode+Course combinations and all 44 OD fee records without altering fee amounts
 * - Supports --dry-run to inspect and validate without writing to MySQL
 */
const path = require('path');
const ExcelJS = require('exceljs');
require('dotenv').config();

const COURSE_LABELS = {
  UG: 'Under Graduate (UG)',
  PG: 'Post Graduate (PG)',
  BTECH: 'Bachelor of Technology (B.Tech)',
  BED: 'Bachelor of Education (B.Ed)',
  MPHIL: 'Master of Philosophy (M.Phil)',
  PHD: 'Doctor of Philosophy (Ph.D)'
};

const REGULAR_SHARED_COURSES = new Set(['UG', 'PG', 'BTECH', 'BED', 'MPHIL', 'PHD']);

function normalizeText(val) {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object' && val.text) return String(val.text).trim();
  return String(val).trim();
}

function normalizeMode(mode) {
  const cleaned = normalizeText(mode);
  if (/^regular$/i.test(cleaned)) return 'Regular';
  if (/^distance$/i.test(cleaned)) return 'Distance';
  return cleaned;
}

function normalizeCourse(course) {
  return normalizeText(course).toUpperCase();
}

/**
 * Parse and validate sku_convocation_fee_structure.xlsx
 */
async function parseWorkbook(workbookPath) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(workbookPath);

  const feeSheet = wb.getWorksheet('OD_FEE_COLLECTING');
  const modeSheet = wb.getWorksheet('MODE OF STUDY');
  const studentSheet = wb.getWorksheet('Student_Details');

  if (!feeSheet || !modeSheet || !studentSheet) {
    throw new Error(
      `Expected worksheets 'OD_FEE_COLLECTING', 'MODE OF STUDY', and 'Student_Details'. Found: ${wb.worksheets
        .map((w) => w.name)
        .join(', ')}`
    );
  }

  // 1. Parse MODE OF STUDY
  const modesSet = new Set();
  const modeCourses = [];
  const modeHeaders = modeSheet.getRow(1).values.slice(1).map(normalizeText);

  modeSheet.eachRow((row, rowNum) => {
    if (rowNum === 1) return;
    const modeName = normalizeMode(row.getCell(1).value);
    const courseCode = normalizeCourse(row.getCell(2).value);
    if (!modeName || !courseCode) return;

    modesSet.add(modeName);
    const feeScheduleGroup =
      modeName === 'Regular' && REGULAR_SHARED_COURSES.has(courseCode) ? 'UG/PG' : courseCode;

    modeCourses.push({
      mode_name: modeName,
      course_code: courseCode,
      course_label: COURSE_LABELS[courseCode] || courseCode,
      fee_schedule_group: feeScheduleGroup
    });
  });

  // 2. Parse OD_FEE_COLLECTING
  const feeHeaders = feeSheet.getRow(1).values.slice(1).map(normalizeText);
  const feeRecords = [];

  feeSheet.eachRow((row, rowNum) => {
    if (rowNum === 1) return;
    const slnoRaw = row.getCell(1).value;
    const modeName = normalizeMode(row.getCell(2).value);
    const courseGroup = normalizeCourse(row.getCell(3).value);
    const passedYear = Number(normalizeText(row.getCell(4).value));
    const odFee = Number(normalizeText(row.getCell(5).value));

    if (!modeName || !courseGroup || !Number.isInteger(passedYear) || Number.isNaN(odFee) || odFee <= 0) {
      throw new Error(`Invalid fee record at row ${rowNum} in OD_FEE_COLLECTING`);
    }

    feeRecords.push({
      slno: slnoRaw ? Number(slnoRaw) : null,
      mode_of_study: modeName,
      course_group: courseGroup,
      passed_year: passedYear,
      od_fee: odFee
    });
  });

  // 3. Parse Student_Details header reference
  const studentHeaders = studentSheet.getRow(1).values.slice(1).map(normalizeText);

  return {
    modeHeaders,
    feeHeaders,
    studentHeaders,
    modes: Array.from(modesSet),
    modeCourses,
    feeRecords
  };
}

async function importExcelToDatabase(options = {}) {
  const dryRun = Boolean(options.dryRun);
  const workbookPath = path.resolve(
    process.cwd(),
    options.workbookPath || process.env.EXCEL_WORKBOOK_PATH || './sku_convocation_fee_structure.xlsx'
  );

  console.log(`[Excel Import] Reading workbook: ${workbookPath}`);
  const parsed = await parseWorkbook(workbookPath);

  console.log(`[Excel Import] Verified MODE OF STUDY: ${parsed.modes.length} modes, ${parsed.modeCourses.length} combinations`);
  console.log(`[Excel Import] Verified OD_FEE_COLLECTING: ${parsed.feeRecords.length} fee records`);
  console.log(`[Excel Import] Verified Student_Details: ${parsed.studentHeaders.length} column headings`);

  if (dryRun) {
    console.log('\n[DRY RUN] Modes & Courses:');
    console.table(parsed.modeCourses);
    console.log('\n[DRY RUN] First 5 & Last 5 Fee Records:');
    console.table([...parsed.feeRecords.slice(0, 5), ...parsed.feeRecords.slice(-5)]);
    console.log('[DRY RUN] Student_Details Columns:', parsed.studentHeaders.join(', '));
    return parsed;
  }

  const { withTransaction } = require('../../config/db');

  await withTransaction(async (conn) => {
    // 1. Upsert modes_of_study
    const modeIdMap = new Map();
    for (const modeName of parsed.modes) {
      await conn.query(
        `INSERT INTO modes_of_study (mode_name, is_active)
         VALUES (?, 1)
         ON DUPLICATE KEY UPDATE is_active = 1`,
        [modeName]
      );
      const [rows] = await conn.query('SELECT id FROM modes_of_study WHERE mode_name = ?', [modeName]);
      modeIdMap.set(modeName, rows[0].id);
    }

    // 2. Upsert courses
    for (const mc of parsed.modeCourses) {
      const modeId = modeIdMap.get(mc.mode_name);
      await conn.query(
        `INSERT INTO courses (mode_id, course_code, course_label, fee_schedule_group, is_active)
         VALUES (?, ?, ?, ?, 1)
         ON DUPLICATE KEY UPDATE
           course_label = VALUES(course_label),
           fee_schedule_group = VALUES(fee_schedule_group),
           is_active = 1`,
        [modeId, mc.course_code, mc.course_label, mc.fee_schedule_group]
      );
    }

    // 3. Upsert od_fee_structure (exact 44 records without changing amounts)
    let insertedOrVerified = 0;
    for (const f of parsed.feeRecords) {
      const modeId = modeIdMap.get(f.mode_of_study);
      if (!modeId) {
        throw new Error(`Unknown mode_of_study '${f.mode_of_study}' in OD_FEE_COLLECTING`);
      }
      await conn.query(
        `INSERT INTO od_fee_structure
           (slno, mode_id, mode_of_study, course_group, passed_year, od_fee, is_active, source_tag)
         VALUES (?, ?, ?, ?, ?, ?, 1, 'EXCEL_IMPORT')
         ON DUPLICATE KEY UPDATE
           slno = VALUES(slno),
           mode_id = VALUES(mode_id)`,
        [f.slno, modeId, f.mode_of_study, f.course_group, f.passed_year, f.od_fee]
      );
      insertedOrVerified++;
    }

    console.log(`[Excel Import] Committed ${insertedOrVerified} fee records and ${parsed.modeCourses.length} mode/course pairs to MySQL.`);
  });

  return parsed;
}

if (require.main === module) {
  const dryRun = process.argv.includes('--dry-run');
  importExcelToDatabase({ dryRun })
    .then(() => {
      process.exit(0);
    })
    .catch((err) => {
      console.error('[Excel Import] Failed:', err.message);
      process.exit(1);
    });
}

module.exports = { parseWorkbook, importExcelToDatabase };
