/**
 * University Administrator Authentication Routes
 * Strictly NO public admin registration endpoint.
 */
const express = require('express');
const bcrypt = require('bcryptjs');
const { pool } = require('../config/db');
const { requireAdmin } = require('../middleware/auth');
const { authLimiter } = require('../middleware/rateLimiter');
const { recordAdminAudit } = require('../services/auditService');

const router = express.Router();

// POST /api/admin/auth/login
router.post('/login', authLimiter, async (req, res, next) => {
  try {
    const username = String(req.body.username || '').trim();
    const password = String(req.body.password || '');

    if (!username || !password) {
      return res.status(400).json({ success: false, message: 'Please enter Admin Username/Email and Password.' });
    }

    const [rows] = await pool.query(
      `SELECT id, username, email, full_name, password_hash, role, is_active
       FROM admin_users
       WHERE LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?)
       LIMIT 1`,
      [username, username]
    );

    if (rows.length === 0 || !rows[0].is_active) {
      return res.status(401).json({ success: false, message: 'Invalid University Administrator credentials.' });
    }

    const admin = rows[0];
    const valid = await bcrypt.compare(password, admin.password_hash);
    if (!valid) {
      return res.status(401).json({ success: false, message: 'Invalid University Administrator credentials.' });
    }

    await pool.query('UPDATE admin_users SET last_login_at = NOW() WHERE id = ?', [admin.id]);
    await recordAdminAudit(pool, {
      adminUserId: admin.id,
      action: 'ADMIN_LOGIN',
      entityType: 'admin_users',
      entityId: admin.id,
      req
    });

    const oldCsrf = req.session.csrfToken;
    req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.csrfToken = oldCsrf;
      req.session.admin = {
        id: admin.id,
        username: admin.username,
        email: admin.email,
        fullName: admin.full_name,
        role: admin.role
      };
      return req.session.save((saveErr) => {
        if (saveErr) return next(saveErr);
        return res.json({
          success: true,
          message: 'Administrator login successful.',
          admin: req.session.admin
        });
      });
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/admin/auth/logout
router.post('/logout', (req, res) => {
  if (req.session) {
    delete req.session.admin;
    req.session.destroy(() => {
      res.clearCookie('sku_od.sid');
      return res.json({ success: true, message: 'Admin logged out successfully.' });
    });
  } else {
    return res.json({ success: true, message: 'Admin logged out successfully.' });
  }
});

// GET /api/admin/auth/me
router.get('/me', requireAdmin, (req, res) => {
  return res.json({ success: true, admin: req.admin });
});

module.exports = router;
