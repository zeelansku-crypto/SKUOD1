/**
 * Phase 10 Performance Benchmark — 15,000 Student Applications Scale Test
 * Usage:
 *   node tests/seed_15k_benchmark.js          # Seeds 15,000 synthetic records & benchmarks key queries
 *   node tests/seed_15k_benchmark.js --cleanup # Removes synthetic benchmark records
 */
require('dotenv').config();
const { pool } = require('../config/db');

const TOTAL_RECORDS = 15000;
const BATCH_SIZE = 500;
const PREFIX = 'SKUOD2026BENCH';

async function cleanup() {
  const [res] = await pool.query('DELETE FROM student_applications WHERE application_id LIKE ?', [`${PREFIX}%`]);
  console.log(`[Benchmark Cleanup] Removed ${res.affectedRows} synthetic records.`);
}

async function seedAndBenchmark() {
  console.log(`[Benchmark] Seeding ${TOTAL_RECORDS} synthetic student applications in batches of ${BATCH_SIZE}...`);
  const modes = ['Regular', 'Distance'];
  const regCourses = ['UG', 'PG', 'BTECH', 'BED', 'MPHIL', 'PHD'];
  const distCourses = ['UG', 'PG', 'BED', 'MPHIL'];
  const payStatuses = ['PAYMENT_SUCCESSFUL', 'PAYMENT_SUCCESSFUL', 'PAYMENT_SUCCESSFUL', 'PAYMENT_PENDING', 'PAYMENT_FAILED'];

  const startSeed = Date.now();
  for (let offset = 0; offset < TOTAL_RECORDS; offset += BATCH_SIZE) {
    const values = [];
    for (let i = 0; i < BATCH_SIZE; i++) {
      const idx = offset + i + 1;
      const mode = idx % 4 === 0 ? modes[1] : modes[0];
      const course = mode === 'Regular' ? regCourses[idx % regCourses.length] : distCourses[idx % distCourses.length];
      const year = mode === 'Regular' ? 1983 + (idx % 40) : 2025;
      const fee = mode === 'Regular' ? 10800 - (year - 1983) * 200 : course === 'PG' || course === 'MPHIL' ? 5400 : 4200;
      const pStatus = payStatuses[idx % payStatuses.length];
      const isPaid = pStatus === 'PAYMENT_SUCCESSFUL';

      values.push([
        `${PREFIX}${String(idx).padStart(6, '0')}`,
        mode,
        course,
        `HT2022${String(idx).padStart(6, '0')}`,
        'April',
        year,
        fee,
        `Benchmark Student ${idx}`,
        idx % 2 === 0 ? 'Female' : 'Male',
        '2000-06-15',
        `Father ${idx}`,
        'OC',
        `9${String(100000000 + idx).slice(0, 9)}`,
        `bench${idx}@example.com`,
        'Ananthapuramu, Andhra Pradesh - 515003',
        `SKU Affiliated College ${(idx % 50) + 1}`,
        isPaid ? fee : null,
        pStatus,
        isPaid ? 'APPLICATION_LOCKED' : pStatus,
        isPaid ? 1 : 0
      ]);
    }

    await pool.query(
      `INSERT IGNORE INTO student_applications
        (application_id, MODE_OF_STUDY, COURSE, student_htno, MONTH_PASS, YEAR_PASS, OD_AMOUNT,
         NAME, GENDER, DOB, FATHER_NAME, CATEGORY, MOBILE, MAILID, POSTAL_ADDRESS, COLLEGE,
         Amount, payment_status, application_status, payment_locked)
       VALUES ?`,
      [values]
    );
  }
  console.log(`[Benchmark] Seeded ${TOTAL_RECORDS} rows in ${Date.now() - startSeed} ms.\n`);

  // Run critical query benchmarks
  const benchmarks = [
    [
      'Admin Dashboard KPI Aggregation (15,000+ rows)',
      `SELECT COUNT(*) AS total, SUM(CASE WHEN payment_status='PAYMENT_SUCCESSFUL' THEN 1 ELSE 0 END) AS paid,
              COALESCE(SUM(CASE WHEN payment_status='PAYMENT_SUCCESSFUL' THEN Amount ELSE 0 END), 0) AS collected
       FROM student_applications`
    ],
    [
      'Admin Server-Side Pagination (Page 250, LIMIT 25)',
      `SELECT application_id, NAME, COURSE, payment_status FROM student_applications ORDER BY created_at DESC LIMIT 25 OFFSET 6225`
    ],
    [
      'Indexed Lookup by Application ID',
      `SELECT * FROM student_applications WHERE application_id = '${PREFIX}014500'`
    ],
    [
      'Indexed Lookup by Hall Ticket Number',
      `SELECT * FROM student_applications WHERE student_htno = 'HT2022014500'`
    ],
    [
      'Course-wise Group Aggregation',
      `SELECT COURSE, COUNT(*) AS cnt FROM student_applications GROUP BY COURSE`
    ]
  ];

  for (const [label, sql] of benchmarks) {
    const t0 = Date.now();
    await pool.query(sql);
    const ms = Date.now() - t0;
    console.log(`[Timing] ${label}: ${ms} ms`);
  }

  console.log('\n[Benchmark] Complete. Run with --cleanup to delete synthetic records.');
}

(async () => {
  try {
    if (process.argv.includes('--cleanup')) {
      await cleanup();
    } else {
      await seedAndBenchmark();
    }
  } catch (err) {
    console.error('[Benchmark Error]:', err.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
})();
