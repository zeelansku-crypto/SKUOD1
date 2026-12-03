/**
 * Audit Logging & Application Status History Service
 */
const { pool } = require('../config/db');

async function recordStatusHistory(connOrPool, {
  applicationDbId,
  oldStatus,
  newStatus,
  changedByRole,
  changedById = null,
  remarks = null
}) {
  const db = connOrPool || pool;
  await db.query(
    `INSERT INTO application_status_history
       (application_db_id, old_status, new_status, changed_by_role, changed_by_id, remarks)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [applicationDbId, oldStatus || null, newStatus, changedByRole, changedById, remarks]
  );
}

async function recordAdminAudit(connOrPool, {
  adminUserId,
  action,
  entityType,
  entityId,
  reason = null,
  beforeObj = null,
  afterObj = null,
  req = null
}) {
  const db = connOrPool || pool;
  const ip = req ? (req.ip || req.headers['x-forwarded-for'] || '').toString().slice(0, 64) : null;
  const ua = req ? (req.get('user-agent') || '').slice(0, 255) : null;

  await db.query(
    `INSERT INTO admin_audit_logs
       (admin_user_id, action, entity_type, entity_id, reason, before_json, after_json, ip_address, user_agent)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      adminUserId || null,
      action,
      entityType,
      String(entityId),
      reason,
      beforeObj ? JSON.stringify(beforeObj) : null,
      afterObj ? JSON.stringify(afterObj) : null,
      ip,
      ua
    ]
  );
}

module.exports = {
  recordStatusHistory,
  recordAdminAudit
};
