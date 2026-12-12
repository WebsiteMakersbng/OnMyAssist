import { t, useLocale } from '../../i18n.js';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Close, Search, Sliders } from '../../components/Icons.jsx';
import { ActiveJobCard } from './JobCards.jsx';
import {
  clearSectionQueryParams,
  countAssignmentsInMonth,
  CURRENT_JOB_PARAM_KEYS,
  filterCurrentJobs,
  formatMonthOptionLabel,
  groupCurrentJobs,
  OUTCOME_LABELS,
  parseCurrentJobFilters,
  PAYMENT_FILTER_OPTIONS
} from './employeeUtils.js';

const CHIP_STATUSES = ['accepted', 'in_progress'];

export default function CurrentJobsPanel({ data, initialError, onRetry, jobs }) {
  useLocale();
  const location = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();

  const filters = parseCurrentJobFilters(params);
  const { active, counts, visible } = filterCurrentJobs(data?.active, filters);
  const offersInMonth = filters.month ? countAssignmentsInMonth(data, filters.month, ['pending']) : 0;
  const finishedInMonth = filters.month ? countAssignmentsInMonth(data, filters.month, ['history']) : 0;

  function applyParams(next) {
    const search = next.toString();
    navigate(
      { pathname: location.pathname, search: search ? `?${search}` : '', hash: location.hash },
      { replace: true, state: location.state }
    );
  }

  function changeParam(key, value) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    applyParams(next);
  }

  function resetFilters() {
    const { next } = clearSectionQueryParams(params, CURRENT_JOB_PARAM_KEYS);
    applyParams(next);
  }

  return (
    <section className="dash-section customer-subpage employee-panel employee-subpage employee-subpage--current" aria-busy={!data && !initialError}>
      <div className="admin-panel__head">
        <div>
          <h2>{t('currentJobs.subtitle')}</h2>
          <p>{t('currentJobs.hint')}</p>
        </div>
        {filters.hasActiveFilters && (
          <button type="button" className="btn btn--ghost btn--small" onClick={resetFilters}>
            {t('common.resetFilters')}
          </button>
        )}
      </div>

      {!data && initialError && (
        <div className="dashboard-feedback">
          <p className="alert" role="alert">{initialError}</p>
          <button type="button" className="btn btn--ghost btn--small" onClick={onRetry}>{t('common.tryAgain')}</button>
        </div>
      )}

      {!data && !initialError && (
        <p className="loading-note" role="status">{t('currentJobs.loading')}</p>
      )}

      {data && (
        <>
          <div className="dispatch-tools customer-toolbar">
            <label>
              {t('currentJobs.searchLabel')}
              <span className="customer-search-wrap">
                <Search size={16} />
                <input
                  type="search"
                  value={filters.qRaw}
                  placeholder={t('currentJobs.searchPlaceholder')}
                  onChange={(event) => changeParam('q', event.target.value.trim() ? event.target.value : '')}
                />
              </span>
            </label>
            <label>
              {t('currentBookings.paymentStatus')}
              <select
                value={filters.payment}
                onChange={(event) => changeParam('payment', event.target.value)}
              >
                {PAYMENT_FILTER_OPTIONS.map((option) => (
                  <option key={option.value || 'all'} value={option.value}>{option.label}</option>
                ))}
              </select>
            </label>
          </div>

          {filters.month && (
            <div className="customer-month-pill" role="status">
              <Sliders size={15} />
              <span>{t('common.monthColon')} <strong>{formatMonthOptionLabel(filters.month)}</strong></span>
              <button
                type="button"
                className="chip"
                onClick={() => changeParam('month', '')}
                aria-label={`${t('currentBookings.clearWord')} ${formatMonthOptionLabel(filters.month)} ${t('currentBookings.monthFilterTail')}`}
              >
                <Close size={14} /> {t('common.clearMonth')}
              </button>
              {offersInMonth > 0 && (
                <Link to={`/dashboard/employee/offers?month=${filters.month}`} className="admin-panel__link">
                  View {offersInMonth} new job {offersInMonth === 1 ? 'offer' : 'offers'} <ArrowRight size={14} />
                </Link>
              )}
              {finishedInMonth > 0 && (
                <Link to={`/dashboard/employee/history?month=${filters.month}`} className="admin-panel__link">
                  View {finishedInMonth} in history <ArrowRight size={14} />
                </Link>
              )}
            </div>
          )}

          <div className="filter-chips customer-chips" role="group" aria-label={t('currentJobs.statusFilterLabel')}>
            {['all', ...CHIP_STATUSES].map((status) => {
              const activeChip = (filters.status || 'all') === status;
              const label = status === 'all' ? t('common.all') : OUTCOME_LABELS[status];
              return (
                <button
                  key={status}
                  type="button"
                  className="chip"
                  data-stage={status}
                  aria-pressed={activeChip}
                  onClick={() => changeParam('status', status === 'all' ? '' : status)}
                >
                  <span>{label}</span>
                  <span className="chip__count">{counts[status] ?? 0}</span>
                </button>
              );
            })}
          </div>

          {active.length === 0 ? (
            <div className="customer-empty-card">
              <p className="dashboard-empty">{t('currentJobs.emptyText')}</p>
              <Link to="/dashboard/employee/offers" className="btn btn--small">
                {t('currentJobs.reviewOffers')} <ArrowRight size={15} />
              </Link>
            </div>
          ) : visible.length === 0 ? (
            <div className="customer-empty-card">
              <p className="dashboard-empty">{t('currentJobs.noMatch')}</p>
              <button type="button" className="btn btn--ghost btn--small" onClick={resetFilters}>
                {t('common.resetFilters')}
              </button>
            </div>
          ) : (
            <>
              {(() => {
                const groups = groupCurrentJobs(visible);
                const card = (item) => (
                  <ActiveJobCard
                    key={item.id}
                    item={item}
                    busy={jobs.busyId === item.id}
                    failure={jobs.actionError?.id === item.id ? jobs.actionError.message : ''}
                    onStart={(job) => jobs.act(job, 'start')}
                    onComplete={(job, body) => jobs.act(job, 'complete', body)}
                    onArrive={(job) => jobs.act(job, 'arrive')}
                    onAskDispatch={jobs.askDispatch}
                    onReportIssue={jobs.reportIssue}
                    onRequestCancel={(job, detail) => jobs.act(job, 'request-cancel', { detail })}
                    onShareLocation={jobs.shareLocation}
                  />
                );
                return (
                  <>
                    {groups.today.length > 0 && (
                      <section aria-labelledby="current-today-heading">
                        <h3 id="current-today-heading" className="current-group-heading">{t('currentJobs.today')}</h3>
                        <ul className="request-list">{groups.today.map(card)}</ul>
                      </section>
                    )}
                    {groups.upcoming.length > 0 && (
                      <section aria-labelledby="current-upcoming-heading">
                        <h3 id="current-upcoming-heading" className="current-group-heading">{t('currentJobs.upcoming')}</h3>
                        <ul className="request-list">{groups.upcoming.map(card)}</ul>
                      </section>
                    )}
                  </>
                );
              })()}
            </>
          )}
        </>
      )}
    </section>
  );
}
