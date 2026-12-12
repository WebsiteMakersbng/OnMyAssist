import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

const mocks = vi.hoisted(() => ({
  api: vi.fn(async () => ({})),
  refreshAccount: vi.fn(async () => {})
}));

vi.mock('../api.js', () => ({ api: mocks.api }));
vi.mock('../auth/AuthContext.jsx', () => ({
  useAuth: () => ({ token: 'test-token', signIn: vi.fn(), signOut: vi.fn(), refreshAccount: mocks.refreshAccount })
}));

import ProfilePanel from './ProfilePanel.jsx';

// AUD-010 remainder: driver licence self-service in the profile form.
afterEach(() => {
  cleanup();
  mocks.api.mockClear();
  mocks.refreshAccount.mockClear();
});

const renderPanel = (user) => render(
  <MemoryRouter>
    <ProfilePanel user={user} />
  </MemoryRouter>
);

describe('ProfilePanel licence editing (AUD-010)', () => {
  it('driver can edit the licence number and save sends it to PATCH /auth/me', async () => {
    renderPanel({
      role: 'employee', username: 'driver1', displayName: 'Driver One',
      phone: '+91 90000 00001', email: 'driver1@example.com',
      licenceNumber: 'OLD123', verificationStatus: 'pending'
    });
    const input = screen.getByLabelText('Licence number');
    expect(input.value).toBe('OLD123');
    expect(input.readOnly).toBe(false);
    fireEvent.change(input, { target: { value: 'TS09AB1234' } });

    fireEvent.submit(screen.getByRole('button', { name: 'Save profile' }).closest('form'));
    await waitFor(() => expect(mocks.api).toHaveBeenCalledTimes(1));
    const [path, options] = mocks.api.mock.calls[0];
    expect(path).toBe('/auth/me');
    expect(options.method).toBe('PATCH');
    expect(JSON.parse(options.body).licenceNumber).toBe('TS09AB1234');
    await waitFor(() => expect(screen.getByText('Profile saved.')).toBeTruthy());
  });

  it('customer sees no licence field and saves without one', async () => {
    renderPanel({
      role: 'customer', username: 'cust1', displayName: 'Customer One',
      phone: '+91 90000 00002', email: 'cust1@example.com'
    });
    expect(screen.queryByLabelText('Licence number')).toBeNull();

    fireEvent.submit(screen.getByRole('button', { name: 'Save profile' }).closest('form'));
    await waitFor(() => expect(mocks.api).toHaveBeenCalledTimes(1));
    const [, options] = mocks.api.mock.calls[0];
    expect(JSON.parse(options.body)).not.toHaveProperty('licenceNumber');
  });
});
