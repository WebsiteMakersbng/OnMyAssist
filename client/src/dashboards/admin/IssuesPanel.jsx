import {t, useLocale, localeBcp47 } from '../../i18n.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api.js';
import EmptyState from '../../components/EmptyState.jsx';
import LoadingState from '../../components/LoadingState.jsx';

export const ISSUE_CATEGORY_LABELS = {
  complaint: t('card.complaint'),
  no_show: t('job.noShow'),
  late: t('job.lateWord'),
  unsafe: t('job.unsafe'),
  payment: t('services.payment'),
  other: t('job.otherWord')
};

// Issues queue (AUD-042): disputes flagged by customers, drivers, or
// admin, resolved with a note that stays on the record.
export default function IssuesPanel({ token, onOpenCountChange }) {
  useLocale();
  const [issues, setIssues] = useState(null);
  const [status, setStatus] = useState('open');
  const [error, setError] = useState('');
  const [resolving, setResolving] = useState(null);

  const load = useCallback(async () => {
    const query = status ? `?status=${status}` : '';
    try {
      const data = await api(`/admin/issues${query}`, { token });
      setIssues(data.issues);
      setError('');
      if (status === 'open') onOpenCountChange?.(data.issues.length);
    } catch (failure) {
      setError(failure.message);
    }
  }, [token, status, onOpenCountChange]);

  useEffect(() => { load(); }, [load]);

  return (
    <section className="dash-section">
      <div className="dash-section__head">
        <h2>{t('nav.issues')} {status === 'open' && issues ? `(${issues.length} ${t('issues.openWord')})` : ''}</h2>
        <button type="button" className="btn btn--ghost btn--small" onClick={load}>{t('earnings.refresh')}</button>
      </div>

      {error && <p className="alert" role="alert">{error}</p>}

      <div className="dispatch-tools">
        <div className="filter-chips" aria-label={t('issues.statusFilterLabel')} role="group">
          {Object.entries({ open: t('openJobs.openWord'), resolved: t('issues.resolvedWord'), '': t('common.all') }).map(([value, label]) => (
            <button key={label} type="button" className="chip" aria-pressed={status === value}
              onClick={() => setStatus(value)}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {!issues && !error && <LoadingState label={t('issues.loading')} />}
      {issues && issues.length === 0 && (
        <EmptyState
          title={status === 'open' ? t('issues.noOpen') : t('issues.noMatch')}
          guidance={status === 'open'
            ? t('issues.noneText')
            : t('issues.noMatchText')}
          actionLabel={status ? t('issues.showAll') : undefined}
          onAction={status ? () => setStatus('') : undefined}
        />
      )}

      {issues && issues.length > 0 && (
        <ul className="dispatch-list">
          {issues.map((issue) => (
            <li key={issue.id} className="dispatch-row">
              <div className="dispatch-summary">
                <div>
                  <strong>{ISSUE_CATEGORY_LABELS[issue.category] || issue.category}</strong>
                  <small>{issue.reference} · {issue.createdAt ? new Date(issue.createdAt).toLocaleString(localeBcp47()) : ''}</small>
                </div>
                <div>
                  <strong>{issue.reporterName || `${issue.reporterRole} #${issue.reporterId}`}</strong>
                  <small>Reported by {issue.reporterRole}</small>
                </div>
                <div>
                  <span className="dispatch-badge" data-stage={issue.status === 'open' ? 'assigned' : 'completed'}>
                    {issue.status}
                  </span>
                </div>
                {issue.status === 'open' && (
                  <div className="dispatch-summary__action">
                    <button type="button" className="btn btn--small" onClick={() => setResolving(issue)}>
                      {t('issues.resolve')}
                    </button>
                  </div>
                )}
              </div>
              <p className="enquiry-message">{issue.detail}</p>
              {issue.status === 'resolved' && (
                <p className="muted">
                  {t('issues.resolvedWord2')}{issue.resolvedByName ? ` ${t('issues.byWord')} ${issue.resolvedByName}` : ''}
                  {issue.resolvedAt ? ` · ${new Date(issue.resolvedAt).toLocaleString(localeBcp47())}` : ''}
                  {issue.resolutionNote ? ` — ${issue.resolutionNote}` : ''}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}

      {resolving && (
        <ResolveIssueDialog
          issue={resolving}
          token={token}
          onClose={() => setResolving(null)}
          onResolved={() => { setResolving(null); load(); }}
        />
      )}
    </section>
  );
}

function ResolveIssueDialog({ issue, token, onClose, onResolved }) {
  useLocale();
  const dialogRef = useRef(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, []);

  async function resolve(event) {
    event.preventDefault();
    if (!note.trim()) return;
    setBusy(true);
    setError('');
    try {
      await api(`/admin/issues/${issue.id}`, {
        method: 'PATCH', token, body: JSON.stringify({ status: 'resolved', resolutionNote: note.trim() })
      });
      onResolved();
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialogRef} className="modal" aria-labelledby="resolve-issue-title"
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
      <div className="modal__head">
        <div>
          <h3 id="resolve-issue-title">Resolve issue · {issue.reference}</h3>
          <p className="muted">{ISSUE_CATEGORY_LABELS[issue.category] || issue.category} reported by {issue.reporterName || issue.reporterRole}</p>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label={t('issues.closeResolve')} disabled={busy}>✕</button>
      </div>
      <p className="enquiry-message">{issue.detail}</p>
      {error && <p className="alert" role="alert">{error}</p>}
      <form onSubmit={resolve}>
        <div className="field">
          <label htmlFor="issue-resolution-note">{t('issues.resolutionNote')}</label>
          <textarea id="issue-resolution-note" value={note} disabled={busy} maxLength={2000} required
            autoFocus onChange={(event) => setNote(event.target.value)}
            placeholder={t('issues.howResolved')} />
        </div>
        <div className="request__actions">
          <button type="submit" className="btn btn--small" disabled={busy || !note.trim()}>
            {busy ? t('issues.resolving') : t('issues.resolveIssue')}
          </button>
          <button type="button" className="btn btn--ghost btn--small" disabled={busy} onClick={onClose}>{t('job.goBack')}</button>
        </div>
      </form>
    </dialog>
  );
}
