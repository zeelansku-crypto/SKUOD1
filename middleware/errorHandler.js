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

  return res.status(status).json({
    success: false,
    message: status < 500 || !isProd ? err.message : 'An internal server error occurred. Please try again.'
  });
}

module.exports = { errorHandler };
