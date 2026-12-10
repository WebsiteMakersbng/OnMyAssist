import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Close, Search, Sliders } from '../../components/Icons.jsx';
import { OfferCard } from './JobCards.jsx';
import {
  clearSectionQueryParams,
  countAssignmentsInMonth,
  filterOffers,
  formatMonthOptionLabel,
  OFFERS_PARAM_KEYS,
  parseOffersFilters,
  PAYMENT_FILTER_OPTIONS
} from './employeeUtils.js';

function timeOf(value) {
  return new Date(value).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export default function OffersPanel({ data, initialError, onRetry, jobs, lastChecked }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();

  const filters = parseOffersFilters(params);
  const { pending, visible } = filterOffers(data?.pending, filters);
  const finishedInMonth = filters.month ? countAssignmentsInMonth(data, filters.month, ['history']) : 0;
  const currentInMonth = filters.month ? countAssignmentsInMonth(data, filters.month, ['active']) : 0;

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
    const { next } = clearSectionQueryParams(params, OFFERS_PARAM_KEYS);
    applyParams(next);
  }

  return (
    <section className="dash-section customer-subpage employee-panel employee-subpage" aria-busy={!data && !initialError}>
      <div className="admin-panel__head">
        <div>
          <h2>Assignments waiting for your answer</h2>
          <p>New offers dispatch assigned to you</p>
        </div>
        <span className="jobcheck muted">
          {lastChecked ? `Last checked ${timeOf(lastChecked)}` : 'Checking…'}
        </span>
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
        <p className="loading-note" role="status">Loading your job offers…</p>
      )}

      {data && (
        <>
          <div className="dispatch-tools customer-toolbar">
            <label>
              Search new offers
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
              {currentInMonth > 0 && (
                <Link to={`/dashboard/employee/current?month=${filters.month}`} className="admin-panel__link">
                  View {currentInMonth} current {currentInMonth === 1 ? 'job' : 'jobs'} <ArrowRight size={14} />
                </Link>
              )}
              {finishedInMonth > 0 && (
                <Link to={`/dashboard/employee/history?month=${filters.month}`} className="admin-panel__link">
                  View {finishedInMonth} in history <ArrowRight size={14} />
                </Link>
              )}
            </div>
          )}

          {pending.length === 0 ? (
            <div className="customer-empty-card">
              <p className="dashboard-empty">New offers will appear here when dispatch assigns you a job.</p>
              <Link to="/dashboard/employee/availability" className="btn btn--small">
                Manage availability <ArrowRight size={15} />
              </Link>
            </div>
          ) : visible.length === 0 ? (
            <div className="customer-empty-card">
              <p className="dashboard-empty">No new offers match these filters.</p>
              <button type="button" className="btn btn--ghost btn--small" onClick={resetFilters}>
                Reset filters
              </button>
            </div>
          ) : (
            <ul className="request-list">
              {visible.map((item) => (
                <OfferCard
                  key={item.id}
                  item={item}
                  busy={jobs.busy}
                  failure={jobs.actionError?.id === item.id ? jobs.actionError.message : ''}
                  onAccept={(job) => jobs.act(job, 'accept')}
                  onDecline={(job, note) => jobs.act(job, 'decline', { note })}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
