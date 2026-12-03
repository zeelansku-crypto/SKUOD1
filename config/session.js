/**
 * Express Session Configuration backed by MySQL (express-mysql-session)
 * Compatible with Hostinger Unlimited Web Applications (no Redis needed).
 */
const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);
const { pool } = require('./db');

function createSessionMiddleware() {
  const isProd = process.env.NODE_ENV === 'production';

  const sessionStore = new MySQLStore(
    {
      clearExpired: true,
      checkExpirationInterval: 15 * 60 * 1000, // 15 min
      expiration: 8 * 60 * 60 * 1000, // 8 hours
      createDatabaseTable: true,
      schema: {
        tableName: 'sessions',
        columnNames: {
          session_id: 'session_id',
          expires: 'expires',
          data: 'data'
        }
      }
    },
    pool
  );

  return session({
    name: 'sku_od.sid',
    secret: process.env.SESSION_SECRET || 'sku-dev-session-secret-replace-in-prod',
    store: sessionStore,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    proxy: isProd,
    cookie: {
      httpOnly: true,
      secure: isProd,
      sameSite: 'lax',
      maxAge: 8 * 60 * 60 * 1000 // 8 hours
    }
  });
}

module.exports = { createSessionMiddleware };
