import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import EmptyState from '../components/EmptyState.jsx';
import { Alert, ArrowRight, Check, Clock, Shield } from '../components/Icons.jsx';
import LoadingState from '../components/LoadingState.jsx';
import { useLocale } from '../i18n.js';
import {
  HIRING_MAX_COMBINED_BYTES,
  HIRING_MAX_FILE_BYTES,
  HIRING_WAITING_MESSAGE,
  reconcileHiringDraft,
  validateHiringSubmissionValues
} from '../../../shared/hiring.mjs';
import './public-pages.css';
import './apply.css';

function newAttemptKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replaceAll('-', '');
  }
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 14)}`;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function ContactVerification({
  channel,
  jobId,
  attemptKey,
  destination,
  verifiedDest,
  onVerified,
  disabled
}) {
  const [sending, setSending] = useState(false);
  const [checking, setChecking] = useState(false);
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const isVerified = Boolean(verifiedDest && destination.trim() && verifiedDest === destination.trim());
  const notice = isVerified ? `${channel === 'mobile' ? 'Mobile number' : 'Email'} verified.` : statusMsg;

  async function sendCode() {
    setSending(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const res = await api('/hiring/verification/send', {
        method: 'POST',
        body: JSON.stringify({ jobId, attemptKey, channel, destination })
      });
      setSent(true);
      setCode('');
      setStatusMsg(res?.message || 'Verification code sent.');
    } catch (err) {
      setErrorMsg(err.details?.destination || err.message);
    } finally {
      setSending(false);
    }
  }

  async function verifyCode() {
    setChecking(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      await api('/hiring/verification/check', {
        method: 'POST',
        body: JSON.stringify({ jobId, attemptKey, channel, destination, code })
      });
      onVerified(channel, destination.trim());
    } catch (err) {
      setErrorMsg(err.details?.code || err.details?.destination || err.message);
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="apply-verify-box">
      <div className="apply-verify-row">
        {isVerified ? (
          <span className="badge badge--confirmed" role="status">
            <Check size={13} /> Verified
          </span>
        ) : (
          <button
            type="button"
            className="btn btn--ghost btn--small"
            onClick={sendCode}
            disabled={disabled || sending || !destination.trim()}
          >
            {sending ? 'Sending code…' : sent ? 'Resend code' : `Verify ${channel}`}
          </button>
        )}
      </div>

      {!isVerified && sent && (
        <div className="apply-verify-row">
          <label className="visually-hidden" htmlFor={`verify-code-${channel}`}>
            {channel === 'mobile' ? 'Mobile verification code' : 'Email verification code'}
          </label>
          <input
            id={`verify-code-${channel}`}
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="6-digit code"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            disabled={disabled || checking}
          />
          <button
            type="button"
            className="btn btn--small"
            onClick={verifyCode}
            disabled={disabled || checking || !code.trim()}
          >
            {checking ? 'Checking…' : 'Confirm code'}
          </button>
        </div>
      )}

      {notice && <p className="hint" role="status">{notice}</p>}
      {errorMsg && <p className="field__error" role="alert">{errorMsg}</p>}
    </div>
  );
}

export default function ApplyPage() {
  useLocale();
  const [jobs, setJobs] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [jobsLoading, setJobsLoading] = useState(true);
  const [jobsError, setJobsError] = useState('');

  const [selectedJob, setSelectedJob] = useState(null);
  const [jobLoading, setJobLoading] = useState(false);
  const [attemptKey, setAttemptKey] = useState(newAttemptKey);

  const [contact, setContact] = useState({ name: '', mobile: '', email: '' });
  const [verifiedContacts, setVerifiedContacts] = useState({ mobile: '', email: '' });
  const [answers, setAnswers] = useState({});
  const [files, setFiles] = useState({});

  const [errors, setErrors] = useState({});
  const [submitError, setSubmitError] = useState('');
  const [attentionNote, setAttentionNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submittedMessage, setSubmittedMessage] = useState('');

  const loadJobs = useCallback(async (cursor = null, append = false) => {
    setJobsLoading(true);
    setJobsError('');
    try {
      const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
      const data = await api(`/hiring/jobs${qs}`);
      setJobs((cur) => (append ? [...cur, ...(data.jobs || [])] : data.jobs || []));
      setNextCursor(data.nextCursor ?? null);
    } catch (err) {
      setJobsError(err.message);
    } finally {
      setJobsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadJobs();
  }, [loadJobs]);

  async function chooseJob(jobId) {
    setJobLoading(true);
    setSubmitError('');
    setAttentionNote('');
    setErrors({});
    try {
      const data = await api(`/hiring/jobs/${jobId}`);
      setSelectedJob(data.job);
      setAttemptKey(newAttemptKey());
      setContact({ name: '', mobile: '', email: '' });
      setVerifiedContacts({ mobile: '', email: '' });
      setAnswers({});
      setFiles({});
      setSubmittedMessage('');
    } catch (err) {
      setJobsError(err.message);
    } finally {
      setJobLoading(false);
    }
  }

  function resetToJobs() {
    setSelectedJob(null);
    setSubmitError('');
    setAttentionNote('');
    setErrors({});
    loadJobs();
  }

  function clearError(key) {
    setErrors((cur) => {
      if (!cur[key]) return cur;
      const next = { ...cur };
      delete next[key];
      return next;
    });
  }

  function updateContact(field, value) {
    setContact((cur) => ({ ...cur, [field]: value }));
    clearError(field);
    if (field === 'mobile' && verifiedContacts.mobile && verifiedContacts.mobile !== value.trim()) {
      setVerifiedContacts((cur) => ({ ...cur, mobile: '' }));
    }
    if (field === 'email' && verifiedContacts.email && verifiedContacts.email !== value.trim()) {
      setVerifiedContacts((cur) => ({ ...cur, email: '' }));
    }
  }

  function updateAnswer(fieldId, value) {
    setAnswers((cur) => ({ ...cur, [fieldId]: value }));
    clearError(fieldId);
  }

  function handleFileChange(fieldId, file) {
    clearError(fieldId);
    if (!file) {
      setFiles((cur) => {
        const next = { ...cur };
        delete next[fieldId];
        return next;
      });
      return;
    }
    if (file.size > HIRING_MAX_FILE_BYTES) {
      setErrors((cur) => ({ ...cur, [fieldId]: 'File must be 5 MiB or smaller.' }));
      return;
    }
    const nextFiles = { ...files, [fieldId]: file };
    const total = Object.values(nextFiles).reduce((sum, item) => sum + (item?.size || 0), 0);
    if (total > HIRING_MAX_COMBINED_BYTES) {
      setErrors((cur) => ({ ...cur, [fieldId]: 'Uploaded documents exceed the 10 MiB combined limit.' }));
      return;
    }
    setFiles(nextFiles);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (!selectedJob) return;
    setSubmitError('');
    setAttentionNote('');

    const check = validateHiringSubmissionValues(selectedJob.fields, contact, answers, files);
    const nextErrors = { ...check.details };

    if (!verifiedContacts.mobile || verifiedContacts.mobile !== contact.mobile.trim()) {
      nextErrors.mobile = nextErrors.mobile || 'Verify your mobile number before submitting.';
    }
    if (!verifiedContacts.email || verifiedContacts.email !== contact.email.trim()) {
      nextErrors.email = nextErrors.email || 'Verify your email address before submitting.';
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      setSubmitError('Review the highlighted fields before submitting.');
      return;
    }

    setSubmitting(true);
    setErrors({});
    try {
      const formData = new FormData();
      formData.append('jobId', String(selectedJob.id));
      formData.append('revision', String(selectedJob.revision));
      formData.append('attemptKey', attemptKey);
      formData.append('name', contact.name);
      formData.append('mobile', contact.mobile);
      formData.append('email', contact.email);
      formData.append('answers', JSON.stringify(check.answers));
      for (const [fieldId, file] of Object.entries(files)) {
        if (file) formData.append(`file_${fieldId}`, file, file.name);
      }

      const result = await api('/hiring/applications', {
        method: 'POST',
        body: formData
      });
      setSubmittedMessage(result?.message || HIRING_WAITING_MESSAGE);
    } catch (err) {
      if (err.code === 'hiring_form_changed' && err.job) {
        const reconciled = reconcileHiringDraft(answers, files, err.job.fields || []);
        setSelectedJob(err.job);
        setAnswers(reconciled.answers);
        setFiles(reconciled.files);
        const mergedDetails = { ...(err.details || {}) };
        for (const id of reconciled.attention) {
          if (!mergedDetails[id]) mergedDetails[id] = 'Please review this updated field.';
        }
        setErrors(mergedDetails);
        const needLabels = (err.job.fields || [])
          .filter((f) => mergedDetails[f.id])
          .map((f) => f.label);
        setAttentionNote(
          needLabels.length
            ? `This form was updated. We kept your matching answers and files. Please check: ${needLabels.join(', ')}.`
            : 'This form was updated. Please review your answers and submit again.'
        );
        setSubmitError(err.message);
      } else {
        setErrors(err.details || {});
        setSubmitError(err.message);
      }
    } finally {
      setSubmitting(false);
    }
  }

  function renderField(field) {
    const id = `apply-field-${field.id}`;
    const err = errors[field.id];
    const invalid = err ? 'true' : 'false';
    const describedBy = [field.helpText ? `${id}-hint` : '', err ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined;

    if (field.systemKey === 'name') {
      return (
        <div className="field" key={field.id} data-invalid={invalid}>
          <label htmlFor={id}>{field.label}</label>
          <input
            id={id}
            type="text"
            autoComplete="name"
            maxLength={120}
            value={contact.name}
            onChange={(e) => updateContact('name', e.target.value)}
            aria-invalid={Boolean(err)}
            aria-describedby={describedBy}
            required
          />
          {field.helpText && <p className="hint" id={`${id}-hint`}>{field.helpText}</p>}
          {err && <p className="field__error" id={`${id}-error`}>{err}</p>}
        </div>
      );
    }

    if (field.systemKey === 'mobile') {
      return (
        <div className="field" key={field.id} data-invalid={invalid}>
          <label htmlFor={id}>{field.label}</label>
          <input
            id={id}
            type="tel"
            autoComplete="tel"
            maxLength={20}
            value={contact.mobile}
            onChange={(e) => updateContact('mobile', e.target.value)}
            aria-invalid={Boolean(err)}
            aria-describedby={describedBy}
            required
          />
          {field.helpText && <p className="hint" id={`${id}-hint`}>{field.helpText}</p>}
          <ContactVerification
            channel="mobile"
            jobId={selectedJob.id}
            attemptKey={attemptKey}
            destination={contact.mobile}
            verifiedDest={verifiedContacts.mobile}
            onVerified={(channel, dest) => {
              setVerifiedContacts((cur) => ({ ...cur, [channel]: dest }));
              clearError('mobile');
            }}
            disabled={submitting}
          />
          {err && <p className="field__error" id={`${id}-error`}>{err}</p>}
        </div>
      );
    }

    if (field.systemKey === 'email') {
      return (
        <div className="field" key={field.id} data-invalid={invalid}>
          <label htmlFor={id}>{field.label}</label>
          <input
            id={id}
            type="email"
            autoComplete="email"
            maxLength={190}
            value={contact.email}
            onChange={(e) => updateContact('email', e.target.value)}
            aria-invalid={Boolean(err)}
            aria-describedby={describedBy}
            required
          />
          {field.helpText && <p className="hint" id={`${id}-hint`}>{field.helpText}</p>}
          <ContactVerification
            channel="email"
            jobId={selectedJob.id}
            attemptKey={attemptKey}
            destination={contact.email}
            verifiedDest={verifiedContacts.email}
            onVerified={(channel, dest) => {
              setVerifiedContacts((cur) => ({ ...cur, [channel]: dest }));
              clearError('email');
            }}
            disabled={submitting}
          />
          {err && <p className="field__error" id={`${id}-error`}>{err}</p>}
        </div>
      );
    }

    if (field.type === 'long_text') {
      return (
        <div className="field" key={field.id} data-invalid={invalid}>
          <label htmlFor={id}>
            {field.label} {!field.required && <span className="hint">(optional)</span>}
          </label>
          <textarea
            id={id}
            maxLength={2000}
            value={answers[field.id] || ''}
            onChange={(e) => updateAnswer(field.id, e.target.value)}
            aria-invalid={Boolean(err)}
            aria-describedby={describedBy}
            required={field.required}
          />
          {field.helpText && <p className="hint" id={`${id}-hint`}>{field.helpText}</p>}
          {err && <p className="field__error" id={`${id}-error`}>{err}</p>}
        </div>
      );
    }

    if (field.type === 'single_choice') {
      return (
        <div className="field" key={field.id} data-invalid={invalid}>
          <label htmlFor={id}>
            {field.label} {!field.required && <span className="hint">(optional)</span>}
          </label>
          <select
            id={id}
            value={answers[field.id] || ''}
            onChange={(e) => updateAnswer(field.id, e.target.value)}
            aria-invalid={Boolean(err)}
            aria-describedby={describedBy}
            required={field.required}
          >
            <option value="">Choose an option…</option>
            {(field.choices || []).map((choice) => (
              <option key={choice} value={choice}>{choice}</option>
            ))}
          </select>
          {field.helpText && <p className="hint" id={`${id}-hint`}>{field.helpText}</p>}
          {err && <p className="field__error" id={`${id}-error`}>{err}</p>}
        </div>
      );
    }

    if (field.type === 'multiple_choice') {
      const selected = Array.isArray(answers[field.id]) ? answers[field.id] : [];
      return (
        <div className="field" key={field.id} data-invalid={invalid}>
          <fieldset className="apply-fieldset" aria-describedby={describedBy}>
            <legend>
              {field.label} {!field.required && <span className="hint">(optional)</span>}
            </legend>
            {(field.choices || []).map((choice) => {
              const checked = selected.includes(choice);
              return (
                <label className="apply-check-option" key={choice}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => {
                      const next = e.target.checked
                        ? [...selected, choice]
                        : selected.filter((item) => item !== choice);
                      updateAnswer(field.id, next);
                    }}
                  />
                  <span>{choice}</span>
                </label>
              );
            })}
          </fieldset>
          {field.helpText && <p className="hint" id={`${id}-hint`}>{field.helpText}</p>}
          {err && <p className="field__error" id={`${id}-error`}>{err}</p>}
        </div>
      );
    }

    if (field.type === 'checkbox') {
      return (
        <div className="field" key={field.id} data-invalid={invalid}>
          <label className="apply-check-option" htmlFor={id}>
            <input
              id={id}
              type="checkbox"
              checked={Boolean(answers[field.id])}
              onChange={(e) => updateAnswer(field.id, e.target.checked)}
              aria-invalid={Boolean(err)}
              aria-describedby={describedBy}
            />
            <span>
              {field.label} {!field.required && <span className="hint">(optional)</span>}
            </span>
          </label>
          {field.helpText && <p className="hint" id={`${id}-hint`}>{field.helpText}</p>}
          {err && <p className="field__error" id={`${id}-error`}>{err}</p>}
        </div>
      );
    }

    if (field.type === 'document') {
      const file = files[field.id];
      return (
        <div className="field" key={field.id} data-invalid={invalid}>
          <label htmlFor={id}>
            {field.label} {!field.required && <span className="hint">(optional)</span>}
          </label>
          <input
            id={id}
            type="file"
            accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
            onChange={(e) => handleFileChange(field.id, e.target.files?.[0] || null)}
            aria-invalid={Boolean(err)}
            aria-describedby={describedBy}
          />
          {file && (
            <div className="apply-file-pill">
              <span>{file.name} ({formatBytes(file.size)})</span>
              <button
                type="button"
                className="btn btn--ghost btn--small"
                onClick={() => handleFileChange(field.id, null)}
              >
                Remove
              </button>
            </div>
          )}
          {field.helpText && <p className="hint" id={`${id}-hint`}>{field.helpText}</p>}
          {err && <p className="field__error" id={`${id}-error`}>{err}</p>}
        </div>
      );
    }

    const inputType = field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text';
    return (
      <div className="field" key={field.id} data-invalid={invalid}>
        <label htmlFor={id}>
          {field.label} {!field.required && <span className="hint">(optional)</span>}
        </label>
        <input
          id={id}
          type={inputType}
          step={field.type === 'number' ? 'any' : undefined}
          maxLength={field.type === 'short_text' ? 255 : undefined}
          value={answers[field.id] ?? ''}
          onChange={(e) => updateAnswer(field.id, e.target.value)}
          aria-invalid={Boolean(err)}
          aria-describedby={describedBy}
          required={field.required}
        />
        {field.helpText && <p className="hint" id={`${id}-hint`}>{field.helpText}</p>}
        {err && <p className="field__error" id={`${id}-error`}>{err}</p>}
      </div>
    );
  }

  return (
    <div className="public-page">
      <section className="contact-page-hero" aria-labelledby="apply-hero-title">
        <img className="contact-page-hero__image" src="/images/hero-driver.jpg" alt="" width="1600" height="1067" fetchPriority="high" />
        <div className="shell contact-page-hero__copy">
          <h1 id="apply-hero-title">Apply to work with OnMyAssist</h1>
          <p>
            Choose an open role, verify your mobile number and email address, and submit your application for review by our Hyderabad operations team.
          </p>
          <p className="contact-page-hero__hours"><Clock size={16} /> Applications stay private and are reviewed by our office team</p>
        </div>
      </section>

      <div className="shell apply-band">
        {submittedMessage ? (
          <section className="contact-panel" aria-live="polite">
            <div className="success" role="status">
              <h2>{submittedMessage}</h2>
              <p>
                We saved your application and uploaded documents for review. When our team approves your application, we will email you instructions to set your first password using Forgot password? on the Driver sign in tab.
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--s-3)', marginTop: 'var(--s-4)' }}>
                <Link to="/login?role=employee" className="btn">
                  Driver sign in <ArrowRight size={16} />
                </Link>
                <Link to="/" className="btn btn--ghost">
                  Back to home
                </Link>
              </div>
            </div>
          </section>
        ) : !selectedJob ? (
          <section className="contact-panel" aria-labelledby="open-jobs-heading">
            <div className="catalog-heading">
              <h2 id="open-jobs-heading">Open roles</h2>
              <p>Select a role first to see its required details and document uploads.</p>
            </div>

            {jobsLoading && jobs.length === 0 && <LoadingState label="Loading open roles…" />}
            {jobsError && (
              <div className="alert" role="alert">
                <Alert />
                <div>
                  <strong>Could not load open roles</strong>
                  <div>{jobsError}</div>
                </div>
              </div>
            )}

            {!jobsLoading && !jobsError && jobs.length === 0 && (
              <EmptyState
                title="No open roles right now"
                guidance="There are no open positions accepting applications at the moment. Please check back soon or contact our office."
                actionLabel="Refresh roles"
                onAction={() => loadJobs()}
              />
            )}

            {jobs.length > 0 && (
              <div className="apply-jobs-grid">
                {jobs.map((job) => (
                  <article className="apply-job-card" key={job.id}>
                    <div className="apply-job-card__head">
                      <h3>{job.title}</h3>
                      {job.serviceName && <span className="badge badge--confirmed">{job.serviceName}</span>}
                    </div>
                    <p className="apply-job-card__desc">{job.description}</p>
                    <div className="apply-job-card__actions">
                      <button
                        type="button"
                        className="btn"
                        onClick={() => chooseJob(job.id)}
                        disabled={jobLoading}
                      >
                        Apply for this role <ArrowRight size={16} />
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}

            {nextCursor && (
              <div className="apply-pagination">
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => loadJobs(nextCursor, true)}
                  disabled={jobsLoading}
                >
                  {jobsLoading ? 'Loading…' : 'Load more roles'}
                </button>
              </div>
            )}
          </section>
        ) : (
          <div className="apply-layout">
            <section className="contact-panel" aria-labelledby="apply-form-title">
              <div className="apply-form-head">
                <div>
                  <h2 id="apply-form-title">{selectedJob.title}</h2>
                  {selectedJob.serviceName && (
                    <span className="badge badge--confirmed">{selectedJob.serviceName}</span>
                  )}
                  <p className="muted" style={{ marginTop: 'var(--s-2)' }}>{selectedJob.description}</p>
                </div>
                <button
                  type="button"
                  className="btn btn--ghost btn--small"
                  onClick={resetToJobs}
                  disabled={submitting}
                >
                  Change role
                </button>
              </div>

              {attentionNote && (
                <div className="alert" role="alert">
                  <Alert />
                  <div>{attentionNote}</div>
                </div>
              )}

              {submitError && (
                <div className="alert" role="alert">
                  <Alert />
                  <div>{submitError}</div>
                </div>
              )}

              <form onSubmit={handleSubmit} noValidate>
                {(selectedJob.fields || []).map((field) => renderField(field))}

                <div className="form__submit">
                  <button type="submit" className="btn" disabled={submitting}>
                    {submitting ? 'Submitting application…' : 'Submit application'}
                    <ArrowRight size={16} />
                  </button>
                  <p className="form__note">
                    Both mobile and email verification codes must be confirmed before submitting. Documents stay private to our review team.
                  </p>
                </div>
              </form>
            </section>

            <aside className="apply-aside" aria-label="Application steps">
              <div className="contact-panel">
                <span className="contact-panel--booking__icon"><Shield size={20} /></span>
                <h3>How hiring works</h3>
                <ol className="apply-steps">
                  <li>Verify both your 10-digit Indian mobile number and email address.</li>
                  <li>Answer the role questions and upload PDF, JPEG, or PNG files (up to 5 MiB each, 10 MiB total).</li>
                  <li>Once approved, you receive an email to set your first password using Forgot password? on the Driver tab.</li>
                </ol>
              </div>
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}
