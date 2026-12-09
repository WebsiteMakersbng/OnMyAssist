import { useId, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight } from '../../components/Icons.jsx';
import { buildMonthlyBarData, buildStatusDonutData } from './customerUtils.js';

const RADIUS = 74;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export function StatusDonutChart({ requests, loading, error, onRetry }) {
  const navigate = useNavigate();
  const [activeStatus, setActiveStatus] = useState(null);
  const { total, slices } = buildStatusDonutData(requests);
  const activeSlice = slices.find((slice) => slice.status === activeStatus) ?? null;

  const activeCount = slices
    .filter((slice) => ['new', 'assigned', 'accepted', 'in_progress'].includes(slice.status))
    .reduce((sum, slice) => sum + slice.count, 0);
  const completedCount = slices.find((slice) => slice.status === 'completed')?.count ?? 0;

  let offset = 0;
  const arcs = slices
    .filter((slice) => slice.count > 0)
    .map((slice) => {
      const length = total > 0 ? (slice.count / total) * CIRCUMFERENCE : 0;
      const arc = { ...slice, length, offset };
      offset += length;
      return arc;
    });

  return (
    <section className="admin-panel customer-chart-panel customer-donut-panel" aria-busy={loading}>
      <div className="admin-panel__head">
        <div>
          <h2>Booking status</h2>
          <p>All bookings by current stage</p>
        </div>
        <Link to="/dashboard/customer/current" className="admin-panel__link">
          Current bookings <ArrowRight size={15} />
        </Link>
      </div>

      {loading && (
        <div className="customer-chart-skeleton" role="status">
          <span className="customer-chart-skeleton__ring" aria-hidden="true" />
          <p className="muted">Loading booking status chart…</p>
        </div>
      )}

      {!loading && error && (
        <div className="dashboard-feedback">
          <p className="alert" role="alert">{error}</p>
          <button type="button" className="btn btn--ghost btn--small" onClick={onRetry}>Try again</button>
        </div>
      )}

      {!loading && !error && total === 0 && (
        <div className="customer-chart-empty">
          <p className="dashboard-empty">No bookings yet. Your status breakdown will appear here once you book a trip.</p>
          <Link to="/book" className="btn btn--small">Book a service <ArrowRight size={15} /></Link>
        </div>
      )}

      {!loading && !error && total > 0 && (
        <>
          <div className="customer-chart-hero">
            <div className="customer-chart-hero__stat">
              <strong>{total}</strong>
              <span>{total === 1 ? 'total booking' : 'total bookings'}</span>
            </div>
            <div className="customer-chart-hero__pills">
              <span className="customer-kpi-pill customer-kpi-pill--info">{activeCount} active</span>
              <span className="customer-kpi-pill customer-kpi-pill--success">{completedCount} completed</span>
            </div>
          </div>

          <div className="customer-donut">
            <div className="customer-donut__visual">
              <svg viewBox="0 0 200 200" width="200" height="200" aria-hidden="true">
                <circle className="customer-donut__halo" cx="100" cy="100" r={RADIUS} />
                <circle className="customer-donut__track" cx="100" cy="100" r={RADIUS} />
                {arcs.map((arc) => (
                  <circle
                    key={arc.status}
                    cx="100"
                    cy="100"
                    r={RADIUS}
                    data-stage={arc.status}
                    data-active={activeStatus === arc.status}
                    className="customer-donut__slice"
                    strokeDasharray={`${arc.length} ${Math.max(0, CIRCUMFERENCE - arc.length)}`}
                    strokeDashoffset={-arc.offset}
                    transform="rotate(-90 100 100)"
                    onMouseEnter={() => setActiveStatus(arc.status)}
                    onMouseLeave={() => setActiveStatus(null)}
                    onClick={() => navigate(arc.to)}
                  />
                ))}
              </svg>
              <div className="customer-donut__center">
                <strong>{activeSlice ? activeSlice.count : total}</strong>
                <span>{activeSlice ? activeSlice.label : (total === 1 ? 'booking' : 'bookings')}</span>
              </div>
            </div>

            <ul className="customer-donut__legend" aria-label="Booking counts by status">
              {slices.map((slice) => (
                <li key={slice.status} data-stage={slice.status}>
                  <Link
                    to={slice.to}
                    className="customer-donut__item"
                    data-active={activeStatus === slice.status}
                    onMouseEnter={() => setActiveStatus(slice.status)}
                    onMouseLeave={() => setActiveStatus(null)}
                    onFocus={() => setActiveStatus(slice.status)}
                    onBlur={() => setActiveStatus(null)}
                  >
                    <span className="customer-donut__dot" aria-hidden="true" />
                    <span className="customer-donut__label">{slice.label}</span>
                    <strong className="customer-donut__meta">
                      {slice.count} <span className="customer-donut__share">{slice.share}%</span>
                    </strong>
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <p className="customer-chart-tooltip" aria-live="polite">
            {activeSlice
              ? `${activeSlice.label}: ${activeSlice.count} ${activeSlice.count === 1 ? 'booking' : 'bookings'} (${activeSlice.share}%)`
              : 'Hover or focus a status to view its count and share.'}
          </p>
        </>
      )}
    </section>
  );
}

const CHART_LEFT = 36;
const CHART_RIGHT = 408;
const PLOT_TOP = 40;
const BASELINE_Y = 172;
const CHART_HEIGHT = BASELINE_Y - PLOT_TOP;

const SERIES_OPTIONS = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'completed', label: 'Completed' },
  { id: 'cancelled', label: 'Cancelled' }
];

function seriesCount(month, series) {
  if (series === 'active') return month.active;
  if (series === 'completed') return month.completed;
  if (series === 'cancelled') return month.cancelled;
  return month.total;
}

export function MonthlyActivityChart({ requests, loading, error, onRetry }) {
  const navigate = useNavigate();
  const gradientId = useId().replace(/:/g, '');
  const [activeMonthKey, setActiveMonthKey] = useState(null);
  const [series, setSeries] = useState('all');

  const totalBookings = requests?.length ?? 0;
  const { months, inWindowTotal, hasOlderBookingsOnly } = buildMonthlyBarData(requests);

  const seriesValues = months.map((month) => seriesCount(month, series));
  const seriesTotal = seriesValues.reduce((sum, value) => sum + value, 0);
  const seriesMax = Math.max(1, ...seriesValues);
  const midTick = seriesMax > 1 ? Math.ceil(seriesMax / 2) : null;

  // Highlight the hovered/focused month, or fall back to the peak/latest non-zero bar.
  let spotlightMonth = months.find((month) => month.key === activeMonthKey) ?? null;
  if (!spotlightMonth && seriesTotal > 0) {
    let best = null;
    for (const month of months) {
      const value = seriesCount(month, series);
      if (value > 0 && (!best || value >= seriesCount(best, series))) best = month;
    }
    spotlightMonth = best;
  }
  const activeMonth = months.find((month) => month.key === activeMonthKey) ?? null;
  const slotWidth = (CHART_RIGHT - CHART_LEFT) / Math.max(1, months.length);

  return (
    <section className="admin-panel customer-chart-panel customer-bars-panel" aria-busy={loading}>
      <div className="admin-panel__head">
        <div>
          <h2>Monthly activity</h2>
          <p>Bookings across the last 6 months (IST)</p>
        </div>
        <Link to="/dashboard/customer/history" className="admin-panel__link">
          Booking history <ArrowRight size={15} />
        </Link>
      </div>

      {loading && (
        <div className="customer-chart-skeleton" role="status">
          <div className="customer-chart-skeleton__bars" aria-hidden="true">
            <span /><span /><span /><span /><span /><span />
          </div>
          <p className="muted">Loading monthly activity chart…</p>
        </div>
      )}

      {!loading && error && (
        <div className="dashboard-feedback">
          <p className="alert" role="alert">{error}</p>
          <button type="button" className="btn btn--ghost btn--small" onClick={onRetry}>Try again</button>
        </div>
      )}

      {!loading && !error && totalBookings === 0 && (
        <div className="customer-chart-empty">
          <p className="dashboard-empty">No bookings yet. Monthly activity will appear here once you book a trip.</p>
          <Link to="/book" className="btn btn--small">Book a service <ArrowRight size={15} /></Link>
        </div>
      )}

      {!loading && !error && totalBookings > 0 && (
        <>
          <div className="customer-chart-hero">
            <div className="customer-chart-hero__stat">
              <strong>{seriesTotal}</strong>
              <span>
                {series === 'all'
                  ? `${seriesTotal === 1 ? 'booking' : 'bookings'} in 6 months`
                  : `${series} ${seriesTotal === 1 ? 'booking' : 'bookings'} in 6 months`}
              </span>
            </div>

            <div className="customer-series-pills" role="group" aria-label="Spotlight booking series">
              {SERIES_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className="customer-series-pill"
                  aria-pressed={series === option.id}
                  onClick={() => setSeries(option.id)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          {hasOlderBookingsOnly && (
            <p className="customer-chart-notice" role="status">No bookings in the last 6 months</p>
          )}

          <div className="customer-bars">
            <svg viewBox="0 0 420 202" aria-hidden="true">
              <defs>
                <linearGradient id={`${gradientId}-highlight`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#63dc26" />
                  <stop offset="100%" stopColor="#26a637" />
                </linearGradient>
                <linearGradient id={`${gradientId}-active`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#3b7be5" />
                  <stop offset="100%" stopColor="#1b3b65" />
                </linearGradient>
                <linearGradient id={`${gradientId}-cancelled`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#838b98" />
                  <stop offset="100%" stopColor="#555b65" />
                </linearGradient>
              </defs>

              {[0, ...(midTick ? [midTick] : []), seriesMax].map((tick) => {
                const tickY = BASELINE_Y - (tick / seriesMax) * CHART_HEIGHT;
                return (
                  <g key={tick}>
                    <line
                      x1={CHART_LEFT}
                      y1={tickY}
                      x2={CHART_RIGHT}
                      y2={tickY}
                      className={tick === 0 ? 'customer-bars__axis' : 'customer-bars__grid'}
                    />
                    <text x={CHART_LEFT - 8} y={tickY + 4} textAnchor="end" className="customer-bars__tick">
                      {tick}
                    </text>
                  </g>
                );
              })}

              {months.map((month, index) => {
                const value = seriesCount(month, series);
                const slotX = CHART_LEFT + index * slotWidth;
                const centerX = slotX + slotWidth / 2;
                const barWidth = 34;
                const barX = centerX - barWidth / 2;
                const barHeight = value > 0 ? Math.max(10, (value / seriesMax) * CHART_HEIGHT) : 0;
                const barY = BASELINE_Y - barHeight;
                const isSpotlight = spotlightMonth?.key === month.key && value > 0;
                const fillRef = isSpotlight
                  ? (series === 'active'
                      ? `url(#${gradientId}-active)`
                      : series === 'cancelled'
                        ? `url(#${gradientId}-cancelled)`
                        : `url(#${gradientId}-highlight)`)
                  : undefined;

                return (
                  <g
                    key={month.key}
                    className="customer-bars__slot"
                    data-active={activeMonthKey === month.key}
                    data-spotlight={isSpotlight}
                    onMouseEnter={() => setActiveMonthKey(month.key)}
                    onMouseLeave={() => setActiveMonthKey(null)}
                    onClick={() => navigate(month.to)}
                  >
                    <rect x={slotX + 3} y={PLOT_TOP - 8} width={slotWidth - 6} height={CHART_HEIGHT + 34} fill="transparent" />
                    <rect
                      x={barX}
                      y={PLOT_TOP}
                      width={barWidth}
                      height={CHART_HEIGHT}
                      rx="10"
                      className="customer-bars__track"
                    />
                    {value > 0 ? (
                      <rect
                        x={barX}
                        y={barY}
                        width={barWidth}
                        height={barHeight}
                        rx="10"
                        fill={fillRef}
                        className={isSpotlight ? 'customer-bars__bar customer-bars__bar--spotlight' : 'customer-bars__bar'}
                      />
                    ) : (
                      <line
                        x1={barX + 6}
                        y1={BASELINE_Y}
                        x2={barX + barWidth - 6}
                        y2={BASELINE_Y}
                        className="customer-bars__zero"
                      />
                    )}
                    <text
                      x={centerX}
                      y="192"
                      textAnchor="middle"
                      className={isSpotlight ? 'customer-bars__label customer-bars__label--spotlight' : 'customer-bars__label'}
                    >
                      {month.label}
                    </text>
                  </g>
                );
              })}

              {spotlightMonth && (() => {
                const index = months.findIndex((entry) => entry.key === spotlightMonth.key);
                const value = seriesCount(spotlightMonth, series);
                const slotX = CHART_LEFT + index * slotWidth;
                const centerX = slotX + slotWidth / 2;
                const barHeight = value > 0 ? Math.max(10, (value / seriesMax) * CHART_HEIGHT) : 0;
                const topY = BASELINE_Y - barHeight;
                const text = `${value} ${value === 1 ? 'trip' : 'trips'}`;
                const pillWidth = Math.max(58, text.length * 6.8 + 20);
                const pillHeight = 23;
                const pillY = Math.max(4, topY - pillHeight - 8);
                const pillX = Math.min(Math.max(CHART_LEFT, centerX - pillWidth / 2), CHART_RIGHT - pillWidth);
                const arrowTipY = pillY + pillHeight + 5;
                return (
                  <g className="customer-bars__callout" pointerEvents="none">
                    <rect x={pillX} y={pillY} width={pillWidth} height={pillHeight} rx="8" className="customer-bars__callout-bg" />
                    <polygon
                      points={`${centerX - 5},${pillY + pillHeight - 1} ${centerX + 5},${pillY + pillHeight - 1} ${centerX},${arrowTipY}`}
                      className="customer-bars__callout-bg"
                    />
                    <text x={pillX + pillWidth / 2} y={pillY + 15.5} textAnchor="middle" className="customer-bars__callout-text">
                      {text}
                    </text>
                  </g>
                );
              })()}
            </svg>
          </div>

          <ul className="customer-months" aria-label="Monthly booking activity links">
            {months.map((month) => (
              <li key={month.key}>
                <Link
                  to={month.to}
                  className="customer-months__link"
                  data-active={activeMonthKey === month.key}
                  onMouseEnter={() => setActiveMonthKey(month.key)}
                  onMouseLeave={() => setActiveMonthKey(null)}
                  onFocus={() => setActiveMonthKey(month.key)}
                  onBlur={() => setActiveMonthKey(null)}
                >
                  <span>{month.label}</span>
                  <strong>{month.total}</strong>
                  <span className="visually-hidden">
                    {month.total === 1 ? 'booking' : 'bookings'} in {month.fullLabel}: {month.active} active, {month.completed} completed, {month.cancelled} cancelled
                  </span>
                </Link>
                {month.finished > 0 && month.active > 0 && (
                  <Link
                    to={month.currentTo}
                    className="customer-months__active"
                    aria-label={`${month.active} active bookings in ${month.fullLabel}`}
                  >
                    {month.active} active
                  </Link>
                )}
              </li>
            ))}
          </ul>

          <p className="customer-chart-tooltip" aria-live="polite">
            {activeMonth
              ? `${activeMonth.fullLabel}: ${activeMonth.total} total · ${activeMonth.active} active, ${activeMonth.completed} completed, ${activeMonth.cancelled} cancelled`
              : `Showing ${inWindowTotal} ${inWindowTotal === 1 ? 'booking' : 'bookings'} across the last 6 months out of ${totalBookings} total.`}
          </p>
        </>
      )}
    </section>
  );
}
