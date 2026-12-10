import { useId, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight } from '../../components/Icons.jsx';
import { buildMonthlyAssignmentData, buildOutcomeDonutData } from './employeeUtils.js';

// Donut geometry matches the customer chart (200x200 viewBox, thick ring).
// Slice colours reuse the shared dispatch stage palette in admin.css.
const DONUT_CX = 100;
const DONUT_CY = 100;
const R_OUTER = 88;
const R_INNER = 60;
const SLICE_GAP_DEG = 1.6;
const SLICE_LIFT = 6;

const OUTCOME_GRADIENTS = {
  offers: { hi: '#ffd97a', mid: '#f59e0b', deep: '#dd7f02' },
  accepted: { hi: '#8fb2ff', mid: '#3b6fe0', deep: '#2b54c4' },
  in_progress: { hi: '#b3a6ff', mid: '#6a5cff', deep: '#4f3fe0' },
  completed: { hi: '#74e8c0', mid: '#0fb996', deep: '#089a7c' },
  declined: { hi: '#ffaaa5', mid: '#ef4b53', deep: '#d92c39' },
  withdrawn: { hi: '#d5dde8', mid: '#9fb0c3', deep: '#7e90a8' }
};

const fmt = (value) => Number(value.toFixed(2));

function polar(radius, angleDeg) {
  const rad = (angleDeg * Math.PI) / 180;
  return [DONUT_CX + radius * Math.sin(rad), DONUT_CY - radius * Math.cos(rad)];
}

function annularSectorPath(startDeg, endDeg) {
  const [x1, y1] = polar(R_OUTER, startDeg);
  const [x2, y2] = polar(R_OUTER, endDeg);
  const [x3, y3] = polar(R_INNER, endDeg);
  const [x4, y4] = polar(R_INNER, startDeg);
  const largeArc = endDeg - startDeg > 180 ? 1 : 0;
  return [
    `M ${fmt(x1)} ${fmt(y1)}`,
    `A ${R_OUTER} ${R_OUTER} 0 ${largeArc} 1 ${fmt(x2)} ${fmt(y2)}`,
    `L ${fmt(x3)} ${fmt(y3)}`,
    `A ${R_INNER} ${R_INNER} 0 ${largeArc} 0 ${fmt(x4)} ${fmt(y4)}`,
    'Z'
  ].join(' ');
}

function fullAnnulusPath() {
  const [topOuterX, topOuterY] = polar(R_OUTER, 0);
  const [bottomOuterX, bottomOuterY] = polar(R_OUTER, 180);
  const [topInnerX, topInnerY] = polar(R_INNER, 0);
  const [bottomInnerX, bottomInnerY] = polar(R_INNER, 180);
  return [
    `M ${fmt(topOuterX)} ${fmt(topOuterY)}`,
    `A ${R_OUTER} ${R_OUTER} 0 1 1 ${fmt(bottomOuterX)} ${fmt(bottomOuterY)}`,
    `A ${R_OUTER} ${R_OUTER} 0 1 1 ${fmt(topOuterX)} ${fmt(topOuterY)}`,
    'Z',
    `M ${fmt(topInnerX)} ${fmt(topInnerY)}`,
    `A ${R_INNER} ${R_INNER} 0 1 0 ${fmt(bottomInnerX)} ${fmt(bottomInnerY)}`,
    `A ${R_INNER} ${R_INNER} 0 1 0 ${fmt(topInnerX)} ${fmt(topInnerY)}`,
    'Z'
  ].join(' ');
}

export function OutcomeDonutChart({ data, loading, error, onRetry }) {
  const navigate = useNavigate();
  const gradientId = useId().replace(/:/g, '');
  const [activeOutcome, setActiveOutcome] = useState(null);
  const { total, slices } = buildOutcomeDonutData(data);
  const activeSlice = slices.find((slice) => slice.outcome === activeOutcome) ?? null;

  const openCount = slices
    .filter((slice) => ['offers', 'accepted', 'in_progress'].includes(slice.outcome))
    .reduce((sum, slice) => sum + slice.count, 0);
  const completedCount = slices.find((slice) => slice.outcome === 'completed')?.count ?? 0;

  const visibleSlices = slices.filter((slice) => slice.count > 0);
  let cursor = 0;
  const arcs = visibleSlices.map((slice) => {
    const sweep = total > 0 ? (slice.count / total) * 360 : 0;
    const pad = visibleSlices.length > 1 ? Math.min(SLICE_GAP_DEG, sweep * 0.18) : 0;
    const start = cursor + pad;
    const end = cursor + sweep - pad;
    cursor += sweep;
    const midRad = (((start + end) / 2) * Math.PI) / 180;
    return {
      ...slice,
      path: sweep >= 359.99 ? fullAnnulusPath() : annularSectorPath(start, end),
      dx: SLICE_LIFT * Math.sin(midRad),
      dy: -SLICE_LIFT * Math.cos(midRad)
    };
  });
  const trackPath = fullAnnulusPath();

  return (
    <section className="admin-panel customer-chart-panel customer-donut-panel" aria-busy={loading}>
      <div className="admin-panel__head">
        <div>
          <h2>Assignment status</h2>
          <p>All assignments by outcome</p>
        </div>
        <Link to="/dashboard/employee/offers" className="admin-panel__link">
          New offers <ArrowRight size={15} />
        </Link>
      </div>

      {loading && (
        <div className="customer-chart-skeleton" role="status">
          <span className="customer-chart-skeleton__ring" aria-hidden="true" />
          <p className="muted">Loading assignment status chart…</p>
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
          <p className="dashboard-empty">No assignments yet. Your status breakdown will appear here once dispatch assigns you a job.</p>
          <Link to="/dashboard/employee/availability" className="btn btn--small">Manage availability <ArrowRight size={15} /></Link>
        </div>
      )}

      {!loading && !error && total > 0 && (
        <>
          <div className="customer-chart-hero">
            <div className="customer-chart-hero__stat">
              <strong>{total}</strong>
              <span>{total === 1 ? 'total assignment' : 'total assignments'}</span>
            </div>
            <div className="customer-chart-hero__pills">
              <span className="customer-kpi-pill customer-kpi-pill--info">{openCount} open</span>
              <span className="customer-kpi-pill customer-kpi-pill--success">{completedCount} completed</span>
            </div>
          </div>

          <div className="customer-donut">
            <div className="customer-donut__visual">
              <svg
                viewBox="0 0 200 200"
                width="200"
                height="200"
                aria-hidden="true"
                data-has-active={Boolean(activeOutcome)}
              >
                <defs>
                  {Object.entries(OUTCOME_GRADIENTS).map(([outcome, grade]) => (
                    <radialGradient
                      key={outcome}
                      id={`${gradientId}-slice-${outcome}`}
                      gradientUnits="userSpaceOnUse"
                      cx={DONUT_CX}
                      cy={DONUT_CY}
                      r={R_OUTER}
                    >
                      <stop offset="68.2%" stopColor={grade.deep} />
                      <stop offset="81%" stopColor={grade.mid} />
                      <stop offset="85%" stopColor={grade.mid} />
                      <stop offset="89%" stopColor={grade.hi} />
                      <stop offset="100%" stopColor={grade.hi} />
                    </radialGradient>
                  ))}
                </defs>
                <path className="customer-donut__track" d={trackPath} fillRule="evenodd" />
                {arcs.map((arc) => (
                  <path
                    key={arc.outcome}
                    d={arc.path}
                    fillRule="evenodd"
                    fill={`url(#${gradientId}-slice-${arc.outcome})`}
                    data-stage={arc.stage}
                    data-active={activeOutcome === arc.outcome}
                    className="customer-donut__slice"
                    style={{
                      transform:
                        activeOutcome === arc.outcome
                          ? `translate(${arc.dx}px, ${arc.dy}px)`
                          : 'translate(0px, 0px)'
                    }}
                    onMouseEnter={() => setActiveOutcome(arc.outcome)}
                    onMouseLeave={() => setActiveOutcome(null)}
                    onClick={() => navigate(arc.to)}
                  />
                ))}
              </svg>
              <div className="customer-donut__center" data-stage={activeSlice?.stage ?? 'all'}>
                <strong>{activeSlice ? activeSlice.count : total}</strong>
                <span>{activeSlice ? activeSlice.label : (total === 1 ? 'assignment' : 'assignments')}</span>
              </div>
            </div>

            <ul className="customer-donut__legend" aria-label="Assignment counts by outcome">
              {slices.map((slice) => (
                <li key={slice.outcome} data-stage={slice.stage}>
                  <Link
                    to={slice.to}
                    className="customer-donut__item"
                    data-active={activeOutcome === slice.outcome}
                    onMouseEnter={() => setActiveOutcome(slice.outcome)}
                    onMouseLeave={() => setActiveOutcome(null)}
                    onFocus={() => setActiveOutcome(slice.outcome)}
                    onBlur={() => setActiveOutcome(null)}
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
              ? `${activeSlice.label}: ${activeSlice.count} ${activeSlice.count === 1 ? 'assignment' : 'assignments'} (${activeSlice.share}%)`
              : 'Hover or focus an outcome to view its count and share.'}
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
  { id: 'open', label: 'Open' },
  { id: 'completed', label: 'Completed' },
  { id: 'closed', label: 'Closed out' }
];

function seriesCount(month, series) {
  if (series === 'open') return month.open;
  if (series === 'completed') return month.completed;
  if (series === 'closed') return month.closed;
  return month.total;
}

export function MonthlyAssignmentChart({ data, loading, error, onRetry }) {
  const navigate = useNavigate();
  const gradientId = useId().replace(/:/g, '');
  const [activeMonthKey, setActiveMonthKey] = useState(null);
  const [series, setSeries] = useState('all');

  const totalAssignments = data
    ? (data.pending?.length ?? 0) + (data.active?.length ?? 0) + (data.history?.length ?? 0)
    : 0;
  const { months, inWindowTotal, hasOlderAssignmentsOnly } = buildMonthlyAssignmentData(data);

  const seriesValues = months.map((month) => seriesCount(month, series));
  const seriesTotal = seriesValues.reduce((sum, value) => sum + value, 0);
  const seriesMax = Math.max(1, ...seriesValues);
  const midTick = seriesMax > 1 ? Math.ceil(seriesMax / 2) : null;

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
          <p>Assignments across the last 6 months (IST)</p>
        </div>
        <Link to="/dashboard/employee/history" className="admin-panel__link">
          Job history <ArrowRight size={15} />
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

      {!loading && !error && totalAssignments === 0 && (
        <div className="customer-chart-empty">
          <p className="dashboard-empty">No assignments yet. Monthly activity will appear here once dispatch assigns you a job.</p>
          <Link to="/dashboard/employee/availability" className="btn btn--small">Manage availability <ArrowRight size={15} /></Link>
        </div>
      )}

      {!loading && !error && totalAssignments > 0 && (
        <>
          <div className="customer-chart-hero">
            <div className="customer-chart-hero__stat">
              <strong>{seriesTotal}</strong>
              <span>
                {series === 'all'
                  ? `${seriesTotal === 1 ? 'assignment' : 'assignments'} in 6 months`
                  : `${series} ${seriesTotal === 1 ? 'assignment' : 'assignments'} in 6 months`}
              </span>
            </div>
            <div className="customer-series-pills" role="group" aria-label="Spotlight assignment series">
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

          {hasOlderAssignmentsOnly && (
            <p className="customer-chart-notice" role="status">No assignments in the last 6 months</p>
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
                  ? (series === 'open'
                      ? `url(#${gradientId}-active)`
                      : series === 'closed'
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
                const text = `${value} ${value === 1 ? 'job' : 'jobs'}`;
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

          <ul className="customer-months" aria-label="Monthly assignment activity links">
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
                    {month.total === 1 ? 'assignment' : 'assignments'} in {month.fullLabel}: {month.open} open, {month.completed} completed, {month.closed} closed out
                  </span>
                </Link>
                {month.offersTo && month.to !== month.offersTo && (
                  <Link
                    to={month.offersTo}
                    className="customer-months__active"
                    aria-label={`${month.offers} new offers in ${month.fullLabel}`}
                  >
                    {month.offers} offers
                  </Link>
                )}
                {month.currentTo && month.to !== month.currentTo && (
                  <Link
                    to={month.currentTo}
                    className="customer-months__active"
                    aria-label={`${month.current} current jobs in ${month.fullLabel}`}
                  >
                    {month.current} current
                  </Link>
                )}
              </li>
            ))}
          </ul>

          <p className="customer-chart-tooltip" aria-live="polite">
            {activeMonth
              ? `${activeMonth.fullLabel}: ${activeMonth.total} total · ${activeMonth.open} open, ${activeMonth.completed} completed, ${activeMonth.closed} closed out`
              : `Showing ${inWindowTotal} ${inWindowTotal === 1 ? 'assignment' : 'assignments'} across the last 6 months out of ${totalAssignments} total.`}
          </p>
        </>
      )}
    </section>
  );
}
