// Seeded demo credentials, prefilled on the sign-in forms only in development
// builds (or when VITE_DEMO_ACCOUNTS=true). Production builds get empty
// fields and never branch on the well-known passwords (AUD-001).
const showDemoAccounts = import.meta.env.DEV || import.meta.env.VITE_DEMO_ACCOUNTS === 'true';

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
