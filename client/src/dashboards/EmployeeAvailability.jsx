import { t, useLocale } from '../i18n.js';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import EmptyState from '../components/EmptyState.jsx';
import { OFFICE_PHONE_LABEL, OFFICE_PHONE_TEL } from './employee/employeeUtils.js';

const DAY_ORDER = [
  [1, t('avail.monday')], [2, t('avail.tuesday')], [3, t('avail.wednesday')], [4, t('avail.thursday')],
  [5, t('avail.friday')], [6, t('avail.saturday')], [0, t('avail.sunday')]
];

function blankDay() {
  return { enabled: false, startTime: '09:00', endTime: '17:00', areaId: '' };
}

function daysFromWindows(windows) {
  const days = Object.fromEntries(DAY_ORDER.map(([weekday]) => [weekday, blankDay()]));
  for (const window of windows ?? []) {
    if (!days[window.weekday] || days[window.weekday].enabled) continue;
    days[window.weekday] = {
      enabled: true,
      startTime: String(window.startTime || '09:00').slice(0, 5),
      endTime: String(window.endTime || '17:00').slice(0, 5),
      areaId: window.areaId == null ? '' : String(window.areaId)
    };
  }
  return days;
}

function WeeklyScheduleEditor({ token }) {
  useLocale();
  const [days, setDays] = useState(null);
  const [areas, setAreas] = useState([]);
  const [nextOfferable, setNextOfferable] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await api('/employee/availability-windows', { token });
      setDays(daysFromWindows(result.windows));
      setAreas(result.areas ?? []);
      setNextOfferable(result.nextOfferable ?? '');
      setError('');
    } catch (failure) {
      setError(failure.message || t('avail.loadFailed'));
    }
  }, [token]);

  useEffect(() => { load(); }, [load]);

  function updateDay(weekday, patch) {
    setDays((current) => ({ ...current, [weekday]: { ...current[weekday], ...patch } }));
    setSaved(false);
  }

  async function save() {
    setSaving(true);
    setError('');
    try {
      const windows = DAY_ORDER
        .map(([weekday]) => weekday)
        .filter((weekday) => days[weekday]?.enabled)
        .map((weekday) => ({
          weekday,
          startTime: days[weekday].startTime,
          endTime: days[weekday].endTime,
          areaId: days[weekday].areaId ? Number(days[weekday].areaId) : null
        }));
      const result = await api('/employee/availability-windows', {
        method: 'PUT', token, body: JSON.stringify({ windows })
      });
      setDays(daysFromWindows(result.windows));
      setNextOfferable(result.nextOfferable ?? '');
      setSaved(true);
    } catch (failure) {
      setError(failure.details ? Object.values(failure.details)[0] : failure.message);
    } finally {
      setSaving(false);
    }
  }

  if (!days) {
    return (
      <div className="weekly-schedule">
        <h3>{t('avail.weeklySchedule')}</h3>
        {error ? <p className="alert" role="alert">{error}</p> : <p className="loading-note" role="status">{t('avail.loadingSchedule')}</p>}
      </div>
    );
  }

  return (
    <div className="weekly-schedule">
      <h3>{t('avail.weeklySchedule')}</h3>
      <p className="hint">
        {t('avail.scheduleIntro')}
      </p>
      {nextOfferable && <p className="hint" role="status">{nextOfferable}</p>}
      {error && <p className="alert" role="alert">{error}</p>}
      {saved && <p className="alert profile-alert--ok" role="status">{t('avail.scheduleSaved')}</p>}
      <ul className="weekly-days">
        {DAY_ORDER.map(([weekday, label]) => {
          const day = days[weekday];
          return (
            <li key={weekday} className="weekly-day">
              <label className="check">
                <input
                  type="checkbox"
                  checked={day.enabled}
                  onChange={(event) => updateDay(weekday, { enabled: event.target.checked })}
                />
                {label}
              </label>
              {day.enabled && (
                <span className="weekly-day__controls">
                  <label>
                    {t('avail.fromWord')}
                    <input type="time" value={day.startTime} onChange={(event) => updateDay(weekday, { startTime: event.target.value })} />
                  </label>
                  <label>
                    {t('avail.toWord')}
                    <input type="time" value={day.endTime} onChange={(event) => updateDay(weekday, { endTime: event.target.value })} />
                  </label>
                  <label>
                    {t('review.area')}
                    <select value={day.areaId} onChange={(event) => updateDay(weekday, { areaId: event.target.value })}>
                      <option value="">{t('avail.allAreas')}</option>
                      {areas.map((area) => <option key={area.id} value={area.id}>{area.name}</option>)}
                    </select>
                  </label>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <div className="jobactions">
        <button type="button" className="btn btn--small" disabled={saving} onClick={save}>
          {saving ? t('avail.saving') : t('avail.saveSchedule')}
        </button>
      </div>
    </div>
  );
}

export default function EmployeeAvailability({
  token,
  services,
  loading,
  loadError,
  error,
  savingId,
  onToggle,
  onRetry
}) {
  useLocale();
  const anyOffline = (services ?? []).some((service) => service.isActive && !service.isOnline);
  return (
    <section className="dash-section customer-subpage employee-panel" id="availability" tabIndex={-1} aria-labelledby="availability-heading">
      <div className="admin-panel__head">
        <div>
          <h2 id="availability-heading">{t('avail.servicesYouCanTake')}</h2>
          <p>{t('avail.goOnlineText')}</p>
        </div>
      </div>

      {(loadError || error) && <p className="alert" role="alert">{loadError || error}</p>}
      {loadError && (
        <button type="button" className="btn btn--ghost btn--small" onClick={onRetry}>
          {t('common.tryAgain')}
        </button>
      )}
      {loading && <p className="loading-note" role="status">{t('avail.loadingServices')}</p>}
      {services?.length === 0 && (
        <EmptyState
          title={t('avail.noServices')}
          guidance={`${t('avail.noServicesTextPrefix')} ${OFFICE_PHONE_LABEL} ${t('avail.noServicesTail')}`}
          actionLabel={`${t('avail.callWord')} ${OFFICE_PHONE_LABEL}`}
          onAction={() => { window.location.href = OFFICE_PHONE_TEL; }}
        />
      )}

      {services?.length > 0 && (
        <ul className="availability-list">
          {services.map((service) => (
            <li key={service.id} className="availability-row">
              <strong>{service.name}</strong>
              <span className={`badge badge--${service.isActive && service.isOnline ? 'confirmed' : 'inactive'}`} role="status">
                {!service.isActive ? t('avail.inactive') : service.isOnline ? t('avail.online') : t('avail.offline')}
              </span>
              {service.isActive && (
                <button
                  type="button"
                  className={`btn btn--small${service.isOnline ? ' btn--ghost' : ''}`}
                  aria-label={`Go ${service.isOnline ? t('avail.offlineWord') : t('avail.onlineWord')} for ${service.name}`}
                  disabled={savingId != null}
                  onClick={() => onToggle(service.id, !service.isOnline)}
                >
                  {savingId === service.id ? t('avail.saving') : service.isOnline ? t('avail.goOffline') : t('avail.goOnline')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {token && <WeeklyScheduleEditor token={token} />}
      {anyOffline && (
        <p className="hint">{t('avail.offlineNotice')}</p>
      )}
    </section>
  );
}
