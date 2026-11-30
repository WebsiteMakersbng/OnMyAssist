import { Router } from 'express';
import { createSession, destroySession, verifyPassword } from '../auth.js';
import { query } from '../db.js';
import { tokenFrom, userForToken } from '../middleware.js';

export const authRouter = Router();

const ROLES = ['customer', 'employee', 'admin'];

function publicUser(row) {
  return { id: row.id, username: row.username, role: row.role, displayName: row.display_name };
}

authRouter.post('/login', async (req, res, next) => {
  const body = req.body || {};
  const role = String(body.role || '').trim();
  const username = String(body.username || '').trim();
  const password = String(body.password || '');

  const errors = {};
  if (!ROLES.includes(role)) errors.role = 'Choose a role';
  if (!username) errors.username = 'Enter your username';
  if (username.length > 64) errors.username = 'That username is too long';
  if (!password) errors.password = 'Enter your password';

  if (Object.keys(errors).length > 0) {
    return res.status(400).json({ error: 'Validation failed', details: errors });
  }

  try {
    const rows = await query('SELECT * FROM users WHERE username = ?', [username]);
    const record = rows[0];

    if (!record || !(await verifyPassword(password, record.password_hash))) {
      return res.status(401).json({ error: 'Invalid username or password.' });
    }

    if (!record.is_active) {
      return res.status(403).json({ error: 'This account is switched off. Contact the office.' });
    }

    if (record.role !== role) {
      return res.status(403).json({
        error: `That account signs in as ${record.role}. Switch to the ${record.role} tab and try again.`
      });
    }

    const token = createSession(record.id);
    return res.json({ token, user: publicUser(record) });
  } catch (error) {
    return next(error);
  }
});

authRouter.get('/me', async (req, res, next) => {
  try {
    const record = await userForToken(tokenFrom(req));
    if (!record) return res.status(401).json({ error: 'Sign in again.' });
    return res.json({ user: publicUser(record) });
  } catch (error) {
    return next(error);
  }
});

authRouter.post('/logout', (req, res) => {
  destroySession(tokenFrom(req));
  res.json({ ok: true });
});
