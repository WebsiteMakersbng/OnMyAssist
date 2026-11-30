import { Router } from 'express';
import { query } from '../db.js';
import { requireRole } from '../middleware.js';
import { inTransaction, loadRequests } from '../requests.js';

export const employeeRouter = Router();

employeeRouter.use(requireRole('employee'));

function parseId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

// Everything offered to or taken on by this employee, grouped for the dashboard.
employeeRouter.get('/assignments', async (req, res, next) => {
  try {
    const rows = await query(
      `SELECT ra.id, ra.request_id, ra.status, ra.note, ra.assigned_at, ra.responded_at
       FROM request_assignments ra
       WHERE ra.employee_id = ?
         AND (ra.status IN ('pending', 'accepted') OR ra.assigned_at > NOW() - INTERVAL 30 DAY)
       ORDER BY ra.assigned_at DESC, ra.id DESC
       LIMIT 100`,
      [req.user.id]
    );

    const ids = [...new Set(rows.map((row) => row.request_id))];
    const requests = ids.length
      ? await loadRequests(`r.id IN (${ids.map(() => '?').join(',')})`, ids, { limit: 100 })
      : [];
    const byId = new Map(requests.map((request) => [request.id, request]));

    const pending = [];
    const active = [];
    const history = [];
    for (const row of rows) {
      const request = byId.get(row.request_id);
      if (!request) continue;
      const { employee, ...visible } = request;
      const item = {
        id: row.id,
        status: row.status,
        note: row.note,
        assignedAt: row.assigned_at,
        respondedAt: row.responded_at,
        request: visible
      };
      if (row.status === 'pending') pending.push(item);
      else if (row.status === 'accepted' && ['accepted', 'in_progress'].includes(request.status)) active.push(item);
      else history.push(item);
    }

    res.json({ pending, active, history });
  } catch (error) {
    next(error);
  }
});

// Loads and locks this employee's assignment and its request, then applies `change`.
async function act(req, res, next, change) {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Assignment not found' });
  try {
    const outcome = await inTransaction(async (db) => {
      const [[assignment]] = await db.query(
        `SELECT ra.id, ra.request_id, ra.status, r.status AS request_status
         FROM request_assignments ra JOIN service_requests r ON r.id = ra.request_id
         WHERE ra.id = ? AND ra.employee_id = ? FOR UPDATE`,
        [id, req.user.id]
      );
      if (!assignment) return { status: 404, error: 'Assignment not found' };
      return change(db, assignment);
    });
    if (outcome?.error) return res.status(outcome.status).json({ error: outcome.error });
    return res.json({ ok: true, ...outcome });
  } catch (error) {
    return next(error);
  }
}

const gone = { status: 409, error: 'This job is no longer assigned to you.' };

employeeRouter.post('/assignments/:id/accept', (req, res, next) =>
  act(req, res, next, async (db, assignment) => {
    if (assignment.status !== 'pending') return gone;
    await db.execute("UPDATE request_assignments SET status = 'accepted', responded_at = NOW() WHERE id = ?", [assignment.id]);
    await db.execute("UPDATE service_requests SET status = 'accepted' WHERE id = ?", [assignment.request_id]);
    return { status: 'accepted', requestStatus: 'accepted' };
  })
);

employeeRouter.post('/assignments/:id/decline', (req, res, next) =>
  act(req, res, next, async (db, assignment) => {
    if (assignment.status !== 'pending') return gone;
    const note = String(req.body?.note || '').trim().slice(0, 255) || null;
    await db.execute(
      "UPDATE request_assignments SET status = 'declined', note = ?, responded_at = NOW() WHERE id = ?",
      [note, assignment.id]
    );
    // Back to the admin's queue for someone else.
    await db.execute(
      "UPDATE service_requests SET status = 'new', assigned_employee_id = NULL WHERE id = ?",
      [assignment.request_id]
    );
    return { status: 'declined', requestStatus: 'new' };
  })
);

employeeRouter.post('/assignments/:id/start', (req, res, next) =>
  act(req, res, next, async (db, assignment) => {
    if (assignment.status !== 'accepted' || assignment.request_status !== 'accepted') {
      return { status: 409, error: 'Only an accepted job that has not started can be started.' };
    }
    await db.execute("UPDATE service_requests SET status = 'in_progress' WHERE id = ?", [assignment.request_id]);
    return { status: 'accepted', requestStatus: 'in_progress' };
  })
);

employeeRouter.post('/assignments/:id/complete', (req, res, next) =>
  act(req, res, next, async (db, assignment) => {
    if (assignment.status !== 'accepted' || !['accepted', 'in_progress'].includes(assignment.request_status)) {
      return { status: 409, error: 'Only a job you are working on can be completed.' };
    }
    await db.execute("UPDATE service_requests SET status = 'completed' WHERE id = ?", [assignment.request_id]);
    return { status: 'accepted', requestStatus: 'completed' };
  })
);
