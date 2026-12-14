import { afterEach, describe, expect, it, vi } from 'vitest';
import { demoFormForRole } from './demoAccounts.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

// Selecting a login role tab fills that role's seeded demo credentials.
describe('demoFormForRole', () => {
  it('fills the seeded customer credentials', () => {
    expect(demoFormForRole('customer')).toEqual({ username: 'customer', password: 'customer123' });
  });

  it('fills the seeded driver credentials', () => {
    expect(demoFormForRole('employee')).toEqual({ username: '9000011111', password: 'employee123' });
  });

  it('fills the seeded admin credentials', () => {
    expect(demoFormForRole('admin')).toEqual({ username: 'admin', password: 'admin123' });
  });

  it('falls back to the customer credentials for an unknown role', () => {
    expect(demoFormForRole('nobody')).toEqual(demoFormForRole('customer'));
  });

  it('hides credentials when VITE_DEMO_ACCOUNTS=false at build time', async () => {
    vi.stubEnv('VITE_DEMO_ACCOUNTS', 'false');
    vi.resetModules();
    const fresh = await import('./demoAccounts.js');
    expect(fresh.demoFormForRole('admin')).toEqual({ username: '', password: '' });
  });
});
