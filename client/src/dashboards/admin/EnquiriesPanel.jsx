import {t, useLocale, localeBcp47 } from '../../i18n.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api.js';
import EmptyState from '../../components/EmptyState.jsx';
import LoadingState from '../../components/LoadingState.jsx';

const STATUS_OPTIONS = [
  ['', t('enquiries.allStatuses')],
  ['new', t('enquiries.statusNew')],
  ['contacted', t('enquiries.contactedWord')],
  ['closed', t('enquiries.statusClosed')]
];

function dateTimeOf(value) {
  if (!value) return '—';
  return new Date(value).toLocaleString(localeBcp47());
}

// Enquiries inbox (AUD-014): search and status-filter the contact form
// submissions, read the full message, mark contacted/closed, or reply by
// email through the notification outbox.
export default function EnquiriesPanel({ token }) {
  useLocale();
  const [enquiries, setEnquiries] = useState(null);
  const [counts, setCounts] = useState(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);

  const load = useCallback(async ({ keepSelected = false } = {}) => {
    const params = new URLSearchParams();
    if (status) params.set('status', status);
    if (search.trim()) params.set('search', search.trim());
    params.set('limit', '100');
    try {
      const data = await api(`/admin/enquiries?${params.toString()}`, { token });
      setEnquiries(data.enquiries);
      setCounts(data.counts);
      setError('');
      if (!keepSelected) setSelected(null);
    } catch (failure) {
      setError(failure.message);
    }
  }, [token, status, search]);

  // Debounce live search so each keystroke does not hit the API.
  useEffect(() => {
    const timer = setTimeout(() => { load(); }, 250);
    return () => clearTimeout(timer);
  }, [load]);

  async function openEnquiry(enquiry) {
    setError('');
    try {
      const data = await api(`/admin/enquiries/${enquiry.id}`, { token });
      setSelected(data.enquiry);
    } catch (failure) {
      setError(failure.message);
    }
  }

  function clearFilters() {
    setSearch('');
    setStatus('');
  }

  return (
    <section className="dash-section">
      <div className="dash-section__head">
        <h2>{t('nav.enquiries')}</h2>
        <button type="button" className="btn btn--ghost btn--small" onClick={() => load({ keepSelected: true })}>{t('earnings.refresh')}</button>
      </div>

      {error && <p className="alert" role="alert">{error}</p>}

      <div className="dispatch-tools">
        <label>{t('enquiries.searchLabel')}
          <input type="search" placeholder={t('enquiries.searchPlaceholder')} value={search}
            onChange={(event) => setSearch(event.target.value)} />
        </label>
        <label>{t('card.status')}
          <select value={status} onChange={(event) => setStatus(event.target.value)}>
            {STATUS_OPTIONS.map(([value, label]) => (
              <option key={value || 'all'} value={value}>
                {label}{value && counts ? ` (${counts[value] ?? 0})` : value === '' && counts ? ` (${counts.total ?? 0})` : ''}
              </option>
            ))}
          </select>
        </label>
        {(search || status) && (
          <button type="button" className="chip" onClick={clearFilters}>{t('common.resetFilters')}</button>
        )}
      </div>

      {counts && (
        <p className="muted" role="status">
          {counts.total} enquiries · {counts.new} new · {counts.contacted} contacted · {counts.closed} closed
        </p>
      )}

      {!enquiries && !error && <LoadingState label={t('enquiries.loading')} />}
      {enquiries && enquiries.length === 0 && (search || status) && (
        <EmptyState
          title={t('enquiries.noMatch')}
          guidance={t('enquiries.noMatchText')}
          actionLabel={t('common.clearFilters')}
          onAction={clearFilters}
        />
      )}
      {enquiries && enquiries.length === 0 && !search && !status && (
        <EmptyState
          title={t('enquiries.noneYet')}
          guidance={t('enquiries.noneText')}
        />
      )}

      {enquiries && enquiries.length > 0 && (
        <ul className="dispatch-list">
          {enquiries.map((enquiry) => (
            <li key={enquiry.id} className="dispatch-row">
              <div className="dispatch-summary">
                <div>
                  <strong>{enquiry.name}</strong>
                  <small>{enquiry.reference} · {dateTimeOf(enquiry.createdAt)}</small>
                </div>
                <div>
                  <strong>{enquiry.email}</strong>
                  <small>{enquiry.phone || t('enquiries.noPhone')}</small>
                </div>
                <div>
                  <span className="dispatch-badge" data-stage={enquiry.status}>{enquiry.status}</span>
                </div>
                <div className="dispatch-summary__action">
                  <button type="button" className="btn btn--small" onClick={() => openEnquiry(enquiry)}>
                    {t('common.view')}
                  </button>
                </div>
              </div>
              <p className="muted enquiry-preview">{enquiry.message}</p>
            </li>
          ))}
        </ul>
      )}

      {selected && (
        <EnquiryDialog
          enquiry={selected}
          token={token}
          onClose={() => setSelected(null)}
          onChanged={(updated) => {
            setSelected(updated);
            setEnquiries((current) => (current || []).map((item) => (item.id === updated.id ? updated : item)));
            load({ keepSelected: true });
          }}
        />
      )}
    </section>
  );
}

function EnquiryDialog({ enquiry, token, onClose, onChanged }) {
  useLocale();
  const dialogRef = useRef(null);
  const [status, setStatus] = useState(enquiry.status);
  const [reply, setReply] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, []);

  useEffect(() => { setStatus(enquiry.status); }, [enquiry.status]);

  async function changeStatus(next) {
    setStatus(next);
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const data = await api(`/admin/enquiries/${enquiry.id}`, {
        method: 'PATCH', token, body: JSON.stringify({ status: next })
      });
      onChanged(data.enquiry);
      setMessage(t('enquiries.statusUpdated'));
    } catch (failure) {
      setError(failure.message);
      setStatus(enquiry.status);
    } finally {
      setBusy(false);
    }
  }

  async function sendReply(event) {
    event.preventDefault();
    if (!reply.trim()) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const data = await api(`/admin/enquiries/${enquiry.id}/reply`, {
        method: 'POST', token, body: JSON.stringify({ message: reply.trim() })
      });
      setReply('');
      onChanged(data.enquiry);
      setMessage(`${t('enquiries.replyQueuedPrefix')} ${enquiry.email}.`);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  const phoneHref = enquiry.phone ? `tel:${enquiry.phone.replace(/[^\d+]/g, '')}` : null;

  return (
    <dialog ref={dialogRef} className="modal" aria-labelledby="enquiry-dialog-title"
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
      <div className="modal__head">
        <div>
          <h3 id="enquiry-dialog-title">{enquiry.reference} · {enquiry.name}</h3>
          <p className="muted">
            {dateTimeOf(enquiry.createdAt)}
            {enquiry.contactedAt ? ` · ${t('enquiries.contactedPrefix')} ${dateTimeOf(enquiry.contactedAt)}` : ''}
          </p>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label={t('enquiries.closeEnquiry')} disabled={busy}>✕</button>
      </div>

      {error && <p className="alert" role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}

      <dl className="jobfacts">
        <div><dt>{t('contact.email')}</dt><dd><a href={`mailto:${enquiry.email}`}>{enquiry.email}</a></dd></div>
        <div>
          <dt>{t('contact.phone')}</dt>
          <dd>{phoneHref ? <a href={phoneHref}>{enquiry.phone}</a> : t('enquiries.notProvided')}</dd>
        </div>
        {enquiry.serviceSlug && <div><dt>{t('booking.service')}</dt><dd>{enquiry.serviceSlug}</dd></div>}
      </dl>

      <p className="enquiry-message">{enquiry.message}</p>

      <div className="field">
        <label htmlFor="enquiry-status">{t('card.status')}</label>
        <select id="enquiry-status" value={status} disabled={busy}
          onChange={(event) => changeStatus(event.target.value)}>
          <option value="new">{t('enquiries.statusNew')}</option>
          <option value="contacted">{t('enquiries.contactedWord')}</option>
          <option value="closed">{t('enquiries.statusClosed')}</option>
        </select>
      </div>

      <form onSubmit={sendReply}>
        <div className="field">
          <label htmlFor="enquiry-reply">{t('enquiries.replyByEmail')}</label>
          <textarea id="enquiry-reply" value={reply} disabled={busy} maxLength={2000} required
            onChange={(event) => setReply(event.target.value)}
            placeholder={t('enquiries.replyPlaceholder')} />
        </div>
        <button type="submit" className="btn btn--small" disabled={busy || !reply.trim()}>
          {busy ? t('booking.sending') : t('enquiries.sendReply')}
        </button>
      </form>
    </dialog>
  );
}
