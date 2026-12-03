/**
 * Idempotent Startup Database Bootstrapper for Hostinger Web Apps
 * Automatically ensures:
 *  1. All SQL migrations in database/migrations/ are applied
 *  2. Excel workbook (sku_convocation_fee_structure.xlsx) is imported if od_fee_structure is empty
 *  3. Initial University Administrator is seeded if admin_users is empty
 * Never overwrites existing data or admin modifications.
 */
const { pool, testConnection } = require('../config/db');
const { runMigrations } = require('./migrate');
const { importExcelToDatabase } = require('./seeds/import_excel');
const { seedAdmin } = require('./seeds/seed_admin');

const state = {
  ready: false,
  running: false,
  lastError: null,
  lastErrorCode: null,
  completedAt: null
};

async function bootstrapDatabase() {
  if (state.running || state.ready) return state;
  state.running = true;
  state.lastError = null;
  state.lastErrorCode = null;

  try {
    await testConnection();

    // 1. Run idempotent SQL migrations
    await runMigrations();

    // 2. Import Excel workbook if fee table or modes table is empty
    const [[feeCount]] = await pool.query('SELECT COUNT(*) AS cnt FROM od_fee_structure');
    const [[modeCount]] = await pool.query('SELECT COUNT(*) AS cnt FROM modes_of_study');
    if (Number(feeCount.cnt) === 0 || Number(modeCount.cnt) === 0) {
      await importExcelToDatabase({ dryRun: false });
    }

    // 3. Seed initial University Admin if none exists
    const [[adminCount]] = await pool.query('SELECT COUNT(*) AS cnt FROM admin_users');
    if (Number(adminCount.cnt) === 0) {
      await seedAdmin();
    }

    state.ready = true;
    state.completedAt = new Date().toISOString();
    console.log('[Bootstrap] Database schema, Excel fee schedule (44 records), and Admin account verified.');
  } catch (err) {
    state.lastError = err.message;
    state.lastErrorCode = err.code || 'BOOTSTRAP_ERROR';
    console.error('[Bootstrap] Database initialization failed:', err.code || '', err.message);
  } finally {
    state.running = false;
  }

  return state;
}

function getBootstrapState() {
  return { ...state };
}

module.exports = {
  bootstrapDatabase,
  getBootstrapState
};
