import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Close, Search, Sliders } from '../../components/Icons.jsx';
import { ActiveJobCard } from './JobCards.jsx';
import {
  clearSectionQueryParams,
  countAssignmentsInMonth,
  CURRENT_JOB_PARAM_KEYS,
  filterCurrentJobs,
  formatMonthOptionLabel,
  OUTCOME_LABELS,
  parseCurrentJobFilters,
  PAYMENT_FILTER_OPTIONS
} from './employeeUtils.js';

const CHIP_STATUSES = ['accepted', 'in_progress'];

export default function CurrentJobsPanel({ data, initialError, onRetry, jobs }) {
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
          <h2>Accepted assignments and jobs in progress</h2>
          <p>Start a job when you begin, and mark it completed when done</p>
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
        <p className="loading-note" role="status">Loading your current jobs…</p>
      )}

      {data && (
        <>
          <div className="dispatch-tools customer-toolbar">
            <label>
              Search current jobs
              <span className="customer-search-wrap">
                <Search size={16} />
                <input
                  type="search"
                  value={filters.qRaw}
                  placeholder="Reference, area, customer, or rider"
                  onChange={(event) => changeParam('q', event.target.value.trim() ? event.target.value : '')}
                />
              </span>
            </label>
            <label>
              Payment status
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
              <span>Month: <strong>{formatMonthOptionLabel(filters.month)}</strong></span>
              <button
                type="button"
                className="chip"
                onClick={() => changeParam('month', '')}
                aria-label={`Clear ${formatMonthOptionLabel(filters.month)} month filter`}
              >
                <Close size={14} /> Clear month
              </button>
              {offersInMonth > 0 && (
                <Link to={`/dashboard/employee/offers?month=${filters.month}`} className="admin-panel__link">
                  View {offersInMonth} new {offersInMonth === 1 ? 'offer' : 'offers'} <ArrowRight size={14} />
                </Link>
              )}
              {finishedInMonth > 0 && (
                <Link to={`/dashboard/employee/history?month=${filters.month}`} className="admin-panel__link">
                  View {finishedInMonth} in history <ArrowRight size={14} />
                </Link>
              )}
            </div>
          )}

          <div className="filter-chips customer-chips" role="group" aria-label="Filter current jobs by status">
            {['all', ...CHIP_STATUSES].map((status) => {
              const activeChip = (filters.status || 'all') === status;
              const label = status === 'all' ? 'All' : OUTCOME_LABELS[status];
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
              <p className="dashboard-empty">Accept an offer to see it here.</p>
              <Link to="/dashboard/employee/offers" className="btn btn--small">
                Review new offers <ArrowRight size={15} />
              </Link>
            </div>
          ) : visible.length === 0 ? (
            <div className="customer-empty-card">
              <p className="dashboard-empty">No current jobs match these filters.</p>
              <button type="button" className="btn btn--ghost btn--small" onClick={resetFilters}>
                Reset filters
              </button>
            </div>
          ) : (
            <ul className="request-list">
              {visible.map((item) => (
                <ActiveJobCard
                  key={item.id}
                  item={item}
                  busy={jobs.busy}
                  failure={jobs.actionError?.id === item.id ? jobs.actionError.message : ''}
                  onStart={(job) => jobs.act(job, 'start')}
                  onComplete={(job) => jobs.act(job, 'complete')}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
