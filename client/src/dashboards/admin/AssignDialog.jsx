import { t, useLocale } from '../../i18n.js';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../api.js';

function EmployeeOption({ employee, selected, disabled, onPick }) {
  useLocale();
  return (
    <label className="assign-option" data-selected={selected}>
      <input type="radio" name="employee" checked={selected} disabled={disabled} onChange={() => onPick(employee.id)} />
      <span>
        <span className="assign-option__name">{employee.displayName}
          {employee.isCustomerFavourite && <span className="chip" aria-label={t('assign.favouriteDriverLabel')}> {t('assign.customerFavourite')}</span>}
        </span>
        <span className="assign-option__meta">
          {employee.area ? employee.area.name : t('adminOverview.noArea')}
          {employee.phone ? ` · ${employee.phone}` : ''}
        </span>
        <span className="assign-option__meta">
          {employee.pendingJobs} pending · {employee.activeJobs} active
        </span>
      </span>
    </label>
  );
}

export default function AssignDialog({ request, action, token, onClose, onAssigned }) {
  useLocale();
  const [employees, setEmployees] = useState(null);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const dialogRef = useRef(null);
  const expectedAssignmentId = request.assignments?.at(-1)?.id ?? null;

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setRefreshing(true);
    setLoadError('');
    api(`/admin/requests/${request.id}/eligible-employees`, { token, signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return;
        if (data.assignmentId !== expectedAssignmentId) {
          setLoadError(t('assign.requestChanged'));
          return;
        }
        setEmployees(data.employees);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setLoadError(failure.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setRefreshing(false);
      });
    return () => controller.abort();
  }, [token, request.id, expectedAssignmentId, reload]);

  const matching = (employees ?? []).filter((employee) => [employee.displayName, employee.phone, employee.area?.name]
    .some((value) => value?.toLowerCase().includes(search.trim().toLowerCase())));
  const inArea = matching.filter((employee) => request.area && employee.area?.id === request.area.id);
  const others = matching.filter((employee) => !request.area || employee.area?.id !== request.area.id);
  const selected = matching.find((employee) => employee.id === selectedId);
  const disabled = busy || refreshing || Boolean(loadError);

  async function assign(employee) {
    setBusy(true);
    setError('');
    try {
      const data = await api(`/admin/requests/${request.id}/assign`, {
        method: 'POST',
        token,
        body: JSON.stringify({ employeeId: employee.id, expectedAssignmentId })
      });
      onAssigned(data.request);
    } catch (assignError) {
      setError(assignError.message);
      setReload((current) => current + 1);
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="modal"
      aria-labelledby="assign-dialog-title"
      aria-describedby="assign-dialog-description"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="modal__head">
        <div>
          <h3 id="assign-dialog-title">{action} {request.reference}</h3>
          <p className="muted" id="assign-dialog-description">
            {request.serviceName} · {request.customer?.displayName}
            {request.area ? ` · ${request.area.name}` : ''}
          </p>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label={t('assign.closeDialog')} disabled={busy}>
          ✕
        </button>
      </div>

      {(loadError || error) && <p className="alert" role="alert">{loadError || error}</p>}
      {refreshing && <p className="loading-note" role="status">{t('assign.checkingOnline')}</p>}
      {employees?.length === 0 && <p className="dashboard-empty">{t('assign.noneOnline')}</p>}

      <div className="dispatch-tools">
        {employees?.length > 0 && <label>{t('assign.searchDrivers')}
          <input type="search" placeholder={t('assign.searchPlaceholder')} value={search} onChange={(event) => setSearch(event.target.value)} />
        </label>}
        <button type="button" className="chip" disabled={busy || refreshing}
          onClick={() => setReload((current) => current + 1)}>{t('assign.refreshAvailability')}</button>
      </div>
      {employees?.length > 0 && matching.length === 0 && <p className="dashboard-empty">{t('assign.noMatch')}</p>}
      {inArea.length > 0 && (
        <>
          <p className="modal__group-label">In {request.area.name}</p>
          {inArea.map((employee) => (
            <EmployeeOption key={employee.id} employee={employee}
              selected={selectedId === employee.id} disabled={disabled} onPick={setSelectedId} />
          ))}
        </>
      )}
      {others.length > 0 && (
        <>
          <p className="modal__group-label">{request.area ? t('assign.otherAreas') : t('assign.availableDrivers')}</p>
          {others.map((employee) => (
            <EmployeeOption key={employee.id} employee={employee}
              selected={selectedId === employee.id} disabled={disabled} onPick={setSelectedId} />
          ))}
        </>
      )}
      {employees?.length > 0 && <div className="assign-submit">
        <p className="muted">{selected ? selected.displayName : t('assign.chooseEmployee')}</p>
        <button type="button" className="btn btn--small" disabled={disabled || !selected}
          onClick={() => assign(selected)}>{busy ? t('assign.sendingOffer') : `${action} ${t('assign.bookingWord')}`}</button>
      </div>}
    </dialog>
  );
}
