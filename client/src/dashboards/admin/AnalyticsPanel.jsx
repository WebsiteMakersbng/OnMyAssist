import { localeBcp47, t, useLocale } from '../../i18n.js';
import { useEffect, useState } from 'react';
import { api, formatRate } from '../../api.js';
import EmptyState from '../../components/EmptyState.jsx';
import LoadingState from '../../components/LoadingState.jsx';

// Revenue analytics (AUD-017): date-range KPIs, a daily bookings/revenue
// bar chart with a text alternative, top areas and drivers, and a CSV
// export of the filtered request queue. The chart bars are decorative
// (aria-hidden) because their values are also given in the labelled
// summary and each bar group carries a title.

function localDateText(date) {
  const pad = (part) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function shiftDateText(dateText, days) {
  const date = new Date(`${dateText}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function minutesText(value) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  return `${Number(value).toLocaleString(localeBcp47(), { maximumFractionDigits: 1 })} ${t('analytics.minWord')}`;
}

export default function AnalyticsPanel({ token }) {
  useLocale();
  const today = localDateText(new Date());
  const [preset, setPreset] = useState(30);
  const [from, setFrom] = useState(() => shiftDateText(localDateText(new Date()), -29));
  const [to, setTo] = useState(() => localDateText(new Date()));
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState('');

  useEffect(() => {
    let active = true;
    api(`/admin/analytics?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, { token })
      .then((result) => { if (active) { setData(result); setError(''); } })
      .catch((failure) => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [token, from, to, revision]);

  function applyPreset(days) {
    setPreset(days);
    setTo(today);
    setFrom(shiftDateText(today, -(days - 1)));
  }

  async function exportCsv() {
    setExportBusy(true);
    setExportError('');
    try {
      const response = await fetch('/api/admin/requests/export.csv', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        credentials: 'include'
      });
      if (!response.ok) {
        let message = t('analytics.exportFailed');
        try {
          const body = await response.json();
          if (body?.error) message = body.error;
        } catch { /* keep the fallback message */ }
        throw new Error(message);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `requests-${from}-${to}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (failure) {
      setExportError(failure.message);
    } finally {
      setExportBusy(false);
    }
  }

  const daily = data?.daily || [];
  const maxBookings = Math.max(0, ...daily.map((day) => day.bookings));
  const maxRevenue = Math.max(0, ...daily.map((day) => day.revenuePaise));
  const peak = daily.reduce((best, day) => (day.bookings > (best?.bookings ?? -1) ? day : best), null);
  const kpis = data ? [
    [t('analytics.revenueCollected'), formatRate(data.revenueCollectedPaise / 100)],
    [t('workspace.bookings'), String(data.totalBookings)],
    [t('analytics.completionRate'), data.completionRate == null ? '—' : `${data.completionRate}%`],
    [t('analytics.avgLatency'), minutesText(data.avgAssignmentLatencyMinutes)],
    [t('analytics.refundsDue'), `${formatRate(data.refundsDue.totalPaise / 100)} · ${data.refundsDue.count}`]
  ] : [];

  return (
    <section className="admin-panel" aria-label={t('analytics.title')}>
      <div className="admin-panel__head">
        <div><h2>{t('analytics.title')}</h2><p>{t('analytics.subtitle')}</p></div>
        <button type="button" className="btn btn--ghost btn--small" disabled={exportBusy} onClick={exportCsv}>
          {exportBusy ? t('analytics.exporting') : t('analytics.exportCsv')}
        </button>
      </div>
      {exportError && <p className="alert" role="alert">{exportError}</p>}

      <div className="dispatch-tools analytics-controls">
        <div className="filter-chips" role="group" aria-label={t('analytics.rangePresets')}>
          {[7, 30, 90].map((days) => (
            <button key={days} type="button" className="chip" aria-pressed={preset === days}
              onClick={() => applyPreset(days)}>
              Last {days} days
            </button>
          ))}
        </div>
        <label>{t('avail.fromWord')}<input type="date" value={from} max={to}
          onChange={(event) => { setPreset(0); setFrom(event.target.value); }} /></label>
        <label>{t('avail.toWord')}<input type="date" value={to} min={from}
          onChange={(event) => { setPreset(0); setTo(event.target.value); }} /></label>
      </div>

      {error && (
        <div className="dashboard-feedback">
          <p className="alert" role="alert">{error}</p>
          <button type="button" className="btn btn--ghost btn--small" onClick={() => setRevision((value) => value + 1)}>{t('common.tryAgain')}</button>
        </div>
      )}
      {!data && !error && <LoadingState label={t('analytics.loading')} />}

      {data && (
        <>
          <div className="analytics-kpis">
            {kpis.map(([label, value]) => (
              <div className="analytics-kpi" key={label}>
                <strong>{value}</strong>
                <span>{label}</span>
              </div>
            ))}
          </div>
          <p className="muted" role="status">
            {data.completions} completions · {data.declineCount} declines ({data.declineRate == null ? '—' : `${data.declineRate}%`} of responded offers)
            {' '}· Avg completion time {minutesText(data.avgCompletionMinutes)}
          </p>

          <div className="analytics-chart" role="img"
            aria-label={`${t('analytics.dailySummaryPrefix')} ${from} ${t('booking.toWord')} ${to}: ${data.totalBookings} ${t('analytics.bookingsInTotal')}${peak ? `, ${t('analytics.peakWord')} ${peak.bookings} ${t('analytics.bookingsOn')} ${peak.date}` : ''}, ${formatRate(data.revenueCollectedPaise / 100)} ${t('analytics.revenueCollectedTail')}`}>
            <div className="analytics-bars" aria-hidden="true">
              {daily.map((day) => (
                <div className="analytics-bar-group" key={day.date}
                  title={`${day.date}: ${day.bookings} ${t('charts.bookingsWord')}, ${formatRate(day.revenuePaise / 100)} ${t('analytics.revenueWord')}`}>
                  <span className="analytics-bar analytics-bar--revenue"
                    style={{ height: `${maxRevenue ? Math.max(day.revenuePaise ? 4 : 0, (day.revenuePaise / maxRevenue) * 100) : 0}%` }} />
                  <span className="analytics-bar analytics-bar--bookings"
                    style={{ height: `${maxBookings ? Math.max(day.bookings ? 4 : 0, (day.bookings / maxBookings) * 100) : 0}%` }} />
                </div>
              ))}
            </div>
            <ul className="analytics-legend" aria-hidden="true">
              <li><span className="analytics-legend__swatch analytics-bar--bookings" />{t('analytics.bookingsPerDay')}</li>
              <li><span className="analytics-legend__swatch analytics-bar--revenue" />{t('analytics.revenuePerDay')}</li>
            </ul>
          </div>
          <p className="muted">
            {peak && maxBookings > 0
              ? `${t('analytics.peakDayPrefix')} ${peak.date} ${t('analytics.withWord')} ${peak.bookings} ${t('analytics.bookingsDot')}`
              : t('analytics.noBookingsYet')}
          </p>

          <div className="analytics-tops">
            <div>
              <h3>{t('analytics.topAreas')}</h3>
              {data.topAreas.length ? (
                <ul className="analytics-top-list">
                  {data.topAreas.map((area) => (
                    <li key={area.areaId ?? area.name}><span>{area.name}</span><strong>{area.bookings}</strong></li>
                  ))}
                </ul>
              ) : (
                <EmptyState title={t('analytics.noBookingsRange')} guidance={t('analytics.areasEmptyText')} />
              )}
            </div>
            <div>
              <h3>{t('analytics.topDrivers')}</h3>
              {data.topEmployees.length ? (
                <ul className="analytics-top-list">
                  {data.topEmployees.map((employee) => (
                    <li key={employee.employeeId}><span>{employee.displayName}</span><strong>{employee.completions}</strong></li>
                  ))}
                </ul>
              ) : (
                <EmptyState title={t('analytics.noCompletionsRange')} guidance={t('analytics.driversEmptyText')} />
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
