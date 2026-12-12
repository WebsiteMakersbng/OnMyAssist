import { Router } from 'express';
import { query } from '../db.js';
import { tokenFrom, userForToken } from '../middleware.js';
import { fileRequestIssue } from '../request-issues.js';

// Literal reporter path POST /api/requests/:id/issues (AUD-042): the
// signed-in customer who owns the booking, the driver currently assigned
// to it, or an admin may file. The role-scoped mounts
// (/api/customer/requests/:id/issues and
// /api/employee/requests/:id/issues) share the same handler, so all
// three paths enforce identical owner/assignee rules.
export const issuesRouter = Router();

issuesRouter.post('/:id/issues', async (req, res, next) => {
  try {
    const user = await userForToken(tokenFrom(req));
    if (!user) return res.status(401).json({ error: 'Sign in again.' });
    req.user = user;
    return await fileRequestIssue(req, res, {
      authorize: async (requestId, currentUser) => {
        if (currentUser.role === 'admin') {
          const rows = await query('SELECT id FROM service_requests WHERE id = ?', [requestId]);
          return rows.length ? 'admin' : null;
        }
        if (currentUser.role === 'customer') {
          const rows = await query(
            'SELECT id FROM service_requests WHERE id = ? AND customer_id = ?',
            [requestId, currentUser.id]
          );
          return rows.length ? 'customer' : null;
        }
        if (currentUser.role === 'employee') {
          const rows = await query(
            'SELECT id FROM service_requests WHERE id = ? AND assigned_employee_id = ?',
            [requestId, currentUser.id]
          );
          return rows.length ? 'employee' : null;
        }
        return null;
      }
    });
  } catch (error) {
    return next(error);
  }
});
