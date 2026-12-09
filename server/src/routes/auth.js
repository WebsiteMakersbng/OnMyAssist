import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { createSession, destroySession, hashPassword, verifyPassword } from '../auth.js';
import { customerCreateErrors, normalizeLoginEmail, normalizeLoginMobile } from '../../../shared/account.mjs';
import { phoneDigits } from '../../../shared/driver-trip.mjs';
import { pool, query } from '../db.js';
import { tokenFrom, userForToken } from '../middleware.js';

export const authRouter = Router();

const ROLES = ['customer', 'employee', 'admin'];
const IDENTIFIER_MAX_LENGTH = 190;
const USERNAME_ATTEMPTS = 5;
const MOBILE_USERNAME = '^[0-9+\\-\\s()]{7,20}$';

function publicUser(row) {
  return {
    id: row.id,
    username: row.username,
    role: row.role,
    displayName: row.display_name,
    ...(row.role === 'customer' && { phone: row.phone ?? null })
  };
}

function generatedUsername() {
  return `customer_${randomBytes(16).toString('hex')}`;
}

function invalidSignIn(res) {
  return res.status(401).json({ error: 'Invalid username or password.' });
}

// A mobile or email is reserved when it already signs in an account or is a legacy username.
async function reservedLoginField(values) {
  if (values.mobile) {
    const digits = phoneDigits(values.mobile);
    const rows = await query(
      'SELECT username, login_mobile FROM users WHERE login_mobile = ? OR username REGEXP ?',
      [digits, MOBILE_USERNAME]
    );
    if (rows.some((row) => row.login_mobile === digits || phoneDigits(row.username) === digits)) return 'mobile';
  }
  if (values.email) {
    const rows = await query('SELECT id FROM users WHERE login_email = ? OR username = ?', [values.email, values.email]);
    if (rows.length) return 'email';
  }
  return null;
}

function duplicateField(error) {
  if (!error || error.code !== 'ER_DUP_ENTRY') return null;
  if (error.message.includes('uniq_users_login_mobile')) return 'mobile';
  if (error.message.includes('uniq_users_login_email')) return 'email';
  return null;
}

async function findLoginRecord({ role, identifier, username }) {
  if (identifier) {
    // A username still wins, exactly as before, with no fallback to a login key.
    const rows = await query('SELECT * FROM users WHERE username = ?', [identifier]);
    if (rows[0]) return rows[0];
    if (role !== 'customer') return null;
    const email = normalizeLoginEmail(identifier);
    const mobile = email ? '' : normalizeLoginMobile(identifier);
    if (email) {
      const customer = await query("SELECT * FROM users WHERE role = 'customer' AND login_email = ?", [email]);
      return customer[0];
    }
    if (mobile) {
      const customer = await query("SELECT * FROM users WHERE role = 'customer' AND login_mobile = ?", [phoneDigits(mobile)]);
      return customer[0];
    }
    return null;
  }
  const rows = await query('SELECT * FROM users WHERE username = ?', [username]);
  return rows[0];
}

authRouter.post('/login', async (req, res, next) => {
  const body = req.body || {};
  const role = String(body.role || '').trim();
  const identifier = body.identifier == null ? '' : String(body.identifier).trim();
  const username = body.username == null ? '' : String(body.username).trim();
  const password = String(body.password || '');

  const errors = {};
  if (!ROLES.includes(role)) errors.role = 'Choose a role';
  if (body.identifier !== undefined && body.username !== undefined) errors.identifier = 'Send one sign in value';
  if (body.identifier !== undefined) {
    if (!identifier) errors.identifier = 'Enter your mobile, email, or username';
    else if (identifier.length > IDENTIFIER_MAX_LENGTH) errors.identifier = 'That sign in value is too long';
    else if (role !== 'customer') errors.identifier = 'Sign in with your username';
  } else if (!username) errors.username = 'Enter your username';
  else if (username.length > 64) errors.username = 'That username is too long';
  if (!password) errors.password = 'Enter your password';

  if (Object.keys(errors).length > 0) {
    return res.status(400).json({ error: 'Validation failed', details: errors });
  }

  try {
    const record = await findLoginRecord({ role, identifier, username });

    if (!record || !(await verifyPassword(password, record.password_hash))) {
      return invalidSignIn(res);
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

authRouter.post('/register', async (req, res, next) => {
  try {
    const { details, values } = customerCreateErrors(req.body || {});
    if (Object.keys(details).length) return res.status(400).json({ error: 'Validation failed', details });

    const reserved = await reservedLoginField(
      { mobile: values.mobile, email: values.email }
    );
    if (reserved) {
      return res.status(409).json({
        error: 'Validation failed',
        details: { [reserved]: reserved === 'mobile' ? 'That mobile number already has an account.' : 'That email already has an account.' }
      });
    }

    const passwordHash = await hashPassword(values.password);
    for (let attempt = 0; attempt < USERNAME_ATTEMPTS; attempt += 1) {
      try {
        const [result] = await pool.execute(
          `INSERT INTO users (username, password_hash, role, display_name, phone, login_mobile, login_email)
           VALUES (?, ?, 'customer', ?, ?, ?, ?)`,
          [generatedUsername(), passwordHash, values.name, values.mobile, phoneDigits(values.mobile), values.email]
        );
        const token = createSession(result.insertId);
        const [record] = await query('SELECT * FROM users WHERE id = ?', [result.insertId]);
        return res.status(201).json({ token, user: publicUser(record) });
      } catch (error) {
        const field = duplicateField(error);
        if (field) {
          return res.status(409).json({
            error: 'Validation failed',
            details: { [field]: field === 'mobile' ? 'That mobile number already has an account.' : 'That email already has an account.' }
          });
        }
        if (error.code !== 'ER_DUP_ENTRY') throw error;
      }
    }
    return res.status(500).json({ error: 'Server error' });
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
