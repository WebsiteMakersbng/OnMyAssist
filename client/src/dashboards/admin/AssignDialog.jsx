import { useEffect, useRef, useState } from 'react';
import { api } from '../../api.js';

function EmployeeOption({ employee, busy, onPick }) {
  return (
    <button
      type="button"
      className="assign-option"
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
    </button>
  );
}

// Modal for picking an employee to assign to a request.
// Employees in the request's area are listed first.
export default function AssignDialog({ request, employees, token, onClose, onAssigned }) {
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);
  const dialogRef = useRef(null);

  useEffect(() => {
    dialogRef.current?.focus();

    function onKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const focusables = dialogRef.current.querySelectorAll('button:not(:disabled), input, select, a[href]');
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const active = employees.filter((employee) => employee.isActive);
  const areaId = request.area?.id ?? null;
  const inArea = areaId == null ? [] : active.filter((employee) => employee.area?.id === areaId);
  const others = areaId == null ? active : active.filter((employee) => employee.area?.id !== areaId);

  async function assign(employee) {
    setBusyId(employee.id);
    setError('');
    try {
      const data = await api(`/admin/requests/${request.id}/assign`, {
        method: 'POST',
        token,
        body: JSON.stringify({ employeeId: employee.id })
      });
      onAssigned(data.request);
    } catch (assignError) {
      setError(assignError.message);
      setBusyId(null);
    }
  }

  return (
    <div
      className="modal-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="assign-dialog-title"
        tabIndex={-1}
      >
        <div className="modal__head">
          <div>
            <h3 id="assign-dialog-title">Assign {request.reference}</h3>
            <p className="muted">
              {request.serviceName} · {request.customer?.displayName}
              {request.area ? ` · ${request.area.name}` : ''}
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close assign dialog">
            ✕
          </button>
        </div>

        {error && (
          <p className="alert" role="alert">
            {error}
          </p>
        )}

        {inArea.length > 0 && (
          <>
            <p className="modal__group-label">In {request.area.name}</p>
            {inArea.map((employee) => (
              <EmployeeOption key={employee.id} employee={employee} busy={busyId != null} onPick={assign} />
            ))}
          </>
        )}

        {others.length > 0 ? (
          <>
            <p className="modal__group-label">
              {inArea.length > 0 ? 'Other areas' : areaId == null ? 'All employees' : 'Other areas'}
            </p>
            {others.map((employee) => (
              <EmployeeOption key={employee.id} employee={employee} busy={busyId != null} onPick={assign} />
            ))}
          </>
        ) : (
          inArea.length === 0 && <p className="muted">No active employees yet.</p>
        )}
      </div>
    </div>
  );
}
