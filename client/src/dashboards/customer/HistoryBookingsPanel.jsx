import { t, useLocale } from '../../i18n.js';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Search } from '../../components/Icons.jsx';
import CustomerBookingCard from './CustomerBookingCard.jsx';
import {
  clearSectionQueryParams,
  filterHistoryBookings,
  formatMonthOptionLabel,
  HISTORY_PARAM_KEYS,
  HISTORY_STATUSES,
  parseHistoryFilters,
  STATUS_LABELS
} from './customerUtils.js';

export default function HistoryBookingsPanel({
  requests,
  initialError,
  onRetry,
  payment,
  token,
  hasMoreRequests = false,
  loadingMoreRequests = false,
  onLoadMoreRequests
}) {
  useLocale();
  const location = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();

  const filters = parseHistoryFilters(params);
  const { finished, counts, visible, monthOptions, activeInSelectedMonth } = filterHistoryBookings(requests, filters);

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
    const { next } = clearSectionQueryParams(params, HISTORY_PARAM_KEYS);
    applyParams(next);
  }

  return (
    <section className="dash-section customer-subpage" aria-busy={!requests && !initialError}>
      <div className="admin-panel__head">
        <div>
          <h2>{t('history.title')}</h2>
          <p>{t('history.subtitle')}</p>
        </div>
        {filters.hasActiveFilters && (
          <button type="button" className="btn btn--ghost btn--small" onClick={resetFilters}>
            {t('common.resetFilters')}
          </button>
        )}
      </div>

      {!requests && initialError && (
        <div className="dashboard-feedback">
          <p className="alert" role="alert">{initialError}</p>
          <button type="button" className="btn btn--ghost btn--small" onClick={onRetry}>{t('common.tryAgain')}</button>
        </div>
      )}

      {!requests && !initialError && (
        <p className="loading-note" role="status">{t('history.loading')}</p>
      )}

      {requests && (
        <>
          <div className="dispatch-tools customer-toolbar">
            <label>
              {t('history.searchLabel')}
              <span className="customer-search-wrap">
                <Search size={16} />
                <input
                  type="search"
                  value={filters.qRaw}
                  placeholder={t('currentBookings.searchPlaceholder')}
                  onChange={(event) => changeParam('q', event.target.value.trim() ? event.target.value : '')}
                />
              </span>
            </label>
            <label>
              {t('common.month')}
              <select
                value={filters.month}
                onChange={(event) => changeParam('month', event.target.value)}
              >
                <option value="">{t('common.allMonths')}</option>
                {monthOptions.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </label>
          </div>

          {filters.month && activeInSelectedMonth > 0 && (
            <p className="customer-month-pill" role="status">
              <span>
                You also have {activeInSelectedMonth} active {activeInSelectedMonth === 1 ? t('charts.bookingWord') : t('charts.bookingsWord')} in {formatMonthOptionLabel(filters.month)}.
              </span>
              <Link to={`/dashboard/customer/current?month=${filters.month}`} className="admin-panel__link">
                {t('history.viewCurrent')} <ArrowRight size={14} />
              </Link>
            </p>
          )}

          <div className="filter-chips customer-chips" role="group" aria-label={t('history.statusFilterLabel')}>
            {['all', ...HISTORY_STATUSES].map((status) => {
              const activeChip = (filters.status || 'all') === status;
              const label = status === 'all' ? t('common.all') : STATUS_LABELS[status];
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

          {finished.length === 0 && !filters.hasActiveFilters ? (
            <div className="customer-empty-card">
              <p className="dashboard-empty">{t('history.emptyText')}</p>
              <Link to="/book" className="btn btn--small">{t('customerShell.bookAService')} <ArrowRight size={15} /></Link>
            </div>
          ) : visible.length === 0 ? (
            <div className="customer-empty-card">
              <p className="dashboard-empty">{t('history.noMatch')}</p>
              <button type="button" className="btn btn--ghost btn--small" onClick={resetFilters}>
                {t('common.resetFilters')}
              </button>
            </div>
          ) : (
            <ul className="customer-bookings">
              {visible.map((request) => (
                <CustomerBookingCard key={request.id} request={request} payment={payment} token={token} onChanged={onRetry} />
              ))}
            </ul>
          )}
          {hasMoreRequests && onLoadMoreRequests && (
            <div className="load-more-row">
              <button type="button" className="btn btn--ghost btn--small" disabled={loadingMoreRequests}
                onClick={onLoadMoreRequests}>
                {loadingMoreRequests ? t('history.loadingMore') : t('history.loadMore')}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
