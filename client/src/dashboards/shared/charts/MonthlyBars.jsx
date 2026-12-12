import { t, useLocale } from '../../../i18n.js';
import { useId, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight } from '../../../components/Icons.jsx';

// Shared monthly bar chart (AUD-056): one implementation for the
// customer and driver overviews. Personas supply the monthly buckets
// (customerUtils/employeeUtils), the series options and count getter,
// gradient mapping, and their persona-specific month breakdown via
// renderBreakdown. Gradient stops reference the --chart-* tokens
// (AUD-055), so dark mode restyles them automatically.

const CHART_LEFT = 36;
const CHART_RIGHT = 408;
const PLOT_TOP = 40;
const BASELINE_Y = 172;
const CHART_HEIGHT = BASELINE_Y - PLOT_TOP;

const GRADIENT_TOKENS = {
  highlight: ['--chart-highlight-hi', '--chart-highlight-lo'],
  active: ['--chart-active-hi', '--chart-active-lo'],
  cancelled: ['--chart-cancelled-hi', '--chart-cancelled-lo']
};

export default function MonthlyBars({
  title,
  subtitle,
  headerLinkTo,
  headerLinkLabel,
  loading,
  error,
  onRetry,
  loadingLabel,
  emptyText,
  emptyActionTo,
  emptyActionLabel,
  totalCount,
  months,
  inWindowTotal,
  hasOlderOnly,
  olderNoticeText,
  seriesOptions,
  getSeriesCount,
  gradientForSeries,
  heroLabel,
  seriesGroupLabel,
  barNounSingular,
  barNounPlural,
  monthsLinkLabel,
  monthLinkText,
  renderBreakdown,
  tooltipText
}) {
  useLocale();
  const navigate = useNavigate();
  const gradientId = useId().replace(/:/g, '');
  const [activeMonthKey, setActiveMonthKey] = useState(null);
  const [series, setSeries] = useState('all');

  const seriesValues = months.map((month) => getSeriesCount(month, series));
  const seriesTotal = seriesValues.reduce((sum, value) => sum + value, 0);
  const seriesMax = Math.max(1, ...seriesValues);
  const midTick = seriesMax > 1 ? Math.ceil(seriesMax / 2) : null;

  // Highlight the hovered/focused month, or fall back to the peak/latest non-zero bar.
  let spotlightMonth = months.find((month) => month.key === activeMonthKey) ?? null;
  if (!spotlightMonth && seriesTotal > 0) {
    let best = null;
    for (const month of months) {
      const value = getSeriesCount(month, series);
      if (value > 0 && (!best || value >= getSeriesCount(best, series))) best = month;
    }
    spotlightMonth = best;
  }
  const activeMonth = months.find((month) => month.key === activeMonthKey) ?? null;
  const slotWidth = (CHART_RIGHT - CHART_LEFT) / Math.max(1, months.length);
  const empty = totalCount === 0;

  return (
    <section className="admin-panel customer-chart-panel customer-bars-panel" aria-busy={loading}>
      <div className="admin-panel__head">
        <div>
          <h2>{title}</h2>
          <p>{subtitle}</p>
        </div>
        <Link to={headerLinkTo} className="admin-panel__link">
          {headerLinkLabel} <ArrowRight size={15} />
        </Link>
      </div>

      {loading && (
        <div className="customer-chart-skeleton" role="status">
          <div className="customer-chart-skeleton__bars" aria-hidden="true">
            <span /><span /><span /><span /><span /><span />
          </div>
          <p className="muted">{loadingLabel}</p>
        </div>
      )}

      {!loading && error && (
        <div className="dashboard-feedback">
          <p className="alert" role="alert">{error}</p>
          <button type="button" className="btn btn--ghost btn--small" onClick={onRetry}>{t('common.tryAgain')}</button>
        </div>
      )}

      {!loading && !error && empty && (
        <div className="customer-chart-empty">
          <p className="dashboard-empty">{emptyText}</p>
          <Link to={emptyActionTo} className="btn btn--small">{emptyActionLabel} <ArrowRight size={15} /></Link>
        </div>
      )}

      {!loading && !error && !empty && (
        <>
          <div className="customer-chart-hero">
            <div className="customer-chart-hero__stat">
              <strong>{seriesTotal}</strong>
              <span>{heroLabel(series, seriesTotal)}</span>
            </div>

            <div className="customer-series-pills" role="group" aria-label={seriesGroupLabel}>
              {seriesOptions.map((option) => (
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

          {hasOlderOnly && (
            <p className="customer-chart-notice" role="status">{olderNoticeText}</p>
          )}

          <div className="customer-bars">
            <svg viewBox="0 0 420 202" aria-hidden="true">
              <defs>
                {Object.entries(GRADIENT_TOKENS).map(([kind, [hi, lo]]) => (
                  <linearGradient key={kind} id={`${gradientId}-${kind}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" style={{ stopColor: `var(${hi})` }} />
                    <stop offset="100%" style={{ stopColor: `var(${lo})` }} />
                  </linearGradient>
                ))}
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
                const value = getSeriesCount(month, series);
                const slotX = CHART_LEFT + index * slotWidth;
                const centerX = slotX + slotWidth / 2;
                const barWidth = 34;
                const barX = centerX - barWidth / 2;
                const barHeight = value > 0 ? Math.max(10, (value / seriesMax) * CHART_HEIGHT) : 0;
                const barY = BASELINE_Y - barHeight;
                const isSpotlight = spotlightMonth?.key === month.key && value > 0;
                const fillRef = isSpotlight
                  ? `url(#${gradientId}-${gradientForSeries(series)})`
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
                const value = getSeriesCount(spotlightMonth, series);
                const slotX = CHART_LEFT + index * slotWidth;
                const centerX = slotX + slotWidth / 2;
                const barHeight = value > 0 ? Math.max(10, (value / seriesMax) * CHART_HEIGHT) : 0;
                const topY = BASELINE_Y - barHeight;
                const text = `${value} ${value === 1 ? barNounSingular : barNounPlural}`;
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

          <ul className="customer-months" aria-label={monthsLinkLabel}>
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
                  <span className="visually-hidden">{monthLinkText(month)}</span>
                </Link>
              </li>
            ))}
          </ul>

          {renderBreakdown?.(months)}

          <p className="customer-chart-tooltip" aria-live="polite">
            {tooltipText(activeMonth, inWindowTotal, totalCount)}
          </p>
        </>
      )}
    </section>
  );
}
