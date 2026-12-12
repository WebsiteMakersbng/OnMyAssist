import { t, useLocale } from '../../i18n.js';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Close, Search, Sliders } from '../../components/Icons.jsx';
import CustomerBookingCard from './CustomerBookingCard.jsx';
import {
  clearSectionQueryParams,
  CURRENT_PARAM_KEYS,
  CURRENT_STATUSES,
  filterCurrentBookings,
  formatMonthOptionLabel,
  isFinished,
  kolkataMonthKey,
  parseCurrentFilters,
  PAYMENT_FILTER_OPTIONS,
  STATUS_LABELS
} from './customerUtils.js';

export default function CurrentBookingsPanel({
  requests,
  submitted,
  initialError,
  onRetry,
  payment,
  token
}) {
  useLocale();
  const location = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();

  const displayed = requests ?? (submitted ? [submitted] : null);
  const filters = parseCurrentFilters(params);
  const { active, counts, visible } = filterCurrentBookings(displayed, filters);
  const finishedInMonth = filters.month
    ? (displayed ?? []).filter((request) => isFinished(request) && kolkataMonthKey(request.createdAt) === filters.month).length
    : 0;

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
    const { next } = clearSectionQueryParams(params, CURRENT_PARAM_KEYS);
    applyParams(next);
  }

  return (
    <section className="dash-section customer-subpage" aria-busy={!displayed && !initialError}>
      {submitted && (
        <div className="success customer-submitted" role="status">
          <h2>{submitted.paymentMethod ? t('currentBookings.bookingSaved') : t('currentBookings.requestSent')}</h2>
          <p>
            {submitted.paymentMethod === 'online'
              ? t('currentBookings.savedText')
              : `${t('currentBookings.confirmPrefix')} ${submitted.serviceName.toLowerCase()} ${t('currentBookings.bookingWord')}`}
          </p>
          <span className="success__ref">Reference {submitted.reference}</span>
        </div>
      )}

      <div className="admin-panel__head">
        <div>
          <h2>{t('currentBookings.title')}</h2>
          <p>{t('currentBookings.subtitle')}</p>
        </div>
        {filters.hasActiveFilters && (
          <button type="button" className="btn btn--ghost btn--small" onClick={resetFilters}>
            {t('common.resetFilters')}
          </button>
        )}
      </div>

      {!displayed && initialError && (
        <div className="dashboard-feedback">
          <p className="alert" role="alert">{initialError}</p>
          <button type="button" className="btn btn--ghost btn--small" onClick={onRetry}>{t('common.tryAgain')}</button>
        </div>
      )}

      {!displayed && !initialError && (
        <p className="loading-note" role="status">{t('currentBookings.loading')}</p>
      )}

      {displayed && (
        <>
          <div className="dispatch-tools customer-toolbar">
            <label>
              {t('currentBookings.searchLabel')}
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
              {finishedInMonth > 0 && (
                <Link to={`/dashboard/customer/history?month=${filters.month}`} className="admin-panel__link">
                  View {finishedInMonth} in history <ArrowRight size={14} />
                </Link>
              )}
            </div>
          )}

          <div className="filter-chips customer-chips" role="group" aria-label={t('currentBookings.statusFilterLabel')}>
            {['all', ...CURRENT_STATUSES].map((status) => {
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

          {active.length === 0 ? (
            <div className="customer-empty-card">
              <p className="dashboard-empty">{t('currentBookings.emptyText')}</p>
              <Link to="/book" className="btn btn--small">{t('customerShell.bookAService')} <ArrowRight size={15} /></Link>
            </div>
          ) : visible.length === 0 ? (
            <div className="customer-empty-card">
              <p className="dashboard-empty">{t('currentBookings.noMatch')}</p>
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
        </>
      )}
    </section>
  );
}
