import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { reconcileHiringDraft } from '../../../shared/hiring.mjs';

beforeAll(() => {
  if (!window.matchMedia) {
    window.matchMedia = () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  }
  HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
  HTMLMediaElement.prototype.pause = vi.fn();
});

const mocks = vi.hoisted(() => ({
  api: vi.fn(),
  signIn: vi.fn()
}));

vi.mock('../api.js', () => ({ api: mocks.api }));
vi.mock('../auth/AuthContext.jsx', () => ({
  useAuth: () => ({
    user: null,
    token: null,
    sessionEnded: false,
    signIn: mocks.signIn
  })
}));

import LoginPage from './LoginPage.jsx';
import ApplyPage from './ApplyPage.jsx';

afterEach(() => {
  cleanup();
  mocks.api.mockReset();
  mocks.signIn.mockReset();
});

const DEMO_JOB = {
  id: 1,
  title: 'Driver Assist Driver',
  description: 'Drive customers in their own cars.',
  serviceId: 1,
  serviceName: 'Driver Assist',
  revision: 1,
  fields: [
    { id: 'name', systemKey: 'name', type: 'name', label: 'Full name', helpText: '', required: true },
    { id: 'mobile', systemKey: 'mobile', type: 'mobile', label: 'Mobile number', helpText: '', required: true },
    { id: 'email', systemKey: 'email', type: 'email', label: 'Email address', helpText: '', required: true },
    { id: 'driving_experience', type: 'short_text', label: 'Driving experience', helpText: '', required: true },
    { id: 'driving_licence', type: 'document', label: 'Driving licence', helpText: '', required: true }
  ]
};

describe('LoginPage employee hiring entry and identifier types (AC-1, AC-5)', () => {
  it('shows Create an account link only on the employee (Driver) tab', () => {
    render(
      <MemoryRouter initialEntries={['/login?role=customer']}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.queryByRole('link', { name: 'Create an account' })).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: 'Admin' }));
    expect(screen.queryByRole('link', { name: 'Create an account' })).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: 'Driver' }));
    const applyLink = screen.getByRole('link', { name: 'Create an account' });
    expect(applyLink.getAttribute('href')).toBe('/apply');
  });

  it('sends untyped employee identifier on sign in and explicit type on forgot password (spec 0015)', async () => {
    mocks.api.mockResolvedValue({ ok: true, message: 'Sent.' });
    render(
      <MemoryRouter initialEntries={['/login?role=employee']}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/dashboard/employee" element={<div>Employee dashboard</div>} />
        </Routes>
      </MemoryRouter>
    );

    // One Email or mobile number field, no method selector (spec 0015 AC-1).
    expect(screen.getByLabelText('Email or mobile number')).toBeTruthy();
    expect(screen.getByLabelText('Email or mobile number').required).toBe(true);
    expect(screen.getByLabelText('Email or mobile number').getAttribute('autocomplete')).toBe('username');
    expect(screen.getByLabelText('Password').required).toBe(true);
    expect(screen.queryByText('Sign in with')).toBeNull();
    expect(screen.queryByLabelText('Username')).toBeNull();

    fireEvent.change(screen.getByLabelText('Email or mobile number'), { target: { value: 'driver@example.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret-pass-1' } });
    mocks.api.mockResolvedValueOnce({ token: 't', user: { id: 2, role: 'employee' } });
    fireEvent.submit(screen.getByRole('button', { name: /Sign in as Driver/ }).closest('form'));

    await waitFor(() => expect(mocks.api).toHaveBeenCalledWith('/auth/login', expect.any(Object)));
    const loginCall = mocks.api.mock.calls.find(([p]) => p === '/auth/login');
    expect(JSON.parse(loginCall[1].body)).toEqual({
      role: 'employee',
      identifier: 'driver@example.test',
      password: 'secret-pass-1'
    });

    cleanup();
    render(
      <MemoryRouter initialEntries={['/login?role=employee']}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
        </Routes>
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mobile number' }));
    fireEvent.change(screen.getByLabelText('Mobile number'), { target: { value: '9876543210' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Send reset code' }).closest('form'));

    await waitFor(() => expect(mocks.api).toHaveBeenCalledWith('/auth/forgot-password', expect.any(Object)));
    const forgotCall = mocks.api.mock.calls.find(([p]) => p === '/auth/forgot-password');
    expect(JSON.parse(forgotCall[1].body)).toEqual({
      role: 'employee',
      identifier: '9876543210',
      identifierType: 'mobile'
    });
  });
});

describe('ApplyPage job-first flow, verification invalidation, and stale form recovery (AC-1, AC-3)', () => {
  it('chooses an open job first, verifies contacts, handles stale form updates, and shows waiting notice', async () => {
    const revisedJob = {
      ...DEMO_JOB,
      revision: 2,
      fields: [
        ...DEMO_JOB.fields.slice(0, 4),
        { id: 'city_area', type: 'short_text', label: 'Preferred area', helpText: '', required: true },
        DEMO_JOB.fields[4]
      ]
    };

    mocks.api.mockImplementation(async (path, opts) => {
      if (path === '/hiring/jobs') return { jobs: [DEMO_JOB], nextCursor: null };
      if (path === '/hiring/jobs/1') return { job: DEMO_JOB };
      if (path === '/hiring/verification/send') return { ok: true, message: 'Verification code sent.' };
      if (path === '/hiring/verification/check') return { ok: true, verified: true };
      if (path === '/hiring/applications') {
        const calls = mocks.api.mock.calls.filter(([p]) => p === '/hiring/applications').length;
        if (calls === 1) {
          const err = new Error('This application form changed while you were filling it out.');
          err.status = 409;
          err.code = 'hiring_form_changed';
          err.job = revisedJob;
          err.details = { city_area: 'Preferred area is required.' };
          throw err;
        }
        return { ok: true, message: 'Your application is waiting.' };
      }
      throw new Error(`Unexpected API call: ${path} ${JSON.stringify(opts)}`);
    });

    render(
      <MemoryRouter initialEntries={['/apply']}>
        <Routes>
          <Route path="/apply" element={<ApplyPage />} />
        </Routes>
      </MemoryRouter>
    );

    // Step 1: open job chooser shown before form fields.
    await waitFor(() => expect(screen.getByText('Driver Assist Driver')).toBeTruthy());
    expect(screen.queryByLabelText('Full name')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Apply for this role/ }));
    await waitFor(() => expect(screen.getByLabelText('Full name')).toBeTruthy());

    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Kiran Kumar' } });
    fireEvent.change(screen.getByLabelText('Mobile number'), { target: { value: '9876543210' } });
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'kiran@example.test' } });
    fireEvent.change(screen.getByLabelText('Driving experience'), { target: { value: '5 years automatic' } });

    // Verify both mobile and email.
    fireEvent.click(screen.getByRole('button', { name: 'Verify mobile' }));
    await waitFor(() => expect(screen.getByLabelText('Mobile verification code')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Mobile verification code'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm code' }));
    await waitFor(() => expect(screen.getByText('Mobile number verified.')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Verify email' }));
    await waitFor(() => expect(screen.getByLabelText('Email verification code')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Email verification code'), { target: { value: '654321' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm code' }));
    await waitFor(() => expect(screen.getByText('Email verified.')).toBeTruthy());

    // Attach PNG file.
    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'licence.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Driving licence'), { target: { files: [file] } });

    // First submit triggers stale form 409 -> preserves driving_experience & file, flags Preferred area.
    fireEvent.submit(screen.getByRole('button', { name: /Submit application/ }).closest('form'));
    await waitFor(() => expect(screen.getByLabelText('Preferred area')).toBeTruthy());
    expect(screen.getByLabelText('Driving experience').value).toBe('5 years automatic');
    expect(screen.getByText(/licence\.png/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Preferred area'), { target: { value: 'Madhapur' } });
    fireEvent.submit(screen.getByRole('button', { name: /Submit application/ }).closest('form'));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Your application is waiting.' })).toBeTruthy());
  });

  it('clears verified state when a verified contact is edited before submit (AC-1)', async () => {
    mocks.api.mockImplementation(async (path) => {
      if (path === '/hiring/jobs') return { jobs: [DEMO_JOB], nextCursor: null };
      if (path === '/hiring/jobs/1') return { job: DEMO_JOB };
      if (path === '/hiring/verification/send') return { ok: true, message: 'Verification code sent.' };
      if (path === '/hiring/verification/check') return { ok: true, verified: true };
      throw new Error(`Unexpected API call: ${path}`);
    });

    render(
      <MemoryRouter initialEntries={['/apply']}>
        <Routes>
          <Route path="/apply" element={<ApplyPage />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => expect(screen.getByText('Driver Assist Driver')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Apply for this role/ }));
    await waitFor(() => expect(screen.getByLabelText('Mobile number')).toBeTruthy());

    fireEvent.change(screen.getByLabelText('Mobile number'), { target: { value: '9876543210' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify mobile' }));
    await waitFor(() => expect(screen.getByLabelText('Mobile verification code')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Mobile verification code'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm code' }));
    await waitFor(() => expect(screen.getByText('Mobile number verified.')).toBeTruthy());

    // Editing the verified mobile drops the Verified badge and offers resend again.
    fireEvent.change(screen.getByLabelText('Mobile number'), { target: { value: '9876543211' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Resend code' })).toBeTruthy());
    expect(screen.queryByText('Verified')).toBeNull();
    expect(screen.queryByText('Mobile number verified.')).toBeNull();

    // Submitting now flags the mobile field instead of calling the submissions endpoint.
    fireEvent.submit(screen.getByRole('button', { name: /Submit application/ }).closest('form'));
    await waitFor(() => expect(screen.getByText('Verify your mobile number before submitting.')).toBeTruthy());
    expect(mocks.api.mock.calls.some(([path]) => path === '/hiring/applications')).toBe(false);
  });

  it('reconcileHiringDraft keeps matching answers and flags changed choices', () => {
    const newFields = [
      { id: 'exp', type: 'short_text', label: 'Exp', required: true },
      { id: 'car', type: 'single_choice', label: 'Car', choices: ['Sedan', 'SUV'], required: true },
      { id: 'lic', type: 'document', label: 'Licence', required: true }
    ];
    const result = reconcileHiringDraft(
      { exp: '4 years', car: 'Hatchback', old_field: 'drop me' },
      { lic: { name: 'lic.pdf' }, old_doc: { name: 'old.pdf' } },
      newFields
    );
    expect(result.answers).toEqual({ exp: '4 years' });
    expect(result.files).toEqual({ lic: { name: 'lic.pdf' } });
    expect(result.attention).toEqual(['car']);
  });
});
