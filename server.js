/**
 * Sri Krishnadevaraya University, Ananthapuramu, Andhra Pradesh
 * Original Degree (OD) / Convocation Certificate Application Portal
 * Main Express.js Server Entry Point (Hostinger Web App Compatible)
 */
require('dotenv').config();
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const compression = require('compression');
const cookieParser = require('cookie-parser');

const { testConnection } = require('./config/db');
const { createSessionMiddleware } = require('./config/session');
const { ensureCsrfToken, csrfProtection } = require('./middleware/csrf');
const { generalApiLimiter } = require('./middleware/rateLimiter');
const { errorHandler } = require('./middleware/errorHandler');

const authRoutes = require('./routes/authRoutes');
const adminAuthRoutes = require('./routes/adminAuthRoutes');
const studentRoutes = require('./routes/studentRoutes');
const paymentRoutes = require('./routes/paymentRoutes');
const adminRoutes = require('./routes/adminRoutes');
const adminFeeRoutes = require('./routes/adminFeeRoutes');
const adminImportExportRoutes = require('./routes/adminImportExportRoutes');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';

// Behind Hostinger HTTPS reverse proxy
if (isProd) {
  app.set('trust proxy', 1);
}

// Security Headers (CSP tuned for Bootstrap 5, Bootstrap Icons, Chart.js, and Razorpay Checkout)
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'self'",
          'https://cdn.jsdelivr.net',
          'https://checkout.razorpay.com'
        ],
        styleSrc: [
          "'self'",
          "'unsafe-inline'",
          'https://cdn.jsdelivr.net',
          'https://fonts.googleapis.com'
        ],
        fontSrc: ["'self'", 'https://cdn.jsdelivr.net', 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https://*.razorpay.com'],
        connectSrc: ["'self'", 'https://api.razorpay.com', 'https://lumberjack.razorpay.com'],
        frameSrc: ["'self'", 'https://api.razorpay.com', 'https://checkout.razorpay.com']
      }
    },
    crossOriginEmbedderPolicy: false
  })
);

app.use(compression());
app.use(cookieParser());

// IMPORTANT: Capture exact raw body for Razorpay Webhook signature verification
app.use('/api/webhooks/razorpay', express.raw({ type: 'application/json', limit: '2mb' }));

// Standard body parsers for all other routes
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

// MySQL-backed Sessions
app.use(createSessionMiddleware());

// General API rate limit
app.use('/api/', generalApiLimiter);

// Health Check (no CSRF needed)
app.get('/api/health', async (_req, res) => {
  try {
    await testConnection();
    return res.json({
      success: true,
      service: 'SKU Original Degree Portal',
      database: 'connected',
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    return res.status(503).json({
      success: false,
      service: 'SKU Original Degree Portal',
      database: 'disconnected',
      message: isProd ? 'Database unavailable' : err.message
    });
  }
});

// CSRF Token issuer for frontend SPA/MPA fetch wrapper
app.get('/api/csrf-token', (req, res) => {
  const token = ensureCsrfToken(req);
  return res.json({ success: true, csrfToken: token });
});

// Enforce CSRF protection on all state-changing API calls (webhooks exempted internally)
app.use(csrfProtection);

// Mount API Routes
app.use('/api/auth', authRoutes);
app.use('/api/admin/auth', adminAuthRoutes);
app.use('/api/student', studentRoutes);
app.use('/api', paymentRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/admin/fees', adminFeeRoutes);
app.use('/api/admin', adminImportExportRoutes);

// Serve static frontend files (HTML5, CSS3, Bootstrap 5, modular JS, official emblem)
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

// Fallback for unknown API routes
app.use('/api/*', (_req, res) => {
  return res.status(404).json({ success: false, message: 'API endpoint not found.' });
});

// Global error handler
app.use(errorHandler);

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`[SKU OD Portal] Server running on port ${PORT} (${process.env.NODE_ENV || 'development'})`);
    console.log(`[SKU OD Portal] Base URL: ${process.env.APP_BASE_URL || `http://localhost:${PORT}`}`);
  });
}

module.exports = app;
