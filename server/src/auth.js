import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { config } from './config.js';
import { query } from './db.js';

const scrypt = promisify(scryptCallback);
const KEY_LENGTH = 64;
export const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
export const SESSION_COOKIE_NAME = 'oma_session';
export const MAX_SESSIONS_PER_USER = 10;

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const derived = await scrypt(String(password), salt, KEY_LENGTH);
  return `${salt}:${derived.toString('hex')}`;
}

export async function verifyPassword(password, stored) {
  const [salt, expectedHex] = String(stored || '').split(':');
  if (!salt || !expectedHex) return false;
  const expected = Buffer.from(expectedHex, 'hex');
  if (expected.length !== KEY_LENGTH) return false;
  const derived = await scrypt(String(password), salt, KEY_LENGTH);
  return timingSafeEqual(expected, derived);
}

export function hashToken(token) {
  return createHash('sha256').update(String(token)).digest('hex');
}

export function randomToken() {
  return randomBytes(32).toString('hex');
}

// UTC DATETIME(6)-compatible string (millisecond precision, so session
// rows created back-to-back still order by age for the per-user cap).
// Session, reset, and OTP expiries are always compared against values
// formatted here, never MySQL NOW(), so the comparison does not depend on
// the database server timezone.
export function sqlDateTime(date = new Date()) {
  return date.toISOString().slice(0, 23).replace('T', ' ');
}

function timeOf(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string') return Date.parse(value.includes('T') ? value : `${value.replace(' ', 'T')}Z`);
  return NaN;
}

// Cached information_schema probes (the Batch 1 payouts pattern). They let
// session and account code keep working on a database that has not run the
// Batch 2 migration yet: sessions fall back to memory and new user columns
// are read as their defaults. A probe is only retried after a failure.
let usersColumnsProbe = null;
export function usersColumns() {
  if (!usersColumnsProbe) {
    usersColumnsProbe = (async () => {
      const rows = await query(
        `SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'users'`,
        [config.db.database]
      );
      return new Set(rows.map((row) => row.name));
    })().catch((error) => {
      usersColumnsProbe = null;
      throw error;
    });
  }
  return usersColumnsProbe;
}

export async function hasUsersColumn(column) {
  return (await usersColumns()).has(column);
}

let sessionsTableProbe = null;
function hasSessionsTable() {
  if (!sessionsTableProbe) {
    sessionsTableProbe = (async () => {
      const rows = await query(
        `SELECT COUNT(*) AS n FROM information_schema.TABLES
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'sessions'`,
        [config.db.database]
      );
      return Number(rows[0].n) > 0;
    })().catch((error) => {
      sessionsTableProbe = null;
      throw error;
    });
  }
  return sessionsTableProbe;
}

// Legacy in-memory sessions, used only when the sessions table does not
// exist yet (unmigrated database). Migrated deployments never touch this.
const fallbackSessions = new Map();

export async function createSession(userId, sessionVersion = 1) {
  const token = randomToken();
  const version = Number(sessionVersion) || 1;
  if (await hasSessionsTable()) {
    const now = new Date();
    const nowText = sqlDateTime(now);
    // Opportunistic sweep for this user, then evict the oldest sessions
    // past the per-user cap so a new sign-in never fails on the cap.
    await query('DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?', [userId, nowText]);
    await query(
      `INSERT INTO sessions (token_hash, user_id, session_version, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?)`,
      [hashToken(token), userId, version, nowText, sqlDateTime(new Date(now.getTime() + SESSION_TTL_MS))]
    );
    const [countRow] = await query('SELECT COUNT(*) AS count FROM sessions WHERE user_id = ?', [userId]);
    const excess = Number(countRow.count) - MAX_SESSIONS_PER_USER;
    if (excess > 0) {
      await query(
        `DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?
         ORDER BY created_at ASC, token_hash ASC LIMIT ${excess}`,
        [userId, hashToken(token)]
      );
    }
    return token;
  }
  fallbackSessions.set(token, { userId, sessionVersion: version, expiresAt: Date.now() + SESSION_TTL_MS });
  return token;
}

export async function readSession(token) {
  if (!token) return null;
  if (await hasSessionsTable()) {
    const rows = await query(
      'SELECT user_id, session_version, expires_at FROM sessions WHERE token_hash = ?',
      [hashToken(token)]
    );
    const row = rows[0];
    if (!row) return null;
    if (!(timeOf(row.expires_at) > Date.now())) {
      await query('DELETE FROM sessions WHERE token_hash = ?', [hashToken(token)]).catch(() => {});
      return null;
    }
    return { userId: row.user_id, sessionVersion: Number(row.session_version) };
  }
  const session = fallbackSessions.get(token);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    fallbackSessions.delete(token);
    return null;
  }
  return { userId: session.userId, sessionVersion: session.sessionVersion };
}

export async function destroySession(token) {
  if (!token) return;
  fallbackSessions.delete(token);
  if (await hasSessionsTable().catch(() => false)) {
    await query('DELETE FROM sessions WHERE token_hash = ?', [hashToken(token)]);
  }
}

export async function purgeUserSessions(userId) {
  for (const [token, session] of fallbackSessions) {
    if (session.userId === userId) fallbackSessions.delete(token);
  }
  if (await hasSessionsTable().catch(() => false)) {
    await query('DELETE FROM sessions WHERE user_id = ?', [userId]);
  }
}

// Every password change bumps the version and purges stored sessions, so a
// token issued under the old password dies even if a purge is missed.
// Returns the version a replacement session should carry (1 unmigrated).
export async function bumpSessionVersion(userId) {
  if (!(await hasUsersColumn('session_version').catch(() => false))) {
    await purgeUserSessions(userId);
    return 1;
  }
  await query('UPDATE users SET session_version = session_version + 1 WHERE id = ?', [userId]);
  await purgeUserSessions(userId);
  const rows = await query('SELECT session_version FROM users WHERE id = ?', [userId]);
  return Number(rows[0]?.session_version) || 1;
}
