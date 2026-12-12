import { t, useLocale } from '../../i18n.js';
import { useEffect, useState } from 'react';
import { api, formatDate, formatRate } from '../../api.js';
import EmptyState from '../../components/EmptyState.jsx';

export default function PayoutsPanel({ token }) {
  useLocale();
  const [jobs, setJobs] = useState(null);
  const [commissionPercent, setCommissionPercent] = useState(0);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(null);
  const [revision, setRevision] = useState(0);
  const [filter, setFilter] = useState('all');
  const [message, setMessage] = useState('');
  const [voiding, setVoiding] = useState(null);
  const [voidReason, setVoidReason] = useState('');
  const [nextCursor, setNextCursor] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  useEffect(() => {
    let active = true;
    api('/admin/payouts?limit=100', { token }).then(({ payouts, commissionPercent: percent, nextCursor: cursor }) => {
      if (active) {
        setJobs(payouts);
        setCommissionPercent(percent ?? 0);
        setNextCursor(cursor ?? null);
        setError('');
      }
    }).catch((failure) => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [token, revision]);

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const data = await api(`/admin/payouts?limit=100&cursor=${encodeURIComponent(nextCursor)}`, { token });
      setJobs((current) => {
        const known = new Set((current || []).map((job) => job.id));
        return [...(current || []), ...(data.payouts || []).filter((job) => !known.has(job.id))];
      });
      setNextCursor(data.nextCursor ?? null);
      setError('');
    } catch (failure) {
      setError(failure.message);
    } finally {
      setLoadingMore(false);
    }
  }

  async function record(event, job) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const amount = data.get('amount');
    const overrideReason = String(data.get('overrideReason') || '').trim();
    const paymentMethod = String(data.get('paymentMethod') || '');
    const paymentReference = String(data.get('paymentReference') || '').trim();
    setSaving(job.id);
    setError('');
    setMessage('');
    try {
      await api(`/admin/payouts/${job.id}`, {
        token, method: 'POST',
        body: JSON.stringify({
          amount,
          ...(overrideReason && { overrideReason }),
          ...(paymentMethod && { paymentMethod }),
          ...(paymentReference && { paymentReference })
        })
      });
      setJobs((current) => current.map((entry) => entry.id === job.id
        ? { ...entry, amount, paidAt: new Date().toISOString(), payoutMethod: paymentMethod || null, payoutReference: paymentReference || null, voidedAt: null, voidReason: null }
        : entry));
      setMessage(`${t('payouts.paymentRecordedPrefix')} ${job.reference ?? job.serviceName}.`);
      setRevision((current) => current + 1);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setSaving(null);
    }
  }

  async function voidPayout(job) {
    setSaving(job.id);
    setError('');
    setMessage('');
    try {
      await api(`/admin/payouts/${job.id}`, {
        token, method: 'PATCH',
        body: JSON.stringify({ void: true, reason: voidReason })
      });
      setVoiding(null);
      setVoidReason('');
      setMessage(`${t('payouts.payoutVoidedPrefix')} ${job.reference ?? job.serviceName}. ${t('payouts.voidedTail')}`);
      setRevision((current) => current + 1);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setSaving(null);
    }
  }

  const isPaid = (job) => job.amount != null && !job.voidedAt;
  const visible = jobs?.filter((job) => filter === 'all' || isPaid(job) === (filter === 'paid'));

  // AUD-037: per-driver totals over the loaded jobs. Gross is the booking
  // total; paid sums recorded (non-voided) amounts; pending is the driver
  // share still to pay for jobs not yet paid (including voided payouts).
  const totalsByEmployee = new Map();
  for (const job of jobs || []) {
    const name = job.employeeName || t('payouts.unknownDriver');
    const total = totalsByEmployee.get(name) ?? { name, jobs: 0, gross: 0, paid: 0, pending: 0 };
    total.jobs += 1;
    total.gross += Number(job.bookingTotal) || 0;
    if (isPaid(job)) total.paid += Number(job.amount) || 0;
    else total.pending += Number(job.driverShareAmount ?? job.bookingTotal) || 0;
    totalsByEmployee.set(name, total);
  }
  const employeeTotals = [...totalsByEmployee.values()]
    .sort((a, b) => a.name.localeCompare(b.name));

  return <section className="admin-panel">
    <div className="admin-panel__head">
      <div>
        <h2>{t('payouts.completedJobs')}</h2>
        <p>Record each driver’s payment after you pay them.{commissionPercent > 0 && <> A {commissionPercent}% platform commission applies; driver share is shown per job.</>}</p>
      </div>
      <button type="button" className="btn btn--ghost btn--small" onClick={() => setRevision((current) => current + 1)}>{t('earnings.refresh')}</button>
    </div>
    {error && <p className="alert" role="alert">{error}</p>}
    <p role="status">{message}</p>
    {!jobs && !error && <p className="loading-note" role="status">{t('payouts.loading')}</p>}
    {jobs && <div className="filter-chips" aria-label={t('payouts.filterLabel')} role="group">
      {Object.entries({ all: t('payouts.allJobs'), unpaid: t('earnings.toPay'), paid: t('payment.paid') }).map(([value, label]) => (
        <button key={value} type="button" className="chip" aria-pressed={filter === value} onClick={() => setFilter(value)}>
          {label}
        </button>
      ))}
    </div>}
    {jobs && employeeTotals.length > 0 && (
      <div className="customer-booking">
        <h3>{t('payouts.perDriverTotals')}</h3>
        <p className="muted">For the {jobs.length} loaded completed jobs. Gross is the booking total; pending is the driver share still to pay.</p>
        <table className="admin-table">
          <thead>
            <tr><th>{t('role.employee')}</th><th>{t('payouts.jobsWord')}</th><th>{t('payouts.grossWord')}</th><th>{t('payment.paid')}</th><th>{t('empOverview.pendingWord')}</th></tr>
          </thead>
          <tbody>
            {employeeTotals.map((total) => (
              <tr key={total.name}>
                <td>{total.name}</td>
                <td>{total.jobs}</td>
                <td>{formatRate(total.gross)}</td>
                <td>{formatRate(total.paid)}</td>
                <td>{formatRate(total.pending)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}
    {jobs && jobs.length === 0 && (
      <EmptyState
        title={t('payouts.noneCompletedYet')}
        guidance={t('payouts.noneCompletedText')}
        actionLabel={t('payouts.viewRequests')}
        actionTo="/dashboard/admin/requests"
      />
    )}
    {jobs && jobs.length > 0 && visible?.length === 0 && (
      <EmptyState
        title={t('payouts.noneInView')}
        guidance={t('payouts.noneInViewText')}
        actionLabel={t('payouts.showAllJobs')}
        onAction={() => setFilter('all')}
      />
    )}
    <div className="customer-bookings">
      {visible?.map((job) => <article key={job.id} className="customer-booking">
        <div className="admin-panel__head">
          <div>
            <h3>{job.serviceName}</h3>
            <p>{job.reference || `#${job.id}`}{job.customerName && ` · ${job.customerName}`}</p>
          </div>
          <span className="admin-status" data-status={job.voidedAt ? t('charts.cancelledLower') : isPaid(job) ? t('chart.completedLower') : 'assigned'}>
            {job.voidedAt ? t('earnings.voided') : isPaid(job) ? t('payment.paid') : t('earnings.toPay')}
          </span>
        </div>
        <p>{job.employeeName} · Booking total {formatRate(job.bookingTotal)}
          {job.commissionAmount > 0 && <> · Commission {formatRate(job.commissionAmount)} · Driver share {formatRate(job.driverShareAmount)}</>}
        </p>
        {job.amount == null && <p className="muted">{job.paymentStatus === 'paid' ? t('payouts.customerPaymentRecorded') : t('payouts.customerPaymentNotRecorded')}</p>}
        {job.voidedAt && <p className="muted">Voided payout {formatRate(job.amount)} · {job.voidReason}. Record a corrected payment below.</p>}
        {isPaid(job) ? (
          <>
            <p className="muted">{t('payment.paid')} {formatRate(job.amount)} · {formatDate(job.paidAt)}
              {job.payoutMethod ? ` · ${job.payoutMethod}` : ''}
              {job.payoutReference ? ` · ${job.payoutReference}` : ''}
              {job.overrideReason ? ` · ${t('payouts.overridePrefix')} ${job.overrideReason}` : ''}
              {job.recordedByName ? ` · ${t('payouts.recordedByPrefix')} ${job.recordedByName}` : ''}
            </p>
            {voiding === job.id ? (
              <form className="area-add" onSubmit={(event) => { event.preventDefault(); voidPayout(job); }}>
                <div className="field area-add__field">
                  <label htmlFor={`void-reason-${job.id}`}>{t('payouts.voidReason')}</label>
                  <input id={`void-reason-${job.id}`} name="reason" type="text" maxLength={255} required
                    value={voidReason} onChange={(event) => setVoidReason(event.target.value)} />
                </div>
                <button type="submit" className="btn btn--small btn--danger" disabled={saving !== null}>
                  {saving === job.id ? t('payouts.voiding') : t('payouts.confirmVoid')}
                </button>
                <button type="button" className="btn btn--ghost btn--small" disabled={saving !== null}
                  onClick={() => { setVoiding(null); setVoidReason(''); }}>{t('job.goBack')}</button>
              </form>
            ) : (
              <button type="button" className="btn btn--ghost btn--small" disabled={saving !== null}
                onClick={() => { setVoiding(job.id); setVoidReason(''); }}>
                {t('payouts.voidPayout')}
              </button>
            )}
          </>
        ) : job.paymentStatus !== 'paid' ? <p className="muted">{t('payouts.recordFirstText')}</p> :
          <form className="area-add" onSubmit={(event) => record(event, job)}>
            <div className="field area-add__field">
              <label htmlFor={`payout-${job.id}`}>{t('payouts.amountPaid')}</label>
              <input id={`payout-${job.id}`} name="amount" type="number" min="0.01" max="9999999999.99" step="0.01" required
                defaultValue={job.driverShareAmount ?? undefined} />
            </div>
            <div className="field area-add__field">
              <label htmlFor={`payout-method-${job.id}`}>{t('payouts.methodWord')}</label>
              <select id={`payout-method-${job.id}`} name="paymentMethod" defaultValue="">
                <option value="">{t('payouts.notRecorded')}</option>
                <option value="cash">{t('job.cash')}</option>
                <option value="upi">{t('job.upi')}</option>
                <option value="card">{t('job.cardWord')}</option>
                <option value="bank_transfer">{t('payouts.bankTransfer')}</option>
              </select>
            </div>
            <div className="field area-add__field">
              <label htmlFor={`payout-reference-${job.id}`}>{t('contact.reference')}</label>
              <input id={`payout-reference-${job.id}`} name="paymentReference" type="text" maxLength={120} />
            </div>
            <div className="field area-add__field">
              <label htmlFor={`payout-reason-${job.id}`}>{t('payouts.overrideReason')}</label>
              <input id={`payout-reason-${job.id}`} name="overrideReason" type="text" maxLength={255} />
            </div>
            <button type="submit" className="btn btn--small" disabled={saving !== null}>
              {saving === job.id ? t('payouts.recording') : t('payouts.recordPayment')}
            </button>
          </form>}
      </article>)}
    </div>
    {nextCursor && (
      <div className="load-more-row">
        <button type="button" className="btn btn--ghost btn--small" disabled={loadingMore} onClick={loadMore}>
          {loadingMore ? t('history.loadingMore') : t('payouts.loadMore')}
        </button>
      </div>
    )}
  </section>;
}
