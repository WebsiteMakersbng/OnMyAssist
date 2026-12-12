// Issue/dispute flags on a booking (AUD-042), shared by the admin queue
// routes and the customer/employee reporter endpoints so validation and
// row shape stay identical wherever an issue is filed.
import { query } from './db.js';
import { requestReference } from './requests.js';

export const ISSUE_CATEGORIES = ['complaint', 'no_show', 'late', 'unsafe', 'payment', 'other'];
export const ISSUE_STATUSES = ['open', 'resolved'];

export function validateIssueBody(body) {
  const errors = {};
  const category = String(body?.category || '').trim();
  const detail = String(body?.detail || '').trim();
  if (!ISSUE_CATEGORIES.includes(category)) errors.category = 'Choose an issue category';
  if (!detail) errors.detail = 'Describe the issue';
  if (detail.length > 2000) errors.detail = 'Keep the detail under 2000 characters';
  return { errors, values: { category, detail } };
}

export function issueFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    requestId: row.request_id,
    reference: row.request_id != null ? (row.reference ?? requestReference(row.request_id)) : null,
    reporterId: row.reporter_id,
    reporterName: row.reporter_name ?? null,
    reporterRole: row.reporter_role,
    category: row.category,
    detail: row.detail,
    status: row.status,
    resolutionNote: row.resolution_note ?? null,
    resolvedBy: row.resolved_by ?? null,
    resolvedByName: row.resolved_by_name ?? null,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at ?? null
  };
}

export const ISSUE_SELECT = `SELECT i.*, u.display_name AS reporter_name,
       ru.display_name AS resolved_by_name
  FROM request_issues i
  LEFT JOIN users u ON u.id = i.reporter_id
  LEFT JOIN users ru ON ru.id = i.resolved_by`;

// Inserts one issue row and returns its API shape. Callers authorize the
// reporter against the booking first (owner, current assignee, or admin).
export async function createRequestIssue({ requestId, reporterId, reporterRole, category, detail }) {
  const result = await query(
    `INSERT INTO request_issues (request_id, reporter_id, reporter_role, category, detail)
     VALUES (?, ?, ?, ?, ?)`,
    [requestId, reporterId ?? null, reporterRole, category, detail]
  );
  const rows = await query(`${ISSUE_SELECT} WHERE i.id = ?`, [result.insertId]);
  return issueFromRow(rows[0]);
}

export async function loadRequestIssue(id) {
  const rows = await query(`${ISSUE_SELECT} WHERE i.id = ?`, [id]);
  return issueFromRow(rows[0]);
}

// Shared reporter endpoint body: validates, authorizes via `authorize`
// (which returns the reporter role when the user may file on this
// booking, or null), then inserts. A booking the reporter cannot see
// reads as absent (404), matching the owner-scoped booking routes.
export async function fileRequestIssue(req, res, { authorize, notFoundError = 'Booking not found.' }) {
  const requestId = /^\d+$/.test(String(req.params.id)) ? Number(req.params.id) : null;
  if (!requestId) return res.status(404).json({ error: notFoundError });
  const { errors, values } = validateIssueBody(req.body || {});
  if (Object.keys(errors).length) {
    return res.status(400).json({ error: 'Validation failed', details: errors });
  }
  const reporterRole = await authorize(requestId, req.user);
  if (!reporterRole) return res.status(404).json({ error: notFoundError });
  let issue;
  try {
    issue = await createRequestIssue({
      requestId, reporterId: req.user.id, reporterRole, ...values
    });
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE' || error.errno === 1146) {
      return res.status(503).json({ error: 'Issue reporting is unavailable until the database migration has run.' });
    }
    throw error;
  }
  return res.status(201).json({ issue });
}
