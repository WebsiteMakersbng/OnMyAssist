import { t, useLocale } from '../../i18n.js';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api.js';
import EmptyState from '../../components/EmptyState.jsx';
import LoadingState from '../../components/LoadingState.jsx';

// Manage service areas: list with employee counts, add, delete.
export default function AreasPanel({ token }) {
  useLocale();
  const [areas, setAreas] = useState(null);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    api('/admin/areas', { token })
      .then((data) => setAreas(data.areas))
      .catch((loadError) => setError(loadError.message));
  }, [token]);

  useEffect(load, [load]);

  async function addArea(event) {
    event.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    setError('');
    try {
      const data = await api('/admin/areas', { method: 'POST', token, body: JSON.stringify({ name: name.trim() }) });
      setAreas((current) => [...current, data.area]);
      setName('');
    } catch (addError) {
      setError(addError.details?.name || addError.message);
    } finally {
      setSaving(false);
    }
  }

  function areaCounts(area) {
    return {
      employees: area.employees ?? area.employeeCount ?? 0,
      requests: area.requestCount ?? 0,
      savedAreas: area.savedAreas ?? 0
    };
  }

  function isBlocked(area) {
    const counts = areaCounts(area);
    return counts.employees > 0 || counts.requests > 0 || counts.savedAreas > 0;
  }

  async function removeArea(area) {
    const counts = areaCounts(area);
    if (isBlocked(area)) {
      setError(`"${area.name}" ${t('areas.inUseBy')} ${counts.employees} ${t('areas.driversCountWord')} ${t('areas.andWord')} ${counts.requests} ${t('areas.requestsCountDot')} ${t('areas.subtitle')}`);
      return;
    }
    if (!window.confirm(`${t('common.delete')} "${area.name}"? ${t('areas.deleteConfirmTail')}`)) return;
    setError('');
    try {
      await api(`/admin/areas/${area.id}`, { method: 'DELETE', token });
      setAreas((current) => current.filter((item) => item.id !== area.id));
    } catch (deleteError) {
      const counts = deleteError.counts;
      setError(counts
        ? `${deleteError.message} (${counts.employees} ${t('areas.driversCountComma')} ${counts.requests} ${t('areas.requestsCountParen')}`
        : deleteError.message);
    }
  }

  return (
    <section className="dash-section">
      <h2>{t('areas.title')}</h2>

      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}

      {!areas && !error && <LoadingState label={t('areas.loading')} />}

      {areas && (
        <>
          {areas.length === 0 && (
            <EmptyState
              title={t('adminOverview.noCoverageYet')}
              guidance={t('areas.emptyText')}
              actionLabel={t('areas.addAnArea')}
              onAction={() => document.getElementById('area-name')?.focus()}
            />
          )}
          <ul className="area-list">
            {areas.map((area) => {
              const counts = areaCounts(area);
              const blocked = isBlocked(area);
              return (
                <li key={area.id} className="area-row">
                  <span>
                    {area.name}{' '}
                    <span className="muted">
                      · {counts.employees} driver{counts.employees === 1 ? '' : 's'}
                      {' · '}{counts.requests} request{counts.requests === 1 ? '' : 's'}
                      {counts.savedAreas > 0 && ` · ${counts.savedAreas} ${counts.savedAreas === 1 ? t('areas.savedAreaWord') : t('areas.savedAreasWord')}`}
                    </span>
                    {blocked && <span className="hint"> {t('areas.subtitle')}</span>}
                  </span>
                  <button
                    type="button"
                    className="btn btn--ghost btn--small btn--danger"
                    disabled={blocked}
                    title={blocked ? t('areas.reassignHint') : undefined}
                    onClick={() => removeArea(area)}
                  >
                    {t('common.delete')}
                  </button>
                </li>
              );
            })}
          </ul>
          <form className="area-add" onSubmit={addArea}>
            <div className="field area-add__field">
              <label htmlFor="area-name">{t('areas.newArea')}</label>
              <input
                id="area-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={t('areas.examplePlaceholder')}
              />
            </div>
            <button type="submit" className="btn" disabled={saving || !name.trim()}>
              {saving ? t('correction.addingNote') : t('areas.addArea')}
            </button>
          </form>
        </>
      )}
    </section>
  );
}
