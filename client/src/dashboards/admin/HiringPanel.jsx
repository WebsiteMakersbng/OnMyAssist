import { useCallback, useEffect, useRef, useState } from 'react';
import { api, formatDateTime } from '../../api.js';
import EmptyState from '../../components/EmptyState.jsx';
import LoadingState from '../../components/LoadingState.jsx';
import { useLocale } from '../../i18n.js';
import {
  HIRING_APPLICATION_STATES,
  HIRING_CUSTOM_FIELD_TYPES,
  HIRING_MAX_DOCUMENT_FIELDS,
  HIRING_MAX_FIELDS,
  defaultHiringContactFields
} from '../../../../shared/hiring.mjs';

const FIELD_TYPE_LABELS = {
  short_text: 'Short text',
  long_text: 'Long text',
  number: 'Number',
  date: 'Date',
  single_choice: 'Single choice',
  multiple_choice: 'Multiple choice',
  checkbox: 'Checkbox',
  document: 'Document upload'
};

const STATE_BADGE = {
  pending: 'badge--new',
  approved: 'badge--confirmed',
  rejected: 'badge--inactive',
  expired: 'badge--inactive'
};

let localDraftSeq = 0;
const nextDraftKey = () => `hf_${++localDraftSeq}`;

function toJobDraft(job, services) {
  if (!job) {
    return {
      id: null,
      title: '',
      description: '',
      serviceId: services[0]?.id ? String(services[0].id) : '',
      status: 'closed',
      revision: 1,
      fields: defaultHiringContactFields().map((f) => ({
        ...f,
        draftKey: nextDraftKey(),
        choicesText: ''
      }))
    };
  }
  return {
    id: job.id,
    title: job.title,
    description: job.description,
    serviceId: String(job.serviceId || ''),
    status: job.status,
    revision: job.revision,
    fields: (job.fields || []).map((f) => ({
      ...f,
      draftKey: f.id || nextDraftKey(),
      helpText: f.helpText || '',
      choicesText: Array.isArray(f.choices) ? f.choices.join(', ') : ''
    }))
  };
}

function toJobPayload(draft) {
  return {
    title: draft.title,
    description: draft.description,
    serviceId: draft.serviceId ? Number(draft.serviceId) : null,
    ...(draft.id != null ? { status: draft.status, revision: draft.revision } : {}),
    fields: draft.fields.map((f) => {
      if (f.systemKey) {
        return {
          id: f.systemKey,
          systemKey: f.systemKey,
          type: f.systemKey,
          label: f.label,
          helpText: f.helpText,
          required: true
        };
      }
      const out = {
        ...(f.id ? { id: f.id } : {}),
        type: f.type,
        label: f.label,
        helpText: f.helpText,
        required: Boolean(f.required)
      };
      if (f.type === 'single_choice' || f.type === 'multiple_choice') {
        out.choices = String(f.choicesText || '')
          .split(',')
          .map((c) => c.trim())
          .filter(Boolean);
      }
      return out;
    })
  };
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function JobFormEditor({ initialJob, services, token, onSaved, onCancel, onReloadJob }) {
  const [draft, setDraft] = useState(() => toJobDraft(initialJob, services));
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  const creating = draft.id == null;

  const docCount = draft.fields.filter((f) => f.type === 'document').length;

  function updateField(index, patch) {
    setDraft((cur) => ({
      ...cur,
      fields: cur.fields.map((f, idx) => (idx === index ? { ...f, ...patch } : f))
    }));
  }

  function moveField(index, delta) {
    const target = index + delta;
    if (target < 0 || target >= draft.fields.length) return;
    setDraft((cur) => {
      const next = [...cur.fields];
      [next[index], next[target]] = [next[target], next[index]];
      return { ...cur, fields: next };
    });
  }

  function removeField(index) {
    setDraft((cur) => ({
      ...cur,
      fields: cur.fields.filter((_, idx) => idx !== index)
    }));
  }

  function addCustomField() {
    if (draft.fields.length >= HIRING_MAX_FIELDS) return;
    setDraft((cur) => ({
      ...cur,
      fields: [
        ...cur.fields,
        {
          draftKey: nextDraftKey(),
          type: 'short_text',
          label: '',
          helpText: '',
          required: false,
          choicesText: ''
        }
      ]
    }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setErrors({});
    setConflict(false);
    try {
      const payload = toJobPayload(draft);
      const data = creating
        ? await api('/admin/hiring/jobs', { method: 'POST', token, body: JSON.stringify(payload) })
        : await api(`/admin/hiring/jobs/${draft.id}`, { method: 'PATCH', token, body: JSON.stringify(payload) });
      onSaved(data.job);
    } catch (err) {
      setErrors(err.details || {});
      setError(err.message === 'Validation failed' ? 'Check the highlighted fields.' : err.message);
      setConflict(err.code === 'hiring_job_conflict');
    } finally {
      setSaving(false);
    }
  }

  async function handleReload() {
    if (!draft.id) return;
    setSaving(true);
    try {
      const fresh = await onReloadJob(draft.id);
      if (fresh) {
        setDraft(toJobDraft(fresh, services));
        setConflict(false);
        setError('');
        setErrors({});
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="editor service-editor" onSubmit={handleSubmit} noValidate>
      <h3>{creating ? 'New hiring job' : `Edit ${initialJob.title}`}</h3>
      {error && <p className="alert" role="alert">{error}</p>}
      {conflict && (
        <div className="field">
          <button type="button" className="btn btn--ghost btn--small" onClick={handleReload} disabled={saving}>
            Reload latest job
          </button>
        </div>
      )}

      <div className="form__row">
        <div className="field" data-invalid={errors.title ? 'true' : 'false'}>
          <label htmlFor="hj-title">Job title</label>
          <input
            id="hj-title"
            value={draft.title}
            maxLength={160}
            onChange={(e) => setDraft((c) => ({ ...c, title: e.target.value }))}
            required
          />
          {errors.title && <p className="field__error">{errors.title}</p>}
        </div>

        <div className="field" data-invalid={errors.serviceId ? 'true' : 'false'}>
          <label htmlFor="hj-service">Linked service</label>
          <select
            id="hj-service"
            value={draft.serviceId}
            onChange={(e) => setDraft((c) => ({ ...c, serviceId: e.target.value }))}
            required
          >
            <option value="">Choose a service…</option>
            {services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}{!s.isActive ? ' (inactive)' : ''}
              </option>
            ))}
          </select>
          {errors.serviceId && <p className="field__error">{errors.serviceId}</p>}
        </div>
      </div>

      <div className="field" data-invalid={errors.description ? 'true' : 'false'}>
        <label htmlFor="hj-description">Description</label>
        <textarea
          id="hj-description"
          value={draft.description}
          maxLength={4000}
          onChange={(e) => setDraft((c) => ({ ...c, description: e.target.value }))}
          required
        />
        {errors.description && <p className="field__error">{errors.description}</p>}
      </div>

      {!creating && (
        <div className="field" data-invalid={errors.status ? 'true' : 'false'}>
          <label htmlFor="hj-status">Job state</label>
          <select
            id="hj-status"
            value={draft.status}
            onChange={(e) => setDraft((c) => ({ ...c, status: e.target.value }))}
          >
            <option value="closed">Closed</option>
            <option value="open">Open</option>
          </select>
          {errors.status && <p className="field__error">{errors.status}</p>}
        </div>
      )}
      {creating && (
        <p className="hint">New jobs start closed so you can review the form before opening them to applicants.</p>
      )}

      <fieldset className="builder">
        <legend>Application fields ({draft.fields.length}/{HIRING_MAX_FIELDS}, documents {docCount}/{HIRING_MAX_DOCUMENT_FIELDS})</legend>
        {errors.fields && <p className="field__error">{errors.fields}</p>}
        {draft.fields.map((field, index) => {
          const isCore = Boolean(field.systemKey);
          const fieldErr = errors[`fields.${index}.label`] || errors[`fields.${index}.type`] || errors[`fields.${index}.choices`] || errors[`fields.${index}.helpText`];
          return (
            <div className="builder__row" key={field.draftKey}>
              <div className="field">
                <label htmlFor={`${field.draftKey}-label`}>
                  Label {isCore && <span className="hint">(required contact)</span>}
                </label>
                <input
                  id={`${field.draftKey}-label`}
                  value={field.label}
                  maxLength={120}
                  onChange={(e) => updateField(index, { label: e.target.value })}
                />
              </div>

              <div className="field">
                <label htmlFor={`${field.draftKey}-help`}>Help text <span className="hint">(optional)</span></label>
                <input
                  id={`${field.draftKey}-help`}
                  value={field.helpText}
                  maxLength={300}
                  onChange={(e) => updateField(index, { helpText: e.target.value })}
                />
              </div>

              {!isCore && (
                <div className="field">
                  <label htmlFor={`${field.draftKey}-type`}>Type</label>
                  <select
                    id={`${field.draftKey}-type`}
                    value={field.type}
                    onChange={(e) => updateField(index, { type: e.target.value })}
                  >
                    {HIRING_CUSTOM_FIELD_TYPES.map((type) => (
                      <option key={type} value={type}>{FIELD_TYPE_LABELS[type] || type}</option>
                    ))}
                  </select>
                </div>
              )}

              {(field.type === 'single_choice' || field.type === 'multiple_choice') && (
                <div className="field builder__options">
                  <label htmlFor={`${field.draftKey}-choices`}>
                    Choices <span className="hint">(comma separated)</span>
                  </label>
                  <input
                    id={`${field.draftKey}-choices`}
                    value={field.choicesText}
                    onChange={(e) => updateField(index, { choicesText: e.target.value })}
                    placeholder="e.g. Hatchback, Sedan, SUV"
                  />
                </div>
              )}

              <div className="builder__controls">
                {isCore ? (
                  <span className="badge badge--confirmed">Always required</span>
                ) : (
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={Boolean(field.required)}
                      onChange={(e) => updateField(index, { required: e.target.checked })}
                    />
                    Required
                  </label>
                )}
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => moveField(index, -1)}
                  disabled={index === 0}
                  aria-label={`Move ${field.label || 'field'} up`}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => moveField(index, 1)}
                  disabled={index === draft.fields.length - 1}
                  aria-label={`Move ${field.label || 'field'} down`}
                >
                  ↓
                </button>
                {!isCore && (
                  <button
                    type="button"
                    className="icon-btn icon-btn--danger"
                    onClick={() => removeField(index)}
                    aria-label={`Remove ${field.label || 'field'}`}
                  >
                    ✕
                  </button>
                )}
              </div>
              {fieldErr && <p className="field__error">{fieldErr}</p>}
            </div>
          );
        })}

        <button
          type="button"
          className="btn btn--ghost btn--small"
          onClick={addCustomField}
          disabled={draft.fields.length >= HIRING_MAX_FIELDS}
        >
          Add question or document
        </button>
      </fieldset>

      <div className="form__submit">
        <button type="submit" className="btn" disabled={saving}>
          {saving ? 'Saving…' : creating ? 'Create job' : 'Save changes'}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function formatAnswerValue(field, answers) {
  if (!answers) return '—';
  const val = answers[field.id];
  if (val === undefined || val === null || val === '') return '—';
  if (Array.isArray(val)) return val.join(', ');
  if (typeof val === 'boolean') return val ? 'Yes' : 'No';
  return String(val);
}

function ApplicationDetail({ application, services, token, onDecided, onClose }) {
  const dialogRef = useRef(null);
  const [replacementServiceId, setReplacementServiceId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [downloadingId, setDownloadingId] = useState(null);

  const activeServices = services.filter((s) => s.isActive);
  const needsReplacement = application.state === 'pending' && !application.originalServiceAvailable;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => { if (dialog && dialog.open) dialog.close(); };
  }, []);

  async function decide(decision) {
    setBusy(true);
    setError('');
    try {
      const payload = { decision };
      if (decision === 'approve' && needsReplacement) {
        payload.serviceId = replacementServiceId ? Number(replacementServiceId) : null;
      }
      const res = await api(`/admin/hiring/applications/${application.id}/decision`, {
        method: 'POST',
        token,
        body: JSON.stringify(payload)
      });
      onDecided(res.application);
    } catch (err) {
      setError(err.details?.serviceId || err.message);
    } finally {
      setBusy(false);
    }
  }

  async function downloadDoc(doc) {
    setDownloadingId(doc.id);
    setError('');
    try {
      const response = await fetch(`/api/admin/hiring/applications/${application.id}/documents/${doc.id}`, {
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!response.ok) {
        throw new Error('Could not download document.');
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = doc.safeFilename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err.message);
    } finally {
      setDownloadingId(null);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="modal app-detail-modal"
      aria-labelledby="application-detail-title"
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
    >
      <div className="modal__head app-detail__head">
        <div>
          <h3 id="application-detail-title">{application.applicantName || `Application #${application.id}`}</h3>
          <p className="muted">
            {application.jobTitle} · {application.originalServiceLabel} · Revision {application.submittedRevision}
          </p>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close application details" disabled={busy}>✕</button>
      </div>

      {error && <p className="alert app-detail__alert" role="alert">{error}</p>}

      <div className="app-detail__body">
      <div>
        <h4 className="app-detail__title">Application</h4>
      <dl className="app-detail__grid">
        <div>
          <dt>State</dt>
          <dd><span className={`badge ${STATE_BADGE[application.state] || ''}`}>{application.state}</span></dd>
        </div>
        <div><dt>Submitted</dt><dd>{formatDateTime(application.submittedAt)}</dd></div>
        <div><dt>Pending expires</dt><dd>{formatDateTime(application.expiresAt)}</dd></div>
        {application.closedAt && <div><dt>Closed</dt><dd>{formatDateTime(application.closedAt)}</dd></div>}
        {application.reviewerName && <div><dt>Reviewed by</dt><dd>{application.reviewerName}</dd></div>}
        {application.approvedServiceLabel && <div><dt>Approved service</dt><dd>{application.approvedServiceLabel}</dd></div>}
        {application.employeeId && <div><dt>Employee account</dt><dd>#{application.employeeId}</dd></div>}
        {application.emailStatus && (
          <div>
            <dt>Approval email</dt>
            <dd>
              {application.emailStatus.label}
              {application.emailStatus.error ? ` (${application.emailStatus.error})` : ''}
            </dd>
          </div>
        )}
      </dl>
      </div>

      {application.personalDataPurgedAt ? (
        <p className="muted">Personal details, answers, and contact information were purged under the 12-month retention policy ({formatDateTime(application.personalDataPurgedAt)}).</p>
      ) : (
        <>
          <h4 className="app-detail__title">Submitted answers</h4>
          <dl className="app-detail__answers">
            {(application.fieldsSnapshot || []).map((field) => {
              if (field.type === 'document') return null;
              let valueText;
              if (field.systemKey === 'name') valueText = application.applicantName || '—';
              else if (field.systemKey === 'mobile') valueText = application.mobile || '—';
              else if (field.systemKey === 'email') valueText = application.email || '—';
              else valueText = formatAnswerValue(field, application.answers);
              return (
                <div key={field.id}>
                  <dt>{field.label}</dt>
                  <dd>{valueText}</dd>
                </div>
              );
            })}
          </dl>
        </>
      )}

      <div>
        <h4 className="app-detail__title">Uploaded documents</h4>
      {application.documentsPurgedAt ? (
        <p className="muted">Documents were removed under the 90-day retention policy ({formatDateTime(application.documentsPurgedAt)}).</p>
      ) : application.documents?.length ? (
        <ul className="app-detail__docs">
          {application.documents.map((doc) => (
            <li key={doc.id} className="app-detail__doc">
              <div>
                <strong>{doc.fieldLabel}</strong>
                <span className="muted app-detail__doc-meta">{doc.safeFilename} · {doc.mediaType} · {formatBytes(doc.byteCount)}</span>
              </div>
              <div>
                <button
                  type="button"
                  className="btn btn--ghost btn--small"
                  onClick={() => downloadDoc(doc)}
                  disabled={downloadingId === doc.id}
                >
                  {downloadingId === doc.id ? 'Downloading…' : 'Download privately'}
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">No documents uploaded.</p>
      )}
      </div>
      </div>

      {application.state === 'pending' && (
        <div className="app-detail__foot">
          {needsReplacement && (
            <div className="field app-detail__replacement">
              <p className="alert" role="status">
                The original service ({application.originalServiceLabel}) is currently unavailable. Choose an active replacement service to approve.
              </p>
              <label htmlFor="replacement-service">Replacement service</label>
              <select
                id="replacement-service"
                value={replacementServiceId}
                onChange={(e) => setReplacementServiceId(e.target.value)}
                disabled={busy}
              >
                <option value="">Choose an active service…</option>
                {activeServices.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
          )}
          <div className="app-detail__actions">
            <button
              type="button"
              className="btn"
              onClick={() => decide('approve')}
              disabled={busy || (needsReplacement && !replacementServiceId)}
            >
              {busy ? 'Processing…' : 'Approve and create driver account'}
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => decide('reject')}
              disabled={busy}
            >
              Reject application
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}

export default function HiringPanel({ token }) {
  useLocale();
  const [tab, setTab] = useState('applications');
  const [services, setServices] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [jobsCursor, setJobsCursor] = useState(null);
  const [jobsLoading, setJobsLoading] = useState(true);

  const [editingJob, setEditingJob] = useState(undefined);

  const [applications, setApplications] = useState([]);
  const [appsCursor, setAppsCursor] = useState(null);
  const [appsLoading, setAppsLoading] = useState(true);
  const [filterJobId, setFilterJobId] = useState('');
  const [filterState, setFilterState] = useState('');
  const [selectedApp, setSelectedApp] = useState(null);
  const [error, setError] = useState('');

  const loadJobs = useCallback(async (cursor = null, append = false) => {
    setJobsLoading(true);
    try {
      const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
      const data = await api(`/admin/hiring/jobs${qs}`, { token });
      setJobs((cur) => (append ? [...cur, ...(data.jobs || [])] : data.jobs || []));
      setJobsCursor(data.nextCursor ?? null);
    } catch (err) {
      setError(err.message);
    } finally {
      setJobsLoading(false);
    }
  }, [token]);

  const loadApplications = useCallback(async (cursor = null, append = false) => {
    setAppsLoading(true);
    try {
      const params = new URLSearchParams();
      if (filterJobId) params.set('jobId', filterJobId);
      if (filterState) params.set('state', filterState);
      if (cursor) params.set('cursor', String(cursor));
      const qs = params.toString() ? `?${params.toString()}` : '';
      const data = await api(`/admin/hiring/applications${qs}`, { token });
      setApplications((cur) => (append ? [...cur, ...(data.applications || [])] : data.applications || []));
      setAppsCursor(data.nextCursor ?? null);
    } catch (err) {
      setError(err.message);
    } finally {
      setAppsLoading(false);
    }
  }, [token, filterJobId, filterState]);

  useEffect(() => {
    api('/admin/services', { token })
      .then((data) => setServices(data.services || []))
      .catch((err) => setError(err.message));
    loadJobs();
  }, [token, loadJobs]);

  useEffect(() => {
    loadApplications();
  }, [loadApplications]);

  async function openApplication(appId) {
    setError('');
    try {
      const data = await api(`/admin/hiring/applications/${appId}`, { token });
      setSelectedApp(data.application);
    } catch (err) {
      setError(err.message);
    }
  }

  async function reloadSingleJob(jobId) {
    const data = await api('/admin/hiring/jobs?limit=100', { token });
    setJobs(data.jobs || []);
    setJobsCursor(data.nextCursor ?? null);
    return (data.jobs || []).find((j) => j.id === jobId) || null;
  }

  return (
    <section className="dash-section">
      <div className="dash-section__head">
        <h2>Employee hiring</h2>
        <div style={{ display: 'flex', gap: 'var(--s-2)', flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`btn btn--small ${tab === 'applications' ? '' : 'btn--ghost'}`}
            onClick={() => { setTab('applications'); setEditingJob(undefined); }}
          >
            Applications
          </button>
          <button
            type="button"
            className={`btn btn--small ${tab === 'jobs' ? '' : 'btn--ghost'}`}
            onClick={() => { setTab('jobs'); setSelectedApp(null); }}
          >
            Jobs &amp; forms
          </button>
          {tab === 'jobs' && editingJob === undefined && (
            <button
              type="button"
              className="btn btn--small"
              onClick={() => setEditingJob(null)}
            >
              New job
            </button>
          )}
        </div>
      </div>

      {error && <p className="alert" role="alert">{error}</p>}

      {tab === 'jobs' && (
        editingJob !== undefined ? (
          <JobFormEditor
            key={editingJob?.id || 'new'}
            initialJob={editingJob}
            services={services}
            token={token}
            onSaved={(savedJob) => {
              setJobs((cur) => {
                const exists = cur.some((j) => j.id === savedJob.id);
                return exists ? cur.map((j) => (j.id === savedJob.id ? savedJob : j)) : [savedJob, ...cur];
              });
              setEditingJob(undefined);
            }}
            onCancel={() => setEditingJob(undefined)}
            onReloadJob={reloadSingleJob}
          />
        ) : jobsLoading && jobs.length === 0 ? (
          <LoadingState label="Loading hiring jobs…" />
        ) : jobs.length === 0 ? (
          <EmptyState
            title="No hiring jobs yet"
            guidance="Create a job and link it to a service so applicants can apply from the Driver sign in page."
            actionLabel="New job"
            onAction={() => setEditingJob(null)}
          />
        ) : (
          <>
            <ul className="emp-list">
              {jobs.map((job) => (
                <li key={job.id} className="emp-row">
                  <div className="emp-row__top">
                    <strong>{job.title}</strong>
                    <span className={`badge ${job.status === 'open' ? 'badge--confirmed' : 'badge--inactive'}`}>
                      {job.status}
                    </span>
                    <span className="muted">Rev {job.revision}</span>
                  </div>
                  <p className="muted emp-row__meta">
                    {job.serviceName} · {(job.fields || []).length} fields
                    {job.pendingCount ? ` · ${job.pendingCount} pending` : ''}
                  </p>
                  <div className="emp-row__actions">
                    <button
                      type="button"
                      className="btn btn--ghost btn--small"
                      onClick={() => setEditingJob(job)}
                    >
                      Edit job &amp; form
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            {jobsCursor && (
              <div style={{ marginTop: 'var(--s-4)' }}>
                <button
                  type="button"
                  className="btn btn--ghost btn--small"
                  onClick={() => loadJobs(jobsCursor, true)}
                  disabled={jobsLoading}
                >
                  Load more jobs
                </button>
              </div>
            )}
          </>
        )
      )}

      {tab === 'applications' && (
        <>
            <div className="dispatch-tools roster-tools">
              <label>
                Job
                <select value={filterJobId} onChange={(e) => setFilterJobId(e.target.value)}>
                  <option value="">All jobs</option>
                  {jobs.map((j) => (
                    <option key={j.id} value={j.id}>{j.title}</option>
                  ))}
                </select>
              </label>
              <label>
                State
                <select value={filterState} onChange={(e) => setFilterState(e.target.value)}>
                  <option value="">All states</option>
                  {HIRING_APPLICATION_STATES.map((st) => (
                    <option key={st} value={st}>{st}</option>
                  ))}
                </select>
              </label>
            </div>

            {appsLoading && applications.length === 0 ? (
              <LoadingState label="Loading applications…" />
            ) : applications.length === 0 ? (
              <EmptyState
                title="No applications match these filters"
                guidance="Applicants appear here after verifying their mobile number and email and submitting an open job form."
              />
            ) : (
              <>
                <ul className="emp-list">
                  {applications.map((app) => (
                    <li key={app.id} className="emp-row hiring-app-row">
                      <div className="hiring-app-row__main">
                        <strong>{app.applicantName || `Application #${app.id} (purged)`}</strong>
                        <span className="hiring-app-row__sub">
                          {app.jobTitle} · {app.originalServiceLabel} · Submitted {formatDateTime(app.submittedAt)}
                          {app.employeeId ? ` · Employee #${app.employeeId}` : ''}
                          {app.emailStatus ? ` · Email: ${app.emailStatus.label}` : ''}
                        </span>
                      </div>
                      <span className={`badge ${STATE_BADGE[app.state] || ''}`}>{app.state}</span>
                      <button
                        type="button"
                        className="btn btn--ghost btn--small"
                        onClick={() => openApplication(app.id)}
                        aria-label={`View application for ${app.applicantName || `application ${app.id}`}`}
                      >
                        View
                      </button>
                    </li>
                  ))}
                </ul>
                {appsCursor && (
                  <div style={{ marginTop: 'var(--s-4)' }}>
                    <button
                      type="button"
                      className="btn btn--ghost btn--small"
                      onClick={() => loadApplications(appsCursor, true)}
                      disabled={appsLoading}
                    >
                      Load more applications
                    </button>
                  </div>
                )}
              </>
            )}
          </>
      )}

      {tab === 'applications' && selectedApp && (
        <ApplicationDetail
          application={selectedApp}
          services={services}
          token={token}
          onDecided={(updated) => {
            setSelectedApp(updated);
            setApplications((cur) => cur.map((a) => (a.id === updated.id ? updated : a)));
          }}
          onClose={() => setSelectedApp(null)}
        />
      )}
    </section>
  );
}
