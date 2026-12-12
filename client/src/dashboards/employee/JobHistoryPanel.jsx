import { t, useLocale } from '../../i18n.js';
import { useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../api.js';
import { useAuth } from '../../auth/AuthContext.jsx';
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

const CHIP_STATUSES = [t('chart.completedLower'), t('jobHistory.declinedWord'), 'withdrawn'];

export default function JobHistoryPanel({ data, initialError, onRetry }) {
  useLocale();
  const location = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { token } = useAuth();
  const [extraHistory, setExtraHistory] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState('');

  const filters = parseHistoryJobFilters(params);
  const mergedData = data
    ? {
        ...data,
        history: [
          ...(data.history ?? []),
          ...extraHistory.filter((extra) => !(data.history ?? []).some((item) => item.id === extra.id))
        ],
        nextCursor: nextCursor ?? data.nextCursor ?? null
      }
    : data;
  const { history, counts, visible, monthOptions, openInSelectedMonth } = filterJobHistory(mergedData, filters);
  const historyDays = data?.historyDays ?? 30;
  const lifetime = data?.lifetime;

  async function loadMore() {
    const cursor = nextCursor ?? data?.nextCursor;
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    setLoadMoreError('');
    try {
      const query = new URLSearchParams({
        limit: String(data?.limit ?? 100),
        cursor,
        historyDays: String(historyDays)
      });
      const result = await api(`/employee/assignments?${query}`, { token });
      setExtraHistory((current) => [...current, ...(result.history ?? [])]);
      setNextCursor(result.nextCursor ?? null);
    } catch (failure) {
      setLoadMoreError(failure.message || t('jobHistory.loadMoreFailed'));
    } finally {
      setLoadingMore(false);
    }
  }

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
          <h2>{t('jobHistory.title')}</h2>
          <p>{t('jobHistory.subtitle')}</p>
          {data && (
            <p className="hint" role="status">
              {historyDays > 0 ? `${t('jobHistory.lastWord')} ${historyDays} ${t('card.daysWord')}` : t('jobHistory.allHistory')}
              {lifetime ? `· ${t('jobHistory.lifetimePrefix')} ${lifetime.completedCount} ${t('charts.completedLower')} · ${lifetime.declinedCount} ${t('jobHistory.declinedWord')}` : ''}
            </p>
          )}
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
        <p className="loading-note" role="status">{t('jobHistory.loading')}</p>
      )}

      {data && (
        <>
          <div className="dispatch-tools customer-toolbar">
            <label>
              {t('jobHistory.searchLabel')}
              <span className="customer-search-wrap">
                <Search size={16} />
                <input
                  type="search"
                  value={filters.qRaw}
                  placeholder={t('jobHistory.searchPlaceholder')}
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

          {filters.month && openInSelectedMonth > 0 && (
            <p className="customer-month-pill" role="status">
              <span>
                You also have {openInSelectedMonth} open {openInSelectedMonth === 1 ? t('empCharts.assignmentWord') : t('empCharts.assignmentsWord')} in {formatMonthOptionLabel(filters.month)}.
              </span>
              <Link to={`/dashboard/employee/current?month=${filters.month}`} className="admin-panel__link">
                {t('employeeShell.viewCurrentJobs')} <ArrowRight size={14} />
              </Link>
            </p>
          )}

          <div className="filter-chips customer-chips" role="group" aria-label={t('jobHistory.outcomeFilterLabel')}>
            {['all', ...CHIP_STATUSES].map((status) => {
              const activeChip = (filters.status || 'all') === status;
              const label = status === 'all' ? t('common.all') : OUTCOME_LABELS[status];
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
              <p className="dashboard-empty">{t('jobHistory.emptyText')}</p>
            </div>
          ) : visible.length === 0 ? (
            <div className="customer-empty-card">
              <p className="dashboard-empty">{t('jobHistory.noMatch')}</p>
              <button type="button" className="btn btn--ghost btn--small" onClick={resetFilters}>
                {t('common.resetFilters')}
              </button>
            </div>
          ) : (
            <>
              <ul className="request-list">
                {visible.map((item) => (
                  <HistoryJobCard key={item.id} item={item} />
                ))}
              </ul>
              {(nextCursor ?? data.nextCursor) && (
                <div className="jobactions">
                  <button type="button" className="btn btn--ghost btn--small" onClick={loadMore} disabled={loadingMore}>
                    {loadingMore ? t('common.loadingEllipsis') : t('jobHistory.loadMore')}
                  </button>
                  {loadMoreError && <span className="alert" role="alert">{loadMoreError}</span>}
                </div>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
