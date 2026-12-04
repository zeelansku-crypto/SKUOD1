/**
 * Razorpay Payment Integration Service
 * - Server-side fee re-validation before creating every Razorpay Order
 * - Fee change detection & explicit student confirmation
 * - HMAC-SHA256 Checkout signature verification + live Razorpay API status check
 * - Atomic application locking on verified payment
 * - Idempotent Webhook processor (payment.captured, order.paid, payment.failed)
 * - Duplicate payment protection & safe retry without duplicating applications
 */
const crypto = require('crypto');
const { pool, withTransaction } = require('../config/db');
const { getRazorpayClient } = require('../config/razorpay');
const { calculateOdFee } = require('./feeService');
const { getUniversityPolicy } = require('./applicationService');
const { recordStatusHistory } = require('./auditService');
const { timingSafeEqualHex } = require('../utils/crypto');
const { sendEmail } = require('./emailService');

function computeHmacSha256(payload, secret) {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

/**
 * Step 1–5 of Payment Workflow:
 * Validate application, re-verify OD fee from MySQL, create Razorpay Order, record attempt.
 */
async function createPaymentOrder(studentUserId, applicationId, confirmFeeChange = false) {
  const razorpay = getRazorpayClient();

  // First validate & re-check fee inside a short lock
  const prep = await withTransaction(async (conn) => {
    const [rows] = await conn.query(
      'SELECT * FROM student_applications WHERE application_id = ? AND student_user_id = ? FOR UPDATE',
      [applicationId, studentUserId]
    );
    if (rows.length === 0) {
      const err = new Error('Application not found.');
      err.statusCode = 404;
      throw err;
    }

    const app = rows[0];
    if (app.payment_locked === 1 || app.payment_status === 'PAYMENT_SUCCESSFUL') {
      const err = new Error('Payment has already been completed and verified for this application.');
      err.statusCode = 409;
      throw err;
    }

    // Duplicate payment protection via ledger
    const [paidRows] = await conn.query(
      `SELECT id FROM application_payments
       WHERE application_db_id = ? AND status IN ('CAPTURED', 'PAID') LIMIT 1`,
      [app.id]
    );
    if (paidRows.length > 0) {
      const err = new Error('A verified payment already exists for this application.');
      err.statusCode = 409;
      throw err;
    }

    // Require student photo before payment
    if (!app.Student_photo) {
      const err = new Error('Please upload your passport photograph before proceeding to payment.');
      err.statusCode = 400;
      throw err;
    }

    const policy = await getUniversityPolicy(conn);
    if (policy.requireSignature && !app.student_signature) {
      const err = new Error('Please upload your signature as required by University policy before payment.');
      err.statusCode = 400;
      throw err;
    }

    // Re-calculate authoritative OD fee from MySQL
    const feeResult = await calculateOdFee(
      {
        modeOfStudy: app.MODE_OF_STUDY,
        course: app.COURSE,
        monthPass: app.MONTH_PASS,
        yearPass: app.YEAR_PASS
      },
      conn
    );

    if (!feeResult.found) {
      const err = new Error(feeResult.message);
      err.statusCode = feeResult.statusCode || 422;
      throw err;
    }

    const savedFee = Number(app.OD_AMOUNT);
    const liveFee = Number(feeResult.odFee);

    if (savedFee !== liveFee && !confirmFeeChange) {
      return {
        feeChanged: true,
        oldFee: savedFee,
        newFee: liveFee,
        applicationId: app.application_id
      };
    }

    if (savedFee !== liveFee && confirmFeeChange) {
      await conn.query(
        'UPDATE student_applications SET OD_AMOUNT = ?, fee_snapshot_at = NOW() WHERE id = ?',
        [liveFee, app.id]
      );
    }

    return {
      feeChanged: false,
      appDbId: app.id,
      applicationId: app.application_id,
      studentName: app.NAME,
      email: app.MAILID,
      mobile: app.MOBILE,
      mode: app.MODE_OF_STUDY,
      course: app.COURSE,
      yearPass: app.YEAR_PASS,
      oldStatus: app.application_status,
      amountInr: liveFee
    };
  });

  if (prep.feeChanged) {
    return prep;
  }

  // Validate Razorpay key format before calling Orders API
  const keyId = String(process.env.RAZORPAY_KEY_ID || '').trim();
  const keySecret = String(process.env.RAZORPAY_KEY_SECRET || '').trim();
  if (!keyId.startsWith('rzp_') || !keySecret || keySecret.includes('YOUR_') || keySecret.includes('replace_with')) {
    const err = new Error(
      'Razorpay API keys (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET) are not configured yet. Please add valid Razorpay Test or Live keys in Hostinger Environment Variables and redeploy.'
    );
    err.statusCode = 503;
    err.expose = true;
    throw err;
  }

  // Create Razorpay Order (amount in paise)
  const amountPaise = Math.round(prep.amountInr * 100);
  let order;
  try {
    order = await razorpay.orders.create({
      amount: amountPaise,
      currency: 'INR',
      receipt: prep.applicationId,
      notes: {
        application_id: prep.applicationId,
        student_user_id: String(studentUserId),
        mode_of_study: prep.mode,
        course: prep.course,
        year_pass: String(prep.yearPass)
      }
    });
  } catch (rzpErr) {
    const desc =
      (rzpErr && rzpErr.error && rzpErr.error.description) ||
      (rzpErr && rzpErr.message) ||
      'Razorpay order creation failed';
    const err = new Error(`Razorpay Gateway Error: ${desc}. Please verify RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in Hostinger Environment Variables.`);
    err.statusCode = 502;
    err.expose = true;
    throw err;
  }

  // Persist order in application_payments and update student_applications
  await withTransaction(async (conn) => {
    await conn.query(
      `INSERT INTO application_payments
         (application_db_id, application_id, student_user_id, gateway, gateway_order_id, amount, currency, status, raw_response_json)
       VALUES (?, ?, ?, 'RAZORPAY', ?, ?, 'INR', 'CREATED', ?)`,
      [
        prep.appDbId,
        prep.applicationId,
        studentUserId,
        order.id,
        prep.amountInr,
        JSON.stringify(order)
      ]
    );

    await conn.query(
      `UPDATE student_applications
       SET gateway_order_id = ?, payment_status = 'PAYMENT_PENDING', application_status = 'PAYMENT_PENDING'
       WHERE id = ? AND payment_locked = 0`,
      [order.id, prep.appDbId]
    );

    await recordStatusHistory(conn, {
      applicationDbId: prep.appDbId,
      oldStatus: prep.oldStatus,
      newStatus: 'PAYMENT_PENDING',
      changedByRole: 'STUDENT',
      changedById: studentUserId,
      remarks: `Razorpay order created: ${order.id} (₹${prep.amountInr})`
    });
  });

  return {
    feeChanged: false,
    keyId: process.env.RAZORPAY_KEY_ID,
    orderId: order.id,
    amount: amountPaise,
    amountInr: prep.amountInr,
    currency: 'INR',
    applicationId: prep.applicationId,
    prefill: {
      name: prep.studentName,
      email: prep.email,
      contact: prep.mobile
    }
  };
}

/**
 * Shared atomic finalizer: marks application PAID & LOCKED.
 * Idempotent if called by both checkout verify and webhook.
 */
async function finalizeVerifiedPayment(conn, {
  applicationDbId,
  gatewayOrderId,
  gatewayPaymentId,
  gatewaySignature = null,
  paidAmountInr,
  paymentMethod = null,
  transactionReference = null,
  verifiedVia = 'CHECKOUT_VERIFY',
  rawPaymentObj = null,
  actorRole = 'SYSTEM',
  actorId = null
}) {
  const [appRows] = await conn.query(
    'SELECT id, application_id, NAME, MAILID, OD_AMOUNT, payment_locked, payment_status, application_status FROM student_applications WHERE id = ? FOR UPDATE',
    [applicationDbId]
  );
  if (appRows.length === 0) {
    throw new Error('Application record missing during payment finalization.');
  }
  const app = appRows[0];

  // Update payment ledger row
  await conn.query(
    `UPDATE application_payments
     SET gateway_payment_id = ?,
         gateway_signature = COALESCE(?, gateway_signature),
         status = 'PAID',
         payment_method = COALESCE(?, payment_method),
         transaction_reference = COALESCE(?, transaction_reference),
         verified_via = COALESCE(verified_via, ?),
         paid_at = COALESCE(paid_at, NOW()),
         raw_response_json = COALESCE(?, raw_response_json)
     WHERE gateway_order_id = ?`,
    [
      gatewayPaymentId,
      gatewaySignature,
      paymentMethod,
      transactionReference || gatewayPaymentId,
      verifiedVia,
      rawPaymentObj ? JSON.stringify(rawPaymentObj) : null,
      gatewayOrderId
    ]
  );

  // If already locked & paid, keep idempotent
  if (app.payment_locked === 1 && app.payment_status === 'PAYMENT_SUCCESSFUL') {
    return { alreadyLocked: true, applicationId: app.application_id };
  }

  const oldStatus = app.application_status;

  await conn.query(
    `UPDATE student_applications
     SET gateway_order_id = ?,
         gateway_payment_id = ?,
         Amount = ?,
         payment_status = 'PAYMENT_SUCCESSFUL',
         payment_date = COALESCE(payment_date, NOW()),
         transaction_reference = ?,
         application_status = 'APPLICATION_LOCKED',
         payment_locked = 1,
         submitted_at = COALESCE(submitted_at, NOW())
     WHERE id = ?`,
    [
      gatewayOrderId,
      gatewayPaymentId,
      paidAmountInr,
      transactionReference || gatewayPaymentId,
      app.id
    ]
  );

  await recordStatusHistory(conn, {
    applicationDbId: app.id,
    oldStatus,
    newStatus: 'PAYMENT_SUCCESSFUL',
    changedByRole: actorRole,
    changedById: actorId,
    remarks: `Payment verified via ${verifiedVia}. Payment ID: ${gatewayPaymentId}`
  });

  await recordStatusHistory(conn, {
    applicationDbId: app.id,
    oldStatus: 'PAYMENT_SUCCESSFUL',
    newStatus: 'APPLICATION_LOCKED',
    changedByRole: 'SYSTEM',
    changedById: null,
    remarks: 'Application automatically locked after verified payment.'
  });

  // Non-blocking payment confirmation email
  sendEmail({
    to: app.MAILID,
    subject: `SKU OD Application Payment Confirmed — ${app.application_id}`,
    text: `Dear ${app.NAME},\n\nYour Original Degree application payment of Rs. ${paidAmountInr} has been verified.\nApplication ID: ${app.application_id}\nRazorpay Order ID: ${gatewayOrderId}\nRazorpay Payment ID: ${gatewayPaymentId}\n\nYour application is now locked and your official A4 Application PDF is ready for download on your Student Dashboard.\n\nRegards,\nExamination Branch, Sri Krishnadevaraya University`
  }).catch((e) => console.error('[Payment Receipt Email Error]:', e.message));

  return { alreadyLocked: false, applicationId: app.application_id };
}

/**
 * Step 8–13 of Payment Workflow:
 * Verify Razorpay Checkout signature + confirm payment status directly with Razorpay API.
 */
async function verifyCheckoutPayment(studentUserId, {
  applicationId,
  razorpay_order_id,
  razorpay_payment_id,
  razorpay_signature
}) {
  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    const err = new Error('Missing Razorpay payment verification parameters.');
    err.statusCode = 400;
    throw err;
  }

  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keySecret) {
    const err = new Error('Razorpay secret key is not configured on the server.');
    err.statusCode = 503;
    throw err;
  }

  // 1. Verify HMAC-SHA256 signature
  const expectedSig = computeHmacSha256(`${razorpay_order_id}|${razorpay_payment_id}`, keySecret);
  if (!timingSafeEqualHex(expectedSig, String(razorpay_signature))) {
    const err = new Error('Payment signature verification failed. Please do not tamper with payment responses.');
    err.statusCode = 400;
    throw err;
  }

  // 2. Fetch payment directly from Razorpay API (never trust browser success alone)
  const razorpay = getRazorpayClient();
  const rzpPayment = await razorpay.payments.fetch(razorpay_payment_id);

  if (!rzpPayment || rzpPayment.order_id !== razorpay_order_id) {
    const err = new Error('Razorpay payment does not match the specified order.');
    err.statusCode = 400;
    throw err;
  }

  // If authorized but not yet captured, capture it
  let finalPaymentObj = rzpPayment;
  if (rzpPayment.status === 'authorized') {
    finalPaymentObj = await razorpay.payments.capture(
      razorpay_payment_id,
      rzpPayment.amount,
      rzpPayment.currency || 'INR'
    );
  }

  if (finalPaymentObj.status !== 'captured') {
    const err = new Error(`Payment is not captured yet (current status: ${finalPaymentObj.status}).`);
    err.statusCode = 400;
    throw err;
  }

  // 3. Reconcile against MySQL payment ledger & lock application
  return withTransaction(async (conn) => {
    const [payRows] = await conn.query(
      `SELECT p.*, a.student_user_id, a.application_id AS app_code
       FROM application_payments p
       INNER JOIN student_applications a ON a.id = p.application_db_id
       WHERE p.gateway_order_id = ?
       LIMIT 1 FOR UPDATE`,
      [razorpay_order_id]
    );

    if (payRows.length === 0) {
      const err = new Error('Order record not found in database.');
      err.statusCode = 404;
      throw err;
    }

    const payRow = payRows[0];
    if (payRow.student_user_id !== studentUserId || (applicationId && payRow.app_code !== applicationId)) {
      const err = new Error('Order does not belong to the authenticated student.');
      err.statusCode = 403;
      throw err;
    }

    const expectedPaise = Math.round(Number(payRow.amount) * 100);
    if (Number(finalPaymentObj.amount) !== expectedPaise) {
      const err = new Error('Paid amount mismatch detected. Contact University Administration.');
      err.statusCode = 400;
      throw err;
    }

    const txnRef =
      (finalPaymentObj.acquirer_data &&
        (finalPaymentObj.acquirer_data.rrn ||
          finalPaymentObj.acquirer_data.upi_transaction_id ||
          finalPaymentObj.acquirer_data.bank_transaction_id)) ||
      razorpay_payment_id;

    return finalizeVerifiedPayment(conn, {
      applicationDbId: payRow.application_db_id,
      gatewayOrderId: razorpay_order_id,
      gatewayPaymentId: razorpay_payment_id,
      gatewaySignature: razorpay_signature,
      paidAmountInr: Number(payRow.amount),
      paymentMethod: finalPaymentObj.method || null,
      transactionReference: txnRef,
      verifiedVia: 'CHECKOUT_VERIFY',
      rawPaymentObj: finalPaymentObj,
      actorRole: 'STUDENT',
      actorId: studentUserId
    });
  });
}

/**
 * Record failed or cancelled checkout attempt so student can cleanly retry.
 */
async function recordCheckoutFailure(studentUserId, { razorpay_order_id, reason }) {
  if (!razorpay_order_id) return;
  await withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT p.id, p.application_db_id, a.payment_locked, a.application_status
       FROM application_payments p
       INNER JOIN student_applications a ON a.id = p.application_db_id
       WHERE p.gateway_order_id = ? AND a.student_user_id = ?
       LIMIT 1 FOR UPDATE`,
      [razorpay_order_id, studentUserId]
    );
    if (rows.length === 0) return;
    const row = rows[0];
    if (row.payment_locked === 1) return;

    await conn.query(
      `UPDATE application_payments
       SET status = 'FAILED', failure_reason = ?
       WHERE id = ? AND status NOT IN ('CAPTURED', 'PAID')`,
      [String(reason || 'Payment failed or cancelled by student').slice(0, 500), row.id]
    );

    await conn.query(
      `UPDATE student_applications
       SET payment_status = 'PAYMENT_FAILED', application_status = 'PAYMENT_FAILED'
       WHERE id = ? AND payment_locked = 0`,
      [row.application_db_id]
    );

    await recordStatusHistory(conn, {
      applicationDbId: row.application_db_id,
      oldStatus: row.application_status,
      newStatus: 'PAYMENT_FAILED',
      changedByRole: 'STUDENT',
      changedById: studentUserId,
      remarks: String(reason || 'Payment failed or abandoned').slice(0, 500)
    });
  });
}

/**
 * Process Razorpay Webhook (payment.captured, order.paid, payment.failed)
 * with HMAC-SHA256 verification and strict event_id idempotency.
 */
async function processRazorpayWebhook(rawBodyBuffer, signatureHeader, eventIdHeader) {
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!webhookSecret) {
    const err = new Error('RAZORPAY_WEBHOOK_SECRET is not configured.');
    err.statusCode = 503;
    throw err;
  }

  const expectedSig = computeHmacSha256(rawBodyBuffer, webhookSecret);
  const sigValid = timingSafeEqualHex(expectedSig, String(signatureHeader || ''));
  if (!sigValid) {
    const err = new Error('Invalid Razorpay webhook signature.');
    err.statusCode = 400;
    throw err;
  }

  const payload = JSON.parse(rawBodyBuffer.toString('utf8'));
  const eventType = payload.event || 'unknown';
  const paymentEntity = payload.payload && payload.payload.payment && payload.payload.payment.entity;
  const orderEntity = payload.payload && payload.payload.order && payload.payload.order.entity;

  const gatewayOrderId =
    (paymentEntity && paymentEntity.order_id) || (orderEntity && orderEntity.id) || null;
  const gatewayPaymentId = (paymentEntity && paymentEntity.id) || null;

  const eventId =
    String(eventIdHeader || '').trim() ||
    `${eventType}:${gatewayOrderId || 'none'}:${gatewayPaymentId || payload.created_at || Date.now()}`;

  return withTransaction(async (conn) => {
    // Idempotency check via unique constraint on razorpay_webhook_events.event_id
    const [existingEvt] = await conn.query(
      'SELECT id, processing_status FROM razorpay_webhook_events WHERE event_id = ? LIMIT 1',
      [eventId]
    );
    if (existingEvt.length > 0) {
      return { duplicate: true, eventId, eventType };
    }

    await conn.query(
      `INSERT INTO razorpay_webhook_events
         (event_id, event_type, gateway_order_id, gateway_payment_id, signature_valid, processing_status, payload_json)
       VALUES (?, ?, ?, ?, 1, 'RECEIVED', ?)`,
      [eventId, eventType, gatewayOrderId, gatewayPaymentId, JSON.stringify(payload)]
    );

    if (!gatewayOrderId) {
      await conn.query(
        `UPDATE razorpay_webhook_events SET processing_status = 'IGNORED', processed_at = NOW() WHERE event_id = ?`,
        [eventId]
      );
      return { duplicate: false, ignored: true, eventId, eventType };
    }

    const [payRows] = await conn.query(
      'SELECT * FROM application_payments WHERE gateway_order_id = ? LIMIT 1 FOR UPDATE',
      [gatewayOrderId]
    );

    if (payRows.length === 0) {
      await conn.query(
        `UPDATE razorpay_webhook_events SET processing_status = 'IGNORED', error_message = 'Order not found', processed_at = NOW() WHERE event_id = ?`,
        [eventId]
      );
      return { duplicate: false, ignored: true, eventId, eventType };
    }

    const payRow = payRows[0];

    if (eventType === 'payment.captured' || eventType === 'order.paid') {
      const amountPaise =
        (paymentEntity && paymentEntity.amount) || (orderEntity && orderEntity.amount_paid) || 0;
      const expectedPaise = Math.round(Number(payRow.amount) * 100);

      if (amountPaise && Number(amountPaise) !== expectedPaise) {
        await conn.query(
          `UPDATE razorpay_webhook_events SET processing_status = 'ERROR', error_message = 'Amount mismatch', processed_at = NOW() WHERE event_id = ?`,
          [eventId]
        );
        return { duplicate: false, error: 'Amount mismatch', eventId };
      }

      const txnRef =
        (paymentEntity &&
          paymentEntity.acquirer_data &&
          (paymentEntity.acquirer_data.rrn ||
            paymentEntity.acquirer_data.upi_transaction_id ||
            paymentEntity.acquirer_data.bank_transaction_id)) ||
        gatewayPaymentId ||
        gatewayOrderId;

      await finalizeVerifiedPayment(conn, {
        applicationDbId: payRow.application_db_id,
        gatewayOrderId,
        gatewayPaymentId: gatewayPaymentId || payRow.gateway_payment_id || `ORDER_${gatewayOrderId}`,
        paidAmountInr: Number(payRow.amount),
        paymentMethod: (paymentEntity && paymentEntity.method) || null,
        transactionReference: txnRef,
        verifiedVia: 'WEBHOOK',
        rawPaymentObj: paymentEntity || orderEntity,
        actorRole: 'WEBHOOK',
        actorId: null
      });
    } else if (eventType === 'payment.failed') {
      const failReason =
        (paymentEntity && (paymentEntity.error_description || paymentEntity.error_reason)) ||
        'Payment failed at gateway';

      await conn.query(
        `UPDATE application_payments
         SET status = 'FAILED',
             gateway_payment_id = COALESCE(?, gateway_payment_id),
             failure_code = ?,
             failure_reason = ?,
             raw_response_json = ?
         WHERE id = ? AND status NOT IN ('CAPTURED', 'PAID')`,
        [
          gatewayPaymentId,
          (paymentEntity && paymentEntity.error_code) || null,
          String(failReason).slice(0, 500),
          JSON.stringify(paymentEntity || payload),
          payRow.id
        ]
      );

      await conn.query(
        `UPDATE student_applications
         SET payment_status = 'PAYMENT_FAILED', application_status = 'PAYMENT_FAILED'
         WHERE id = ? AND payment_locked = 0`,
        [payRow.application_db_id]
      );

      await recordStatusHistory(conn, {
        applicationDbId: payRow.application_db_id,
        oldStatus: 'PAYMENT_PENDING',
        newStatus: 'PAYMENT_FAILED',
        changedByRole: 'WEBHOOK',
        changedById: null,
        remarks: `Webhook payment.failed: ${String(failReason).slice(0, 400)}`
      });
    }

    await conn.query(
      `UPDATE razorpay_webhook_events SET processing_status = 'PROCESSED', processed_at = NOW() WHERE event_id = ?`,
      [eventId]
    );

    return { duplicate: false, processed: true, eventId, eventType };
  });
}

module.exports = {
  createPaymentOrder,
  verifyCheckoutPayment,
  recordCheckoutFailure,
  processRazorpayWebhook
};
