/**
 * Student Portal API Routes
 * - Form dropdown options (Modes, Courses, Months, Policy)
 * - Automatic OD Fee Calculation (MySQL authoritative)
 * - Create, List, View, Edit OD Applications (strict ownership & lock enforcement)
 * - Secure Student Photo & Optional Signature Upload
 * - Authenticated Document Viewing
 */
const fs = require('fs');
const path = require('path');
const express = require('express');
const { pool, withTransaction } = require('../config/db');
const { requireStudent, requireStudentOrAdmin } = require('../middleware/auth');
const { getModesAndCourses, calculateOdFee } = require('../services/feeService');
const {
  createStudentApplication,
  updateStudentApplication,
  sanitizeApplicationForClient
} = require('../services/applicationService');
const { memoryImageUpload, saveValidatedImage } = require('../config/upload');

const router = express.Router();

// GET /api/student/form-options
router.get('/form-options', requireStudent, async (_req, res, next) => {
  try {
    const options = await getModesAndCourses();
    return res.json({ success: true, ...options });
  } catch (err) {
    return next(err);
  }
});

// POST /api/student/calculate-fee
router.post('/calculate-fee', requireStudent, async (req, res, next) => {
  try {
    const { modeOfStudy, course, monthPass, yearPass } = req.body;
    const result = await calculateOdFee({ modeOfStudy, course, monthPass, yearPass });
    if (!result.found) {
      return res.status(result.statusCode || 404).json({
        success: false,
        feeConfigured: false,
        message: result.message
      });
    }
    return res.json({
      success: true,
      feeConfigured: true,
      fee: {
        modeOfStudy: result.modeOfStudy,
        course: result.course,
        courseLabel: result.courseLabel,
        yearPass: result.yearPass,
        odFee: result.odFee
      }
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/student/applications
router.get('/applications', requireStudent, async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, application_id, MODE_OF_STUDY, COURSE, student_htno, MONTH_PASS, YEAR_PASS,
              OD_AMOUNT, NAME, COLLEGE, payment_status, Amount, gateway_order_id, gateway_payment_id,
              payment_date, transaction_reference, application_status, payment_locked,
              Student_photo, rejection_reason, Remarks, created_at, updated_at
       FROM student_applications
       WHERE student_user_id = ?
       ORDER BY created_at DESC`,
      [req.student.id]
    );
    return res.json({ success: true, applications: rows });
  } catch (err) {
    return next(err);
  }
});

// GET /api/student/applications/:applicationId
router.get('/applications/:applicationId', requireStudent, async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      `SELECT * FROM student_applications
       WHERE application_id = ? AND student_user_id = ?
       LIMIT 1`,
      [req.params.applicationId, req.student.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Application not found.' });
    }

    const app = sanitizeApplicationForClient(rows[0], false);

    const [payments] = await pool.query(
      `SELECT id, gateway_order_id, gateway_payment_id, amount, currency, status,
              payment_method, transaction_reference, failure_reason, paid_at, created_at
       FROM application_payments
       WHERE application_db_id = ?
       ORDER BY created_at DESC`,
      [rows[0].id]
    );

    const [history] = await pool.query(
      `SELECT old_status, new_status, changed_by_role, remarks, created_at
       FROM application_status_history
       WHERE application_db_id = ?
       ORDER BY created_at ASC`,
      [rows[0].id]
    );

    return res.json({
      success: true,
      application: app,
      payments,
      history
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/student/applications
router.post('/applications', requireStudent, async (req, res, next) => {
  try {
    const application = await createStudentApplication(req.student.id, req.body);
    return res.status(201).json({
      success: true,
      message:
        application.application_status === 'DRAFT'
          ? `Draft saved successfully. Application ID: ${application.application_id}`
          : `Application saved successfully. Application ID: ${application.application_id}`,
      application
    });
  } catch (err) {
    return next(err);
  }
});

// PUT /api/student/applications/:applicationId
router.put('/applications/:applicationId', requireStudent, async (req, res, next) => {
  try {
    const application = await updateStudentApplication(
      req.student.id,
      req.params.applicationId,
      req.body
    );
    return res.json({
      success: true,
      message: 'Application updated successfully.',
      application
    });
  } catch (err) {
    return next(err);
  }
});

// Helper for photo / signature upload
async function handleDocumentUpload(req, res, next, docType) {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: `Please select a ${docType.toLowerCase()} image file (JPG/PNG, max 500 KB).` });
    }

    const applicationId = req.params.applicationId;
    const result = await withTransaction(async (conn) => {
      const [rows] = await conn.query(
        'SELECT id, application_id, payment_locked, payment_status FROM student_applications WHERE application_id = ? AND student_user_id = ? FOR UPDATE',
        [applicationId, req.student.id]
      );

      if (rows.length === 0) {
        const err = new Error('Application not found.');
        err.statusCode = 404;
        throw err;
      }

      const app = rows[0];
      if (app.payment_locked === 1 || app.payment_status === 'PAYMENT_SUCCESSFUL') {
        const err = new Error('Cannot replace photograph or signature after payment is completed and application is locked.');
        err.statusCode = 403;
        throw err;
      }

      const saved = saveValidatedImage(req.file, docType, app.application_id);

      await conn.query(
        'UPDATE student_documents SET is_current = 0 WHERE application_db_id = ? AND doc_type = ?',
        [app.id, docType]
      );

      await conn.query(
        `INSERT INTO student_documents
           (application_db_id, doc_type, original_filename, stored_filename, file_path, mime_type, file_size_bytes, is_current)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
        [
          app.id,
          docType,
          req.file.originalname.slice(0, 255),
          saved.storedFilename,
          saved.relativePath,
          saved.mimeType,
          saved.fileSizeBytes
        ]
      );

      const column = docType === 'SIGNATURE' ? 'student_signature' : 'Student_photo';
      await conn.query(`UPDATE student_applications SET ${column} = ? WHERE id = ?`, [
        saved.relativePath,
        app.id
      ]);

      return saved;
    });

    return res.json({
      success: true,
      message: `${docType === 'SIGNATURE' ? 'Signature' : 'Photograph'} uploaded successfully.`,
      filePath: result.relativePath,
      url: `/api/student/files/${encodeURIComponent(applicationId)}/${docType.toLowerCase()}?t=${Date.now()}`
    });
  } catch (err) {
    return next(err);
  }
}

// POST /api/student/applications/:applicationId/photo
router.post(
  '/applications/:applicationId/photo',
  requireStudent,
  memoryImageUpload.single('photo'),
  (req, res, next) => handleDocumentUpload(req, res, next, 'PHOTO')
);

// POST /api/student/applications/:applicationId/signature
router.post(
  '/applications/:applicationId/signature',
  requireStudent,
  memoryImageUpload.single('signature'),
  (req, res, next) => handleDocumentUpload(req, res, next, 'SIGNATURE')
);

// GET /api/student/files/:applicationId/:docType  (Authenticated: owning student OR University Admin)
router.get('/files/:applicationId/:docType', requireStudentOrAdmin, async (req, res, next) => {
  try {
    const docType = String(req.params.docType || '').toUpperCase();
    if (!['PHOTO', 'SIGNATURE'].includes(docType)) {
      return res.status(400).json({ success: false, message: 'Invalid document type.' });
    }

    const params = [req.params.applicationId];
    let ownershipSql = '';
    if (req.actorRole === 'STUDENT') {
      ownershipSql = ' AND student_user_id = ?';
      params.push(req.student.id);
    }

    const [rows] = await pool.query(
      `SELECT id, Student_photo, student_signature FROM student_applications
       WHERE application_id = ?${ownershipSql} LIMIT 1`,
      params
    );

    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Document not found.' });
    }

    const relPath = docType === 'SIGNATURE' ? rows[0].student_signature : rows[0].Student_photo;
    if (!relPath) {
      return res.status(404).json({ success: false, message: 'No file uploaded yet.' });
    }

    const absPath = path.resolve(process.cwd(), relPath);
    const uploadsRoot = path.resolve(process.cwd(), 'uploads');
    if (!absPath.startsWith(uploadsRoot) || !fs.existsSync(absPath)) {
      return res.status(404).json({ success: false, message: 'File missing on server.' });
    }

    res.setHeader('Cache-Control', 'private, max-age=300');
    return res.sendFile(absPath);
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
