import { useCallback, useEffect, useRef, useState } from 'react';
import { t, useLocale } from '../../i18n.js';
import { api } from '../../api.js';
import EmptyState from '../../components/EmptyState.jsx';
import { Pin, Plus, Search } from '../../components/Icons.jsx';
import LoadingState from '../../components/LoadingState.jsx';
import hyderabadCatalog from '../../../../shared/hyderabad-postal-areas.json';

const PAGE_SIZE = 20;

function areaCounts(area) {
  return {
    employees: area.employees ?? area.employeeCount ?? 0,
    requests: area.requestCount ?? 0,
    savedAreas: area.savedAreas ?? 0
  };
}

function localitiesFor(area) {
  const localities = (area.postalCodes ?? []).flatMap((code) => {
    const entry = hyderabadCatalog.codes[code];
    return entry ? [entry.area, ...(entry.localities ?? [])] : [];
  });
  return [...new Set(localities)].filter((name) => name !== area.name);
}

function makeDraft(area) {
  return {
    id: area?.id ?? null,
    name: area?.name ?? '',
    codes: (area?.postalCodes ?? []).join(', '),
    revision: area?.revision ?? 0
  };
}

export default function AreasPanel({ token }) {
  useLocale();
  const [areas, setAreas] = useState(null);
  const [editor, setEditor] = useState(null);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const editorName = useRef(null);

  const load = useCallback(() => {
    api('/admin/areas', { token })
      .then(({ areas: loaded }) => setAreas(loaded))
      .catch((failure) => setError(failure.message));
  }, [token]);

  useEffect(load, [load]);
  useEffect(() => { editorName.current?.focus(); }, [editor?.id]);

  function openEditor(area) {
    setError('');
    setFieldErrors({});
    setEditor(makeDraft(area));
  }

  async function saveArea(event) {
    event.preventDefault();
    if (!editor.name.trim()) return;
    const editing = editor.id != null;
    setSaving(true);
    setError('');
    setFieldErrors({});
    try {
      const { area } = await api(editing ? `/admin/areas/${editor.id}` : '/admin/areas', {
        method: editing ? 'PATCH' : 'POST', token,
        body: JSON.stringify({
          name: editor.name.trim(),
          postalCodes: editor.codes.split(/[\s,]+/).filter(Boolean),
          ...(editing && { expectedRevision: editor.revision })
        })
      });
      setAreas((current) => [...current.filter(({ id }) => id !== area.id), area]
        .sort((left, right) => left.name.localeCompare(right.name)));
      setEditor(null);
    } catch (failure) {
      setFieldErrors(failure.details ?? {});
      setError(failure.details?.name || failure.details?.postalCodes || failure.message);
      if (failure.code === 'area_coverage_changed') {
        setEditor(null);
        load();
      }
    } finally {
      setSaving(false);
    }
  }

  async function removeArea(area) {
    if (!window.confirm(`${t('common.delete')} "${area.name}"? ${t('areas.deleteConfirmTail')}`)) return;
    setSaving(true);
    setError('');
    try {
      await api(`/admin/areas/${area.id}`, { method: 'DELETE', token });
      setAreas((current) => current.filter((item) => item.id !== area.id));
      if (editor?.id === area.id) setEditor(null);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setSaving(false);
    }
  }

  const needle = search.trim().toLowerCase();
  const entries = (areas ?? []).map((area) => ({ area, localities: localitiesFor(area) }));
  const results = entries.filter(({ area, localities }) =>
    !needle || [area.name, ...(area.postalCodes ?? []), ...localities].some((value) => value.toLowerCase().includes(needle)));
  const pinCount = (areas ?? []).reduce((count, area) => count + (area.postalCodes?.length ?? 0), 0);
  const pages = Math.max(1, Math.ceil(results.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages);
  const offset = (currentPage - 1) * PAGE_SIZE;

  return (
    <section className="dash-section area-directory">
      <header className="dash-section__head">
        <h2>{t('areas.title')}</h2>
        {areas && (
          <button type="button" className="btn" disabled={saving} aria-expanded={editor?.id === null}
            onClick={() => openEditor()}>
            <Plus /> {t('areas.addArea')}
          </button>
        )}
      </header>

      {error && <p className="alert" role="alert">{error}</p>}
      {!areas && !error && <LoadingState label={t('areas.loading')} />}

      {areas && (
        <>
          <div className="area-directory__toolbar">
            <div className="area-directory__search">
              <label className="visually-hidden" htmlFor="area-search">{t('areas.search')}</label>
              <Search />
              <input id="area-search" type="search" placeholder={t('areas.searchPlaceholder')} value={search}
                onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
            </div>
            <div className="area-directory__totals">
              <span><strong>{areas.length}</strong> {t('areas.areaCountLabel')}</span>
              <span><strong>{pinCount}</strong> {t('areas.postalCodes')}</span>
            </div>
          </div>

          {editor && (
            <form className="area-editor" onSubmit={saveArea}>
              <h3>{editor.id == null ? t('areas.addAnArea') : t('areas.editArea')}</h3>
              <div className="area-editor__fields">
                <div className="field">
                  <label htmlFor="area-name">{t('areas.areaName')}</label>
                  <input id="area-name" ref={editorName} value={editor.name} required maxLength={80}
                    onChange={(event) => setEditor({ ...editor, name: event.target.value })}
                    placeholder={t('areas.examplePlaceholder')} aria-invalid={Boolean(fieldErrors.name)} />
                </div>
                <div className="field">
                  <label htmlFor="area-codes">{t('areas.postalCodes')}</label>
                  <input id="area-codes" value={editor.codes} placeholder="500001, 500002"
                    onChange={(event) => setEditor({ ...editor, codes: event.target.value })}
                    aria-describedby="area-codes-hint" aria-invalid={Boolean(fieldErrors.postalCodes)} />
                  <p className="hint" id="area-codes-hint">{t('areas.postalCodesHint')}</p>
                </div>
              </div>
              <div className="area-editor__actions">
                <button type="button" className="btn btn--ghost" disabled={saving} onClick={() => setEditor(null)}>
                  {t('common.cancel')}
                </button>
                <button type="submit" className="btn" disabled={saving || !editor.name.trim()}>
                  {editor.id == null ? t('areas.addArea') : t('areas.saveArea')}
                </button>
              </div>
            </form>
          )}

          {areas.length === 0 && !editor && (
            <EmptyState title={t('adminOverview.noCoverageYet')} guidance={t('areas.emptyText')} />
          )}
          {areas.length > 0 && results.length === 0 && (
            <EmptyState title={t('areas.noMatches')} guidance={t('areas.searchPlaceholder')} />
          )}

          {results.length > 0 && (
            <>
              <ul className="area-list">
                {results.slice(offset, offset + PAGE_SIZE).map(({ area, localities }) => {
                  const { employees, requests, savedAreas } = areaCounts(area);
                  const blocked = employees + requests + savedAreas > 0;
                  return (
                    <li key={area.id} className="area-row">
                      <div className="area-row__identity">
                        <span className="area-row__icon"><Pin /></span>
                        <div>
                          <h3>{area.name}</h3>
                          {localities.length > 0 && <p>{localities.join(', ')}</p>}
                        </div>
                      </div>
                      <div className="area-row__coverage">
                        {area.postalCodes?.length ? area.postalCodes.map((code) => (
                          <span className="area-row__pin" key={code}>{code}</span>
                        )) : <span className="hint">{t('areas.noPostalCodes')}</span>}
                      </div>
                      <div className="area-row__management">
                        {blocked && <p className="hint" title={t('areas.reassignHint')}>
                          {employees} {t('areas.driversCountWord')} · {requests} {t('areas.requestsCountLabel')}
                          {savedAreas > 0 && ` · ${savedAreas} ${savedAreas === 1 ? t('areas.savedAreaWord') : t('areas.savedAreasWord')}`}
                        </p>}
                        <div className="area-row__actions">
                          <button type="button" className="btn btn--ghost btn--small" disabled={saving}
                            aria-label={`${t('common.edit')} ${area.name}`} onClick={() => openEditor(area)}>
                            {t('common.edit')}
                          </button>
                          <button type="button" className="btn btn--ghost btn--small btn--danger" disabled={blocked || saving}
                            aria-label={`${t('common.delete')} ${area.name}`} title={blocked ? t('areas.reassignHint') : undefined}
                            onClick={() => removeArea(area)}>
                            {t('common.delete')}
                          </button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
              {pages > 1 && (
                <nav className="area-directory__pages" aria-label={t('areas.pagination')}>
                  <span aria-live="polite">{offset + 1}–{Math.min(offset + PAGE_SIZE, results.length)} / {results.length}</span>
                  <button type="button" className="btn btn--ghost btn--small" disabled={currentPage === 1}
                    onClick={() => setPage(currentPage - 1)}>{t('areas.previous')}</button>
                  <button type="button" className="btn btn--ghost btn--small" disabled={currentPage === pages}
                    onClick={() => setPage(currentPage + 1)}>{t('areas.next')}</button>
                </nav>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
