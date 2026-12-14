// Seeded demo credentials, prefilled on the sign-in forms by default.
// Set VITE_DEMO_ACCOUNTS=false at build time to hide them. Seeded demo
// accounts force a password change on first sign-in (AUD-001).
const showDemoAccounts = import.meta.env.VITE_DEMO_ACCOUNTS !== 'false';

export const DEMO_ACCOUNTS_ENABLED = showDemoAccounts;

export const DEMO_ACCOUNTS = showDemoAccounts ? {
  customer: { username: 'customer', password: 'customer123' },
  employee: { username: '9000011111', password: 'employee123' },
  admin: { username: 'admin', password: 'admin123' }
} : {
  customer: { username: '', password: '' },
  employee: { username: '', password: '' },
  admin: { username: '', password: '' }
};

export function demoFormForRole(role) {
  return { ...(DEMO_ACCOUNTS[role] || DEMO_ACCOUNTS.customer) };
}
