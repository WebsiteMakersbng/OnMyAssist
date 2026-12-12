import { t, useLocale } from '../../i18n.js';
import { useEffect, useState } from 'react';
import { api, formatDate, formatRate } from '../../api.js';
import EmptyState from '../../components/EmptyState.jsx';

function MoneyRow({ label, value }) {
  useLocale();
  return (
    <div>
      <dt>{label}</dt>
      <dd>{formatRate(value)}</dd>
    </div>
  );
}

// Own earnings (AUD-009): recorded payouts, jobs still to pay, and totals.
// Commission shares are informational (AUD-037); the recorded payout amount
// is what was actually paid.
export default function EarningsPanel({ token }) {
  useLocale();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    api('/employee/payouts', { token }).then((result) => {
      if (active) {
        setData(result);
        setError('');
      }
    }).catch((failure) => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [token, revision]);

  const retry = () => setRevision((current) => current + 1);

  return (
    <section className="dash-section customer-subpage employee-panel employee-subpage" aria-busy={!data && !error}>
      <div className="admin-panel__head">
        <div>
          <h2>{t('earnings.title')}</h2>
          <p>{t('earnings.subtitle')}</p>
        </div>
        <button type="button" className="btn btn--ghost btn--small" onClick={retry}>{t('earnings.refresh')}</button>
      </div>

      {!data && error && (
        <div className="dashboard-feedback">
          <p className="alert" role="alert">{error}</p>
          <button type="button" className="btn btn--ghost btn--small" onClick={retry}>{t('common.tryAgain')}</button>
        </div>
      )}

      {!data && !error && (
        <p className="loading-note" role="status">{t('earnings.loading')}</p>
      )}

      {data && (
        <>
          <dl className="jobfacts earnings-totals">
            <MoneyRow label={t('earnings.grossBooked')} value={data.totals.grossBooked} />
            <MoneyRow label={t('earnings.paidOut')} value={data.totals.paidOut} />
            <MoneyRow label={t('earnings.pendingPayout')} value={data.totals.pending} />
          </dl>
          {data.totals.commissionPercent > 0 && (
            <p className="hint">Driver share below is after a {data.totals.commissionPercent}% platform commission.</p>
          )}

          <h3>{t('earnings.stillToPay')}</h3>
          {data.pending.length === 0 ? (
            <div className="customer-empty-card">
              <p className="dashboard-empty">{t('earnings.nothingWaiting')}</p>
            </div>
          ) : (
            <ul className="request-list">
              {data.pending.map((job) => (
                <li key={job.id} className="request job job--compact">
                  <div className="request__head">
                    <div>
                      <strong>{job.serviceName}</strong>
                      <span className="muted"> · {job.reference}</span>
                    </div>
                    <span className="badge badge--new">{t('earnings.toPay')}</span>
                  </div>
                  <p className="muted">
                    Booking total {formatRate(job.bookingTotal)}
                    {job.commissionAmount > 0 && <> · Commission {formatRate(job.commissionAmount)}</>}
                    {' '}· Your share {formatRate(job.driverShareAmount)}
                  </p>
                </li>
              ))}
            </ul>
          )}

          <h3>{t('earnings.recordedPayouts')}</h3>
          {data.payouts.length === 0 && data.pending.length === 0 && (
            <EmptyState
              title={t('earnings.noneYet')}
              guidance={t('earnings.noneText')}
              actionLabel={t('employeeShell.viewCurrentJobs')}
              actionTo="/dashboard/employee/current"
            />
          )}
          {data.payouts.length > 0 && (
            <ul className="request-list">
              {data.payouts.map((job) => (
                <li key={job.id} className="request job job--compact">
                  <div className="request__head">
                    <div>
                      <strong>{job.serviceName}</strong>
                      <span className="muted"> · {job.reference}</span>
                    </div>
                    <span className={`badge badge--${job.voidedAt ? t('charts.cancelledLower') : t('chart.completedLower')}`}>
                      {job.voidedAt ? t('earnings.voided') : t('payment.paid')}
                    </span>
                  </div>
                  <p className="muted">
                    {job.voidedAt
                      ? <>Voided payout {formatRate(job.amount)} · {job.voidReason}</>
                      : <>{t('payment.paid')} {formatRate(job.amount)} · {formatDate(job.paidAt)}
                        {job.payoutMethod ? ` · ${job.payoutMethod}` : ''}
                        {job.payoutReference ? ` · ${job.payoutReference}` : ''}</>}
                    {job.bookingTotal != null && <> · Booking total {formatRate(job.bookingTotal)}</>}
                    {job.commissionAmount > 0 && <> · Commission {formatRate(job.commissionAmount)} · Your share {formatRate(job.driverShareAmount)}</>}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
