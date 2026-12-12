import { t, useLocale } from '../../i18n.js';
import { useCallback, useEffect, useState } from 'react';
import { api, formatRate } from '../../api.js';
import EmptyState from '../../components/EmptyState.jsx';
import LoadingState from '../../components/LoadingState.jsx';
import PaymentStatus from '../PaymentStatus.jsx';
import { DispatchPayment } from './RequestsPanel.jsx';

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
      .filter(([status]) => status !== 'none')
      .sort((a, b) => a[0].localeCompare(b[0]))
    : [];

  return (
    <section className="dash-section">
      <div className="dash-section__head">
        <h2>{t('finance.title')}</h2>
        <button type="button" className="btn btn--ghost btn--small" onClick={() => setRevision((value) => value + 1)}>{t('earnings.refresh')}</button>
      </div>

      {error && <p className="alert" role="alert">{error}</p>}

      {summary && (
        <p className="muted finance-totals" role="status">
          {t('finance.refundsDueLabel')} <strong>{summary.refundDueCount}</strong> bookings · {formatRate(summary.refundDueTotal)}
          {totals.length > 0 && <> · {totals.map(([status, total]) => `${status}: ${total.count} (${formatRate(total.amount)})`).join(' · ')}</>}
        </p>
      )}

      <div className="dispatch-tools">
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
          {requests.map((request) => (
            <li key={request.id} className="dispatch-row">
              <div className="dispatch-summary">
                <div><strong>{request.serviceName}</strong><small>{request.reference} · {request.area?.name || t('adminOverview.noArea')}</small></div>
                <div><strong>{request.customer?.displayName}</strong><small>{formatRate(request.priceAmount)}</small></div>
                <div><span className="dispatch-badge" data-stage={request.status}>{request.status}</span></div>
              </div>
              <PaymentStatus request={request} />
              {request.paymentDetails?.exceptionCode && (
                <p className="alert">{request.paymentDetails.exceptionCode}</p>
              )}
              <DispatchPayment request={request} busy={busy} onPayment={paymentAction} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
