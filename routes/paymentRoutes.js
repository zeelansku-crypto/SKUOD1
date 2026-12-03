/**
 * Razorpay Payment, Webhook, and Verified Application PDF Routes
 */
const express = require('express');
const { pool } = require('../config/db');
const { requireStudent, requireStudentOrAdmin } = require('../middleware/auth');
const { paymentLimiter } = require('../middleware/rateLimiter');
const {
  createPaymentOrder,
  verifyCheckoutPayment,
  recordCheckoutFailure,
  processRazorpayWebhook
} = require('../services/razorpayService');
const { streamApplicationPdf } = require('../services/pdfService');

const router = express.Router();

// POST /api/payments/create-order
router.post('/payments/create-order', requireStudent, paymentLimiter, async (req, res, next) => {
  try {
    const { applicationId, confirmFeeChange } = req.body;
    if (!applicationId) {
      return res.status(400).json({ success: false, message: 'Application ID is required.' });
    }

    const result = await createPaymentOrder(
      req.student.id,
      String(applicationId).trim(),
      Boolean(confirmFeeChange)
    );

    if (result.feeChanged) {
      return res.status(409).json({
        success: false,
        feeChanged: true,
        oldFee: result.oldFee,
        newFee: result.newFee,
        message: `The University OD fee has been updated from ₹${result.oldFee} to ₹${result.newFee}. Please confirm to proceed with the updated fee.`
      });
    }

    return res.json({ success: true, order: result });
  } catch (err) {
    return next(err);
  }
});

// POST /api/payments/verify
router.post('/payments/verify', requireStudent, paymentLimiter, async (req, res, next) => {
  try {
    const result = await verifyCheckoutPayment(req.student.id, req.body);
    return res.json({
      success: true,
      message: 'Payment verified successfully! Your application is now locked and your A4 PDF is ready for download.',
      ...result
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/payments/failure
router.post('/payments/failure', requireStudent, async (req, res, next) => {
  try {
    await recordCheckoutFailure(req.student.id, req.body);
    return res.json({
      success: true,
      message: 'Payment failure recorded. You may retry payment for the same application.'
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/webhooks/razorpay  (Raw body is attached by server.js express.raw())
router.post('/webhooks/razorpay', async (req, res) => {
  try {
    const signature = req.get('x-razorpay-signature');
    const eventId = req.get('x-razorpay-event-id');
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));

    const result = await processRazorpayWebhook(rawBody, signature, eventId);
    return res.status(200).json({ success: true, ...result });
  } catch (err) {
    console.error('[Razorpay Webhook Error]:', err.message);
    return res.status(err.statusCode || 400).json({ success: false, message: err.message });
  }
});

// GET /api/applications/:applicationId/pdf
router.get('/applications/:applicationId/pdf', requireStudentOrAdmin, async (req, res, next) => {
  try {
    const params = [req.params.applicationId];
    let ownershipSql = '';
    if (req.actorRole === 'STUDENT') {
      ownershipSql = ' AND student_user_id = ?';
      params.push(req.student.id);
    }

    const [rows] = await pool.query(
      `SELECT * FROM student_applications WHERE application_id = ?${ownershipSql} LIMIT 1`,
      params
    );

    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Application not found.' });
    }

    const app = rows[0];
    // Students can download official final PDF only after verified payment
    if (req.actorRole === 'STUDENT' && app.payment_status !== 'PAYMENT_SUCCESSFUL') {
      return res.status(403).json({
        success: false,
        message: 'Application PDF can be downloaded only after successful verified payment.'
      });
    }

    return streamApplicationPdf(app, res);
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
