import { pool, query } from './db.js';
import { serviceFromRow, validateAnswers } from './services.js';

function parseJson(value, fallback) {
  if (value == null) return fallback;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

const BASE_SELECT = `
  SELECT r.*, a.name AS area_name,
         c.display_name AS customer_name, c.username AS customer_username,
         e.display_name AS employee_name, e.phone AS employee_phone
  FROM service_requests r
  JOIN users c ON c.id = r.customer_id
  LEFT JOIN areas a ON a.id = r.area_id
  LEFT JOIN users e ON e.id = r.assigned_employee_id`;

export function requestFromRow(row) {
  return {
    id: row.id,
    reference: `REQ-${String(row.id).padStart(5, '0')}`,
    serviceId: row.service_id,
    serviceName: row.service_name,
    priceAmount: row.price_amount,
    durationMinutes: row.duration_minutes,
    answers: parseJson(row.answers, []),
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    area: row.area_id ? { id: row.area_id, name: row.area_name } : null,
    customer: { id: row.customer_id, displayName: row.customer_name, username: row.customer_username },
    employee: row.assigned_employee_id
      ? { id: row.assigned_employee_id, displayName: row.employee_name, phone: row.employee_phone }
      : null
  };
}

function assignmentFromRow(row) {
  return {
    id: row.id,
    requestId: row.request_id,
    employee: { id: row.employee_id, displayName: row.employee_name },
    status: row.status,
    note: row.note,
    assignedAt: row.assigned_at,
    respondedAt: row.responded_at
  };
}

// Loads requests with their area, customer, current employee and, optionally, assignment history.
export async function loadRequests(where = '', params = [], { history = false, limit = 200 } = {}) {
  const rows = await query(
    `${BASE_SELECT} ${where ? `WHERE ${where}` : ''}
     ORDER BY r.created_at DESC, r.id DESC LIMIT ${Number(limit)}`,
    params
  );
  const requests = rows.map(requestFromRow);
  if (!history || requests.length === 0) return requests;

  const ids = requests.map((request) => request.id);
  const assignmentRows = await query(
    `SELECT ra.*, u.display_name AS employee_name
     FROM request_assignments ra JOIN users u ON u.id = ra.employee_id
     WHERE ra.request_id IN (${ids.map(() => '?').join(',')})
     ORDER BY ra.assigned_at ASC, ra.id ASC`,
    ids
  );
  const byRequest = new Map(ids.map((id) => [id, []]));
  for (const row of assignmentRows) byRequest.get(row.request_id)?.push(assignmentFromRow(row));
  return requests.map((request) => ({ ...request, assignments: byRequest.get(request.id) }));
}

export async function loadRequest(id, options) {
  const [request] = await loadRequests('r.id = ?', [id], { ...options, limit: 1 });
  return request || null;
}

// Validates a booking (service, area, answers) without saving it. Returns either
// { failure: { status, body } } or { service, values, areaId }.
export async function checkBooking(body) {
  const fail = (status, error, details) => ({ failure: { status, body: { error, details } } });

  const serviceId = Number(body?.serviceId);
  if (!Number.isInteger(serviceId) || serviceId <= 0) return fail(400, 'Choose a service first.');

  const [row] = await query('SELECT * FROM services WHERE id = ? AND is_active = 1', [serviceId]);
  if (!row) return fail(404, 'That service is no longer offered.');

  const service = serviceFromRow(row);
  const { errors, values } = validateAnswers(service.formFields, body?.answers);

  const areas = await query('SELECT id FROM areas');
  const areaId = Number(body?.areaId) || null;
  if (areas.length && !areas.some((area) => area.id === areaId)) {
    errors.areaId = 'Choose your area';
  }
  if (Object.keys(errors).length) return fail(400, 'Check the highlighted fields.', errors);

  return { service, values, areaId: areas.length ? areaId : null };
}

// Runs fn(connection) inside a transaction.
export async function inTransaction(fn) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await fn(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
