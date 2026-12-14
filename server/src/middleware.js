import { SESSION_COOKIE_NAME, destroySession, hasUsersColumn, readSession } from './auth.js';
import { query } from './db.js';

function cookieValue(request, name) {
  const header = request.headers.cookie || '';
  for (const part of header.split(';')) {
    const trimmed = part.trim();
    const separator = trimmed.indexOf('=');
    if (separator <= 0 || trimmed.slice(0, separator).trim() !== name) continue;
    const raw = trimmed.slice(separator + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return '';
}

// Bearer wins when both are sent (tests and API clients); browsers send the
// httpOnly session cookie set at login (AUD-003; register sets none, AUD-032).
export function tokenFrom(request) {
  const header = request.headers.authorization || '';
  if (header.startsWith('Bearer ')) {
    const token = header.slice(7).trim();
    if (token) return token;
  }
  return cookieValue(request, SESSION_COOKIE_NAME);
}

export async function userForToken(token) {
  const session = await readSession(token);
  if (!session) return null;
  // Probe once which Batch 2 columns exist so an unmigrated database keeps
  // serving the base user shape, with new fields at their defaults.
  const [hasVersion, hasEmail, hasMustChange, hasPhoneVerified, hasNotifyPrefs,
    hasLicence, hasVerification, hasVerifiedAt, hasAdminRole] = await Promise.all([
    hasUsersColumn('session_version'),
    hasUsersColumn('email'),
    hasUsersColumn('must_change_password'),
    hasUsersColumn('phone_verified'),
    hasUsersColumn('notify_prefs'),
    hasUsersColumn('licence_number').catch(() => false),
    hasUsersColumn('verification_status').catch(() => false),
    hasUsersColumn('verified_at').catch(() => false),
    hasUsersColumn('admin_role').catch(() => false)
  ]);
  const rows = await query(
    `SELECT id, username, role, display_name, phone, area_id, is_active, login_mobile, login_email,
       ${hasVersion ? 'session_version' : '1 AS session_version'},
       ${hasEmail ? 'email' : 'NULL AS email'},
       ${hasMustChange ? 'must_change_password' : '0 AS must_change_password'},
       ${hasPhoneVerified ? 'phone_verified' : '0 AS phone_verified'},
       ${hasNotifyPrefs ? 'notify_prefs' : 'NULL AS notify_prefs'},
       ${hasLicence ? 'licence_number' : 'NULL AS licence_number'},
       ${hasVerification ? 'verification_status' : "'pending' AS verification_status"},
       ${hasVerifiedAt ? 'verified_at' : 'NULL AS verified_at'},
       ${hasAdminRole ? 'admin_role' : 'NULL AS admin_role'}
     FROM users WHERE id = ?`,
    [session.userId]
  );
  const user = rows[0];
  if (!user || !user.is_active) return null;
  // A session minted under an older password version is dead even if its
  // row survived a purge (AUD-003).
  if (hasVersion && session.sessionVersion != null
    && Number(user.session_version) !== Number(session.sessionVersion)) {
    await destroySession(token).catch(() => {});
    return null;
  }
  return user;
}

// Admin sub-roles (AUD-038). Probe fallback: on an unmigrated database
// (no admin_role column) or a legacy admin row with no role recorded,
// the admin is treated as super, so nobody is locked out before the
// setup migration runs.
export const ADMIN_ROLES = ['super', 'dispatch', 'finance', 'readonly'];

export function effectiveAdminRole(user) {
  if (!user || user.role !== 'admin') return null;
  const role = user.admin_role ?? user.adminRole ?? null;
  return ADMIN_ROLES.includes(role) ? role : 'super';
}

// Gate an admin route group to sub-roles. super always passes;
// readonly passes safe methods only (every mutation is 403); other
// roles pass only when listed. Mount after requireRole('admin') (so
// req.user is set) or standalone (it resolves the user itself).
export function requireAdminRole(...roles) {
  return async (req, res, next) => {
    try {
      const user = req.user?.role === 'admin'
        ? req.user
        : await userForToken(tokenFrom(req));
      if (!user) return res.status(401).json({ error: 'Sign in again.' });
      if (user.role !== 'admin') return res.status(403).json({ error: 'You do not have access to this.' });
      req.user = user;
      const effective = effectiveAdminRole(user);
      if (effective === 'super') return next();
      if (effective === 'readonly') {
        return ['GET', 'HEAD', 'OPTIONS'].includes(req.method)
          ? next()
          : res.status(403).json({ error: 'This account is read-only.' });
      }
      return roles.includes(effective)
        ? next()
        : res.status(403).json({ error: 'You do not have access to this.' });
    } catch (error) {
      return next(error);
    }
  };
}

// Explicit super-admin gate for both reads and writes (spec 0014):
// readonly, dispatch, and finance admins are all refused, including GETs.
export function requireSuperAdmin() {
  return async (req, res, next) => {
    try {
      const user = req.user?.role === 'admin'
        ? req.user
        : await userForToken(tokenFrom(req));
      if (!user) return res.status(401).json({ error: 'Sign in again.' });
      if (user.role !== 'admin' || effectiveAdminRole(user) !== 'super') {
        return res.status(403).json({ error: 'You do not have access to this.' });
      }
      req.user = user;
      return next();
    } catch (error) {
      return next(error);
    }
  };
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
