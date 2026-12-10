import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Search } from '../../components/Icons.jsx';
import { HistoryJobCard } from './JobCards.jsx';
import {
  clearSectionQueryParams,
  filterJobHistory,
  formatMonthOptionLabel,
  HISTORY_JOB_PARAM_KEYS,
  OUTCOME_LABELS,
  OUTCOME_STAGE,
  parseHistoryJobFilters
} from './employeeUtils.js';

const CHIP_STATUSES = ['completed', 'declined', 'withdrawn'];

export default function JobHistoryPanel({ data, initialError, onRetry }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();

  const filters = parseHistoryJobFilters(params);
  const { history, counts, visible, monthOptions, openInSelectedMonth } = filterJobHistory(data, filters);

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
    const { next } = clearSectionQueryParams(params, HISTORY_JOB_PARAM_KEYS);
    applyParams(next);
  }

  return (
    <section className="dash-section customer-subpage employee-panel employee-subpage" aria-busy={!data && !initialError}>
      <div className="admin-panel__head">
        <div>
          <h2>Past assignments and your replies</h2>
          <p>Completed jobs, declined offers, and withdrawn offers</p>
        </div>
        {filters.hasActiveFilters && (
          <button type="button" className="btn btn--ghost btn--small" onClick={resetFilters}>
            Reset filters
          </button>
        )}
      </div>

      {!data && initialError && (
        <div className="dashboard-feedback">
          <p className="alert" role="alert">{initialError}</p>
          <button type="button" className="btn btn--ghost btn--small" onClick={onRetry}>Try again</button>
        </div>
      )}

      {!data && !initialError && (
        <p className="loading-note" role="status">Loading your job history…</p>
      )}

      {data && (
        <>
          <div className="dispatch-tools customer-toolbar">
            <label>
              Search job history
              <span className="customer-search-wrap">
                <Search size={16} />
                <input
                  type="search"
                  value={filters.qRaw}
                  placeholder="Reference, area, customer, or address"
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

          {filters.month && openInSelectedMonth > 0 && (
            <p className="customer-month-pill" role="status">
              <span>
                You also have {openInSelectedMonth} open {openInSelectedMonth === 1 ? 'assignment' : 'assignments'} in {formatMonthOptionLabel(filters.month)}.
              </span>
              <Link to={`/dashboard/employee/current?month=${filters.month}`} className="admin-panel__link">
                View current jobs <ArrowRight size={14} />
              </Link>
            </p>
          )}

          <div className="filter-chips customer-chips" role="group" aria-label="Filter job history by outcome">
            {['all', ...CHIP_STATUSES].map((status) => {
              const activeChip = (filters.status || 'all') === status;
              const label = status === 'all' ? 'All' : OUTCOME_LABELS[status];
              return (
                <button
                  key={status}
                  type="button"
                  className="chip"
                  data-stage={OUTCOME_STAGE[status]}
                  aria-pressed={activeChip}
                  onClick={() => changeParam('status', status === 'all' ? '' : status)}
                >
                  <span>{label}</span>
                  <span className="chip__count">{counts[status] ?? 0}</span>
                </button>
              );
            })}
          </div>

          {history.length === 0 && !filters.hasActiveFilters ? (
            <div className="customer-empty-card">
              <p className="dashboard-empty">Past assignments will appear here.</p>
            </div>
          ) : visible.length === 0 ? (
            <div className="customer-empty-card">
              <p className="dashboard-empty">No past assignments match these filters.</p>
              <button type="button" className="btn btn--ghost btn--small" onClick={resetFilters}>
                Reset filters
              </button>
            </div>
          ) : (
            <ul className="request-list">
              {visible.map((item) => (
                <HistoryJobCard key={item.id} item={item} />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
