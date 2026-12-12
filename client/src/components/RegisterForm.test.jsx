import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  api: vi.fn(async () => ({ message: 'Account created. Sign in to continue.' }))
}));

vi.mock('../api.js', () => ({ api: mocks.api }));

import RegisterForm from './RegisterForm.jsx';

// Scope 13: customer sign up collects the mobile number directly, with no
// mobile verification code step, on both surfaces that share this form
// (booking popup LoginDialog and the standalone /login page).
afterEach(() => {
  cleanup();
  mocks.api.mockClear();
});

const fillValid = () => {
  fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Asha Rao' } });
  fireEvent.change(screen.getByLabelText('Mobile number'), { target: { value: '+91 98765 43210' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'register-pass-1' } });
};

describe('RegisterForm (scope 13)', () => {
  it('shows no mobile verification code field or send/verify controls', () => {
    render(<RegisterForm onRegistered={vi.fn()} />);
    expect(screen.queryByLabelText(/verification code/i)).toBeNull();
    expect(screen.queryByText(/send code/i)).toBeNull();
    expect(screen.queryByText(/^verify$/i)).toBeNull();
    // The mobile number itself stays, required and validated.
    expect(screen.getByLabelText('Mobile number').required).toBe(true);
  });

  it('registers with no verification token and never calls the phone OTP endpoints', async () => {
    render(<RegisterForm onRegistered={vi.fn()} />);
    fillValid();
    fireEvent.submit(screen.getByRole('button', { name: 'Sign up' }).closest('form'));
    await waitFor(() => expect(mocks.api).toHaveBeenCalledTimes(1));
    const [path, options] = mocks.api.mock.calls[0];
    expect(path).toBe('/auth/register');
    const body = JSON.parse(options.body);
    expect(body.mobile).toBe('+91 98765 43210');
    expect(body.verifiedMobileToken).toBeUndefined();
    expect(mocks.api.mock.calls.some(([called]) => String(called).includes('phone-otp'))).toBe(false);
  });

  it('still rejects an invalid mobile before submitting', async () => {
    render(<RegisterForm onRegistered={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Asha Rao' } });
    fireEvent.change(screen.getByLabelText('Mobile number'), { target: { value: '1234567890' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'register-pass-1' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Sign up' }).closest('form'));
    await waitFor(() => expect(screen.getAllByText('Enter a valid 10-digit Indian mobile number.').length).toBeGreaterThan(0));
    expect(mocks.api).not.toHaveBeenCalled();
  });
});
