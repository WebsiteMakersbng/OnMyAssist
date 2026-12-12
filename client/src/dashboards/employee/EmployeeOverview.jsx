import { t, useLocale } from '../../i18n.js';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatRate } from '../../api.js';
import { Alert, ArrowRight, Briefcase, Cash, Check, Clock, Inbox, PaymentCard } from '../../components/Icons.jsx';
import { MonthlyAssignmentChart, OutcomeDonutChart } from './OverviewCharts.jsx';
import { hasAcceptedJob, OFFICE_PHONE_LABEL, OFFICE_PHONE_TEL, summarizeEmployeeOverview } from './employeeUtils.js';

// Reuses the shared dashboard card/chart primitives from the customer
// redesign (customer-bento, customer-kpi-pill, customer-charts in
// admin.css), the same way PayoutsPanel reuses .customer-bookings.
function ErrorMetricCard({ icon: Icon, label, message, onRetry, tone }) {
  useLocale();
  return (
    <article className={`admin-metric customer-bento customer-bento--${tone} customer-metric-error`}>
      <div className="customer-bento__top">
        <span className="customer-bento__icon"><Icon size={19} /></span>
        <p className="customer-bento__label">{label}</p>
      </div>
      <p className="customer-metric-error__msg" role="alert">{message}</p>
      <button type="button" className="btn btn--ghost btn--small" onClick={onRetry}>{t('common.tryAgain')}</button>
    </article>
  );
}

function OverviewRedirectCard({ to, icon: Icon, label, value, tone, badge, pills }) {
  useLocale();
  return (
    <Link to={to} className={`admin-metric customer-bento customer-bento--${tone}`}>
      <div className="customer-bento__top">
        <span className="customer-bento__icon" aria-hidden="true"><Icon size={19} /></span>
        <p className="customer-bento__label">{label}</p>
        <span className="customer-bento__arrow" aria-hidden="true"><ArrowRight size={15} /></span>
      </div>
      <div className="customer-bento__value-row">
        <strong className="customer-bento__value">{value ?? '—'}</strong>
        {badge}
      </div>
      <div className="customer-bento__foot">{pills}</div>
    </Link>
  );
}

export default function EmployeeOverview({
  token,
  user,
  data,
  dataLoading,
  dataInitialError,
  onRetryData,
  services,
  servicesLoading,
  servicesLoadError,
  onRetryServices
}) {
  useLocale();
  const summary = summarizeEmployeeOverview(data, services);

  // Money cards (AUD-066): gross booked, payout paid, and payout pending
  // load independently so a payouts failure never hides the job charts.
  const [money, setMoney] = useState(null);
  const [moneyError, setMoneyError] = useState('');
  const [moneyRevision, setMoneyRevision] = useState(0);
  useEffect(() => {
    let active = true;
    api('/employee/payouts', { token }).then((result) => {
      if (active) {
        setMoney(result.totals);
        setMoneyError('');
      }
    }).catch((failure) => { if (active) setMoneyError(failure.message); });
    return () => { active = false; };
  }, [token, moneyRevision]);
  const firstPending = summary.firstPending;
  const completionShare = summary.historyCount > 0
    ? Math.round((summary.completedCount / summary.historyCount) * 100)
    : null;

  return (
    <div className="admin-overview employee-overview">
      <p className="visually-hidden" role="status">
        {data ? `${summary.pendingCount} ${summary.pendingCount === 1 ? t('empOverview.jobOfferWord') : t('empOverview.jobOffersWord')} ${t('empOverview.awaitingReplyDot')}` : ''}
      </p>

      {data && !hasAcceptedJob(data) && (
        <section className="customer-payment-banner onboarding-checklist" aria-labelledby="onboarding-heading">
          <div className="customer-payment-banner__copy">
            <div>
              <h2 id="onboarding-heading">{t('empOverview.setupTitle')}</h2>
              <ul className="onboarding-list">
                <li>
                  {user?.phone ? '✓ ' : ''}
                  {t('empOverview.profilePhone')} {user?.phone ? `${user.phone} ` : t('empOverview.notSetYetSpace')}
                  <Link to="/dashboard/employee/profile">{t('empOverview.confirmInProfile')}</Link>
                </li>
                <li>
                  {t('empOverview.licenceLabel')} {user?.licenceNumber || t('empOverview.notRecordedYet')} · {t('empOverview.verificationLabel')}:{' '}
                  {user?.verificationStatus === 'verified' ? t('empOverview.verified') : user?.verificationStatus === 'rejected' ? t('empOverview.rejectedContact') : t('empOverview.pendingWord')}
                </li>
                <li>
                  {summary.onlineCount > 0 ? '✓ ' : ''}
                  <Link to="/dashboard/employee/availability">{t('avail.goOnline')}</Link> {t('empOverview.forAService')}
                  {summary.onlineCount === 0 ? t('empOverview.soDispatchSpace') : ''}
                </li>
                <li>{t('empOverview.waitForOffer')}</li>
              </ul>
              <p className="hint">
                {t('empOverview.stuckCallPrefix')} <a href={OFFICE_PHONE_TEL}>{OFFICE_PHONE_LABEL}</a>.
              </p>
            </div>
          </div>
        </section>
      )}

      {data && firstPending && (
        <section className="customer-payment-banner" role="region" aria-label={t('nav.newJobOffers')}>
          <div className="customer-payment-banner__copy">
            <span className="customer-payment-banner__icon" aria-hidden="true"><Alert size={18} /></span>
            <div>
              <strong>
                {summary.pendingCount === 1
                  ? `${t('empOverview.newOfferForPrefix')} ${firstPending.request.serviceName} (${firstPending.request.reference})`
                  : `${summary.pendingCount} ${t('empOverview.newOffersAwaiting')}`}
              </strong>
              <p>{t('empOverview.acceptDeclineText')}</p>
            </div>
          </div>
          <Link to={`/dashboard/employee/offers#offer-${firstPending.id}`} className="btn btn--small customer-banner-cta">
            {t('empOverview.reviewJobOffer')} <ArrowRight size={15} />
          </Link>
        </section>
      )}

      <section
        className="admin-metrics dashboard-metrics--four"
        aria-label={t('empOverview.assignmentSummary')}
        aria-busy={dataLoading || servicesLoading}
      >
        {dataInitialError ? (
          <ErrorMetricCard icon={Inbox} label={t('nav.newJobOffers')} message={dataInitialError} onRetry={onRetryData} tone="offers" />
        ) : (
          <OverviewRedirectCard
            to="/dashboard/employee/offers"
            icon={Inbox}
            label={t('nav.newJobOffers')}
            value={dataLoading ? null : summary.pendingCount}
            tone="offers"
            badge={!dataLoading && summary.pendingCount > 0 ? (
              <span className="customer-kpi-pill customer-kpi-pill--warn">{summary.pendingCount} awaiting reply</span>
            ) : null}
            pills={dataLoading ? (
              <small className="customer-bento__loading">{t('empOverview.loadingOffers')}</small>
            ) : summary.pendingCount === 0 ? (
              <div className="customer-bento__pills">
                <span className="customer-kpi-pill customer-kpi-pill--success">{t('empOverview.allCaughtUp')}</span>
              </div>
            ) : (
              <div className="customer-bento__pills">
                <span className="customer-kpi-pill customer-kpi-pill--warn">{t('empOverview.replyToHold')}</span>
              </div>
            )}
          />
        )}

        {dataInitialError ? (
          <ErrorMetricCard icon={Briefcase} label={t('nav.currentJobs')} message={dataInitialError} onRetry={onRetryData} tone="current" />
        ) : (
          <OverviewRedirectCard
            to="/dashboard/employee/current"
            icon={Briefcase}
            label={t('nav.currentJobs')}
            value={dataLoading ? null : summary.currentCount}
            tone="current"
            pills={dataLoading ? (
              <small className="customer-bento__loading">{t('empOverview.loadingCurrent')}</small>
            ) : (
              <div className="customer-bento__pills">
                <span className="customer-kpi-pill customer-kpi-pill--info">{summary.inProgressCount} in progress</span>
                <span className="customer-kpi-pill">{summary.acceptedCount} accepted</span>
              </div>
            )}
          />
        )}

        {dataInitialError ? (
          <ErrorMetricCard icon={Check} label={t('nav.jobHistory')} message={dataInitialError} onRetry={onRetryData} tone="history" />
        ) : (
          <OverviewRedirectCard
            to="/dashboard/employee/history"
            icon={Check}
            label={t('nav.jobHistory')}
            value={dataLoading ? null : summary.historyCount}
            tone="history"
            badge={!dataLoading && completionShare != null ? (
              <span className="customer-kpi-pill customer-kpi-pill--success">{completionShare}% completed</span>
            ) : null}
            pills={dataLoading ? (
              <small className="customer-bento__loading">{t('empOverview.loadingHistory')}</small>
            ) : (
              <div className="customer-bento__pills">
                <span className="customer-kpi-pill customer-kpi-pill--success">{summary.completedCount} completed</span>
                <span className="customer-kpi-pill">{summary.closedCount} closed out</span>
              </div>
            )}
          />
        )}

        {servicesLoadError ? (
          <ErrorMetricCard icon={Clock} label={t('nav.availability')} message={servicesLoadError} onRetry={onRetryServices} tone="availability" />
        ) : (
          <OverviewRedirectCard
            to="/dashboard/employee/availability"
            icon={Clock}
            label={t('nav.availability')}
            value={servicesLoading ? null : summary.onlineCount}
            tone="availability"
            pills={servicesLoading ? (
              <small className="customer-bento__loading">{t('avail.loadingServices')}</small>
            ) : summary.servicesCount === 0 ? (
              <div className="customer-bento__pills">
                <span className="customer-kpi-pill customer-kpi-pill--gold">{t('empOverview.askDispatchService')}</span>
              </div>
            ) : summary.onlineCount === 0 ? (
              <div className="customer-bento__pills">
                <span className="customer-kpi-pill customer-kpi-pill--gold">{t('empOverview.goOnlineOffers')}</span>
              </div>
            ) : (
              <div className="customer-bento__pills">
                <span className="customer-kpi-pill customer-kpi-pill--info">
                  {summary.onlineCount} of {summary.servicesCount} online
                </span>
              </div>
            )}
          />
        )}
      </section>

      <section
        className="admin-metrics dashboard-metrics--four"
        aria-label={t('empOverview.earningsSummary')}
        aria-busy={!money && !moneyError}
      >
        {moneyError ? (
          <ErrorMetricCard icon={Cash} label={t('earnings.grossBooked')} message={moneyError} onRetry={() => setMoneyRevision((value) => value + 1)} tone="current" />
        ) : (
          <OverviewRedirectCard
            to="/dashboard/employee/earnings"
            icon={Cash}
            label={t('earnings.grossBooked')}
            value={money ? formatRate(money.grossBooked) : null}
            tone="current"
            pills={money ? (
              <div className="customer-bento__pills">
                <span className="customer-kpi-pill customer-kpi-pill--info">{t('empOverview.completedPaidJobs')}</span>
              </div>
            ) : <small className="customer-bento__loading">{t('empOverview.loadingEarnings')}</small>}
          />
        )}

        {moneyError ? (
          <ErrorMetricCard icon={PaymentCard} label={t('earnings.paidOut')} message={moneyError} onRetry={() => setMoneyRevision((value) => value + 1)} tone="history" />
        ) : (
          <OverviewRedirectCard
            to="/dashboard/employee/earnings"
            icon={PaymentCard}
            label={t('empOverview.payoutPaid')}
            value={money ? formatRate(money.paidOut) : null}
            tone="history"
            pills={money ? (
              <div className="customer-bento__pills">
                <span className="customer-kpi-pill customer-kpi-pill--success">{t('empOverview.paidByOffice')}</span>
              </div>
            ) : <small className="customer-bento__loading">{t('empOverview.loadingEarnings')}</small>}
          />
        )}

        {moneyError ? (
          <ErrorMetricCard icon={Clock} label={t('earnings.pendingPayout')} message={moneyError} onRetry={() => setMoneyRevision((value) => value + 1)} tone="offers" />
        ) : (
          <OverviewRedirectCard
            to="/dashboard/employee/earnings"
            icon={Clock}
            label={t('empOverview.payoutPending')}
            value={money ? formatRate(money.pending) : null}
            tone="offers"
            badge={money && money.pending > 0 ? (
              <span className="customer-kpi-pill customer-kpi-pill--warn">{t('empOverview.awaitingPayout')}</span>
            ) : null}
            pills={money ? (
              <div className="customer-bento__pills">
                <span className="customer-kpi-pill">{t('empOverview.stillToPayYou')}</span>
              </div>
            ) : <small className="customer-bento__loading">{t('empOverview.loadingEarnings')}</small>}
          />
        )}
      </section>

      <div className="customer-charts">
        <OutcomeDonutChart data={data} loading={dataLoading} error={dataInitialError} onRetry={onRetryData} />
        <MonthlyAssignmentChart data={data} loading={dataLoading} error={dataInitialError} onRetry={onRetryData} />
      </div>
    </div>
  );
}
