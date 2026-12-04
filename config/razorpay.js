/**
 * Razorpay SDK Configuration
 * Secrets are loaded strictly from environment variables and never sent to the browser.
 */
const Razorpay = require('razorpay');

let razorpayInstance = null;

function getRazorpayClient() {
  if (razorpayInstance) return razorpayInstance;
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;

  if (!keyId || !keySecret) {
    const err = new Error(
      'Razorpay payment gateway is not configured on the server. Please add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in Hostinger Environment Variables.'
    );
    err.statusCode = 503;
    err.expose = true;
    throw err;
  }

  razorpayInstance = new Razorpay({
    key_id: keyId,
    key_secret: keySecret
  });
  return razorpayInstance;
}

module.exports = { getRazorpayClient };
