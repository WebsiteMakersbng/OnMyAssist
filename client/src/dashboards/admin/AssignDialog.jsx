import { useEffect, useRef, useState } from 'react';
import { api } from '../../api.js';

function EmployeeOption({ employee, action, busy, onPick }) {
  return (
    <button
      type="button"
      className="assign-option"
      aria-label={`${action} to ${employee.displayName}`}
      disabled={busy}
      onClick={() => onPick(employee)}
    >
      <span className="assign-option__name">{employee.displayName}</span>
      <span className="assign-option__meta">
        {employee.area ? employee.area.name : 'No area'}
        {employee.phone ? ` · ${employee.phone}` : ''}
      </span>
      <span className="assign-option__meta">
        {employee.pendingJobs} pending · {employee.activeJobs} active
      </span>
      <span className="dispatch-offer">{action} →</span>
    </button>
  );
}

export default function AssignDialog({ request, action, token, onClose, onAssigned }) {
  const [employees, setEmployees] = useState(null);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const dialogRef = useRef(null);
  const expectedAssignmentId = request.assignments?.at(-1)?.id ?? null;

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setEmployees(null);
    setLoadError('');
    api(`/admin/requests/${request.id}/eligible-employees`, { token, signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return;
        if (data.assignmentId !== expectedAssignmentId) {
          setLoadError('This request changed. Close this window to review the latest assignment.');
          return;
        }
        setEmployees(data.employees);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setLoadError(failure.message);
      });
    return () => controller.abort();
  }, [token, request.id, expectedAssignmentId, reload]);

  const inArea = employees?.filter((employee) => request.area && employee.area?.id === request.area.id) || [];
  const others = employees?.filter((employee) => !request.area || employee.area?.id !== request.area.id) || [];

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
      setEmployees(null);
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
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close assignment dialog" disabled={busy}>
          ✕
        </button>
      </div>

      {(loadError || error) && <p className="alert" role="alert">{loadError || error}</p>}
      {!employees && !loadError && <p className="loading-note" role="status">Checking who’s online for this service…</p>}
      {employees?.length === 0 && <p className="muted">No eligible employees are online for this service.</p>}

      {employees && <button type="button" className="chip" disabled={busy} onClick={() => setReload((current) => current + 1)}>Refresh availability</button>}
      {inArea.length > 0 && (
        <>
          <p className="modal__group-label">In {request.area.name}</p>
          {inArea.map((employee) => (
            <EmployeeOption key={employee.id} employee={employee} action={action} busy={busy} onPick={assign} />
          ))}
        </>
      )}
      {others.length > 0 && (
        <>
          <p className="modal__group-label">{request.area ? 'Other areas' : 'Available employees'}</p>
          {others.map((employee) => (
            <EmployeeOption key={employee.id} employee={employee} action={action} busy={busy} onPick={assign} />
          ))}
        </>
      )}
    </dialog>
  );
}
