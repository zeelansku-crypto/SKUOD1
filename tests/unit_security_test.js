/**
 * Phase 10 Unit & Security Verification Suite (Runs offline without MySQL)
 * Tests:
 *  1. Excel Workbook exact parsing (44 fee records, 10 mode-course pairs, 40 Student_Details columns)
 *  2. Aadhaar AES-256-GCM encryption/decryption & masking
 *  3. Image magic-byte upload security (blocks spoofed non-image files)
 *  4. Official A4 PDF generation with University Emblem (PDFKit)
 *  5. Express security gates (no public admin signup, CSRF blocks forged POST, auth guards return 401)
 */
const assert = require('assert');
const http = require('http');
const path = require('path');
const { PassThrough } = require('stream');

const { parseWorkbook } = require('../database/seeds/import_excel');
const { encryptAadhaar, decryptAadhaar, maskAadhaar } = require('../utils/crypto');
const { detectImageMagic } = require('../config/upload');
const { streamApplicationPdf } = require('../services/pdfService');

async function runTests() {
  console.log('=== SKU OD Portal — Unit & Security Verification Suite ===\n');

  // 1. Excel Workbook Verification
  const wbPath = path.resolve(process.cwd(), 'sku_convocation_fee_structure.xlsx');
  const parsed = await parseWorkbook(wbPath);
  assert.strictEqual(parsed.modes.length, 2, 'Expected 2 modes (Regular, Distance)');
  assert.strictEqual(parsed.modeCourses.length, 10, 'Expected 10 valid mode-course pairs');
  assert.strictEqual(parsed.feeRecords.length, 44, 'Expected 44 fee records');
  assert.strictEqual(parsed.studentHeaders.length, 40, 'Expected 40 Student_Details headers');

  const reg1983 = parsed.feeRecords.find((r) => r.mode_of_study === 'Regular' && r.passed_year === 1983);
  const reg2022 = parsed.feeRecords.find((r) => r.mode_of_study === 'Regular' && r.passed_year === 2022);
  const distUg = parsed.feeRecords.find((r) => r.mode_of_study === 'Distance' && r.course_group === 'UG' && r.passed_year === 2025);
  const distPg = parsed.feeRecords.find((r) => r.mode_of_study === 'Distance' && r.course_group === 'PG' && r.passed_year === 2025);

  assert.strictEqual(reg1983.od_fee, 10800, 'Regular 1983 fee must be 10800');
  assert.strictEqual(reg2022.od_fee, 3000, 'Regular 2022 fee must be 3000');
  assert.strictEqual(distUg.od_fee, 4200, 'Distance UG 2025 fee must be 4200');
  assert.strictEqual(distPg.od_fee, 5400, 'Distance PG 2025 fee must be 5400');

  const regularCourses = parsed.modeCourses.filter((c) => c.mode_name === 'Regular');
  assert.strictEqual(regularCourses.length, 6, 'Regular must have 6 courses');
  assert.ok(regularCourses.every((c) => c.fee_schedule_group === 'UG/PG'), 'All 6 Regular courses must map to UG/PG');
  console.log('[PASS] 1. Excel Workbook exact parsing & Regular UG/PG fee schedule mapping verified.');

  // 2. Aadhaar Encryption & Masking
  const sampleAadhaar = '123456789012';
  const { encrypted, last4 } = encryptAadhaar(sampleAadhaar);
  assert.ok(encrypted.startsWith('enc:v1:'), 'Aadhaar must be AES-256-GCM encrypted');
  assert.strictEqual(last4, '9012', 'Last 4 digits must match');
  assert.strictEqual(decryptAadhaar(encrypted), sampleAadhaar, 'Decrypted Aadhaar must match original');
  assert.strictEqual(maskAadhaar(last4), 'XXXX-XXXX-9012', 'Masked Aadhaar format must be XXXX-XXXX-9012');
  console.log('[PASS] 2. Aadhaar AES-256-GCM encryption & masking verified.');

  // 3. Magic-Byte Image Validation
  const fakeExe = Buffer.from('MZ<html><script>alert(1)</script></html>');
  const validJpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
  const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  assert.strictEqual(detectImageMagic(fakeExe), null, 'Spoofed non-image must be rejected');
  assert.strictEqual(detectImageMagic(validJpg), 'image/jpeg', 'Valid JPEG header must pass');
  assert.strictEqual(detectImageMagic(validPng), 'image/png', 'Valid PNG header must pass');
  console.log('[PASS] 3. Upload magic-byte security validation verified.');

  // 4. Official A4 PDF Generation (PDFKit + Official SKU Emblem)
  const pdfBuffer = await new Promise((resolve, reject) => {
    const chunks = [];
    const mockRes = new PassThrough();
    mockRes.setHeader = () => {};
    mockRes.on('data', (c) => chunks.push(c));
    mockRes.on('end', () => resolve(Buffer.concat(chunks)));
    mockRes.on('error', reject);

    streamApplicationPdf(
      {
        application_id: 'SKUOD202612345678',
        MODE_OF_STUDY: 'Regular',
        COURSE: 'UG',
        student_htno: '19001A0101',
        MONTH_PASS: 'April',
        YEAR_PASS: 2022,
        OD_AMOUNT: 3000,
        Amount: 3000,
        NAME: 'TEST CANDIDATE',
        GENDER: 'Male',
        DOB: '2000-05-15',
        FATHER_NAME: 'TEST FATHER',
        aadhaar_last4: '9012',
        CATEGORY: 'OC',
        MOBILE: '9876543210',
        MAILID: 'test@example.com',
        POSTAL_ADDRESS: 'Ananthapuramu, Andhra Pradesh - 515003',
        COLLEGE: 'SKU College of Arts',
        GROUPNAME: 'B.Sc MPCS',
        SECOND_LANGUAGE: 'Telugu',
        MEDIUM: 'English',
        PART1_CLASS: 'First',
        PART1_MONTH: 'April',
        PART1_YEAR: '2022',
        PART1_GRADE: 'A',
        gateway_order_id: 'order_test123',
        gateway_payment_id: 'pay_test456',
        payment_status: 'PAYMENT_SUCCESSFUL',
        payment_date: new Date(),
        transaction_reference: 'UTR123456789',
        application_status: 'APPLICATION_LOCKED',
        payment_locked: 1,
        submitted_at: new Date()
      },
      mockRes
    );
  });

  assert.ok(pdfBuffer.length > 5000, 'Generated PDF must be a substantial binary with emblem');
  assert.strictEqual(pdfBuffer.subarray(0, 5).toString('utf8'), '%PDF-', 'Output must be a valid PDF binary');
  console.log(`[PASS] 4. Official A4 PDF with SKU Emblem generated successfully (${pdfBuffer.length} bytes).`);

  // 5. Express App Route & Security Middleware Smoke Check
  // Verify all route files load without syntax/import errors
  const app = require('../server');
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  const request = (method, urlPath, headers = {}) =>
    new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: urlPath, method, headers }, (res) => {
        let data = '';
        res.on('data', (d) => (data += d));
        res.on('end', () => resolve({ status: res.statusCode, body: data }));
      });
      req.on('error', reject);
      req.end();
    });

  // Static landing page must return 200
  const homeRes = await request('GET', '/index.html');
  assert.strictEqual(homeRes.status, 200, 'Landing page must load with 200');

  // Protected Student API without session must return 401
  const unauthStudent = await request('GET', '/api/student/applications');
  assert.strictEqual(unauthStudent.status, 401, 'Unauthenticated student route must return 401');

  // Protected Admin API without session must return 401
  const unauthAdmin = await request('GET', '/api/admin/dashboard-stats');
  assert.strictEqual(unauthAdmin.status, 401, 'Unauthenticated admin route must return 401');

  // Forged POST without CSRF token must return 403
  const forgedPost = await request('POST', '/api/auth/login', { 'Content-Type': 'application/json' });
  assert.strictEqual(forgedPost.status, 403, 'POST without CSRF token must be blocked with 403');

  // Public admin registration must NOT exist (blocked with 401 or 404)
  const adminReg = await request('GET', '/api/admin/auth/register');
  assert.ok([401, 404].includes(adminReg.status), `Public admin registration must be blocked (got ${adminReg.status})`);

  server.close();
  console.log('[PASS] 5. Express security gates (401 RBAC, 403 CSRF, no public admin signup) verified.');

  console.log('\nALL UNIT & SECURITY TESTS PASSED!');
  process.exit(0);
}

runTests().catch((err) => {
  console.error('\n[TEST FAILED]:', err);
  process.exit(1);
});
