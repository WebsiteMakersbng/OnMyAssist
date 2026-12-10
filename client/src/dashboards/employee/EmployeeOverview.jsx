import { Link } from 'react-router-dom';
import { Alert, ArrowRight, Briefcase, Check, Clock, Inbox } from '../../components/Icons.jsx';
import { MonthlyAssignmentChart, OutcomeDonutChart } from './OverviewCharts.jsx';
import { summarizeEmployeeOverview } from './employeeUtils.js';

// Reuses the shared dashboard card/chart primitives from the customer
// redesign (customer-bento, customer-kpi-pill, customer-charts in
// admin.css), the same way PayoutsPanel reuses .customer-bookings.
function ErrorMetricCard({ icon: Icon, label, message, onRetry, tone }) {
  return (
    <article className={`admin-metric customer-bento customer-bento--${tone} customer-metric-error`}>
      <div className="customer-bento__top">
        <span className="customer-bento__icon"><Icon size={19} /></span>
        <p className="customer-bento__label">{label}</p>
      </div>
      <p className="customer-metric-error__msg" role="alert">{message}</p>
      <button type="button" className="btn btn--ghost btn--small" onClick={onRetry}>Try again</button>
    </article>
  );
}

function OverviewRedirectCard({ to, icon: Icon, label, value, tone, badge, pills }) {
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
  data,
  dataLoading,
  dataInitialError,
  onRetryData,
  services,
  servicesLoading,
  servicesLoadError,
  onRetryServices
}) {
  const summary = summarizeEmployeeOverview(data, services);
  const firstPending = summary.firstPending;
  const completionShare = summary.historyCount > 0
    ? Math.round((summary.completedCount / summary.historyCount) * 100)
    : null;

  return (
    <div className="admin-overview employee-overview">
      <p className="visually-hidden" role="status">
        {data ? `${summary.pendingCount} ${summary.pendingCount === 1 ? 'offer' : 'offers'} awaiting reply.` : ''}
      </p>

      {data && firstPending && (
        <section className="customer-payment-banner" role="region" aria-label="New job offers">
          <div className="customer-payment-banner__copy">
            <span className="customer-payment-banner__icon" aria-hidden="true"><Alert size={18} /></span>
            <div>
              <strong>
                {summary.pendingCount === 1
                  ? `New offer for ${firstPending.request.serviceName} (${firstPending.request.reference})`
                  : `${summary.pendingCount} new offers awaiting your reply`}
              </strong>
              <p>Accept or decline each offer so dispatch can plan the rest of the day.</p>
            </div>
          </div>
          <Link to={`/dashboard/employee/offers#offer-${firstPending.id}`} className="btn btn--small customer-banner-cta">
            Review offer <ArrowRight size={15} />
          </Link>
        </section>
      )}

      <section
        className="admin-metrics dashboard-metrics--four"
        aria-label="Assignment summary"
        aria-busy={dataLoading || servicesLoading}
      >
        {dataInitialError ? (
          <ErrorMetricCard icon={Inbox} label="New offers" message={dataInitialError} onRetry={onRetryData} tone="offers" />
        ) : (
          <OverviewRedirectCard
            to="/dashboard/employee/offers"
            icon={Inbox}
            label="New offers"
            value={dataLoading ? null : summary.pendingCount}
            tone="offers"
            badge={!dataLoading && summary.pendingCount > 0 ? (
              <span className="customer-kpi-pill customer-kpi-pill--warn">{summary.pendingCount} awaiting reply</span>
            ) : null}
            pills={dataLoading ? (
              <small className="customer-bento__loading">Loading new offers…</small>
            ) : summary.pendingCount === 0 ? (
              <div className="customer-bento__pills">
                <span className="customer-kpi-pill customer-kpi-pill--success">You are all caught up</span>
              </div>
            ) : (
              <div className="customer-bento__pills">
                <span className="customer-kpi-pill customer-kpi-pill--warn">Reply to hold these trips</span>
              </div>
            )}
          />
        )}

        {dataInitialError ? (
          <ErrorMetricCard icon={Briefcase} label="Current jobs" message={dataInitialError} onRetry={onRetryData} tone="current" />
        ) : (
          <OverviewRedirectCard
            to="/dashboard/employee/current"
            icon={Briefcase}
            label="Current jobs"
            value={dataLoading ? null : summary.currentCount}
            tone="current"
            pills={dataLoading ? (
              <small className="customer-bento__loading">Loading current jobs…</small>
            ) : (
              <div className="customer-bento__pills">
                <span className="customer-kpi-pill customer-kpi-pill--info">{summary.inProgressCount} in progress</span>
                <span className="customer-kpi-pill">{summary.acceptedCount} accepted</span>
              </div>
            )}
          />
        )}

        {dataInitialError ? (
          <ErrorMetricCard icon={Check} label="Job history" message={dataInitialError} onRetry={onRetryData} tone="history" />
        ) : (
          <OverviewRedirectCard
            to="/dashboard/employee/history"
            icon={Check}
            label="Job history"
            value={dataLoading ? null : summary.historyCount}
            tone="history"
            badge={!dataLoading && completionShare != null ? (
              <span className="customer-kpi-pill customer-kpi-pill--success">{completionShare}% completed</span>
            ) : null}
            pills={dataLoading ? (
              <small className="customer-bento__loading">Loading job history…</small>
            ) : (
              <div className="customer-bento__pills">
                <span className="customer-kpi-pill customer-kpi-pill--success">{summary.completedCount} completed</span>
                <span className="customer-kpi-pill">{summary.closedCount} closed out</span>
              </div>
            )}
          />
        )}

        {servicesLoadError ? (
          <ErrorMetricCard icon={Clock} label="Availability" message={servicesLoadError} onRetry={onRetryServices} tone="availability" />
        ) : (
          <OverviewRedirectCard
            to="/dashboard/employee/availability"
            icon={Clock}
            label="Availability"
            value={servicesLoading ? null : summary.onlineCount}
            tone="availability"
            pills={servicesLoading ? (
              <small className="customer-bento__loading">Loading your services…</small>
            ) : summary.servicesCount === 0 ? (
              <div className="customer-bento__pills">
                <span className="customer-kpi-pill customer-kpi-pill--gold">Ask dispatch to add a service</span>
              </div>
            ) : summary.onlineCount === 0 ? (
              <div className="customer-bento__pills">
                <span className="customer-kpi-pill customer-kpi-pill--gold">Go online to receive offers</span>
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

      <div className="customer-charts">
        <OutcomeDonutChart data={data} loading={dataLoading} error={dataInitialError} onRetry={onRetryData} />
        <MonthlyAssignmentChart data={data} loading={dataLoading} error={dataInitialError} onRetry={onRetryData} />
      </div>
    </div>
  );
}
