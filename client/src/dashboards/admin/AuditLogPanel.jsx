import {t, useLocale, localeBcp47 } from '../../i18n.js';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api.js';
import EmptyState from '../../components/EmptyState.jsx';
import LoadingState from '../../components/LoadingState.jsx';

const ENTITY_TYPES = [
  '', 'request', 'employee', t('adminOverview.serviceWord'), 'payout', 'area', 'customer', 'enquiry', 'issue'
];

// Audit trail viewer (AUD-019): every recorded admin mutation, newest
// first, filterable by actor, action, and entity.
export default function AuditLogPanel({ token }) {
  useLocale();
  const [entries, setEntries] = useState(null);
  const [actorId, setActorId] = useState('');
  const [action, setAction] = useState('');
  const [entityType, setEntityType] = useState('');
  const [entityId, setEntityId] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (actorId.trim()) params.set('actorId', actorId.trim());
    if (action.trim()) params.set('action', action.trim());
    if (entityType) params.set('entityType', entityType);
    if (entityId.trim()) params.set('entityId', entityId.trim());
    params.set('limit', '100');
    try {
      const data = await api(`/admin/audit-log?${params.toString()}`, { token });
      setEntries(data.entries);
      setError('');
    } catch (failure) {
      setError(failure.message);
    }
  }, [token, actorId, action, entityType, entityId]);

  useEffect(() => {
    const timer = setTimeout(() => { load(); }, 250);
    return () => clearTimeout(timer);
  }, [load]);

  const hasFilters = actorId || action || entityType || entityId;

  function clearFilters() {
    setActorId('');
    setAction('');
    setEntityType('');
    setEntityId('');
  }

  return (
    <section className="dash-section">
      <div className="dash-section__head"><h2>{t('nav.auditLog')}</h2></div>

      {error && <p className="alert" role="alert">{error}</p>}

      <div className="dispatch-tools">
        <label>{t('audit.actorId')}
          <input type="number" min="1" placeholder={t('audit.anyWord')} value={actorId}
            onChange={(event) => setActorId(event.target.value)} />
        </label>
        <label>{t('audit.action')}
          <input type="search" placeholder={t('audit.examplePlaceholder')} value={action}
            onChange={(event) => setAction(event.target.value)} />
        </label>
        <label>{t('audit.entityType')}
          <select value={entityType} onChange={(event) => setEntityType(event.target.value)}>
            <option value="">{t('audit.anyEntity')}</option>
            {ENTITY_TYPES.filter(Boolean).map((type) => (
              <option key={type} value={type}>{type}</option>
            ))}
          </select>
        </label>
        <label>{t('audit.entityId')}
          <input type="number" min="1" placeholder={t('audit.anyWord')} value={entityId}
            onChange={(event) => setEntityId(event.target.value)} />
        </label>
        {hasFilters && (
          <button type="button" className="chip" onClick={clearFilters}>{t('common.resetFilters')}</button>
        )}
      </div>

      {!entries && !error && <LoadingState label={t('audit.loading')} />}
      {entries && entries.length === 0 && (
        <EmptyState
          title={hasFilters ? t('audit.noMatch') : t('audit.noneYet')}
          guidance={hasFilters ? t('audit.noMatchText') : t('audit.noneText')}
          actionLabel={hasFilters ? t('common.clearFilters') : undefined}
          onAction={hasFilters ? clearFilters : undefined}
        />
      )}

      {entries && entries.length > 0 && (
        <table className="admin-table">
          <thead>
            <tr><th scope="col">{t('audit.when')}</th><th scope="col">{t('audit.actor')}</th><th scope="col">{t('audit.action')}</th><th scope="col">{t('audit.entity')}</th><th scope="col">{t('job.detailWord')}</th></tr>
          </thead>
          <tbody>
            {entries.map((entry) => (
              <tr key={entry.id}>
                <td>{entry.createdAt ? new Date(entry.createdAt).toLocaleString(localeBcp47()) : '—'}</td>
                <td>
                  {entry.actorName || t('audit.system')}
                  {entry.actorRole && <small>{entry.actorRole}{entry.actorId ? ` · #${entry.actorId}` : ''}</small>}
                </td>
                <td>{entry.action}</td>
                <td>{entry.entityType}{entry.entityId != null ? ` #${entry.entityId}` : ''}</td>
                <td>
                  {entry.detail ? (
                    <span className="audit-detail" title={JSON.stringify(entry.detail)}>
                      {typeof entry.detail === 'string' ? entry.detail : JSON.stringify(entry.detail)}
                    </span>
                  ) : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
