import { randomBytes } from 'node:crypto';

// Demo seeding is opt-in for local development and can never enable known
// passwords in production (AUD-001).
export function demoSeedEnabled(env = process.env) {
  return env.DEMO_SEED === 'true' && env.NODE_ENV !== 'production';
}

// One-time admin password printed once during setup when ADMIN_PASSWORD is
// unset. Hex keeps it unambiguous to copy by eye or phone.
export function generateOneTimePassword() {
  return randomBytes(18).toString('hex');
}

export function resolveAdminSeedPassword(env = process.env) {
  const fromEnv = typeof env.ADMIN_PASSWORD === 'string' ? env.ADMIN_PASSWORD : '';
  if (fromEnv) return { password: fromEnv, source: 'env' };
  return { password: generateOneTimePassword(), source: 'generated' };
}
