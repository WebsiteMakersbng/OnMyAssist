import { t, useLocale } from '../../../i18n.js';
import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from '../../../components/Icons.jsx';

// Shared donut chart (AUD-056): one geometry/skeleton/legend/tooltip
// implementation for the customer and driver overviews. Personas keep
// their data builders (customerUtils/employeeUtils slices) and pass
// labels through props. Slice fills reference the --status-* tokens
// (AUD-055) via each slice's dispatch stage, so dark mode (AUD-054)
// restyles the gradients with no per-persona code.
// Slice click pins the spotlight (AUD-057); navigation stays on the
// legend links.

const DONUT_CX = 100;
const DONUT_CY = 100;
const R_OUTER = 88;
const R_INNER = 60;
const SLICE_GAP_DEG = 1.6;
const SLICE_LIFT = 6;

const STAGE_TOKEN = {
  all: '--status-all',
  new: '--status-new',
  assigned: '--status-assigned',
  accepted: '--status-accepted',
  in_progress: '--status-in-progress',
  completed: '--status-completed',
  cancelled: '--status-cancelled'
};

const fmt = (value) => Number(value.toFixed(2));

// Angle is degrees clockwise from 12 o'clock.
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

export default function DonutChart({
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
  total,
  slices,
  totalSingular,
  totalPlural,
  openKeys,
  openLabel,
  nounSingular,
  nounPlural,
  legendLabel
}) {
  useLocale();
  const gradientId = useId().replace(/:/g, '');
  const [activeKey, setActiveKey] = useState(null);
  const [pinnedKey, setPinnedKey] = useState(null);
  // A pinned slice (click/tap) stays spotlighted until tapped again
  // (AUD-057); hover/focus only previews while nothing is pinned.
  const spotlightKey = pinnedKey ?? activeKey;
  const activeSlice = slices.find((slice) => slice.key === spotlightKey) ?? null;

  const openCount = slices
    .filter((slice) => openKeys.includes(slice.key))
    .reduce((sum, slice) => sum + slice.count, 0);
  const completedCount = slices.find((slice) => slice.key === t('chart.completedWord'))?.count ?? 0;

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
  const stages = [...new Set(slices.map((slice) => slice.stage))];

  return (
    <section className="admin-panel customer-chart-panel customer-donut-panel" aria-busy={loading}>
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
          <span className="customer-chart-skeleton__ring" aria-hidden="true" />
          <p className="muted">{loadingLabel}</p>
        </div>
      )}

      {!loading && error && (
        <div className="dashboard-feedback">
          <p className="alert" role="alert">{error}</p>
          <button type="button" className="btn btn--ghost btn--small" onClick={onRetry}>{t('common.tryAgain')}</button>
        </div>
      )}

      {!loading && !error && total === 0 && (
        <div className="customer-chart-empty">
          <p className="dashboard-empty">{emptyText}</p>
          <Link to={emptyActionTo} className="btn btn--small">{emptyActionLabel} <ArrowRight size={15} /></Link>
        </div>
      )}

      {!loading && !error && total > 0 && (
        <>
          <div className="customer-chart-hero">
            <div className="customer-chart-hero__stat">
              <strong>{total}</strong>
              <span>{total === 1 ? totalSingular : totalPlural}</span>
            </div>
            <div className="customer-chart-hero__pills">
              <span className="customer-kpi-pill customer-kpi-pill--info">{openCount} {openLabel}</span>
              <span className="customer-kpi-pill customer-kpi-pill--success">{completedCount} {t('chart.completedWord')}</span>
            </div>
          </div>

          <div className="customer-donut">
            <div className="customer-donut__visual">
              <svg
                viewBox="0 0 200 200"
                width="200"
                height="200"
                aria-hidden="true"
                data-has-active={Boolean(spotlightKey)}
              >
                <defs>
                  {stages.map((stage) => (
                    <radialGradient
                      key={stage}
                      id={`${gradientId}-slice-${stage}`}
                      gradientUnits="userSpaceOnUse"
                      cx={DONUT_CX}
                      cy={DONUT_CY}
                      r={R_OUTER}
                    >
                      <stop offset="68.2%" style={{ stopColor: `var(${STAGE_TOKEN[stage]}-lo)` }} />
                      <stop offset="81%" style={{ stopColor: `var(${STAGE_TOKEN[stage]}-mid)` }} />
                      <stop offset="85%" style={{ stopColor: `var(${STAGE_TOKEN[stage]}-mid)` }} />
                      <stop offset="89%" style={{ stopColor: `var(${STAGE_TOKEN[stage]}-hi)` }} />
                      <stop offset="100%" style={{ stopColor: `var(${STAGE_TOKEN[stage]}-hi)` }} />
                    </radialGradient>
                  ))}
                </defs>

                <path className="customer-donut__track" d={trackPath} fillRule="evenodd" />
                {arcs.map((arc) => (
                  <path
                    key={arc.key}
                    d={arc.path}
                    fillRule="evenodd"
                    fill={`url(#${gradientId}-slice-${arc.stage})`}
                    data-stage={arc.stage}
                    data-active={spotlightKey === arc.key}
                    className="customer-donut__slice"
                    style={{
                      transform:
                        spotlightKey === arc.key
                          ? `translate(${arc.dx}px, ${arc.dy}px)`
                          : 'translate(0px, 0px)'
                    }}
                    onMouseEnter={() => setActiveKey(arc.key)}
                    onMouseLeave={() => setActiveKey(null)}
                    onClick={() => setPinnedKey((pinned) => (pinned === arc.key ? null : arc.key))}
                  />
                ))}
              </svg>
              <div className="customer-donut__center" data-stage={activeSlice?.stage ?? 'all'}>
                <strong>{activeSlice ? activeSlice.count : total}</strong>
                <span>{activeSlice ? activeSlice.label : (total === 1 ? nounSingular : nounPlural)}</span>
              </div>
            </div>

            <ul className="customer-donut__legend" aria-label={legendLabel}>
              {slices.map((slice) => (
                <li key={slice.key} data-stage={slice.stage}>
                  <Link
                    to={slice.to}
                    className="customer-donut__item"
                    data-active={spotlightKey === slice.key}
                    onMouseEnter={() => setActiveKey(slice.key)}
                    onMouseLeave={() => setActiveKey(null)}
                    onFocus={() => setActiveKey(slice.key)}
                    onBlur={() => setActiveKey(null)}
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
              ? `${activeSlice.label}: ${activeSlice.count} ${activeSlice.count === 1 ? nounSingular : nounPlural} (${activeSlice.share}%)`
              : t('chart.tooltipHint')}
          </p>
        </>
      )}
    </section>
  );
}
