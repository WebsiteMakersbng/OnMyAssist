import { query } from './db.js';

export async function employeeServices(employeeIds) {
  if (employeeIds.length === 0) return new Map();
  const rows = await query(
    `SELECT es.employee_id, s.id, s.name, s.is_active, es.is_online
     FROM employee_services es JOIN services s ON s.id = es.service_id
     WHERE es.employee_id IN (${employeeIds.map(() => '?').join(',')})
     ORDER BY s.sort_order, s.id`,
    employeeIds
  );
  const byEmployee = new Map(employeeIds.map((id) => [id, []]));
  for (const row of rows) {
    byEmployee.get(row.employee_id).push({
      id: row.id,
      name: row.name,
      isActive: Boolean(row.is_active),
      isOnline: Boolean(row.is_active && row.is_online)
    });
  }
  return byEmployee;
}
