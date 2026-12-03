/**
 * Email Service (Nodemailer SMTP)
 * Supports Hostinger SMTP or any standard SMTP server.
 * Gracefully logs when SMTP_USER is not configured (dev mode).
 */
const nodemailer = require('nodemailer');

let transporter = null;

function getTransporter() {
  if (transporter) return transporter;
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) {
    return null;
  }
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 465),
    secure: String(process.env.SMTP_SECURE || 'true') === 'true',
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS
    }
  });
  return transporter;
}

async function sendEmail({ to, subject, text, html }) {
  const tx = getTransporter();
  if (!tx) {
    console.log(`[Email - SMTP Not Configured] To: ${to} | Subject: ${subject}`);
    return { sent: false, simulated: true };
  }
  const info = await tx.sendMail({
    from: process.env.SMTP_FROM || `"SKU Examination Branch" <${process.env.SMTP_USER}>`,
    to,
    subject,
    text,
    html
  });
  return { sent: true, messageId: info.messageId };
}

module.exports = { sendEmail };
