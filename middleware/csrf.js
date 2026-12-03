/**
 * Session-backed Synchronizer CSRF Token Middleware
 * Protects all state-changing API requests (POST, PUT, PATCH, DELETE)
 * except Razorpay webhooks (which use HMAC-SHA256 webhook signature verification).
 */
const { generateSecureToken, timingSafeEqualHex } = require('../utils/crypto');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function ensureCsrfToken(req) {
  if (!req.session) return null;
  if (!req.session.csrfToken) {
    req.session.csrfToken = generateSecureToken(32);
  }
  return req.session.csrfToken;
}

function csrfProtection(req, res, next) {
  // Webhooks authenticate via Razorpay HMAC signature, not browser cookies
  if (req.path.startsWith('/api/webhooks/')) {
    return next();
  }
  if (SAFE_METHODS.has(req.method)) {
    return next();
  }

  const sessionToken = req.session && req.session.csrfToken;
  const requestToken = req.get('X-CSRF-Token') || (req.body && req.body._csrf);

  if (!sessionToken || !requestToken || !timingSafeEqualHex(sessionToken, String(requestToken))) {
    return res.status(403).json({
      success: false,
      message: 'Invalid or missing CSRF security token. Please refresh the page and try again.'
    });
  }

  return next();
}

module.exports = {
  ensureCsrfToken,
  csrfProtection
};
