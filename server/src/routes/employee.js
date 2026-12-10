import { Router } from 'express';
import { query } from '../db.js';
import { employeeServices } from '../employee-services.js';
import { requireRole } from '../middleware.js';
import { inTransaction, loadEmployeeAssignments } from '../requests.js';

export const employeeRouter = Router();

employeeRouter.use(requireRole('employee'));

function parseId(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value))) return null;
  const id = Number(value);
  return Number.isInteger(id) && id > 0 && id <= 4294967295 ? id : null;
}

employeeRouter.get('/availability', async (req, res, next) => {
  try {
    const services = await employeeServices([req.user.id]);
    return res.json({ services: services.get(req.user.id) });
  } catch (error) {
    return next(error);
  }
});

employeeRouter.put('/availability', async (req, res, next) => {
  const employeeId = req.user.id;
  const serviceId = parseId(req.body?.serviceId);
  const isOnline = req.body?.isOnline;
  if (!serviceId || typeof isOnline !== 'boolean') {
    return res.status(400).json({ error: 'Choose a service and an availability setting.' });
  }
  try {
    const outcome = await inTransaction(async (db) => {
      const [[employee]] = await db.execute('SELECT is_active FROM users WHERE id = ? FOR UPDATE', [employeeId]);
      if (!employee?.is_active) return { status: 401, error: 'Sign in again.' };
      const [[service]] = await db.execute(
        `SELECT s.is_active FROM employee_services es JOIN services s ON s.id = es.service_id
         WHERE es.employee_id = ? AND es.service_id = ? FOR UPDATE`,
        [employeeId, serviceId]
      );
      if (!service || (isOnline && !service.is_active)) {
        return { status: 409, error: 'This service is unavailable for your account.' };
      }
      await db.execute('UPDATE employee_services SET is_online = ? WHERE employee_id = ? AND service_id = ?', [
        Number(isOnline), employeeId, serviceId
      ]);
      return null;
    });
    if (outcome) return res.status(outcome.status).json({ error: outcome.error });
    const services = await employeeServices([employeeId]);
    return res.json({ services: services.get(employeeId) });
  } catch (error) {
    return next(error);
  }
});

// Everything offered to or taken on by this employee, grouped for the dashboard.
employeeRouter.get('/assignments', async (req, res, next) => {
  try {
    res.json(await loadEmployeeAssignments(req.user.id));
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
      const [[offer]] = await db.execute('SELECT request_id FROM request_assignments WHERE id = ? AND employee_id = ?', [
        id, req.user.id
      ]);
      if (!offer) return { status: 404, error: 'Assignment not found' };

      // Match the admin's lock order so responses and transfers serialize on the request.
      const [[request]] = await db.execute(
        'SELECT status, assigned_employee_id, service_id FROM service_requests WHERE id = ? FOR UPDATE', [offer.request_id]
      );
      if (request?.assigned_employee_id !== req.user.id) return gone;
      const [[employee]] = await db.execute('SELECT is_active FROM users WHERE id = ? FOR UPDATE', [req.user.id]);
      if (!employee?.is_active) return { status: 401, error: 'Sign in again.' };
      const [[assignment]] = await db.execute(
        'SELECT id, request_id, status FROM request_assignments WHERE id = ? AND employee_id = ? FOR UPDATE',
        [id, req.user.id]
      );
      if (!assignment) return { status: 404, error: 'Assignment not found' };
      return change(db, { ...assignment, request_status: request.status, service_id: request.service_id });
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
    if (assignment.status !== 'pending' || assignment.request_status !== 'assigned') return gone;
    const [[service]] = await db.execute(
      'SELECT service_id FROM employee_services WHERE employee_id = ? AND service_id = ? FOR UPDATE',
      [req.user.id, assignment.service_id]
    );
    if (!service) return { status: 409, error: 'This offer is no longer available for your service.' };
    await db.execute("UPDATE request_assignments SET status = 'accepted', responded_at = NOW() WHERE id = ?", [assignment.id]);
    await db.execute("UPDATE service_requests SET status = 'accepted' WHERE id = ?", [assignment.request_id]);
    return { status: 'accepted', requestStatus: 'accepted' };
  })
);

employeeRouter.post('/assignments/:id/decline', (req, res, next) =>
  act(req, res, next, async (db, assignment) => {
    if (assignment.status !== 'pending' || assignment.request_status !== 'assigned') return gone;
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
