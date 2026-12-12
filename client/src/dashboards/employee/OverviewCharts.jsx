import { t, useLocale } from '../../i18n.js';
import { Link } from 'react-router-dom';
import DonutChart from '../shared/charts/DonutChart.jsx';
import MonthlyBars from '../shared/charts/MonthlyBars.jsx';
import { buildMonthlyAssignmentData, buildOutcomeDonutData } from './employeeUtils.js';

// Persona wrappers (AUD-056): the driver data builders and copy stay
// here; rendering lives in dashboards/shared/charts. Slice clicks pin
// the spotlight (AUD-057) and legend links navigate, as before.
export function OutcomeDonutChart({ data, loading, error, onRetry }) {
  useLocale();
  const { total, slices } = buildOutcomeDonutData(data);
  return (
    <DonutChart
      title={t('empCharts.assignmentStatus')}
      subtitle={t('empCharts.allByOutcome')}
      headerLinkTo="/dashboard/employee/offers"
      headerLinkLabel={t('nav.newJobOffers')}
      loading={loading}
      error={error}
      onRetry={onRetry}
      loadingLabel={t('empCharts.loadingStatus')}
      emptyText={t('empCharts.noAssignmentsStatus')}
      emptyActionTo="/dashboard/employee/availability"
      emptyActionLabel={t('employeeShell.manageAvailability')}
      total={total}
      slices={slices.map((slice) => ({ ...slice, key: slice.outcome }))}
      totalSingular={t('empCharts.totalAssignment')}
      totalPlural={t('empCharts.totalAssignments')}
      openKeys={['offers', 'accepted', 'in_progress']}
      openLabel="open"
      nounSingular={t('empCharts.assignmentWord')}
      nounPlural={t('empCharts.assignmentsWord')}
      legendLabel={t('empCharts.countsByOutcome')}
    />
  );
}

const SERIES_OPTIONS = [
  { id: 'all', label: t('common.all') },
  { id: 'open', label: t('openJobs.openWord') },
  { id: 'completed', label: t('status.completed') },
  { id: 'closed', label: t('empCharts.closedOut') }
];

function seriesCount(month, series) {
  if (series === 'open') return month.open;
  if (series === 'completed') return month.completed;
  if (series === 'closed') return month.closed;
  return month.total;
}

export function MonthlyAssignmentChart({ data, loading, error, onRetry }) {
  useLocale();
  const totalAssignments = data
    ? (data.pending?.length ?? 0) + (data.active?.length ?? 0) + (data.history?.length ?? 0)
    : 0;
  const { months, inWindowTotal, hasOlderAssignmentsOnly } = buildMonthlyAssignmentData(data);

  return (
    <MonthlyBars
      title={t('charts.monthlyActivity')}
      subtitle={t('empCharts.last6Months')}
      headerLinkTo="/dashboard/employee/history"
      headerLinkLabel={t('nav.jobHistory')}
      loading={loading}
      error={error}
      onRetry={onRetry}
      loadingLabel={t('charts.loadingMonthly')}
      emptyText={t('empCharts.noAssignmentsMonthly')}
      emptyActionTo="/dashboard/employee/availability"
      emptyActionLabel={t('employeeShell.manageAvailability')}
      totalCount={totalAssignments}
      months={months}
      inWindowTotal={inWindowTotal}
      hasOlderOnly={hasOlderAssignmentsOnly}
      olderNoticeText={t('empCharts.noneLast6')}
      seriesOptions={SERIES_OPTIONS}
      getSeriesCount={seriesCount}
      gradientForSeries={(series) => (series === 'open' ? 'active' : series === 'closed' ? 'cancelled' : 'highlight')}
      heroLabel={(series, count) => (series === 'all'
        ? `${count === 1 ? t('empCharts.assignmentWord') : t('empCharts.assignmentsWord')} ${t('charts.in6Months')}`
        : `${series === 'open' ? t('empCharts.openLower') : series === 'completed' ? t('charts.completedLower') : t('empCharts.closedOutLower')} ${count === 1 ? t('empCharts.assignmentWord') : t('empCharts.assignmentsWord')} ${t('charts.in6Months')}`)}
      seriesGroupLabel={t('empCharts.spotlightSeries')}
      barNounSingular={t('empCharts.jobWord')}
      barNounPlural={t('empCharts.jobsWord')}
      monthsLinkLabel={t('empCharts.monthlyLinks')}
      monthLinkText={(month) => `${month.total === 1 ? t('empCharts.assignmentWord') : t('empCharts.assignmentsWord')} ${t('charts.inWord')} ${month.fullLabel}: ${month.open} ${t('empCharts.openLower')}, ${month.completed} ${t('charts.completedLower')}, ${month.closed} ${t('empCharts.closedOutLower')}`}
      renderBreakdown={(allMonths) => (allMonths.some((month) => (month.offersTo && month.to !== month.offersTo) || (month.currentTo && month.to !== month.currentTo)) ? (
        <p className="customer-months__breakdown">
          {allMonths
            .filter((month) => (month.offersTo && month.to !== month.offersTo) || (month.currentTo && month.to !== month.currentTo))
            .map((month, index) => (
              <span key={month.key}>
                {index > 0 && ' · '}
                {month.label}:{' '}
                {month.offersTo && month.to !== month.offersTo && (
                  <>
                    <Link
                      to={month.offersTo}
                      className="customer-months__active"
                      aria-label={`${month.offers} ${t('empCharts.newOffersIn')} ${month.fullLabel}`}
                    >
                      {month.offers} {t('empCharts.jobWord')} {month.offers === 1 ? t('empCharts.offerWord') : t('empCharts.offersWord')}
                    </Link>
                    {month.currentTo && month.to !== month.currentTo && ' · '}
                  </>
                )}
                {month.currentTo && month.to !== month.currentTo && (
                  <Link
                    to={month.currentTo}
                    className="customer-months__active"
                    aria-label={`${month.current} ${t('empCharts.currentJobsIn')} ${month.fullLabel}`}
                  >
                    {month.current} {t('empCharts.currentLower')}
                  </Link>
                )}
              </span>
            ))}
        </p>
      ) : null)}
      tooltipText={(activeMonth, windowTotal, total) => (activeMonth
        ? `${activeMonth.fullLabel}: ${activeMonth.total} ${t('charts.totalWord2')} · ${activeMonth.open} ${t('empCharts.openLower')}, ${activeMonth.completed} ${t('charts.completedLower')}, ${activeMonth.closed} ${t('empCharts.closedOutLower')}`
        : `${t('charts.showingWord')} ${windowTotal} ${windowTotal === 1 ? t('empCharts.assignmentWord') : t('empCharts.assignmentsWord')} ${t('charts.acrossLast6Tail')} ${total} ${t('charts.totalDot')}`)}
    />
  );
}
