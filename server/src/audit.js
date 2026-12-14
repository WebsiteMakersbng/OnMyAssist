// Append-only admin audit trail (AUD-019). Every admin mutation records
// who did what to which entity; the actor name/role are snapshotted onto
// the row so history stays readable after renames or departures.
//
// Writing is best-effort by contract: writeAudit never throws and never
// fails the request that triggered it. An unmigrated database (no
// admin_audit_log table yet) simply drops the row.
import { query } from './db.js';

function actorOf(reqOrActor) {
  if (!reqOrActor || typeof reqOrActor !== 'object') return {};
  const user = reqOrActor.user && typeof reqOrActor.user === 'object' ? reqOrActor.user : reqOrActor;
  return {
    id: user.id ?? null,
    name: user.display_name ?? user.displayName ?? null,
    role: user.role ?? null,
    // AUD-038: snapshot the admin sub-role alongside the base role.
    adminRole: user.role === 'admin' ? (user.admin_role ?? user.adminRole ?? 'super') : null
  };
}

function detailText(detail) {
  if (detail == null) return null;
  try {
    const text = typeof detail === 'string' ? JSON.stringify(detail) : JSON.stringify(detail);
    // The column is JSON, so a truncated document would fail the insert;
    // oversized details degrade to a marker instead of losing the row.
    if (!text || text.length > 4000) return '{"truncated":true}';
    return text;
  } catch {
    return null;
  }
}

// writeAudit(req, action, entityType, entityId, detail)
// `req` is the Express request (actor read from req.user); a plain
// { id, display_name, role } actor object also works, and null records a
// system actor (used by offer expiry). detail is stored as JSON text.
async function insertAudit(execute, reqOrActor, action, entityType, entityId, detail) {
  if (!action || !entityType) return null;
  const actor = actorOf(reqOrActor);
  const enrichedDetail = actor.adminRole && detail && typeof detail === 'object' && !Array.isArray(detail)
    ? { ...detail, adminRole: actor.adminRole }
    : detail;
  const result = await execute(
    `INSERT INTO admin_audit_log (actor_id, actor_name, actor_role, action, entity_type, entity_id, detail)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      actor.id != null ? Number(actor.id) : null,
      actor.name ? String(actor.name).slice(0, 120) : null,
      actor.role ? String(actor.role).slice(0, 32) : null,
      String(action).slice(0, 64),
      String(entityType).slice(0, 64),
      entityId != null && Number.isFinite(Number(entityId)) ? Number(entityId) : null,
      detailText(enrichedDetail)
    ]
  );
  return result.insertId ?? null;
}

export async function writeAudit(reqOrActor, action, entityType, entityId, detail) {
  try {
    return await insertAudit(query, reqOrActor, action, entityType, entityId, detail);
  } catch (error) {
    console.warn('Audit write failed', error?.code || error?.name || 'Error');
    return null;
  }
}

// Same best-effort insert on a transaction connection, so the audit
// row commits or rolls back with the change it records (spec 0019
// area catalog writes).
export async function writeAuditTx(db, reqOrActor, action, entityType, entityId, detail) {
  try {
    const execute = async (sql, params) => (await db.execute(sql, params))[0];
    return await insertAudit(execute, reqOrActor, action, entityType, entityId, detail);
  } catch (error) {
    console.warn('Audit write failed', error?.code || error?.name || 'Error');
    return null;
  }
}

export function parseAuditDetail(value) {
  if (value == null) return null;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}
