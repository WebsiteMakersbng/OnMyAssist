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
  payment
}) {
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
          <h2>Past trips</h2>
          <p>Completed and cancelled bookings in newest first order</p>
        </div>
        {filters.hasActiveFilters && (
          <button type="button" className="btn btn--ghost btn--small" onClick={resetFilters}>
            Reset filters
          </button>
        )}
      </div>

      {!requests && initialError && (
        <div className="dashboard-feedback">
          <p className="alert" role="alert">{initialError}</p>
          <button type="button" className="btn btn--ghost btn--small" onClick={onRetry}>Try again</button>
        </div>
      )}

      {!requests && !initialError && (
        <p className="loading-note" role="status">Loading your booking history…</p>
      )}

      {requests && (
        <>
          <div className="dispatch-tools customer-toolbar">
            <label>
              Search history
              <span className="customer-search-wrap">
                <Search size={16} />
                <input
                  type="search"
                  value={filters.qRaw}
                  placeholder="Reference, address, rider, or driver"
                  onChange={(event) => changeParam('q', event.target.value.trim() ? event.target.value : '')}
                />
              </span>
            </label>
            <label>
              Month
              <select
                value={filters.month}
                onChange={(event) => changeParam('month', event.target.value)}
              >
                <option value="">All months</option>
                {monthOptions.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </label>
          </div>

          {filters.month && activeInSelectedMonth > 0 && (
            <p className="customer-month-pill" role="status">
              <span>
                You also have {activeInSelectedMonth} active {activeInSelectedMonth === 1 ? 'booking' : 'bookings'} in {formatMonthOptionLabel(filters.month)}.
              </span>
              <Link to={`/dashboard/customer/current?month=${filters.month}`} className="admin-panel__link">
                View current bookings <ArrowRight size={14} />
              </Link>
            </p>
          )}

          <div className="filter-chips customer-chips" role="group" aria-label="Filter booking history by status">
            {['all', ...HISTORY_STATUSES].map((status) => {
              const activeChip = (filters.status || 'all') === status;
              const label = status === 'all' ? 'All' : STATUS_LABELS[status];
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
              <p className="dashboard-empty">You have no past bookings.</p>
              <Link to="/book" className="btn btn--small">Book a service <ArrowRight size={15} /></Link>
            </div>
          ) : visible.length === 0 ? (
            <div className="customer-empty-card">
              <p className="dashboard-empty">No past bookings match these filters.</p>
              <button type="button" className="btn btn--ghost btn--small" onClick={resetFilters}>
                Reset filters
              </button>
            </div>
          ) : (
            <ul className="customer-bookings">
              {visible.map((request) => (
                <CustomerBookingCard key={request.id} request={request} payment={payment} />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
