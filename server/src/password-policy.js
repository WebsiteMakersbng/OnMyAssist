// Server-side password policy shared by register and admin employee creation.
// Length rules live in shared/account.mjs so client and server never drift.

const COMMON_PASSWORDS = new Set([
  'password', 'password1', 'password12', 'password123',
  '123456', '1234567', '12345678', '123456789', '1234567890',
  'qwerty', 'qwerty123', 'qwertyuiop', 'letmein',
  'admin123', 'changeme', 'welcome', 'welcome123',
  'iloveyou', '11111111', '00000000', 'football', 'monkey',
  'dragon', 'sunshine', 'master', 'shadow', 'superman', 'trustno1'
]);

export function isCommonPassword(password) {
  return typeof password === 'string' && COMMON_PASSWORDS.has(password.trim().toLowerCase());
}

// Fixed scrypt hash verified against when a sign-in identifier is unknown, so
// a miss costs the same work as a wrong password (AUD-032). The plaintext is
// meaningless; the comparison result is always discarded.
export const DUMMY_PASSWORD_HASH = 'a1b2c3d4e5f60718293a4b5c6d7e8f90:8608450a1ed6bcfa5ae281b5294909037ebbcf86e943cba30060f35143155fdec1993276ef9ce921f1a67a003608f28722cca75ce64107ece0671ff378548e2a';
