import { t, useLocale } from '../../i18n.js';
import { Link } from 'react-router-dom';
import DonutChart from '../shared/charts/DonutChart.jsx';
import MonthlyBars from '../shared/charts/MonthlyBars.jsx';
import { buildMonthlyBarData, buildStatusDonutData } from './customerUtils.js';

// Persona wrappers (AUD-056): the customer data builders and copy stay
// here; rendering lives in dashboards/shared/charts. Slice clicks pin
// the spotlight (AUD-057) and legend links navigate, as before.
export function StatusDonutChart({ requests, loading, error, onRetry }) {
  useLocale();
  const { total, slices } = buildStatusDonutData(requests);
  return (
    <DonutChart
      title={t('charts.bookingStatus')}
      subtitle={t('charts.allByStage')}
      headerLinkTo="/dashboard/customer/current"
      headerLinkLabel={t('nav.currentBookings')}
      loading={loading}
      error={error}
      onRetry={onRetry}
      loadingLabel={t('charts.loadingStatus')}
      emptyText={t('charts.noBookingsStatus')}
      emptyActionTo="/book"
      emptyActionLabel={t('customerShell.bookAService')}
      total={total}
      slices={slices.map((slice) => ({ ...slice, key: slice.status, stage: slice.status }))}
      totalSingular={t('charts.totalBooking')}
      totalPlural={t('charts.totalBookings')}
      openKeys={['new', 'assigned', 'accepted', 'in_progress']}
      openLabel={t('customerShell.activeWord')}
      nounSingular={t('charts.bookingWord')}
      nounPlural={t('charts.bookingsWord')}
      legendLabel={t('charts.countsByStatus')}
    />
  );
}

const SERIES_OPTIONS = [
  { id: 'all', label: t('common.all') },
  { id: 'active', label: t('charts.active') },
  { id: 'completed', label: t('status.completed') },
  { id: 'cancelled', label: t('status.cancelled') }
];

function seriesCount(month, series) {
  if (series === 'active') return month.active;
  if (series === 'completed') return month.completed;
  if (series === 'cancelled') return month.cancelled;
  return month.total;
}

export function MonthlyActivityChart({ requests, loading, error, onRetry }) {
  useLocale();
  const totalBookings = requests?.length ?? 0;
  const { months, inWindowTotal, hasOlderBookingsOnly } = buildMonthlyBarData(requests);

  return (
    <MonthlyBars
      title={t('charts.monthlyActivity')}
      subtitle={t('charts.last6Months')}
      headerLinkTo="/dashboard/customer/history"
      headerLinkLabel={t('nav.bookingHistory')}
      loading={loading}
      error={error}
      onRetry={onRetry}
      loadingLabel={t('charts.loadingMonthly')}
      emptyText={t('charts.noBookingsMonthly')}
      emptyActionTo="/book"
      emptyActionLabel={t('customerShell.bookAService')}
      totalCount={totalBookings}
      months={months}
      inWindowTotal={inWindowTotal}
      hasOlderOnly={hasOlderBookingsOnly}
      olderNoticeText={t('charts.noneLast6')}
      seriesOptions={SERIES_OPTIONS}
      getSeriesCount={seriesCount}
      gradientForSeries={(series) => (series === 'active' ? 'active' : series === 'cancelled' ? 'cancelled' : 'highlight')}
      heroLabel={(series, count) => (series === 'all'
        ? `${count === 1 ? t('charts.bookingWord') : t('charts.bookingsWord')} ${t('charts.in6Months')}`
        : `${series === 'active' ? t('charts.activeLower') : series === 'completed' ? t('charts.completedLower') : t('charts.cancelledLower')} ${count === 1 ? t('charts.bookingWord') : t('charts.bookingsWord')} ${t('charts.in6Months')}`)}
      seriesGroupLabel={t('charts.spotlightSeries')}
      barNounSingular={t('charts.tripWord')}
      barNounPlural={t('charts.tripsWord')}
      monthsLinkLabel={t('charts.monthlyLinks')}
      monthLinkText={(month) => `${month.total === 1 ? t('charts.bookingWord') : t('charts.bookingsWord')} ${t('charts.inWord')} ${month.fullLabel}: ${month.active} ${t('charts.activeLower')}, ${month.completed} ${t('charts.completedLower')}, ${month.cancelled} ${t('charts.cancelledLower')}`}
      renderBreakdown={(allMonths) => (allMonths.some((month) => month.finished > 0 && month.active > 0) ? (
        <p className="customer-months__breakdown">
          {allMonths
            .filter((month) => month.finished > 0 && month.active > 0)
            .map((month, index) => (
              <span key={month.key}>
                {index > 0 && ' · '}
                {month.label}:{' '}
                <Link
                  to={month.currentTo}
                  className="customer-months__active"
                  aria-label={`${month.active} ${t('charts.activeBookingsIn')} ${month.fullLabel}`}
                >
                  {month.active} {t('charts.activeLower')}
                </Link>
              </span>
            ))}
        </p>
      ) : null)}
      tooltipText={(activeMonth, windowTotal, total) => (activeMonth
        ? `${activeMonth.fullLabel}: ${activeMonth.total} ${t('charts.totalWord2')} · ${activeMonth.active} ${t('charts.activeLower')}, ${activeMonth.completed} ${t('charts.completedLower')}, ${activeMonth.cancelled} ${t('charts.cancelledLower')}`
        : `${t('charts.showingWord')} ${windowTotal} ${windowTotal === 1 ? t('charts.bookingWord') : t('charts.bookingsWord')} ${t('charts.acrossLast6Tail')} ${total} ${t('charts.totalDot')}`)}
    />
  );
}
