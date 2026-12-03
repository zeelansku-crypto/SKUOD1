/**
 * University Administrator Routes
 * - Live Dashboard Statistics (MySQL aggregations with filters)
 * - Server-side Paginated Application Management (supports 15,000+ rows cleanly)
 * - Application Verification (Under Verification / Approve / Reject with reasons)
 * - Controlled Post-Payment Corrections with Before/After JSON Audit Logging
 * - University Settings & Audit Log Viewer
 */
const express = require('express');
const { pool, withTransaction } = require('../config/db');
const { requireAdmin } = require('../middleware/auth');
const { sanitizeApplicationForClient } = require('../services/applicationService');
const { recordStatusHistory, recordAdminAudit } = require('../services/auditService');
const { encryptAadhaar } = require('../utils/crypto');

const router = express.Router();
router.use(requireAdmin);

function buildApplicationFilterWhere(query) {
  const clauses = [];
  const params = [];

  if (query.search) {
    const term = `%${String(query.search).trim()}%`;
    clauses.push(
      '(application_id LIKE ? OR NAME LIKE ? OR student_htno LIKE ? OR COLLEGE LIKE ? OR MOBILE LIKE ?)'
    );
    params.push(term, term, term, term, term);
  }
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

  return {
    whereSql: clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '',
    params
  };
}

// GET /api/admin/dashboard-stats
router.get('/dashboard-stats', async (req, res, next) => {
  try {
    const { whereSql, params } = buildApplicationFilterWhere(req.query);

    const [[studentCountRow]] = await pool.query('SELECT COUNT(*) AS totalStudents FROM student_users');

    const [[summary]] = await pool.query(
      `SELECT
         COUNT(*) AS totalApplications,
         SUM(CASE WHEN payment_status = 'PAYMENT_SUCCESSFUL' THEN 1 ELSE 0 END) AS paidApplications,
         SUM(CASE WHEN payment_status IN ('PENDING', 'PAYMENT_PENDING') THEN 1 ELSE 0 END) AS pendingPayments,
         SUM(CASE WHEN payment_status = 'PAYMENT_FAILED' THEN 1 ELSE 0 END) AS failedPayments,
         SUM(CASE WHEN application_status = 'UNDER_VERIFICATION' THEN 1 ELSE 0 END) AS underVerification,
         SUM(CASE WHEN application_status = 'APPROVED' THEN 1 ELSE 0 END) AS approvedApplications,
         SUM(CASE WHEN application_status = 'REJECTED' THEN 1 ELSE 0 END) AS rejectedApplications,
         COALESCE(SUM(CASE WHEN payment_status = 'PAYMENT_SUCCESSFUL' THEN COALESCE(Amount, OD_AMOUNT) ELSE 0 END), 0) AS totalFeeCollection
       FROM student_applications
       ${whereSql}`,
      params
    );

    const [courseWise] = await pool.query(
      `SELECT COURSE AS label, COUNT(*) AS count,
              COALESCE(SUM(CASE WHEN payment_status = 'PAYMENT_SUCCESSFUL' THEN COALESCE(Amount, OD_AMOUNT) ELSE 0 END), 0) AS collected
       FROM student_applications
       ${whereSql}
       GROUP BY COURSE
       ORDER BY count DESC`,
      params
    );

    const [modeWise] = await pool.query(
      `SELECT MODE_OF_STUDY AS label, COUNT(*) AS count,
              COALESCE(SUM(CASE WHEN payment_status = 'PAYMENT_SUCCESSFUL' THEN COALESCE(Amount, OD_AMOUNT) ELSE 0 END), 0) AS collected
       FROM student_applications
       ${whereSql}
       GROUP BY MODE_OF_STUDY
       ORDER BY count DESC`,
      params
    );

    const [yearWise] = await pool.query(
      `SELECT YEAR_PASS AS label, COUNT(*) AS count
       FROM student_applications
       ${whereSql}
       GROUP BY YEAR_PASS
       ORDER BY YEAR_PASS DESC
       LIMIT 20`,
      params
    );

    const [dateWise] = await pool.query(
      `SELECT DATE_FORMAT(created_at, '%Y-%m-%d') AS label, COUNT(*) AS count,
              SUM(CASE WHEN payment_status = 'PAYMENT_SUCCESSFUL' THEN 1 ELSE 0 END) AS paidCount
       FROM student_applications
       ${whereSql}
       GROUP BY DATE_FORMAT(created_at, '%Y-%m-%d')
       ORDER BY label DESC
       LIMIT 30`,
      params
    );

    return res.json({
      success: true,
      summary: {
        totalRegisteredStudents: Number(studentCountRow.totalStudents || 0),
        totalApplications: Number(summary.totalApplications || 0),
        paidApplications: Number(summary.paidApplications || 0),
        pendingPayments: Number(summary.pendingPayments || 0),
        failedPayments: Number(summary.failedPayments || 0),
        underVerification: Number(summary.underVerification || 0),
        approvedApplications: Number(summary.approvedApplications || 0),
        rejectedApplications: Number(summary.rejectedApplications || 0),
        totalFeeCollection: Number(summary.totalFeeCollection || 0)
      },
      breakdowns: {
        courseWise,
        modeWise,
        yearWise: yearWise.reverse(),
        dateWise: dateWise.reverse()
      }
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/admin/applications (Server-side pagination)
router.get('/applications', async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(5, Number(req.query.limit || 25)));
    const offset = (page - 1) * limit;

    const { whereSql, params } = buildApplicationFilterWhere(req.query);

    const [[countRow]] = await pool.query(
      `SELECT COUNT(*) AS total FROM student_applications ${whereSql}`,
      params
    );

    const [rows] = await pool.query(
      `SELECT id, application_id, MODE_OF_STUDY, COURSE, student_htno, MONTH_PASS, YEAR_PASS,
              OD_AMOUNT, NAME, GENDER, MOBILE, MAILID, COLLEGE,
              Amount, payment_status, payment_date, gateway_order_id, gateway_payment_id,
              application_status, payment_locked, Student_photo, Remarks, created_at
       FROM student_applications
       ${whereSql}
       ORDER BY created_at DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    return res.json({
      success: true,
      pagination: {
        page,
        limit,
        total: Number(countRow.total || 0),
        totalPages: Math.ceil(Number(countRow.total || 0) / limit)
      },
      applications: rows
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/admin/applications/:applicationId
router.get('/applications/:applicationId', async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      'SELECT * FROM student_applications WHERE application_id = ? LIMIT 1',
      [req.params.applicationId]
    );
    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Application not found.' });
    }

    const app = sanitizeApplicationForClient(rows[0], false);

    const [payments] = await pool.query(
      `SELECT id, gateway_order_id, gateway_payment_id, amount, currency, status,
              payment_method, transaction_reference, failure_reason, verified_via, paid_at, created_at
       FROM application_payments
       WHERE application_db_id = ?
       ORDER BY created_at DESC`,
      [rows[0].id]
    );

    const [history] = await pool.query(
      `SELECT old_status, new_status, changed_by_role, changed_by_id, remarks, created_at
       FROM application_status_history
       WHERE application_db_id = ?
       ORDER BY created_at ASC`,
      [rows[0].id]
    );

    const [audits] = await pool.query(
      `SELECT id, action, reason, before_json, after_json, created_at
       FROM admin_audit_logs
       WHERE entity_type = 'student_applications' AND entity_id = ?
       ORDER BY created_at DESC`,
      [rows[0].application_id]
    );

    return res.json({
      success: true,
      application: app,
      payments,
      history,
      audits
    });
  } catch (err) {
    return next(err);
  }
});

// PATCH /api/admin/applications/:applicationId/status
router.patch('/applications/:applicationId/status', async (req, res, next) => {
  try {
    const targetStatus = String(req.body.status || '').trim().toUpperCase();
    const remarks = String(req.body.remarks || '').trim();
    const rejectionReason = String(req.body.rejectionReason || '').trim();

    const allowedAdminStatuses = new Set(['UNDER_VERIFICATION', 'APPROVED', 'REJECTED']);
    if (!allowedAdminStatuses.has(targetStatus)) {
      return res.status(400).json({
        success: false,
        message: 'Status must be UNDER_VERIFICATION, APPROVED, or REJECTED.'
      });
    }
    if (targetStatus === 'REJECTED' && !rejectionReason) {
      return res.status(400).json({
        success: false,
        message: 'A rejection reason is mandatory when rejecting an application.'
      });
    }

    const updated = await withTransaction(async (conn) => {
      const [rows] = await conn.query(
        'SELECT * FROM student_applications WHERE application_id = ? LIMIT 1 FOR UPDATE',
        [req.params.applicationId]
      );
      if (rows.length === 0) {
        const err = new Error('Application not found.');
        err.statusCode = 404;
        throw err;
      }

      const app = rows[0];
      const oldStatus = app.application_status;

      await conn.query(
        `UPDATE student_applications
         SET application_status = ?,
             Remarks = COALESCE(NULLIF(?, ''), Remarks),
             rejection_reason = CASE WHEN ? = 'REJECTED' THEN ? ELSE NULL END,
             verified_at = CASE WHEN ? IN ('APPROVED', 'REJECTED') THEN NOW() ELSE verified_at END,
             verified_by = ?
         WHERE id = ?`,
        [targetStatus, remarks, targetStatus, rejectionReason, targetStatus, req.admin.id, app.id]
      );

      await recordStatusHistory(conn, {
        applicationDbId: app.id,
        oldStatus,
        newStatus: targetStatus,
        changedByRole: 'ADMIN',
        changedById: req.admin.id,
        remarks: targetStatus === 'REJECTED' ? `Rejected: ${rejectionReason}` : remarks || `Marked ${targetStatus}`
      });

      await recordAdminAudit(conn, {
        adminUserId: req.admin.id,
        action: `APPLICATION_${targetStatus}`,
        entityType: 'student_applications',
        entityId: app.application_id,
        reason: targetStatus === 'REJECTED' ? rejectionReason : remarks,
        beforeObj: { application_status: oldStatus, Remarks: app.Remarks },
        afterObj: { application_status: targetStatus, Remarks: remarks || app.Remarks, rejection_reason: rejectionReason || null },
        req
      });

      const [fresh] = await conn.query('SELECT * FROM student_applications WHERE id = ?', [app.id]);
      return sanitizeApplicationForClient(fresh[0], false);
    });

    return res.json({
      success: true,
      message: `Application ${updated.application_id} updated to ${targetStatus.replace(/_/g, ' ')}.`,
      application: updated
    });
  } catch (err) {
    return next(err);
  }
});

// PUT /api/admin/applications/:applicationId/correct (Controlled Post-Payment Correction)
router.put('/applications/:applicationId/correct', async (req, res, next) => {
  try {
    const correctionReason = String(req.body.correctionReason || '').trim();
    if (!correctionReason || correctionReason.length < 5) {
      return res.status(400).json({
        success: false,
        message: 'A detailed correction reason (minimum 5 characters) is mandatory for audit logging.'
      });
    }

    // Only safe student/academic metadata fields may be corrected; financial payment fields are NEVER altered.
    const editableFields = [
      'student_htno', 'NAME', 'GENDER', 'DOB', 'FATHER_NAME', 'CATEGORY',
      'MOBILE', 'MAILID', 'POSTAL_ADDRESS', 'COLLEGE', 'GROUPNAME',
      'SECOND_LANGUAGE', 'MEDIUM', 'MONTH_PASS',
      'PART1_CLASS', 'PART1_MONTH', 'PART1_YEAR', 'PART1_GRADE',
      'PART2_CLASS', 'PART2_MONTH', 'PART2_YEAR', 'PART2_GRADE',
      'PART3_CLASS', 'PART3_MONTH', 'PART3_YEAR', 'PART3_GRADE',
      'Remarks'
    ];

    const updated = await withTransaction(async (conn) => {
      const [rows] = await conn.query(
        'SELECT * FROM student_applications WHERE application_id = ? LIMIT 1 FOR UPDATE',
        [req.params.applicationId]
      );
      if (rows.length === 0) {
        const err = new Error('Application not found.');
        err.statusCode = 404;
        throw err;
      }

      const existing = rows[0];
      const beforeDiff = {};
      const afterDiff = {};
      const setClauses = [];
      const setParams = [];

      for (const field of editableFields) {
        if (Object.prototype.hasOwnProperty.call(req.body, field)) {
          const newVal = req.body[field] === null ? null : String(req.body[field]).trim();
          const oldVal = existing[field] === null || existing[field] === undefined ? '' : String(existing[field]);
          if (newVal !== oldVal) {
            beforeDiff[field] = oldVal;
            afterDiff[field] = newVal;
            setClauses.push(`${field} = ?`);
            setParams.push(newVal || null);
          }
        }
      }

      // Optional Aadhaar correction (if 12 digits supplied)
      if (req.body.STUDENT_AADHAR && /^\d{12}$/.test(String(req.body.STUDENT_AADHAR).trim())) {
        const { encrypted, last4 } = encryptAadhaar(String(req.body.STUDENT_AADHAR).trim());
        beforeDiff.aadhaar_last4 = existing.aadhaar_last4;
        afterDiff.aadhaar_last4 = last4;
        setClauses.push('STUDENT_AADHAR = ?', 'aadhaar_last4 = ?');
        setParams.push(encrypted, last4);
      }

      if (setClauses.length === 0) {
        const err = new Error('No changes were detected in the submitted fields.');
        err.statusCode = 400;
        throw err;
      }

      setParams.push(existing.id);
      await conn.query(
        `UPDATE student_applications SET ${setClauses.join(', ')} WHERE id = ?`,
        setParams
      );

      await recordAdminAudit(conn, {
        adminUserId: req.admin.id,
        action: 'POST_PAYMENT_CORRECTION',
        entityType: 'student_applications',
        entityId: existing.application_id,
        reason: correctionReason,
        beforeObj: beforeDiff,
        afterObj: afterDiff,
        req
      });

      const [fresh] = await conn.query('SELECT * FROM student_applications WHERE id = ?', [existing.id]);
      return sanitizeApplicationForClient(fresh[0], false);
    });

    return res.json({
      success: true,
      message: 'Authorized correction saved and recorded in audit log.',
      application: updated
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/admin/settings
router.get('/settings', async (_req, res, next) => {
  try {
    const [rows] = await pool.query('SELECT setting_key, setting_value, description, updated_at FROM university_settings ORDER BY id ASC');
    return res.json({ success: true, settings: rows });
  } catch (err) {
    return next(err);
  }
});

// PUT /api/admin/settings
router.put('/settings', async (req, res, next) => {
  try {
    const updates = req.body.settings || {};
    const allowedKeys = new Set([
      'require_aadhaar',
      'require_signature',
      'allowed_passing_year_min',
      'allowed_passing_year_max',
      'portal_accepting_applications',
      'convocation_year_prefix'
    ]);

    await withTransaction(async (conn) => {
      for (const [key, val] of Object.entries(updates)) {
        if (!allowedKeys.has(key)) continue;
        await conn.query(
          `UPDATE university_settings SET setting_value = ?, updated_by = ? WHERE setting_key = ?`,
          [String(val).trim(), req.admin.id, key]
        );
      }

      await recordAdminAudit(conn, {
        adminUserId: req.admin.id,
        action: 'UPDATE_UNIVERSITY_SETTINGS',
        entityType: 'university_settings',
        entityId: 'global',
        afterObj: updates,
        req
      });
    });

    return res.json({ success: true, message: 'University portal settings updated successfully.' });
  } catch (err) {
    return next(err);
  }
});

// GET /api/admin/audit-logs
router.get('/audit-logs', async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(10, Number(req.query.limit || 25)));
    const offset = (page - 1) * limit;

    const [[countRow]] = await pool.query('SELECT COUNT(*) AS total FROM admin_audit_logs');
    const [rows] = await pool.query(
      `SELECT l.id, l.action, l.entity_type, l.entity_id, l.reason,
              l.before_json, l.after_json, l.ip_address, l.created_at,
              a.username AS admin_username
       FROM admin_audit_logs l
       LEFT JOIN admin_users a ON a.id = l.admin_user_id
       ORDER BY l.created_at DESC
       LIMIT ? OFFSET ?`,
      [limit, offset]
    );

    return res.json({
      success: true,
      pagination: {
        page,
        limit,
        total: Number(countRow.total || 0),
        totalPages: Math.ceil(Number(countRow.total || 0) / limit)
      },
      logs: rows
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
