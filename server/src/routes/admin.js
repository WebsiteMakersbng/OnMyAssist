import { Router } from 'express';
import { hashPassword } from '../auth.js';
import { query } from '../db.js';
import { requireRole } from '../middleware.js';
import { inTransaction, loadRequest, loadRequests } from '../requests.js';
import { serviceFromRow, slugify, validateService } from '../services.js';

export const adminRouter = Router();

adminRouter.use(requireRole('admin'));

const REQUEST_STATUSES = ['new', 'assigned', 'accepted', 'in_progress', 'completed', 'cancelled'];
// Statuses an admin may set directly. 'new' clears the current assignment.
const ADMIN_SETTABLE = ['new', 'completed', 'cancelled'];
const PHONE_RE = /^[0-9+\-\s()]{7,20}$/;

async function uniqueSlug(name, ignoreId = 0) {
  const base = slugify(name);
  let slug = base;
  let suffix = 2;
  // A handful of services at most, so a simple probe loop is fine.
  while ((await query('SELECT id FROM services WHERE slug = ? AND id <> ?', [slug, ignoreId])).length) {
    slug = `${base}-${suffix++}`;
  }
  return slug;
}

function parseId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

adminRouter.get('/services', async (req, res, next) => {
  try {
    const rows = await query('SELECT * FROM services ORDER BY sort_order ASC, id ASC');
    res.json({ services: rows.map(serviceFromRow) });
  } catch (error) {
    next(error);
  }
});

adminRouter.post('/services', async (req, res, next) => {
  const { errors, values } = validateService(req.body || {});
  if (Object.keys(errors).length) {
    return res.status(400).json({ error: 'Validation failed', details: errors });
  }

  try {
    const slug = await uniqueSlug(values.name);
    const [{ next: sortOrder }] = await query(
      'SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM services'
    );
    const result = await query(
      `INSERT INTO services
        (slug, name, category, tagline, description, rate_amount, rate_unit, duration_minutes,
         payment_timing, image_url, includes, form_fields, sort_order, is_active)
       VALUES (?, ?, ?, ?, ?, ?, 'session', ?, ?, ?, ?, ?, ?, ?)`,
      [
        slug,
        values.name,
        values.category,
        values.tagline,
        values.description,
        values.rate_amount,
        values.duration_minutes,
        values.payment_timing,
        values.image_url,
        values.includes,
        values.form_fields,
        Math.min(sortOrder, 255),
        values.is_active
      ]
    );
    const [row] = await query('SELECT * FROM services WHERE id = ?', [result.insertId]);
    return res.status(201).json({ service: serviceFromRow(row) });
  } catch (error) {
    return next(error);
  }
});

adminRouter.put('/services/:id', async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Service not found' });

  const { errors, values } = validateService(req.body || {});
  if (Object.keys(errors).length) {
    return res.status(400).json({ error: 'Validation failed', details: errors });
  }

  try {
    const result = await query(
      `UPDATE services SET
         name = ?, category = ?, tagline = ?, description = ?, rate_amount = ?,
         duration_minutes = ?, payment_timing = ?, image_url = ?, includes = ?,
         form_fields = ?, is_active = ?
       WHERE id = ?`,
      [
        values.name,
        values.category,
        values.tagline,
        values.description,
        values.rate_amount,
        values.duration_minutes,
        values.payment_timing,
        values.image_url,
        values.includes,
        values.form_fields,
        values.is_active,
        id
      ]
    );
    if (result.affectedRows === 0) return res.status(404).json({ error: 'Service not found' });
    const [row] = await query('SELECT * FROM services WHERE id = ?', [id]);
    return res.json({ service: serviceFromRow(row) });
  } catch (error) {
    return next(error);
  }
});

adminRouter.delete('/services/:id', async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Service not found' });

  try {
    // Past requests keep their own copy of the name, price, and answers.
    const result = await query('DELETE FROM services WHERE id = ?', [id]);
    if (result.affectedRows === 0) return res.status(404).json({ error: 'Service not found' });
    return res.json({ ok: true });
  } catch (error) {
    return next(error);
  }
});

/* ---------- Requests and assignment ---------- */

adminRouter.get('/requests', async (req, res, next) => {
  const status = String(req.query.status || '');
  try {
    const requests = REQUEST_STATUSES.includes(status)
      ? await loadRequests('r.status = ?', [status], { history: true })
      : await loadRequests('', [], { history: true });
    res.json({ requests });
  } catch (error) {
    next(error);
  }
});

adminRouter.post('/requests/:id/assign', async (req, res, next) => {
  const id = parseId(req.params.id);
  const employeeId = parseId(req.body?.employeeId);
  if (!id) return res.status(404).json({ error: 'Request not found' });
  if (!employeeId) {
    return res.status(400).json({ error: 'Validation failed', details: { employeeId: 'Choose an employee' } });
  }

  try {
    const [employee] = await query(
      "SELECT id FROM users WHERE id = ? AND role = 'employee' AND is_active = 1",
      [employeeId]
    );
    if (!employee) return res.status(400).json({ error: 'That employee is not available.' });

    const outcome = await inTransaction(async (db) => {
      const [[request]] = await db.query('SELECT id, status FROM service_requests WHERE id = ? FOR UPDATE', [id]);
      if (!request) return { status: 404, error: 'Request not found' };
      if (['completed', 'cancelled'].includes(request.status)) {
        return { status: 409, error: `This request is already ${request.status}.` };
      }
      await db.execute(
        `UPDATE request_assignments SET status = 'cancelled', responded_at = NOW()
         WHERE request_id = ? AND status IN ('pending', 'accepted')`,
        [id]
      );
      await db.execute(
        'INSERT INTO request_assignments (request_id, employee_id, assigned_by) VALUES (?, ?, ?)',
        [id, employeeId, req.user.id]
      );
      await db.execute(
        "UPDATE service_requests SET status = 'assigned', assigned_employee_id = ? WHERE id = ?",
        [employeeId, id]
      );
      return null;
    });
    if (outcome) return res.status(outcome.status).json({ error: outcome.error });

    return res.json({ request: await loadRequest(id, { history: true }) });
  } catch (error) {
    return next(error);
  }
});

adminRouter.patch('/requests/:id', async (req, res, next) => {
  const id = parseId(req.params.id);
  const status = String(req.body?.status || '');
  if (!id) return res.status(404).json({ error: 'Request not found' });
  if (!ADMIN_SETTABLE.includes(status)) {
    return res.status(400).json({ error: 'Validation failed', details: { status: 'Unknown status' } });
  }

  try {
    const found = await inTransaction(async (db) => {
      const [[request]] = await db.query('SELECT id FROM service_requests WHERE id = ? FOR UPDATE', [id]);
      if (!request) return false;
      if (status !== 'completed') {
        // Unassigning or cancelling withdraws any open offer or accepted job.
        await db.execute(
          `UPDATE request_assignments SET status = 'cancelled', responded_at = NOW()
           WHERE request_id = ? AND status IN ('pending', 'accepted')`,
          [id]
        );
      }
      if (status === 'new') {
        await db.execute(
          "UPDATE service_requests SET status = 'new', assigned_employee_id = NULL WHERE id = ?",
          [id]
        );
      } else {
        await db.execute('UPDATE service_requests SET status = ? WHERE id = ?', [status, id]);
      }
      return true;
    });
    if (!found) return res.status(404).json({ error: 'Request not found' });
    return res.json({ request: await loadRequest(id, { history: true }) });
  } catch (error) {
    return next(error);
  }
});

/* ---------- Employees ---------- */

function employeeFromRow(row) {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    phone: row.phone,
    area: row.area_id ? { id: row.area_id, name: row.area_name } : null,
    isActive: Boolean(row.is_active),
    pendingJobs: Number(row.pending_jobs || 0),
    activeJobs: Number(row.active_jobs || 0)
  };
}

const EMPLOYEE_SELECT = `
  SELECT u.id, u.username, u.display_name, u.phone, u.area_id, u.is_active, a.name AS area_name,
    (SELECT COUNT(*) FROM request_assignments ra
      WHERE ra.employee_id = u.id AND ra.status = 'pending') AS pending_jobs,
    (SELECT COUNT(*) FROM request_assignments ra
      JOIN service_requests r ON r.id = ra.request_id
      WHERE ra.employee_id = u.id AND ra.status = 'accepted'
        AND r.status IN ('accepted', 'in_progress')) AS active_jobs
  FROM users u LEFT JOIN areas a ON a.id = u.area_id
  WHERE u.role = 'employee'`;

async function validateEmployee(body, { creating }) {
  const errors = {};
  const displayName = String(body.displayName || '').trim();
  const username = String(body.username || '').trim().toLowerCase();
  const password = String(body.password || '');
  const phone = String(body.phone || '').trim();
  const areaId = body.areaId == null || body.areaId === '' ? null : parseId(body.areaId);

  if (displayName.length < 2 || displayName.length > 120) errors.displayName = 'Enter the employee name';
  if (creating && !/^[a-z0-9._-]{3,64}$/.test(username)) {
    errors.username = 'Use 3–64 letters, numbers, dots, dashes or underscores';
  }
  if ((creating || password) && password.length < 6) errors.password = 'Use at least 6 characters';
  if (phone && !PHONE_RE.test(phone)) errors.phone = 'Enter a valid phone number';
  if (body.areaId != null && body.areaId !== '' && !areaId) errors.areaId = 'Choose an area';
  if (areaId && !(await query('SELECT id FROM areas WHERE id = ?', [areaId])).length) {
    errors.areaId = 'That area no longer exists';
  }
  return { errors, values: { displayName, username, password, phone: phone || null, areaId } };
}

adminRouter.get('/employees', async (req, res, next) => {
  try {
    const rows = await query(`${EMPLOYEE_SELECT} ORDER BY u.is_active DESC, u.display_name ASC`);
    res.json({ employees: rows.map(employeeFromRow) });
  } catch (error) {
    next(error);
  }
});

adminRouter.post('/employees', async (req, res, next) => {
  try {
    const { errors, values } = await validateEmployee(req.body || {}, { creating: true });
    if (!errors.username && (await query('SELECT id FROM users WHERE username = ?', [values.username])).length) {
      errors.username = 'That username is taken';
    }
    if (Object.keys(errors).length) return res.status(400).json({ error: 'Validation failed', details: errors });

    const result = await query(
      `INSERT INTO users (username, password_hash, role, display_name, phone, area_id)
       VALUES (?, ?, 'employee', ?, ?, ?)`,
      [values.username, await hashPassword(values.password), values.displayName, values.phone, values.areaId]
    );
    const [row] = await query(`${EMPLOYEE_SELECT} AND u.id = ?`, [result.insertId]);
    return res.status(201).json({ employee: employeeFromRow(row) });
  } catch (error) {
    return next(error);
  }
});

adminRouter.put('/employees/:id', async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Employee not found' });
  try {
    const { errors, values } = await validateEmployee(req.body || {}, { creating: false });
    if (Object.keys(errors).length) return res.status(400).json({ error: 'Validation failed', details: errors });

    const isActive = req.body?.isActive === false ? 0 : 1;
    const result = await query(
      `UPDATE users SET display_name = ?, phone = ?, area_id = ?, is_active = ?
       WHERE id = ? AND role = 'employee'`,
      [values.displayName, values.phone, values.areaId, isActive, id]
    );
    if (result.affectedRows === 0) return res.status(404).json({ error: 'Employee not found' });
    if (values.password) {
      await query('UPDATE users SET password_hash = ? WHERE id = ?', [await hashPassword(values.password), id]);
    }
    const [row] = await query(`${EMPLOYEE_SELECT} AND u.id = ?`, [id]);
    return res.json({ employee: employeeFromRow(row) });
  } catch (error) {
    return next(error);
  }
});

/* ---------- Areas ---------- */

adminRouter.get('/areas', async (req, res, next) => {
  try {
    const rows = await query(
      `SELECT a.id, a.name,
         (SELECT COUNT(*) FROM users u WHERE u.area_id = a.id AND u.role = 'employee' AND u.is_active = 1) AS employees
       FROM areas a ORDER BY a.name ASC`
    );
    res.json({ areas: rows.map((row) => ({ id: row.id, name: row.name, employeeCount: Number(row.employees) })) });
  } catch (error) {
    next(error);
  }
});

adminRouter.post('/areas', async (req, res, next) => {
  const name = String(req.body?.name || '').trim();
  if (name.length < 2 || name.length > 80) {
    return res.status(400).json({ error: 'Validation failed', details: { name: 'Enter an area name' } });
  }
  try {
    if ((await query('SELECT id FROM areas WHERE name = ?', [name])).length) {
      return res.status(400).json({ error: 'Validation failed', details: { name: 'That area already exists' } });
    }
    const result = await query('INSERT INTO areas (name) VALUES (?)', [name]);
    return res.status(201).json({ area: { id: result.insertId, name, employeeCount: 0 } });
  } catch (error) {
    return next(error);
  }
});

adminRouter.delete('/areas/:id', async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Area not found' });
  try {
    const found = await inTransaction(async (db) => {
      await db.execute('UPDATE users SET area_id = NULL WHERE area_id = ?', [id]);
      await db.execute('UPDATE service_requests SET area_id = NULL WHERE area_id = ?', [id]);
      const [result] = await db.execute('DELETE FROM areas WHERE id = ?', [id]);
      return result.affectedRows > 0;
    });
    if (!found) return res.status(404).json({ error: 'Area not found' });
    return res.json({ ok: true });
  } catch (error) {
    return next(error);
  }
});
