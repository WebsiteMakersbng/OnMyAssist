import { Link } from 'react-router-dom';
import { Alert, ArrowRight, Check, Inbox, Users } from '../../components/Icons.jsx';
import { MonthlyActivityChart, StatusDonutChart } from './OverviewCharts.jsx';
import { initialsOf, summarizeOverview } from './customerUtils.js';

function ErrorMetricCard({ icon: Icon, label, message, onRetry, tone }) {
  return (
    <article className={`admin-metric customer-bento customer-bento--${tone || 'current'} customer-metric-error`}>
      <div className="customer-bento__top">
        <span className="customer-bento__icon"><Icon size={19} /></span>
        <p className="customer-bento__label">{label}</p>
      </div>
      <p className="customer-metric-error__msg" role="alert">{message}</p>
      <button type="button" className="btn btn--ghost btn--small" onClick={onRetry}>Try again</button>
    </article>
  );
}

function OverviewRedirectCard({
  to,
  icon: Icon,
  label,
  value,
  tone,
  badge,
  pills,
  extra
}) {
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

      <div className="customer-bento__foot">
        {pills}
        {extra}
      </div>
    </Link>
  );
}

export default function CustomerOverview({
  requests,
  requestsLoading,
  requestsInitialError,
  onRetryRequests,
  contacts,
  contactsLoading,
  contactsInitialError,
  contactsErrorMessage,
  onRetryContacts
}) {
  const summary = summarizeOverview(requests, contacts);
  const pendingPayments = summary.pendingPayments;
  const firstPending = pendingPayments[0] ?? null;
  const completionShare = summary.historyCount > 0
    ? Math.round((summary.completedCount / summary.historyCount) * 100)
    : null;
  const previewContacts = (contacts ?? []).slice(0, 4);
  const overflowContacts = Math.max(0, (contacts?.length ?? 0) - previewContacts.length);

  return (
    <div className="admin-overview customer-overview">
      {requests !== null && firstPending && (
        <section className="customer-payment-banner" role="region" aria-label="Pending online payment">
          <div className="customer-payment-banner__copy">
            <span className="customer-payment-banner__icon" aria-hidden="true"><Alert size={18} /></span>
            <div>
              <strong>
                {pendingPayments.length === 1
                  ? `Online payment pending for ${firstPending.serviceName} (${firstPending.reference})`
                  : `${pendingPayments.length} active bookings awaiting online payment`}
              </strong>
              <p>Complete payment now so our team can confirm and assign your booking.</p>
            </div>
          </div>
          <Link to={`/dashboard/customer/current#booking-${firstPending.id}`} className="btn btn--small customer-banner-cta">
            Complete payment <ArrowRight size={15} />
          </Link>
        </section>
      )}

      <section
        id="booking-summary"
        tabIndex={-1}
        className="admin-metrics dashboard-metrics--three"
        aria-label="Booking summary"
        aria-busy={requestsLoading || contactsLoading}
      >
        {requestsInitialError ? (
          <ErrorMetricCard
            icon={Inbox}
            label="Current bookings"
            message={requestsInitialError}
            onRetry={onRetryRequests}
            tone="current"
          />
        ) : (
          <OverviewRedirectCard
            to="/dashboard/customer/current"
            icon={Inbox}
            label="Current bookings"
            value={requestsLoading ? null : summary.currentCount}
            tone="current"
            badge={!requestsLoading && summary.awaitingPaymentCount > 0 ? (
              <span className="customer-kpi-pill customer-kpi-pill--warn">
                {summary.awaitingPaymentCount} unpaid
              </span>
            ) : null}
            pills={requestsLoading ? (
              <small className="customer-bento__loading">Loading current bookings…</small>
            ) : (
              <div className="customer-bento__pills">
                <span className="customer-kpi-pill customer-kpi-pill--info">
                  {summary.confirmedCount} confirmed
                </span>
                <span className={`customer-kpi-pill ${summary.awaitingPaymentCount > 0 ? 'customer-kpi-pill--warn' : ''}`}>
                  {summary.awaitingPaymentCount} awaiting payment
                </span>
              </div>
            )}
          />
        )}

        {requestsInitialError ? (
          <ErrorMetricCard
            icon={Check}
            label="Booking history"
            message={requestsInitialError}
            onRetry={onRetryRequests}
            tone="history"
          />
        ) : (
          <OverviewRedirectCard
            to="/dashboard/customer/history"
            icon={Check}
            label="Booking history"
            value={requestsLoading ? null : summary.historyCount}
            tone="history"
            badge={!requestsLoading && completionShare != null ? (
              <span className="customer-kpi-pill customer-kpi-pill--success">
                {completionShare}% completed
              </span>
            ) : null}
            pills={requestsLoading ? (
              <small className="customer-bento__loading">Loading past bookings…</small>
            ) : (
              <div className="customer-bento__pills">
                <span className="customer-kpi-pill customer-kpi-pill--success">
                  {summary.completedCount} completed
                </span>
                <span className="customer-kpi-pill">
                  {summary.cancelledCount} cancelled
                </span>
              </div>
            )}
          />
        )}

        {contactsInitialError ? (
          <ErrorMetricCard
            icon={Users}
            label="Saved trip contacts"
            message={contactsErrorMessage || 'Could not load your saved trip contacts.'}
            onRetry={onRetryContacts}
            tone="contacts"
          />
        ) : (
          <OverviewRedirectCard
            to="/dashboard/customer/contacts"
            icon={Users}
            label="Saved trip contacts"
            value={contactsLoading ? null : summary.contactsCount}
            tone="contacts"
            extra={!contactsLoading && previewContacts.length > 0 ? (
              <div className="customer-avatar-stack" aria-hidden="true">
                {previewContacts.map((contact) => (
                  <span key={contact.id} className="customer-avatar-chip">{initialsOf(contact.name)}</span>
                ))}
                {overflowContacts > 0 && (
                  <span className="customer-avatar-chip customer-avatar-chip--more">+{overflowContacts}</span>
                )}
              </div>
            ) : null}
            pills={contactsLoading ? (
              <small className="customer-bento__loading">Loading saved contacts…</small>
            ) : summary.contactsCount === 0 ? (
              <div className="customer-bento__pills">
                <span className="customer-kpi-pill customer-kpi-pill--gold">Add a contact for faster booking</span>
              </div>
            ) : (
              <div className="customer-bento__pills">
                <span className="customer-kpi-pill customer-kpi-pill--gold">
                  {summary.distinctCitiesCount} {summary.distinctCitiesCount === 1 ? 'city' : 'cities'}
                </span>
                <span className="customer-kpi-pill">Quick select ready</span>
              </div>
            )}
          />
        )}
      </section>

      <div className="customer-charts">
        <StatusDonutChart
          requests={requests}
          loading={requestsLoading}
          error={requestsInitialError}
          onRetry={onRetryRequests}
        />
        <MonthlyActivityChart
          requests={requests}
          loading={requestsLoading}
          error={requestsInitialError}
          onRetry={onRetryRequests}
        />
      </div>
    </div>
  );
}
