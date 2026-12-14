import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../api.js';
import HiringPanel from './HiringPanel.jsx';

vi.mock('../../api.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, api: vi.fn() };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const SERVICES = [
  { id: 1, name: 'Driver Assist', isActive: true },
  { id: 2, name: 'Protection', isActive: false },
  { id: 3, name: 'Fleet Assist', isActive: true }
];

const FIELDS = [
  { id: 'name', systemKey: 'name', type: 'name', label: 'Full name', helpText: '', required: true },
  { id: 'mobile', systemKey: 'mobile', type: 'mobile', label: 'Mobile number', helpText: '', required: true },
  { id: 'email', systemKey: 'email', type: 'email', label: 'Email address', helpText: '', required: true },
  { id: 'driving_experience', type: 'short_text', label: 'Driving experience', helpText: '', required: true },
  { id: 'shift', type: 'single_choice', label: 'Shift', helpText: '', required: false, choices: ['Day', 'Night'] },
  { id: 'driving_licence', type: 'document', label: 'Driving licence', helpText: '', required: true }
];

const JOB = {
  id: 7, title: 'Driver Assist Driver', description: 'Drive customers.', status: 'open',
  serviceId: 1, serviceName: 'Driver Assist', revision: 3, fields: FIELDS, pendingCount: 1
};

function pendingApplication(overrides = {}) {
  return {
    id: 11, jobId: 7, submittedRevision: 3, jobTitle: 'Driver Assist Driver',
    originalServiceId: 1, originalServiceLabel: 'Driver Assist', originalServiceAvailable: true,
    applicantName: 'Aarav Sharma', mobile: '9876543210', email: 'aarav@example.test',
    state: 'pending', submittedAt: '2026-12-10T10:00:00.000Z', expiresAt: '2027-06-08T10:00:00.000Z',
    closedAt: null, reviewerName: null, approvedServiceId: null, approvedServiceLabel: null,
    employeeId: null, documentsPurgedAt: null, personalDataPurgedAt: null, emailStatus: null,
    fieldsSnapshot: FIELDS,
    answers: { driving_experience: '6 years sedan and SUV', shift: 'Day' },
    documents: [{ id: 'doc-1', fieldId: 'driving_licence', fieldLabel: 'Driving licence', safeFilename: 'licence.png', mediaType: 'image/png', byteCount: 2048 }],
    ...overrides
  };
}

function summaryOf(application) {
  const { fieldsSnapshot, answers, documents, originalServiceAvailable, ...summary } = application;
  return summary;
}

function mockHiringApi({ application, onDecision, onPatchJob } = {}) {
  api.mockImplementation(async (path, opts = {}) => {
    if (path === '/admin/services') return { services: SERVICES };
    if (path.startsWith('/admin/hiring/jobs') && (opts.method === undefined || opts.method === 'GET')) {
      return { jobs: [JOB], nextCursor: null };
    }
    if (path === '/admin/hiring/jobs' && opts.method === 'POST') {
      return { job: { ...JOB, id: 8, revision: 1, status: 'closed' } };
    }
    if (path.startsWith('/admin/hiring/jobs/') && opts.method === 'PATCH') {
      if (onPatchJob) return onPatchJob(path, opts);
      return { job: { ...JOB, revision: JOB.revision + 1 } };
    }
    if (path.startsWith('/admin/hiring/applications/') && opts.method === 'POST') {
      const updated = onDecision ? onDecision(path, opts) : { ...application, state: 'approved', employeeId: 42 };
      return { application: updated };
    }
    if (path.startsWith('/admin/hiring/applications/')) return { application };
    if (path.startsWith('/admin/hiring/applications')) {
      return { applications: [summaryOf(application)], nextCursor: null };
    }
    throw new Error(`Unexpected API call: ${path}`);
  });
}

async function openReview() {
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  window.HTMLDialogElement.prototype.close = function () { this.open = false; };
  render(<HiringPanel token="super-token" />);
  fireEvent.click(await screen.findByRole('button', { name: /view application for/i }));
  await screen.findByText('Submitted answers');
}

describe('HiringPanel application review (AC-4)', () => {
  it('shows the saved snapshot answers, document metadata, and approves with one decision call', async () => {
    const application = pendingApplication();
    mockHiringApi({ application });

    await openReview();

    expect(screen.getByText('Full name')).toBeTruthy();
    expect(screen.getAllByText('Aarav Sharma').length).toBeGreaterThan(0);
    expect(screen.getByText('9876543210')).toBeTruthy();
    expect(screen.getByText('aarav@example.test')).toBeTruthy();
    expect(screen.getByText('6 years sedan and SUV')).toBeTruthy();
    expect(screen.getByText(/licence\.png/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download privately' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Approve and create driver account' }));

    await waitFor(() => expect(api).toHaveBeenCalledWith(
      '/admin/hiring/applications/11/decision',
      expect.objectContaining({ method: 'POST' })
    ));
    const decisionCall = api.mock.calls.find(([path]) => path.endsWith('/decision'));
    expect(JSON.parse(decisionCall[1].body)).toEqual({ decision: 'approve' });
  });

  it('requires an active replacement service before approving when the original service is unavailable', async () => {
    const application = pendingApplication({
      originalServiceId: 2, originalServiceLabel: 'Protection', originalServiceAvailable: false
    });
    mockHiringApi({ application });

    await openReview();

    expect(screen.getByText(/original service \(Protection\) is currently unavailable/)).toBeTruthy();
    const approve = screen.getByRole('button', { name: 'Approve and create driver account' });
    expect(approve.disabled).toBe(true);
    // The inactive original service is not offered as its own replacement.
    expect(screen.queryByRole('option', { name: 'Protection' })).toBeNull();

    fireEvent.change(screen.getByLabelText('Replacement service'), { target: { value: '3' } });
    expect(approve.disabled).toBe(false);

    fireEvent.click(approve);
    await waitFor(() => expect(api).toHaveBeenCalledWith(
      '/admin/hiring/applications/11/decision',
      expect.objectContaining({ method: 'POST' })
    ));
    const decisionCall = api.mock.calls.find(([path]) => path.endsWith('/decision'));
    expect(JSON.parse(decisionCall[1].body)).toEqual({ decision: 'approve', serviceId: 3 });
  });
});

describe('HiringPanel job form editor (AC-2)', () => {
  it('keeps core contact fields required and sends choices, required flags, and revision on save', async () => {
    mockHiringApi({ application: pendingApplication() });
    render(<HiringPanel token="super-token" />);
    await screen.findByRole('button', { name: /view application for/i });

    fireEvent.click(screen.getByRole('button', { name: 'Jobs & forms' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit job & form' }));
    await screen.findByLabelText('Job title');

    // Contact fields are always required and cannot be removed.
    expect(screen.getAllByText('Always required')).toHaveLength(3);
    expect(screen.queryByRole('button', { name: 'Remove Full name' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove Mobile number' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove Email address' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove Driving experience' })).toBeTruthy();

    // Add a question, mark it required, and give it choices.
    fireEvent.click(screen.getByRole('button', { name: 'Add question or document' }));
    const labels = screen.getAllByLabelText(/Label/);
    fireEvent.change(labels.at(-1), { target: { value: 'Preferred shift' } });
    const typeSelects = screen.getAllByLabelText('Type');
    fireEvent.change(typeSelects.at(-1), { target: { value: 'single_choice' } });
    fireEvent.change(screen.getAllByLabelText(/Choices/).at(-1), { target: { value: 'Day, Night' } });
    const requiredBoxes = screen.getAllByRole('checkbox');
    fireEvent.click(requiredBoxes.at(-1));

    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api).toHaveBeenCalledWith(
      '/admin/hiring/jobs/7',
      expect.objectContaining({ method: 'PATCH' })
    ));
    const saveCall = api.mock.calls.find(([path, opts]) => path === '/admin/hiring/jobs/7' && opts?.method === 'PATCH');
    const payload = JSON.parse(saveCall[1].body);
    expect(payload.revision).toBe(3);
    expect(payload.serviceId).toBe(1);
    const added = payload.fields.at(-1);
    expect(added).toMatchObject({ type: 'single_choice', label: 'Preferred shift', required: true, choices: ['Day', 'Night'] });
    expect(payload.fields.slice(0, 3)).toEqual([
      expect.objectContaining({ systemKey: 'name', required: true }),
      expect.objectContaining({ systemKey: 'mobile', required: true }),
      expect.objectContaining({ systemKey: 'email', required: true })
    ]);
  });

  it('offers Reload latest job after a revision conflict on save', async () => {
    const conflict = new Error('This job changed since you opened it.');
    conflict.code = 'hiring_job_conflict';
    mockHiringApi({
      application: pendingApplication(),
      onPatchJob: () => { throw conflict; }
    });
    render(<HiringPanel token="super-token" />);
    await screen.findByRole('button', { name: /view application for/i });

    fireEvent.click(screen.getByRole('button', { name: 'Jobs & forms' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit job & form' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save changes' }));

    await screen.findByRole('button', { name: 'Reload latest job' });
    fireEvent.click(screen.getByRole('button', { name: 'Reload latest job' }));
    await waitFor(() => expect(screen.getByLabelText('Job title')).toBeTruthy());
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Reload latest job' })).toBeNull());
  });
});
