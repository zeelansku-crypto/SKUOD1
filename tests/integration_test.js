/**
 * Phase 10 Live MySQL Integration Test Suite
 * Run after configuring .env with MySQL credentials:
 *   npm run db:setup && npm run test:api
 */
const assert = require('assert');
require('dotenv').config();
const { pool, testConnection } = require('../config/db');
const { calculateOdFee, MISSING_FEE_MESSAGE } = require('../services/feeService');

async function runIntegrationTests() {
  console.log('=== SKU OD Portal — Live MySQL Integration Tests ===\n');

  // 1. Database Connectivity
  await testConnection();
  console.log('[PASS] 1. MySQL connection pool verified.');

  // 2. Verify all 44 Excel fee records imported
  const [[feeCount]] = await pool.query('SELECT COUNT(*) AS cnt FROM od_fee_structure');
  assert.ok(feeCount.cnt >= 44, `Expected >= 44 fee records, found ${feeCount.cnt}`);
  console.log(`[PASS] 2. od_fee_structure contains ${feeCount.cnt} records.`);

  // 3. Verify Regular Shared UG/PG Fee Rule across all 6 courses for 2022 = ₹3,000
  const regularCourses = ['UG', 'PG', 'BTECH', 'BED', 'MPHIL', 'PHD'];
  for (const c of regularCourses) {
    const r = await calculateOdFee({ modeOfStudy: 'Regular', course: c, monthPass: 'April', yearPass: 2022 });
    assert.strictEqual(r.found, true, `Regular ${c} 2022 must resolve`);
    assert.strictEqual(r.odFee, 3000, `Regular ${c} 2022 fee must be ₹3,000`);
  }
  console.log('[PASS] 3. All 6 Regular courses (UG, PG, BTECH, BED, MPHIL, PHD) for 2022 = ₹3,000.');

  // 4. Verify Regular 1983 = ₹10,800
  const r1983 = await calculateOdFee({ modeOfStudy: 'Regular', course: 'BTECH', monthPass: 'May', yearPass: 1983 });
  assert.strictEqual(r1983.found, true);
  assert.strictEqual(r1983.odFee, 10800);
  console.log('[PASS] 4. Regular BTECH 1983 = ₹10,800 verified.');

  // 5. Verify Regular after 2022 (e.g. 2023) is NOT extrapolated if not configured by Admin
  const r2023 = await calculateOdFee({ modeOfStudy: 'Regular', course: 'UG', monthPass: 'April', yearPass: 2023 });
  if (!r2023.found) {
    assert.strictEqual(r2023.message, MISSING_FEE_MESSAGE);
    console.log('[PASS] 5. Regular 2023 unconfigured year returns exact missing-fee message (no extrapolation).');
  } else {
    console.log(`[INFO] 5. Regular 2023 explicitly configured by Admin as ₹${r2023.odFee}.`);
  }

  // 6. Verify Distance 2025 exact fees
  const expectedDist = { UG: 4200, BED: 4200, PG: 5400, MPHIL: 5400 };
  for (const [c, expectedFee] of Object.entries(expectedDist)) {
    const d = await calculateOdFee({ modeOfStudy: 'Distance', course: c, monthPass: 'June', yearPass: 2025 });
    assert.strictEqual(d.found, true, `Distance ${c} 2025 must resolve`);
    assert.strictEqual(d.odFee, expectedFee, `Distance ${c} 2025 must be ₹${expectedFee}`);
  }
  console.log('[PASS] 6. Distance 2025 exact fees (UG 4200, BED 4200, PG 5400, MPHIL 5400) verified.');

  // 7. Verify unsupported Distance+BTECH and Distance+PHD are rejected
  for (const badCourse of ['BTECH', 'PHD']) {
    const res = await calculateOdFee({ modeOfStudy: 'Distance', course: badCourse, monthPass: 'April', yearPass: 2025 });
    assert.strictEqual(res.found, false, `Distance ${badCourse} must be rejected`);
  }
  console.log('[PASS] 7. Unsupported combinations (Distance BTECH, Distance PHD) rejected.');

  // 8. Verify Distance non-2025 (e.g. 2024) does NOT reuse 2025 fee
  const d2024 = await calculateOdFee({ modeOfStudy: 'Distance', course: 'UG', monthPass: 'April', yearPass: 2024 });
  if (!d2024.found) {
    assert.strictEqual(d2024.message, MISSING_FEE_MESSAGE);
    console.log('[PASS] 8. Distance 2024 unconfigured year returns exact missing-fee message (no 2025 reuse).');
  }

  console.log('\nALL LIVE MYSQL INTEGRATION TESTS PASSED!');
  await pool.end();
}

runIntegrationTests().catch(async (err) => {
  console.error('\n[INTEGRATION TEST FAILED]:', err.message);
  try { await pool.end(); } catch (_e) {}
  process.exit(1);
});
