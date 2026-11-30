import { readSession } from './auth.js';
import { query } from './db.js';

export function tokenFrom(request) {
  const header = request.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}

export async function userForToken(token) {
  const session = readSession(token);
  if (!session) return null;
  const rows = await query('SELECT id, username, role, display_name, phone, area_id, is_active FROM users WHERE id = ?', [
    session.userId
  ]);
  const user = rows[0];
  return user && user.is_active ? user : null;
}

// Rejects the request unless the bearer token belongs to a user with the given role.
export function requireRole(role) {
  return async (req, res, next) => {
    try {
      const user = await userForToken(tokenFrom(req));
      if (!user) return res.status(401).json({ error: 'Sign in again.' });
      if (user.role !== role) return res.status(403).json({ error: 'You do not have access to this.' });
      req.user = user;
      return next();
    } catch (error) {
      return next(error);
    }
  };
}
