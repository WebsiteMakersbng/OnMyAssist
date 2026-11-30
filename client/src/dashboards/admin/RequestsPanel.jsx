import { useEffect, useState } from 'react';
import { api, formatDuration, formatRate } from '../../api.js';
import AnswerList from '../AnswerList.jsx';
import AssignDialog from './AssignDialog.jsx';

const STATUS_LABELS = {
  new: 'Unassigned',
  assigned: 'Waiting for employee',
  accepted: 'Accepted',
  in_progress: 'In progress',
  completed: 'Completed',
  cancelled: 'Cancelled'
};

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'new', label: 'New' },
  { id: 'assigned', label: 'Waiting' },
  { id: 'accepted', label: 'Accepted' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'completed', label: 'Completed' },
  { id: 'cancelled', label: 'Cancelled' }
];

const BADGE_CLASS = {
  new: '',
  assigned: 'badge--waiting',
  accepted: 'badge--confirmed',
  in_progress: 'badge--progress',
  completed: 'badge--completed',
  cancelled: 'badge--cancelled'
};

function clockOf(value) {
  return new Date(value).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false });
}

function AssignmentTimeline({ assignments }) {
  if (!assignments?.length) return null;
  return (
    <ul className="assign-timeline" aria-label="Assignment history">
      {assignments.map((assignment) => (
        <li key={assignment.id}>
          <strong>{assignment.employee.displayName}</strong> · {assignment.status}
          {assignment.note && <> · “{assignment.note}”</>} · {clockOf(assignment.respondedAt || assignment.assignedAt)}
        </li>
      ))}
    </ul>
  );
}

function RequestRow({ request, onAssign, onPatch, busy }) {
  const actionable = ['assigned', 'accepted', 'in_progress'].includes(request.status);

  return (
    <li className="request">
      <div className="request__head">
        <div>
          <strong>{request.serviceName}</strong>
          <span className={`badge ${BADGE_CLASS[request.status] || ''}`}>{STATUS_LABELS[request.status]}</span>
          <span className="muted">
            {' '}
            · {request.reference} · {request.customer?.displayName} ·{' '}
            {new Date(request.createdAt).toLocaleString('en-IN')}
          </span>
        </div>
      </div>
      <p className="muted request__meta">
        {request.area ? `${request.area.name} · ` : ''}
        {formatRate(request.priceAmount)} · {formatDuration(request.durationMinutes)}
        {request.employee
          ? ` · ${request.employee.displayName}${request.employee.phone ? ` · ${request.employee.phone}` : ''}`
          : ''}
      </p>
      <AssignmentTimeline assignments={request.assignments} />
      <AnswerList answers={request.answers} />
      {(request.status === 'new' || actionable) && (
        <div className="request__actions">
          {request.status === 'new' && (
            <button type="button" className="btn btn--small" onClick={() => onAssign(request)} disabled={busy}>
              Assign
            </button>
          )}
          {actionable && (
            <button type="button" className="btn btn--ghost btn--small" onClick={() => onAssign(request)} disabled={busy}>
              Reassign
            </button>
          )}
          {(request.status === 'assigned' || request.status === 'accepted') && (
            <button
              type="button"
              className="btn btn--ghost btn--small"
              onClick={() => onPatch(request, 'new')}
              disabled={busy}
            >
              Unassign
            </button>
          )}
          {actionable && (
            <button
              type="button"
              className="btn btn--ghost btn--small"
              onClick={() => onPatch(request, 'completed')}
              disabled={busy}
            >
              Mark completed
            </button>
          )}
          {actionable && (
            <button
              type="button"
              className="btn btn--ghost btn--small btn--danger"
              onClick={() => {
                if (window.confirm(`Cancel ${request.reference} (${request.serviceName})? This cannot be undone.`)) {
                  onPatch(request, 'cancelled');
                }
              }}
              disabled={busy}
            >
              Cancel
            </button>
          )}
        </div>
      )}
    </li>
  );
}

// Customer requests: status filters and assignment actions. The data comes from
// useRequestMonitor, which keeps polling while other dashboard pages are open.
export default function RequestsPanel({ token, monitor }) {
  const { requests, employees, updatedAt, dialogOpenRef, refresh, replaceRequest } = monitor;
  const [filter, setFilter] = useState('all');
  const [assigning, setAssigning] = useState(null);
  const [actionError, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const error = actionError || monitor.error;

  // Pick up anything changed on other pages, such as a newly added employee.
  useEffect(() => {
    refresh();
  }, [refresh]);

  // Polling pauses while the assign dialog is open.
  useEffect(() => {
    dialogOpenRef.current = assigning != null;
    return () => {
      dialogOpenRef.current = false;
    };
  }, [assigning, dialogOpenRef]);

  function handleAssigned(updated) {
    replaceRequest(updated);
    setAssigning(null);
    monitor.refreshEmployees();
  }

  async function patchStatus(request, status) {
    setBusy(true);
    setError('');
    try {
      const data = await api(`/admin/requests/${request.id}`, {
        method: 'PATCH',
        token,
        body: JSON.stringify({ status })
      });
      replaceRequest(data.request);
    } catch (patchError) {
      setError(patchError.message);
    } finally {
      setBusy(false);
    }
  }

  const counts = { all: requests?.length ?? 0 };
  for (const item of requests || []) counts[item.status] = (counts[item.status] || 0) + 1;
  const visible = !requests ? [] : filter === 'all' ? requests : requests.filter((item) => item.status === filter);

  return (
    <section className="dash-section">
      <div className="dash-section__head">
        <h2>Requests</h2>
        {updatedAt && <span className="muted admin-updated">Updated {updatedAt.toLocaleTimeString('en-IN', { hour12: false })}</span>}
      </div>

      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}

      <div className="filter-chips" role="group" aria-label="Filter requests by status">
        {FILTERS.map((item) => (
          <button
            key={item.id}
            type="button"
            className="chip"
            aria-pressed={filter === item.id}
            onClick={() => setFilter(item.id)}
          >
            {item.label} <span className="chip__count">{counts[item.id] || 0}</span>
          </button>
        ))}
      </div>

      {!requests && !error && <p className="loading-note">Loading requests…</p>}
      {requests && visible.length === 0 && <p className="muted">No requests in this view.</p>}

      <ul className="request-list">
        {visible.map((request) => (
          <RequestRow key={request.id} request={request} onAssign={setAssigning} onPatch={patchStatus} busy={busy} />
        ))}
      </ul>

      {assigning && (
        <AssignDialog
          request={assigning}
          employees={employees}
          token={token}
          onClose={() => setAssigning(null)}
          onAssigned={handleAssigned}
        />
      )}
    </section>
  );
}
