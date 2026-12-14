import { t, useLocale } from '../../i18n.js';
import { useCallback, useEffect, useState } from 'react';
import { api, formatRate } from '../../api.js';
import EmptyState from '../../components/EmptyState.jsx';
import LoadingState from '../../components/LoadingState.jsx';
import PaymentStatus from '../PaymentStatus.jsx';
import { DispatchPayment } from './RequestsPanel.jsx';
import { Alert, Car, Cash, Check, Clock, Close, Refresh, User } from '../../components/Icons.jsx';
import { STATUS_LABELS } from './sections.js';

const PAYMENT_STATUS_OPTIONS = [
  ['', t('finance.allPaymentStates')],
  ['offline_due', t('finance.dueAfterTrip')],
  ['online_pending', t('finance.onlinePending')],
  ['paid', t('payment.paid')],
  ['refund_due', t('profile.notifRefundDue')],
  ['refund_pending', t('payStatus.refundPending')],
  ['refunded', t('payStatus.refunded')],
  ['closed_unpaid', t('payStatus.closedUnpaid')]
];

const PAYMENT_LABELS = Object.fromEntries(
  PAYMENT_STATUS_OPTIONS.filter(([value]) => value).map(([value, label]) => [value, label])
);
const PAYMENT_ICONS = {
  paid: Check, offline_due: Clock, online_pending: Refresh,
  refund_due: Alert, refund_pending: Refresh, refunded: Check, closed_unpaid: Close
};
const REQUEST_STATUS_ICONS = {
  new: User, assigned: Clock, accepted: Check, in_progress: Refresh, completed: Check, cancelled: Close
};

// Finance queue (AUD-016): bookings filtered server-side by payment status
// and exception code, with totals. Verify, collection, and refund actions
// reuse the request queue's DispatchPayment against the same endpoints.
export default function FinancePanel({ token }) {
  useLocale();
  const [summary, setSummary] = useState(null);
  const [requests, setRequests] = useState(null);
  const [paymentStatus, setPaymentStatus] = useState('');
  const [exception, setException] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (paymentStatus) params.set('paymentStatus', paymentStatus);
    if (exception) params.set('exception', exception);
    const query = params.toString();
    try {
      const [summaryData, requestData] = await Promise.all([
        api('/admin/finance/summary', { token }),
        api(`/admin/requests${query ? `?${query}` : ''}`, { token })
      ]);
      setSummary(summaryData);
      setRequests(requestData.requests);
      setError('');
    } catch (failure) {
      setError(failure.message);
    }
  }, [token, paymentStatus, exception]);

  useEffect(() => {
    load();
  }, [load, revision]);

  async function paymentAction(request, action, reference) {
    setBusy(true);
    setError('');
    try {
      await api(`/admin/requests/${request.id}/payment/${action}`, {
        method: 'POST', token, body: JSON.stringify(reference === undefined ? {} : { reference })
      });
      await load();
      return true;
    } catch (failure) {
      setError(failure.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const exceptionOptions = summary ? Object.keys(summary.byException).sort() : [];
  const totals = summary
    ? Object.entries(summary.byPaymentStatus)
      .filter(([status]) => status !== 'none' && status !== 'refund_due')
      .sort((a, b) => a[0].localeCompare(b[0]))
    : [];

  return (
    <section className="dash-section finance-section">
      <div className="dash-section__head">
        <h2>{t('finance.title')}</h2>
        <span className="admin-section__tools">
          <button type="button" className="icon-btn" onClick={() => setRevision((value) => value + 1)} aria-label={t('earnings.refresh')}><Refresh size={16} /></button>
        </span>
      </div>

      {error && <p className="alert" role="alert">{error}</p>}

      {summary && (
        <div className={`finance-stats${totals.length + 1 <= 2 ? ' finance-stats--cols-2' : totals.length + 1 === 3 ? ' finance-stats--cols-3' : ''}`} role="group" aria-label={t('finance.title')}>
          <button type="button" className="finance-stat finance-stat--headline" data-payment-status="refund_due"
            aria-pressed={paymentStatus === 'refund_due'}
            onClick={() => setPaymentStatus(paymentStatus === 'refund_due' ? '' : 'refund_due')}>
            <span className="finance-stat__icon"><Cash size={20} /></span>
            <span className="finance-stat__main">
              <span className="finance-stat__label">{t('finance.refundsDueLabel').replace(/:\s*$/, '')}</span>
              <span className="finance-stat__amount">{formatRate(summary.refundDueTotal)}</span>
            </span>
            <strong>{summary.refundDueCount}</strong>
          </button>
          {totals.map(([status, total]) => {
            const Icon = PAYMENT_ICONS[status] || Cash;
            return (
              <button key={status} type="button" className="finance-stat" data-payment-status={status}
                aria-pressed={paymentStatus === status}
                onClick={() => setPaymentStatus(paymentStatus === status ? '' : status)}>
                <span className="finance-stat__icon"><Icon size={20} /></span>
                <span className="finance-stat__main">
                  <span className="finance-stat__label">{PAYMENT_LABELS[status] || status}</span>
                  <span className="finance-stat__amount">{formatRate(total.amount)}</span>
                </span>
                <strong>{total.count}</strong>
              </button>
            );
          })}
        </div>
      )}

      <div className="dispatch-tools finance-tools">
        <label>{t('currentBookings.paymentStatus')}
          <select value={paymentStatus} onChange={(event) => setPaymentStatus(event.target.value)}>
            {PAYMENT_STATUS_OPTIONS.map(([value, label]) => (
              <option key={value || 'all'} value={value}>{label}</option>
            ))}
          </select>
        </label>
        <label>{t('finance.paymentException')}
          <select value={exception} onChange={(event) => setException(event.target.value)}>
            <option value="">{t('finance.allExceptions')}</option>
            {exceptionOptions.map((code) => (
              <option key={code} value={code}>{code} ({summary.byException[code].count})</option>
            ))}
          </select>
        </label>
        {(paymentStatus || exception) && (
          <button type="button" className="chip" onClick={() => { setPaymentStatus(''); setException(''); }}>{t('common.resetFilters')}</button>
        )}
      </div>

      {!requests && !error && <LoadingState label={t('finance.loading')} />}
      {requests && requests.length === 0 && (
        <EmptyState
          title={t('finance.noMatch')}
          guidance={t('finance.noMatchText')}
          actionLabel={t('common.clearFilters')}
          onAction={() => { setPaymentStatus(''); setException(''); }}
        />
      )}

      {requests && requests.length > 0 && (
        <ul className="dispatch-list">
          {requests.map((request) => {
            const StatusIcon = REQUEST_STATUS_ICONS[request.status] || Close;
            const initials = (request.customer?.displayName || '').trim().split(/\s+/).slice(0, 2)
              .map((word) => word[0] || '').join('').toUpperCase();
            return (
              <li key={request.id} className="dispatch-row finance-row" data-stage={request.status}>
                <div className="dispatch-summary finance-summary">
                  <div className="dispatch-service-cell">
                    <span className="dispatch-service-icon" aria-hidden="true"><Car size={36} /></span>
                    <div>
                      <strong>{request.serviceName}</strong>
                      <small>{request.reference} · {request.area?.name || t('adminOverview.noArea')}</small>
                      <PaymentStatus request={request} />
                    </div>
                  </div>
                  <div className="dispatch-customer">
                    <span className="dispatch-avatar" aria-hidden="true">{initials}</span>
                    <div>
                      <strong>{request.customer?.displayName}</strong>
                      <small>{formatRate(request.priceAmount)}</small>
                    </div>
                  </div>
                  <div>
                    <span className="dispatch-badge" data-stage={request.status}><StatusIcon size={14} />{STATUS_LABELS[request.status] || request.status}</span>
                  </div>
                </div>
                {request.paymentDetails?.exceptionCode && (
                  <p className="alert">{request.paymentDetails.exceptionCode}</p>
                )}
                <div className="finance-actions">
                  <DispatchPayment request={request} busy={busy} onPayment={paymentAction} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
