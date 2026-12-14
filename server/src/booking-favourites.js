import { query } from './db.js';
import { DRIVER_ASSIST_SLUG } from './driver-booking.js';

export async function bookingFavourites(customerId, select = query) {
  const rows = await select(
    `SELECT u.id AS employeeId, u.display_name AS displayName,
       MAX(agg.averageRating) AS averageRating, MAX(agg.ratingCount) AS ratingCount,
       MAX(tripAgg.tripsCompleted) AS tripsCompleted
     FROM ratings rating
     JOIN service_requests trip ON trip.id = rating.request_id AND trip.customer_id = rating.customer_id
     JOIN services s ON s.id = trip.service_id AND s.slug = ?
     JOIN users u ON u.id = rating.employee_id AND u.role = 'employee' AND u.is_active = 1
     JOIN employee_services es ON es.employee_id = u.id AND es.service_id = s.id
     LEFT JOIN (
       SELECT employee_id, AVG(stars) AS averageRating, COUNT(*) AS ratingCount
       FROM ratings GROUP BY employee_id
     ) agg ON agg.employee_id = u.id
     LEFT JOIN (
       SELECT assigned_employee_id, COUNT(*) AS tripsCompleted
       FROM service_requests
       WHERE status = 'completed' AND assigned_employee_id IS NOT NULL
       GROUP BY assigned_employee_id
     ) tripAgg ON tripAgg.assigned_employee_id = u.id
     WHERE rating.customer_id = ? AND rating.stars = 5 AND trip.status = 'completed'
     GROUP BY u.id, u.display_name
     ORDER BY MAX(rating.created_at) DESC, u.id DESC`,
    [DRIVER_ASSIST_SLUG, customerId]
  );
  return rows.map((row) => ({
    ...row,
    averageRating: row.averageRating == null ? null : Math.round(Number(row.averageRating) * 10) / 10,
    ratingCount: Number(row.ratingCount || 0),
    tripsCompleted: Number(row.tripsCompleted || 0)
  }));
}
