/**
 * University Admin — OD Fee Structure Management Routes
 * - View, search, add, edit, activate/deactivate fee records
 * - Enforces confirmed Regular shared UG/PG schedule policy
 * - Configures future Regular (>2022) and Distance (non-2025) years explicitly
 * - Never alters already-paid student applications
 * - Logs every change to fee_change_history & admin_audit_logs
 * - Exports fee schedule to Excel (.xlsx)
 */
const express = require('express');
const ExcelJS = require('exceljs');
const { pool, withTransaction } = require('../config/db');
const { requireAdmin } = require('../middleware/auth');
const { recordAdminAudit } = require('../services/auditService');

const router = express.Router();
router.use(requireAdmin);

// GET /api/admin/fees
router.get('/', async (req, res, next) => {
  try {
    const clauses = [];
    const params = [];

    if (req.query.mode) {
      clauses.push('mode_of_study = ?');
      params.push(String(req.query.mode).trim());
    }
    if (req.query.courseGroup) {
      clauses.push('course_group = ?');
      params.push(String(req.query.courseGroup).trim().toUpperCase());
    }
    if (req.query.passedYear) {
      clauses.push('passed_year = ?');
      params.push(Number(req.query.passedYear));
    }
    if (req.query.isActive !== undefined && req.query.isActive !== '') {
      clauses.push('is_active = ?');
      params.push(Number(req.query.isActive) ? 1 : 0);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const [rows] = await pool.query(
      `SELECT id, slno, mode_of_study, course_group, passed_year, od_fee, is_active, source_tag, updated_at
       FROM od_fee_structure
       ${whereSql}
       ORDER BY mode_of_study ASC, course_group ASC, passed_year DESC`,
      params
    );

    return res.json({ success: true, fees: rows });
  } catch (err) {
    return next(err);
  }
});

// POST /api/admin/fees (Add new fee record, e.g., future years or Distance years)
router.post('/', async (req, res, next) => {
  try {
    const modeOfStudy = String(req.body.mode_of_study || '').trim();
    let courseGroup = String(req.body.course_group || '').trim().toUpperCase();
    const passedYear = Number(req.body.passed_year);
    const odFee = Number(req.body.od_fee);
    const remarks = String(req.body.remarks || '').trim();

    if (!['Regular', 'Distance'].includes(modeOfStudy)) {
      return res.status(400).json({ success: false, message: 'Mode of Study must be Regular or Distance.' });
    }
    if (modeOfStudy === 'Regular') {
      // Enforce University policy: all 6 Regular courses share UG/PG fee schedule
      courseGroup = 'UG/PG';
    } else if (!['UG', 'PG', 'BED', 'MPHIL'].includes(courseGroup)) {
      return res.status(400).json({
        success: false,
        message: 'For Distance mode, Course must be one of: UG, PG, BED, MPHIL.'
      });
    }

    if (!Number.isInteger(passedYear) || passedYear < 1950 || passedYear > 2100) {
      return res.status(400).json({ success: false, message: 'Please enter a valid 4-digit Passing Year.' });
    }
    if (!Number.isFinite(odFee) || odFee <= 0) {
      return res.status(400).json({ success: false, message: 'OD Fee must be a positive amount greater than zero.' });
    }

    const created = await withTransaction(async (conn) => {
      const [modeRows] = await conn.query(
        'SELECT id FROM modes_of_study WHERE mode_name = ? LIMIT 1',
        [modeOfStudy]
      );
      if (modeRows.length === 0) {
        const err = new Error(`Mode of study '${modeOfStudy}' not found in master table.`);
        err.statusCode = 400;
        throw err;
      }

      const [dup] = await conn.query(
        'SELECT id FROM od_fee_structure WHERE mode_of_study = ? AND course_group = ? AND passed_year = ? LIMIT 1',
        [modeOfStudy, courseGroup, passedYear]
      );
      if (dup.length > 0) {
        const err = new Error(
          `A fee record already exists for ${modeOfStudy} - ${courseGroup} (${passedYear}). Please edit the existing record instead.`
        );
        err.statusCode = 409;
        throw err;
      }

      const [resInsert] = await conn.query(
        `INSERT INTO od_fee_structure (mode_id, mode_of_study, course_group, passed_year, od_fee, is_active, source_tag, updated_by)
         VALUES (?, ?, ?, ?, ?, 1, 'ADMIN_CONFIGURED', ?)`,
        [modeRows[0].id, modeOfStudy, courseGroup, passedYear, odFee, req.admin.id]
      );

      const newId = resInsert.insertId;
      await conn.query(
        `INSERT INTO fee_change_history (fee_structure_id, action_type, old_fee, new_fee, old_is_active, new_is_active, remarks, changed_by)
         VALUES (?, 'CREATED', NULL, ?, NULL, 1, ?, ?)`,
        [newId, odFee, remarks || 'Created by University Admin', req.admin.id]
      );

      await recordAdminAudit(conn, {
        adminUserId: req.admin.id,
        action: 'FEE_CREATED',
        entityType: 'od_fee_structure',
        entityId: newId,
        reason: remarks || 'Added new OD fee record',
        afterObj: { mode_of_study: modeOfStudy, course_group: courseGroup, passed_year: passedYear, od_fee: odFee },
        req
      });

      const [fresh] = await conn.query('SELECT * FROM od_fee_structure WHERE id = ?', [newId]);
      return fresh[0];
    });

    return res.status(201).json({
      success: true,
      message: `Fee record added for ${created.mode_of_study} - ${created.course_group} (${created.passed_year}): ₹${created.od_fee}`,
      fee: created
    });
  } catch (err) {
    return next(err);
  }
});

// PUT /api/admin/fees/:id (Edit fee amount or activate/deactivate)
router.put('/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const odFee = req.body.od_fee !== undefined ? Number(req.body.od_fee) : undefined;
    const isActive = req.body.is_active !== undefined ? (Number(req.body.is_active) ? 1 : 0) : undefined;
    const remarks = String(req.body.remarks || '').trim();

    if (odFee !== undefined && (!Number.isFinite(odFee) || odFee <= 0)) {
      return res.status(400).json({ success: false, message: 'OD Fee must be a positive amount greater than zero.' });
    }

    const updated = await withTransaction(async (conn) => {
      const [rows] = await conn.query('SELECT * FROM od_fee_structure WHERE id = ? LIMIT 1 FOR UPDATE', [id]);
      if (rows.length === 0) {
        const err = new Error('Fee record not found.');
        err.statusCode = 404;
        throw err;
      }

      const old = rows[0];
      const nextFee = odFee !== undefined ? odFee : Number(old.od_fee);
      const nextActive = isActive !== undefined ? isActive : old.is_active;

      await conn.query(
        'UPDATE od_fee_structure SET od_fee = ?, is_active = ?, updated_by = ? WHERE id = ?',
        [nextFee, nextActive, req.admin.id, id]
      );

      let actionType = 'UPDATED';
      if (nextActive !== old.is_active && nextFee === Number(old.od_fee)) {
        actionType = nextActive ? 'ACTIVATED' : 'DEACTIVATED';
      }

      await conn.query(
        `INSERT INTO fee_change_history
           (fee_structure_id, action_type, old_fee, new_fee, old_is_active, new_is_active, remarks, changed_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, actionType, old.od_fee, nextFee, old.is_active, nextActive, remarks || 'Updated by University Admin', req.admin.id]
      );

      await recordAdminAudit(conn, {
        adminUserId: req.admin.id,
        action: `FEE_${actionType}`,
        entityType: 'od_fee_structure',
        entityId: id,
        reason: remarks,
        beforeObj: { od_fee: old.od_fee, is_active: old.is_active },
        afterObj: { od_fee: nextFee, is_active: nextActive },
        req
      });

      const [fresh] = await conn.query('SELECT * FROM od_fee_structure WHERE id = ?', [id]);
      return fresh[0];
    });

    return res.json({
      success: true,
      message: 'Fee record updated. Already-paid application amounts remain untouched.',
      fee: updated
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/admin/fees/history
router.get('/history', async (_req, res, next) => {
  try {
    const [rows] = await pool.query(
      `SELECT h.id, h.action_type, h.old_fee, h.new_fee, h.old_is_active, h.new_is_active,
              h.remarks, h.created_at,
              f.mode_of_study, f.course_group, f.passed_year,
              a.username AS changed_by_username
       FROM fee_change_history h
       INNER JOIN od_fee_structure f ON f.id = h.fee_structure_id
       LEFT JOIN admin_users a ON a.id = h.changed_by
       ORDER BY h.created_at DESC
       LIMIT 200`
    );
    return res.json({ success: true, history: rows });
  } catch (err) {
    return next(err);
  }
});

// GET /api/admin/fees/export
router.get('/export', async (_req, res, next) => {
  try {
    const [rows] = await pool.query(
      `SELECT slno, mode_of_study, course_group, passed_year, od_fee, is_active, source_tag, updated_at
       FROM od_fee_structure
       ORDER BY mode_of_study ASC, course_group ASC, passed_year ASC`
    );

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('OD_FEE_COLLECTING');
    ws.columns = [
      { header: 'SLNO', key: 'slno', width: 10 },
      { header: 'Mode_STUDY', key: 'mode_of_study', width: 15 },
      { header: 'COURSE', key: 'course_group', width: 14 },
      { header: 'PASSED_YEAR', key: 'passed_year', width: 14 },
      { header: 'OD_FEE', key: 'od_fee', width: 14 },
      { header: 'STATUS', key: 'status', width: 12 },
      { header: 'SOURCE', key: 'source_tag', width: 18 }
    ];

    rows.forEach((r, idx) => {
      ws.addRow({
        slno: r.slno || idx + 1,
        mode_of_study: r.mode_of_study,
        course_group: r.course_group,
        passed_year: r.passed_year,
        od_fee: Number(r.od_fee),
        status: r.is_active ? 'Active' : 'Inactive',
        source_tag: r.source_tag
      });
    });

    ws.getRow(1).font = { bold: true };
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="SKU_OD_Fee_Structure.xlsx"');
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
