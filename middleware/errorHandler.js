/**
 * Global Error Handler Middleware
 */
function errorHandler(err, req, res, _next) {
  const status = err.statusCode || err.status || 500;
  const isProd = process.env.NODE_ENV === 'production';

  if (status >= 500) {
    console.error(`[Error] ${req.method} ${req.originalUrl}:`, err);
  }

  // Multer file upload errors
  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({
      success: false,
      message: 'Uploaded file exceeds the maximum allowed size.'
    });
  }

  const safeCode = err.code && /^[A-Z0-9_]+$/.test(String(err.code)) ? String(err.code) : null;
  const prodMessage = safeCode
    ? `An internal server error occurred (${safeCode}). Please check database/server configuration and try again.`
    : 'An internal server error occurred. Please try again.';

  return res.status(status).json({
    success: false,
    code: safeCode || undefined,
    message: status < 500 || err.expose || !isProd ? err.message : prodMessage
  });
}

module.exports = { errorHandler };
