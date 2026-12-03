/**
 * Database Migration Runner
 * Executes ordered SQL files in database/migrations/ and tracks them in schema_migrations.
 */
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
require('dotenv').config();

async function runMigrations() {
  const host = process.env.DB_HOST || '127.0.0.1';
  const port = Number(process.env.DB_PORT || 3306);
  const user = process.env.DB_USER || 'root';
  const password = process.env.DB_PASSWORD || '';
  const database = process.env.DB_NAME || 'sku_od_portal';

  console.log(`[Migrate] Connecting to MySQL at ${host}:${port} (DB: ${database})...`);

  const conn = await mysql.createConnection({
    host,
    port,
    user,
    password,
    database,
    multipleStatements: true
  });

  try {
    // Ensure schema_migrations exists before querying it
    await conn.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        migration_name VARCHAR(150) NOT NULL,
        executed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uq_migration_name (migration_name)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    const [appliedRows] = await conn.query('SELECT migration_name FROM schema_migrations');
    const applied = new Set(appliedRows.map((r) => r.migration_name));

    const migrationsDir = path.join(__dirname, 'migrations');
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    let count = 0;
    for (const file of files) {
      if (applied.has(file)) {
        console.log(`[Migrate] Skipping already applied: ${file}`);
        continue;
      }
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      console.log(`[Migrate] Applying: ${file}...`);
      await conn.query(sql);
      await conn.query('INSERT INTO schema_migrations (migration_name) VALUES (?)', [file]);
      console.log(`[Migrate] Applied successfully: ${file}`);
      count++;
    }

    console.log(`[Migrate] Complete. ${count} new migration(s) applied.`);
  } finally {
    await conn.end();
  }
}

if (require.main === module) {
  runMigrations().catch((err) => {
    console.error('[Migrate] Failed:', err.message);
    process.exit(1);
  });
}

module.exports = { runMigrations };
