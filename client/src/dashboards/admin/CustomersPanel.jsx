import {t, useLocale, localeBcp47 } from '../../i18n.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, formatRate } from '../../api.js';
import EmptyState from '../../components/EmptyState.jsx';
import LoadingState from '../../components/LoadingState.jsx';
import { STATUS_LABELS } from './sections.js';

function dateOf(value) {
  if (!value) return '—';
  return new Date(value).toLocaleDateString(localeBcp47(), { day: 'numeric', month: 'short', year: 'numeric' });
}

// Customer management (AUD-015): search customers, inspect their booking
// history, and suspend or reactivate access.
export default function CustomersPanel({ token }) {
  useLocale();
  const [customers, setCustomers] = useState(null);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);

  const load = useCallback(async () => {
    const query = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
    try {
      const data = await api(`/admin/customers${query}`, { token });
      setCustomers(data.customers);
      setError('');
    } catch (failure) {
      setError(failure.message);
    }
  }, [token, search]);

  useEffect(() => {
    const timer = setTimeout(() => { load(); }, 250);
    return () => clearTimeout(timer);
  }, [load]);

  async function openCustomer(customer) {
    setError('');
    try {
      const data = await api(`/admin/customers/${customer.id}`, { token });
      setSelected(data.customer);
    } catch (failure) {
      setError(failure.message);
    }
  }

  return (
    <section className="dash-section">
      <div className="dash-section__head"><h2>{t('nav.customers')}</h2></div>

      {error && <p className="alert" role="alert">{error}</p>}

      <div className="dispatch-tools">
        <label>{t('customers.searchLabel')}
          <input type="search" placeholder={t('customers.searchPlaceholder')} value={search}
            onChange={(event) => setSearch(event.target.value)} />
        </label>
        {search && (
          <button type="button" className="chip" onClick={() => setSearch('')}>{t('customers.clearSearch')}</button>
        )}
      </div>

      {!customers && !error && <LoadingState label={t('customers.loading')} />}
      {customers && customers.length === 0 && (
        <EmptyState
          title={search ? t('customers.noMatch') : t('customers.noneYet')}
          guidance={search ? t('customers.noMatchText') : t('customers.noneText')}
          actionLabel={search ? t('customers.clearSearch') : undefined}
          onAction={search ? () => setSearch('') : undefined}
        />
      )}

      {customers && customers.length > 0 && (
        <table className="admin-table">
          <thead>
            <tr><th scope="col">{t('job.customer')}</th><th scope="col">{t('customers.contactWord')}</th><th scope="col">{t('workspace.bookings')}</th><th scope="col">{t('card.status')}</th><th scope="col"><span className="sr-only">{t('common.actions')}</span></th></tr>
          </thead>
          <tbody>
            {customers.map((customer) => (
              <tr key={customer.id}>
                <td>
                  <strong>{customer.displayName}</strong>
                  <small>{customer.username} · #{customer.id}</small>
                </td>
                <td>{customer.email || customer.phone || '—'}</td>
                <td>{customer.bookingCount ?? '—'}</td>
                <td>{customer.isActive ? t('customers.active') : t('customers.suspended')}</td>
                <td>
                  <button type="button" className="btn btn--ghost btn--small" onClick={() => openCustomer(customer)}>
                    {t('common.view')}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {selected && (
        <CustomerDialog
          customer={selected}
          token={token}
          onClose={() => setSelected(null)}
          onChanged={(updated) => { setSelected(updated); load(); }}
        />
      )}
    </section>
  );
}

function CustomerDialog({ customer, token, onClose, onChanged }) {
  useLocale();
  const dialogRef = useRef(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, []);

  async function toggleActive() {
    const next = !customer.isActive;
    const label = next ? t('customers.reactivate') : t('customers.suspend');
    if (!window.confirm(`${label} ${customer.displayName}? ${next ? t('customers.reactivateText') : t('customers.suspendText')}`)) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await api(`/admin/customers/${customer.id}`, {
        method: 'PATCH', token, body: JSON.stringify({ isActive: next })
      });
      const data = await api(`/admin/customers/${customer.id}`, { token });
      onChanged(data.customer);
      setMessage(next ? t('customers.reactivated') : t('customers.suspendedMsg'));
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  const counts = Object.entries(customer.bookingCounts || {})
    .filter(([, count]) => count > 0);

  return (
    <dialog ref={dialogRef} className="modal" aria-labelledby="customer-dialog-title"
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
      <div className="modal__head">
        <div>
          <h3 id="customer-dialog-title">{customer.displayName}</h3>
          <p className="muted">{customer.username} · #{customer.id} · Customer since {dateOf(customer.createdAt)}</p>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label={t('customers.closeCustomer')} disabled={busy}>✕</button>
      </div>

      {error && <p className="alert" role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}

      <dl className="jobfacts">
        <div><dt>{t('contact.phone')}</dt><dd>{customer.phone || '—'}</dd></div>
        <div><dt>{t('contact.email')}</dt><dd>{customer.email || '—'}</dd></div>
        <div><dt>{t('review.area')}</dt><dd>{customer.area?.name || t('job.notSpecified')}</dd></div>
        <div><dt>{t('card.status')}</dt><dd>{customer.isActive ? t('customers.active') : t('customers.suspended')}</dd></div>
        <div><dt>{t('contacts.savedContactsTitle')}</dt><dd>{customer.savedContactsCount ?? 0}</dd></div>
      </dl>

      <button type="button" className={`btn btn--small${customer.isActive ? ' btn--danger' : ''}`}
        disabled={busy} onClick={toggleActive}>
        {busy ? t('profile.saving') : customer.isActive ? t('customers.suspendCustomer') : t('customers.reactivateCustomer')}
      </button>

      {counts.length > 0 && (
        <div>
          <p className="modal__group-label">{t('customers.bookingsByStatus')}</p>
          <p className="muted">
            {counts.map(([status, count]) => `${STATUS_LABELS[status] || status}: ${count}`).join(' · ')}
          </p>
        </div>
      )}

      <p className="modal__group-label">{t('customers.recentBookings')}</p>
      {customer.recentBookings?.length ? (
        <ul className="admin-recent">
          {customer.recentBookings.map((booking) => (
            <li key={booking.id}>
              <span>
                <strong>{booking.serviceName}</strong>
                <small>{booking.reference} · {dateOf(booking.createdAt)} · {formatRate(booking.priceAmount)}</small>
              </span>
              <span className="admin-status" data-status={booking.status}>
                {STATUS_LABELS[booking.status] || booking.status}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">{t('customers.noBookingsYet')}</p>
      )}
    </dialog>
  );
}
