import { Router } from 'express';
import { hashPassword } from '../auth.js';
import { query } from '../db.js';
import { DRIVER_ASSIST_SLUG, driverBookingEnabled, driverBookingSettingsFromRow, validDriverHourlyRate, validateDriverBookingSettings } from '../driver-booking.js';
import { employeeServices } from '../employee-services.js';
import { requireRole } from '../middleware.js';
import { inTransaction, loadRequest, loadRequests } from '../requests.js';
import { serviceFromRow, slugify, validateService } from '../services.js';

export const adminRouter = Router();

adminRouter.use(requireRole('admin'));

const REQUEST_STATUSES = ['new', 'assigned', 'accepted', 'in_progress', 'completed', 'cancelled'];
// Statuses an admin may set directly. 'new' clears the current assignment.
const ADMIN_SETTABLE = ['new', 'completed', 'cancelled'];
const ASSIGNABLE_STATUSES = ['new', 'assigned'];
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
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value))) return null;
  const id = Number(value);
  return Number.isInteger(id) && id > 0 && id <= 4294967295 ? id : null;
}

async function checkServiceRemoval(db, id) {
  const [[openRequest]] = await db.execute(
    `SELECT id FROM service_requests WHERE service_id = ? AND status NOT IN ('completed', 'cancelled') LIMIT 1`,
    [id]
  );
  if (openRequest) return { status: 409, error: 'Complete or cancel this service’s open requests before deactivating or deleting it.' };
  return null;
}

function adminServiceFromRow(row) {
  return serviceFromRow(row, { admin: true });
}

const driverServiceConflict = {
  status: 409,
  code: 'driver_service_conflict',
  error: 'Driver Assist changed since you opened it. Reload the current service before reapplying your changes.'
};

function unsupportedDriverSettings(errors) {
  errors.driverBookingSettings = 'Booking settings can only be updated on the Driver Assist service.';
}

adminRouter.get('/services', async (req, res, next) => {
  try {
    const rows = await query('SELECT * FROM services ORDER BY sort_order ASC, id ASC');
    res.set('Cache-Control', 'no-store').json({ services: rows.map(adminServiceFromRow) });
  } catch (error) {
    next(error);
  }
});

adminRouter.post('/services', async (req, res, next) => {
  const { errors, values } = validateService(req.body || {});
  if (req.body?.driverBookingSettings !== undefined) unsupportedDriverSettings(errors);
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
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        slug,
        values.name,
        values.category,
        values.tagline,
        values.description,
        values.rate_amount,
        values.rate_unit ?? 'session',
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
    return res.status(201).json({ service: adminServiceFromRow(row) });
  } catch (error) {
    return next(error);
  }
});

adminRouter.put('/services/:id', async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Service not found' });

  const body = req.body || {};
  const { errors, values } = validateService(body);

  try {
    const outcome = await inTransaction(async (db) => {
      const [[current]] = await db.execute('SELECT * FROM services WHERE id = ? FOR UPDATE', [id]);
      if (!current) return { status: 404, error: 'Service not found' };

      const driverAssist = current.slug === DRIVER_ASSIST_SLUG;
      let changedSettings = null;
      if (driverAssist) {
        if (body.driverServiceRevision !== current.driver_service_revision) return driverServiceConflict;
        const requirePricing = driverBookingEnabled();
        if (requirePricing && !validDriverHourlyRate({ ...values, rate_unit: values.rate_unit ?? current.rate_unit })) {
          errors.rateAmount = 'Driver Assist needs a positive hourly rate and valid minimum hours.';
        }
        if (body.driverBookingSettings !== undefined) {
          if (body.driverBookingSettings?.revision !== current.driver_booking_revision) return driverServiceConflict;
          const normalized = validateDriverBookingSettings(body.driverBookingSettings, { requirePricing });
          Object.assign(errors, normalized.errors);
          const previous = validateDriverBookingSettings(driverBookingSettingsFromRow(current, true)).settings;
          const serialized = JSON.stringify(normalized.settings);
          if (serialized !== JSON.stringify(previous)) changedSettings = serialized;
        } else if (requirePricing) {
          Object.assign(errors, validateDriverBookingSettings(driverBookingSettingsFromRow(current, true), { requirePricing }).errors);
        }
      } else if (body.driverBookingSettings !== undefined) {
        unsupportedDriverSettings(errors);
      }
      if (Object.keys(errors).length) return { status: 400, error: 'Validation failed', details: errors };

      if (!values.is_active) {
        const blocked = await checkServiceRemoval(db, id);
        if (blocked) return blocked;
      }
      await db.execute(
        `UPDATE services SET
         name = ?, category = ?, tagline = ?, description = ?, rate_amount = ?, rate_unit = COALESCE(?, rate_unit),
         duration_minutes = ?, payment_timing = ?, image_url = ?, includes = ?,
         form_fields = ?, is_active = ?,
         driver_service_revision = driver_service_revision + ?,
         driver_booking_revision = driver_booking_revision + ?,
         driver_booking_settings = COALESCE(?, driver_booking_settings)
         WHERE id = ?`,
        [
          values.name,
          values.category,
          values.tagline,
          values.description,
          values.rate_amount,
          values.rate_unit,
          values.duration_minutes,
          values.payment_timing,
          values.image_url,
          values.includes,
          values.form_fields,
          values.is_active,
          Number(driverAssist),
          Number(changedSettings !== null),
          changedSettings,
          id
        ]
      );
      if (!values.is_active) await db.execute('UPDATE employee_services SET is_online = 0 WHERE service_id = ?', [id]);
      const [[saved]] = await db.execute('SELECT * FROM services WHERE id = ?', [id]);
      return { service: adminServiceFromRow(saved) };
    });
    if (outcome.error) {
      return res.status(outcome.status).json({ error: outcome.error, code: outcome.code, details: outcome.details });
    }
    return res.json(outcome);
  } catch (error) {
    return next(error);
  }
});

adminRouter.delete('/services/:id', async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Service not found' });

  try {
    const outcome = await inTransaction(async (db) => {
      const [[service]] = await db.execute('SELECT id FROM services WHERE id = ? FOR UPDATE', [id]);
      if (!service) return { status: 404, error: 'Service not found' };
      const blocked = await checkServiceRemoval(db, id);
      if (blocked) return blocked;
      // Past requests keep their own copy of the name, price, and answers.
      await db.execute('DELETE FROM services WHERE id = ?', [id]);
      return null;
    });
    if (outcome) return res.status(outcome.status).json({ error: outcome.error });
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
      ? await loadRequests('r.status = ?', [status], { history: true, limit: null })
      : await loadRequests('', [], { history: true, limit: null });
    res.json({ requests });
  } catch (error) {
    next(error);
  }
});

const ASSIGNMENT_REQUEST = `SELECT r.id, r.status, r.service_id, r.area_id, r.assigned_employee_id
                            FROM service_requests r WHERE r.id = ?`;
const LATEST_ASSIGNMENT = `SELECT id, employee_id, status FROM request_assignments
                           WHERE request_id = ? ORDER BY id DESC LIMIT 1`;

function excludedEmployee(request, latest) {
  return request.assigned_employee_id ?? (latest?.status === 'declined' ? latest.employee_id : 0);
}

adminRouter.get('/requests/:id/eligible-employees', async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Request not found' });
  try {
    const result = await inTransaction(async (db) => {
      const [[request]] = await db.execute(ASSIGNMENT_REQUEST, [id]);
      if (!request) return null;
      const [[latest]] = await db.execute(LATEST_ASSIGNMENT, [id]);
      const assignmentId = latest?.id ?? null;
      if (!ASSIGNABLE_STATUSES.includes(request.status) || !request.service_id) return { rows: [], assignmentId };

      const [rows] = await db.execute(
        `${EMPLOYEE_SELECT} AND u.is_active = 1 AND u.id <> ? AND EXISTS (
           SELECT 1 FROM employee_services es JOIN services s ON s.id = es.service_id
           WHERE es.employee_id = u.id AND es.service_id = ? AND es.is_online = 1 AND s.is_active = 1
         ) ORDER BY (u.area_id <=> ?) DESC, u.display_name, u.id`,
        [excludedEmployee(request, latest), request.service_id, request.area_id]
      );
      return { rows, assignmentId };
    });
    if (!result) return res.status(404).json({ error: 'Request not found' });
    return res.json({ employees: await employeesFromRows(result.rows), assignmentId: result.assignmentId });
  } catch (error) {
    return next(error);
  }
});

adminRouter.post('/requests/:id/assign', async (req, res, next) => {
  const id = parseId(req.params.id);
  const employeeId = parseId(req.body?.employeeId);
  const expectedAssignmentId = req.body?.expectedAssignmentId;
  if (!id) return res.status(404).json({ error: 'Request not found' });
  if (!employeeId) {
    return res.status(400).json({ error: 'Validation failed', details: { employeeId: 'Choose an employee' } });
  }
  if (expectedAssignmentId != null && parseId(expectedAssignmentId) !== expectedAssignmentId) {
    return res.status(400).json({ error: 'Invalid assignment reference.' });
  }

  try {
    const outcome = await inTransaction(async (db) => {
      const [[request]] = await db.execute(`${ASSIGNMENT_REQUEST} FOR UPDATE`, [id]);
      if (!request) return { status: 404, error: 'Request not found' };
      if (!ASSIGNABLE_STATUSES.includes(request.status)) {
        return { status: 409, error: 'Only requests awaiting assignment or a response can be assigned.' };
      }

      const [[latest]] = await db.execute(LATEST_ASSIGNMENT, [id]);
      if (request.status === 'assigned' && request.assigned_employee_id === employeeId && latest?.status === 'pending') {
        return null;
      }
      if (expectedAssignmentId !== undefined && expectedAssignmentId !== (latest?.id ?? null)) {
        return { status: 409, error: 'This request assignment has changed. Refresh the available employees and try again.' };
      }
      if (employeeId === excludedEmployee(request, latest)) {
        return { status: 409, error: 'Choose a different employee for this request.' };
      }

      const [[employee]] = await db.execute(
        "SELECT id FROM users WHERE id = ? AND role = 'employee' AND is_active = 1 FOR UPDATE",
        [employeeId]
      );
      if (!employee || !request.service_id) {
        return { status: 409, error: 'That employee is no longer available for this service.' };
      }
      const [[eligible]] = await db.execute(
        `SELECT es.employee_id FROM employee_services es JOIN services s ON s.id = es.service_id
         WHERE es.employee_id = ? AND es.service_id = ? AND es.is_online = 1 AND s.is_active = 1 FOR UPDATE`,
        [employeeId, request.service_id]
      );
      if (!eligible) {
        return { status: 409, error: 'That employee is no longer available for this service.' };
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
    const outcome = await inTransaction(async (db) => {
      const [[request]] = await db.execute('SELECT status FROM service_requests WHERE id = ? FOR UPDATE', [id]);
      if (!request) return { status: 404, error: 'Request not found' };
      if (['completed', 'cancelled'].includes(request.status) && status !== request.status) {
        return { status: 409, error: `This request is already ${request.status}.` };
      }
      // Closing the request withdraws open offers, while completed jobs retain their acceptance history.
      await db.execute(
        `UPDATE request_assignments SET status = 'cancelled', responded_at = NOW()
         WHERE request_id = ? AND (status = 'pending' OR (status = 'accepted' AND ? <> 'completed'))`,
        [id, status]
      );
      if (status === 'new') {
        await db.execute(
          "UPDATE service_requests SET status = 'new', assigned_employee_id = NULL WHERE id = ?",
          [id]
        );
      } else {
        await db.execute('UPDATE service_requests SET status = ? WHERE id = ?', [status, id]);
      }
      return null;
    });
    if (outcome) return res.status(outcome.status).json({ error: outcome.error });
    return res.json({ request: await loadRequest(id, { history: true }) });
  } catch (error) {
    return next(error);
  }
});

/* ---------- Employees ---------- */

function employeeFromRow(row, services) {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    phone: row.phone,
    area: row.area_id ? { id: row.area_id, name: row.area_name } : null,
    isActive: Boolean(row.is_active),
    serviceIds: services.map((service) => service.id),
    onlineServiceIds: services.filter((service) => service.isOnline).map((service) => service.id),
    services,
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

async function employeesFromRows(rows) {
  const byEmployee = await employeeServices(rows.map((row) => row.id));
  return rows.map((row) => employeeFromRow(row, byEmployee.get(row.id)));
}

async function setEmployeeServices(db, employeeId, serviceIds) {
  if (!serviceIds) return;
  const placeholders = serviceIds.map(() => '?').join(',');
  await db.execute(
    `DELETE FROM employee_services WHERE employee_id = ?${serviceIds.length ? ` AND service_id NOT IN (${placeholders})` : ''}`,
    [employeeId, ...serviceIds]
  );
  if (serviceIds.length) {
    await db.execute(
      `INSERT INTO employee_services (employee_id, service_id)
       VALUES ${serviceIds.map(() => '(?, ?)').join(',')}
       ON DUPLICATE KEY UPDATE is_online = employee_services.is_online`,
      serviceIds.flatMap((serviceId) => [employeeId, serviceId])
    );
  }
}

async function validateEmployee(body, { creating }) {
  const errors = {};
  const displayName = String(body.displayName || '').trim();
  const username = String(body.username || '').trim().toLowerCase();
  const password = String(body.password || '');
  const phone = String(body.phone || '').trim();
  const areaId = body.areaId == null || body.areaId === '' ? null : parseId(body.areaId);
  let serviceIds;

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
  if (body.serviceIds !== undefined) {
    if (!Array.isArray(body.serviceIds) || body.serviceIds.some((id) => !parseId(id))) {
      errors.serviceIds = 'Choose services from the catalog';
    } else {
      serviceIds = [...new Set(body.serviceIds.map(parseId))];
      if (serviceIds.length && (await query(
        `SELECT id FROM services WHERE id IN (${serviceIds.map(() => '?').join(',')})`, serviceIds
      )).length !== serviceIds.length) {
        errors.serviceIds = 'One or more selected services no longer exist';
      }
    }
  }
  return { errors, values: { displayName, username, password, phone: phone || null, areaId, serviceIds } };
}

adminRouter.get('/employees', async (req, res, next) => {
  try {
    const rows = await query(`${EMPLOYEE_SELECT} ORDER BY u.is_active DESC, u.display_name ASC`);
    res.json({ employees: await employeesFromRows(rows) });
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

    const passwordHash = await hashPassword(values.password);
    const id = await inTransaction(async (db) => {
      const [result] = await db.execute(
        `INSERT INTO users (username, password_hash, role, display_name, phone, area_id)
         VALUES (?, ?, 'employee', ?, ?, ?)`,
        [values.username, passwordHash, values.displayName, values.phone, values.areaId]
      );
      await setEmployeeServices(db, result.insertId, values.serviceIds);
      return result.insertId;
    });
    const [employee] = await employeesFromRows(await query(`${EMPLOYEE_SELECT} AND u.id = ?`, [id]));
    return res.status(201).json({ employee });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({ error: 'Validation failed', details: { username: 'That username is taken' } });
    }
    if (error.code === 'ER_NO_REFERENCED_ROW_2') {
      return res.status(400).json({ error: 'Validation failed', details: { serviceIds: 'A selected service no longer exists' } });
    }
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
    const passwordHash = values.password ? await hashPassword(values.password) : null;
    const found = await inTransaction(async (db) => {
      const [[employee]] = await db.execute("SELECT id FROM users WHERE id = ? AND role = 'employee' FOR UPDATE", [id]);
      if (!employee) return false;
      await db.execute(
        `UPDATE users SET display_name = ?, phone = ?, area_id = ?, is_active = ?,
         password_hash = COALESCE(?, password_hash) WHERE id = ?`,
        [values.displayName, values.phone, values.areaId, isActive, passwordHash, id]
      );
      await setEmployeeServices(db, id, values.serviceIds);
      if (!isActive) await db.execute('UPDATE employee_services SET is_online = 0 WHERE employee_id = ?', [id]);
      return true;
    });
    if (!found) return res.status(404).json({ error: 'Employee not found' });
    const [employee] = await employeesFromRows(await query(`${EMPLOYEE_SELECT} AND u.id = ?`, [id]));
    return res.json({ employee });
  } catch (error) {
    if (error.code === 'ER_NO_REFERENCED_ROW_2') {
      return res.status(400).json({ error: 'Validation failed', details: { serviceIds: 'A selected service no longer exists' } });
    }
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
