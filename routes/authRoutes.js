/**
 * Student Authentication & Profile Routes
 * - Independent Student Registration (never allows creating Admin accounts)
 * - Secure Login / Logout with Session Regeneration
 * - Forgot Password & Reset Password with 6-digit OTP
 * - Student Profile View & Update
 */
const express = require('express');
const bcrypt = require('bcryptjs');
const validator = require('validator');
const { pool, withTransaction } = require('../config/db');
const { requireStudent } = require('../middleware/auth');
const { authLimiter } = require('../middleware/rateLimiter');
const { generateNumericOtp, sha256Hex, timingSafeEqualHex } = require('../utils/crypto');
const { sendEmail } = require('../services/emailService');

const router = express.Router();

function isValidIndianMobile(mobile) {
  return /^[6-9]\d{9}$/.test(String(mobile || '').trim());
}

function isStrongPassword(password) {
  return (
    typeof password === 'string' &&
    password.length >= 8 &&
    /[A-Za-z]/.test(password) &&
    /\d/.test(password)
  );
}

async function generateUniqueStudentLoginId(conn) {
  const year = new Date().getFullYear();
  for (let attempt = 0; attempt < 10; attempt++) {
    const candidate = `SKU${year}${generateNumericOtp(6)}`;
    const [rows] = await conn.query(
      'SELECT id FROM student_users WHERE student_login_id = ? LIMIT 1',
      [candidate]
    );
    if (rows.length === 0) return candidate;
  }
  throw new Error('Could not generate unique Student Login ID. Please try again.');
}

// POST /api/auth/register
router.post('/register', authLimiter, async (req, res, next) => {
  try {
    const fullName = String(req.body.studentName || req.body.fullName || '').trim();
    const dob = String(req.body.dob || '').trim();
    const mobile = String(req.body.mobile || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const confirmPassword = String(req.body.confirmPassword || '');

    if (!fullName || fullName.length < 2 || fullName.length > 150) {
      return res.status(400).json({ success: false, message: 'Please enter a valid Student Name (2–150 characters).' });
    }
    if (!dob || !validator.isDate(dob, { format: 'YYYY-MM-DD', strictMode: true })) {
      return res.status(400).json({ success: false, message: 'Please enter a valid Date of Birth (YYYY-MM-DD).' });
    }
    if (!isValidIndianMobile(mobile)) {
      return res.status(400).json({ success: false, message: 'Please enter a valid 10-digit Mobile Number starting with 6–9.' });
    }
    if (!validator.isEmail(email)) {
      return res.status(400).json({ success: false, message: 'Please enter a valid Email Address.' });
    }
    if (!isStrongPassword(password)) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 8 characters and include at least one letter and one number.'
      });
    }
    if (password !== confirmPassword) {
      return res.status(400).json({ success: false, message: 'Password and Confirm Password do not match.' });
    }

    // Duplicate check
    const [existing] = await pool.query(
      'SELECT id, email, mobile FROM student_users WHERE email = ? OR mobile = ? LIMIT 1',
      [email, mobile]
    );
    if (existing.length > 0) {
      const dupField = existing[0].email === email ? 'Email Address' : 'Mobile Number';
      return res.status(409).json({
        success: false,
        message: `A student account with this ${dupField} is already registered. Please log in instead.`
      });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const created = await withTransaction(async (conn) => {
      const studentLoginId = await generateUniqueStudentLoginId(conn);
      const [userResult] = await conn.query(
        `INSERT INTO student_users (student_login_id, email, mobile, password_hash, is_email_verified, is_active)
         VALUES (?, ?, ?, ?, 0, 1)`,
        [studentLoginId, email, mobile, passwordHash]
      );
      const userId = userResult.insertId;

      await conn.query(
        `INSERT INTO student_profiles (student_user_id, full_name, dob, mobile, email)
         VALUES (?, ?, ?, ?, ?)`,
        [userId, fullName, dob, mobile, email]
      );

      return { id: userId, studentLoginId, fullName, email, mobile, dob };
    });

    // Send welcome email asynchronously if SMTP is configured
    sendEmail({
      to: created.email,
      subject: 'SKU Original Degree Portal — Registration Successful',
      text: `Dear ${created.fullName},\n\nYour registration on the Sri Krishnadevaraya University Original Degree Portal is successful.\nYour Student Login ID: ${created.studentLoginId}\n\nRegards,\nExamination Branch, SKU Ananthapuramu`
    }).catch((e) => console.error('[Register Email Error]:', e.message));

    // Regenerate session & auto-login student (redirect to Student Dashboard)
    const oldCsrf = req.session.csrfToken;
    req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.csrfToken = oldCsrf;
      req.session.student = {
        id: created.id,
        studentLoginId: created.studentLoginId,
        fullName: created.fullName,
        email: created.email,
        mobile: created.mobile,
        role: 'STUDENT'
      };
      return req.session.save((saveErr) => {
        if (saveErr) return next(saveErr);
        return res.status(201).json({
          success: true,
          message: 'Registration successful! Redirecting to your Student Dashboard.',
          student: req.session.student
        });
      });
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/auth/login
router.post('/login', authLimiter, async (req, res, next) => {
  try {
    const identifier = String(req.body.identifier || req.body.email || '').trim();
    const password = String(req.body.password || '');

    if (!identifier || !password) {
      return res.status(400).json({
        success: false,
        message: 'Please enter your Login ID / Email / Mobile and Password.'
      });
    }

    const [rows] = await pool.query(
      `SELECT u.id, u.student_login_id, u.email, u.mobile, u.password_hash, u.is_active,
              p.full_name, p.dob
       FROM student_users u
       INNER JOIN student_profiles p ON p.student_user_id = u.id
       WHERE u.student_login_id = ? OR LOWER(u.email) = LOWER(?) OR u.mobile = ?
       LIMIT 1`,
      [identifier, identifier, identifier]
    );

    if (rows.length === 0) {
      return res.status(401).json({ success: false, message: 'Invalid credentials. Please check your login details.' });
    }

    const user = rows[0];
    if (!user.is_active) {
      return res.status(403).json({ success: false, message: 'Your account is inactive. Please contact University Administration.' });
    }

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      return res.status(401).json({ success: false, message: 'Invalid credentials. Please check your login details.' });
    }

    await pool.query('UPDATE student_users SET last_login_at = NOW() WHERE id = ?', [user.id]);

    const oldCsrf = req.session.csrfToken;
    req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.csrfToken = oldCsrf;
      req.session.student = {
        id: user.id,
        studentLoginId: user.student_login_id,
        fullName: user.full_name,
        email: user.email,
        mobile: user.mobile,
        dob: user.dob,
        role: 'STUDENT'
      };
      return req.session.save((saveErr) => {
        if (saveErr) return next(saveErr);
        return res.json({
          success: true,
          message: 'Login successful.',
          student: req.session.student
        });
      });
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/auth/logout
router.post('/logout', (req, res) => {
  if (req.session) {
    delete req.session.student;
    req.session.destroy(() => {
      res.clearCookie('sku_od.sid');
      return res.json({ success: true, message: 'Logged out successfully.' });
    });
  } else {
    return res.json({ success: true, message: 'Logged out successfully.' });
  }
});

// GET /api/auth/me
router.get('/me', requireStudent, async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      `SELECT u.id, u.student_login_id, u.email, u.mobile, u.is_email_verified, u.created_at, u.last_login_at,
              p.full_name, p.dob
       FROM student_users u
       INNER JOIN student_profiles p ON p.student_user_id = u.id
       WHERE u.id = ? LIMIT 1`,
      [req.student.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Student account not found.' });
    }
    return res.json({ success: true, student: rows[0] });
  } catch (err) {
    return next(err);
  }
});

// PUT /api/auth/profile
router.put('/profile', requireStudent, async (req, res, next) => {
  try {
    const fullName = String(req.body.fullName || '').trim();
    const dob = String(req.body.dob || '').trim();

    if (!fullName || fullName.length < 2 || fullName.length > 150) {
      return res.status(400).json({ success: false, message: 'Please enter a valid full name.' });
    }
    if (!dob || !validator.isDate(dob, { format: 'YYYY-MM-DD', strictMode: true })) {
      return res.status(400).json({ success: false, message: 'Please enter a valid Date of Birth (YYYY-MM-DD).' });
    }

    await pool.query(
      'UPDATE student_profiles SET full_name = ?, dob = ? WHERE student_user_id = ?',
      [fullName, dob, req.student.id]
    );

    req.session.student.fullName = fullName;
    req.session.student.dob = dob;

    return res.json({
      success: true,
      message: 'Profile updated successfully.',
      student: req.session.student
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/auth/forgot-password
router.post('/forgot-password', authLimiter, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!validator.isEmail(email)) {
      return res.status(400).json({ success: false, message: 'Please enter a valid Email Address.' });
    }

    const [rows] = await pool.query(
      `SELECT u.id, u.email, p.full_name
       FROM student_users u
       INNER JOIN student_profiles p ON p.student_user_id = u.id
       WHERE LOWER(u.email) = ? LIMIT 1`,
      [email]
    );

    let emailDelivered = false;
    // Always return generic message when SMTP is configured to avoid account enumeration
    if (rows.length > 0) {
      const otp = generateNumericOtp(6);
      const otpHash = sha256Hex(otp);
      await pool.query(
        `UPDATE student_users
         SET reset_token_hash = ?, reset_token_expires_at = DATE_ADD(NOW(), INTERVAL 15 MINUTE)
         WHERE id = ?`,
        [otpHash, rows[0].id]
      );

      const mailRes = await sendEmail({
        to: rows[0].email,
        subject: 'SKU OD Portal — Password Reset OTP',
        text: `Dear ${rows[0].full_name},\n\nYour password reset OTP is: ${otp}\nThis OTP is valid for 15 minutes.\n\nIf you did not request this, please ignore this email.`
      });
      emailDelivered = Boolean(mailRes && mailRes.sent);
    }

    const smtpConfigured = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
    if (!smtpConfigured) {
      return res.json({
        success: true,
        smtpConfigured: false,
        emailSent: false,
        message:
          'OTP was generated, but Email (SMTP) is not configured on the server yet so the email could not be delivered. Please use the "Reset via Mobile & Date of Birth" tab below, or configure SMTP_HOST, SMTP_USER, and SMTP_PASS in Hostinger.'
      });
    }

    return res.json({
      success: true,
      smtpConfigured: true,
      emailSent: emailDelivered,
      message: 'If an account with that email exists, a 6-digit password reset OTP has been sent to your email.'
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/auth/reset-password-identity (3-factor fallback: Email + Mobile + DOB)
router.post('/reset-password-identity', authLimiter, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const mobile = String(req.body.mobile || '').trim();
    const dob = String(req.body.dob || '').trim();
    const newPassword = String(req.body.newPassword || '');
    const confirmPassword = String(req.body.confirmPassword || '');

    if (!validator.isEmail(email)) {
      return res.status(400).json({ success: false, message: 'Please enter a valid registered Email Address.' });
    }
    if (!isValidIndianMobile(mobile)) {
      return res.status(400).json({ success: false, message: 'Please enter your registered 10-digit Mobile Number.' });
    }
    if (!dob || !validator.isDate(dob, { format: 'YYYY-MM-DD', strictMode: true })) {
      return res.status(400).json({ success: false, message: 'Please enter your registered Date of Birth.' });
    }
    if (!isStrongPassword(newPassword)) {
      return res.status(400).json({
        success: false,
        message: 'New password must be at least 8 characters and include at least one letter and one number.'
      });
    }
    if (newPassword !== confirmPassword) {
      return res.status(400).json({ success: false, message: 'New Password and Confirm Password do not match.' });
    }

    const [rows] = await pool.query(
      `SELECT u.id
       FROM student_users u
       INNER JOIN student_profiles p ON p.student_user_id = u.id
       WHERE LOWER(u.email) = ? AND u.mobile = ? AND p.dob = ?
       LIMIT 1`,
      [email, mobile, dob]
    );

    if (rows.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Verification failed. Email, Mobile Number, and Date of Birth do not match our records.'
      });
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    await pool.query(
      `UPDATE student_users
       SET password_hash = ?, reset_token_hash = NULL, reset_token_expires_at = NULL
       WHERE id = ?`,
      [passwordHash, rows[0].id]
    );

    return res.json({
      success: true,
      message: 'Identity verified and password reset successfully! Redirecting to Student Login...'
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/auth/reset-password
router.post('/reset-password', authLimiter, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const otp = String(req.body.otp || '').trim();
    const newPassword = String(req.body.newPassword || '');
    const confirmPassword = String(req.body.confirmPassword || '');

    if (!validator.isEmail(email) || !/^\d{6}$/.test(otp)) {
      return res.status(400).json({ success: false, message: 'Please enter a valid Email and 6-digit OTP.' });
    }
    if (!isStrongPassword(newPassword)) {
      return res.status(400).json({
        success: false,
        message: 'New password must be at least 8 characters and include at least one letter and one number.'
      });
    }
    if (newPassword !== confirmPassword) {
      return res.status(400).json({ success: false, message: 'Passwords do not match.' });
    }

    const [rows] = await pool.query(
      `SELECT id, reset_token_hash, reset_token_expires_at
       FROM student_users
       WHERE LOWER(email) = ? AND reset_token_hash IS NOT NULL AND reset_token_expires_at > NOW()
       LIMIT 1`,
      [email]
    );

    if (rows.length === 0 || !timingSafeEqualHex(rows[0].reset_token_hash, sha256Hex(otp))) {
      return res.status(400).json({ success: false, message: 'Invalid or expired OTP.' });
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    await pool.query(
      `UPDATE student_users
       SET password_hash = ?, reset_token_hash = NULL, reset_token_expires_at = NULL
       WHERE id = ?`,
      [passwordHash, rows[0].id]
    );

    return res.json({
      success: true,
      message: 'Password reset successful. You may now log in with your new password.'
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
