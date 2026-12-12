import { t, useLocale } from '../../i18n.js';
import { Link } from 'react-router-dom';
import { Alert, ArrowRight, Check, Inbox, Users } from '../../components/Icons.jsx';
import { MonthlyActivityChart, StatusDonutChart } from './OverviewCharts.jsx';
import { initialsOf, summarizeOverview } from './customerUtils.js';

function ErrorMetricCard({ icon: Icon, label, message, onRetry, tone }) {
  useLocale();
  return (
    <article className={`admin-metric customer-bento customer-bento--${tone || 'current'} customer-metric-error`}>
      <div className="customer-bento__top">
        <span className="customer-bento__icon"><Icon size={19} /></span>
        <p className="customer-bento__label">{label}</p>
      </div>
      <p className="customer-metric-error__msg" role="alert">{message}</p>
      <button type="button" className="btn btn--ghost btn--small" onClick={onRetry}>{t('common.tryAgain')}</button>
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
  useLocale();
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
        <section className="customer-payment-banner" role="region" aria-label={t('overview.pendingPayment')}>
          <div className="customer-payment-banner__copy">
            <span className="customer-payment-banner__icon" aria-hidden="true"><Alert size={18} /></span>
            <div>
              <strong>
                {pendingPayments.length === 1
                  ? `${t('overview.pendingForPrefix')} ${firstPending.serviceName} (${firstPending.reference})`
                  : `${pendingPayments.length} ${t('overview.awaitingPaymentTail')}`}
              </strong>
              <p>{t('overview.completePaymentText')}</p>
            </div>
          </div>
          <Link to={`/dashboard/customer/current#booking-${firstPending.id}`} className="btn btn--small customer-banner-cta">
            {t('overview.completePayment')} <ArrowRight size={15} />
          </Link>
        </section>
      )}

      <section
        id="booking-summary"
        tabIndex={-1}
        className="admin-metrics dashboard-metrics--three"
        aria-label={t('overview.bookingSummary')}
        aria-busy={requestsLoading || contactsLoading}
      >
        {requestsInitialError ? (
          <ErrorMetricCard
            icon={Inbox}
            label={t('nav.currentBookings')}
            message={requestsInitialError}
            onRetry={onRetryRequests}
            tone="current"
          />
        ) : (
          <OverviewRedirectCard
            to="/dashboard/customer/current"
            icon={Inbox}
            label={t('nav.currentBookings')}
            value={requestsLoading ? null : summary.currentCount}
            tone="current"
            badge={!requestsLoading && summary.awaitingPaymentCount > 0 ? (
              <span className="customer-kpi-pill customer-kpi-pill--warn">
                {summary.awaitingPaymentCount} unpaid
              </span>
            ) : null}
            pills={requestsLoading ? (
              <small className="customer-bento__loading">{t('overview.loadingCurrent')}</small>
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
            label={t('nav.bookingHistory')}
            message={requestsInitialError}
            onRetry={onRetryRequests}
            tone="history"
          />
        ) : (
          <OverviewRedirectCard
            to="/dashboard/customer/history"
            icon={Check}
            label={t('nav.bookingHistory')}
            value={requestsLoading ? null : summary.historyCount}
            tone="history"
            badge={!requestsLoading && completionShare != null ? (
              <span className="customer-kpi-pill customer-kpi-pill--success">
                {completionShare}% completed
              </span>
            ) : null}
            pills={requestsLoading ? (
              <small className="customer-bento__loading">{t('overview.loadingPast')}</small>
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
            label={t('nav.savedContacts')}
            message={contactsErrorMessage || t('contacts.loadFailed')}
            onRetry={onRetryContacts}
            tone="contacts"
          />
        ) : (
          <OverviewRedirectCard
            to="/dashboard/customer/contacts"
            icon={Users}
            label={t('nav.savedContacts')}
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
              <small className="customer-bento__loading">{t('overview.loadingContacts')}</small>
            ) : summary.contactsCount === 0 ? (
              <div className="customer-bento__pills">
                <span className="customer-kpi-pill customer-kpi-pill--gold">{t('overview.addContactFast')}</span>
              </div>
            ) : (
              <div className="customer-bento__pills">
                <span className="customer-kpi-pill customer-kpi-pill--gold">
                  {summary.distinctCitiesCount} {summary.distinctCitiesCount === 1 ? 'city' : 'cities'}
                </span>
                <span className="customer-kpi-pill">{t('overview.quickSelectReady')}</span>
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
