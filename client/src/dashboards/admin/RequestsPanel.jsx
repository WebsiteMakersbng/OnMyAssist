import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, formatDuration, formatRate } from '../../api.js';
import AnswerList from '../AnswerList.jsx';
import AssignDialog from './AssignDialog.jsx';

import { STATUS_LABELS } from './sections.js';

import StatusBoard from './StatusBoard.jsx';

const ASSIGNMENT_LABELS = { pending: 'Awaiting reply', accepted: 'Accepted', declined: 'Declined', cancelled: 'Withdrawn' };

function clockOf(value) {
  return new Date(value).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false });
}

function AssignmentTimeline({ assignments }) {
  if (!assignments?.length) return null;
  return (
    <ul className="assign-timeline" aria-label="Assignment history">
      {assignments.map((assignment) => (
        <li key={assignment.id}>
          <strong>{assignment.employee.displayName}</strong> · {ASSIGNMENT_LABELS[assignment.status] || assignment.status}
          {assignment.note && <> · “{assignment.note}”</>} · {clockOf(assignment.respondedAt || assignment.assignedAt)}
        </li>
      ))}
    </ul>
  );
}

function RequestRow({ request, onAssign, onPatch, busy }) {
  const actionable = ['assigned', 'accepted', 'in_progress'].includes(request.status);
  const assignmentAction = request.status === 'assigned' || request.assignments?.at(-1)?.status === 'declined'
    ? 'Transfer'
    : 'Assign';

  return (
    <li className="dispatch-row">
      <div className="dispatch-summary">
        <div><strong>{request.serviceName}</strong><small>{request.reference} · {request.area?.name || 'No area'}</small></div>
        <div><strong>{request.customer?.displayName}</strong><small>{new Date(request.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })} · {clockOf(request.createdAt)}</small></div>
        <div><span className="dispatch-badge" data-stage={request.status}>{STATUS_LABELS[request.status]}</span>
          <small>{request.employee?.displayName || (request.assignments?.at(-1)?.status === 'declined' ? 'Previous offer declined' : '')}</small></div>
        <div>{['new', 'assigned'].includes(request.status) && <button type="button" className="btn btn--small" disabled={busy}
          onClick={() => onAssign(request, assignmentAction)}>{assignmentAction} employee</button>}</div>
      </div>
      <details className="dispatch-details"><summary>Booking details</summary>
        <p>{request.driverBookingSnapshot?.pricing && 'Hourly subtotal '}{formatRate(request.priceAmount)} · {formatDuration(request.durationMinutes)} {request.employee?.phone && ' · ' + request.employee.phone}</p>
        <AnswerList request={request} dispatch />
        <AssignmentTimeline assignments={request.assignments} />
        <div className="request__actions">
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
      </details>
    </li>
  );
}

// Customer requests: status filters and assignment actions. The data comes from
// useRequestMonitor, which keeps polling while other dashboard pages are open.
export default function RequestsPanel({ token, monitor }) {
  const { requests, updatedAt, refresh, replaceRequest } = monitor;
  const [params, setParams] = useSearchParams();
  const filter = Object.keys(STATUS_LABELS).find((key) => key === params.get('status')) || 'all';
  const reference = params.get('reference') || '';
  const [catalog, setCatalog] = useState([]);
  const [assigning, setAssigning] = useState(null);
  const [actionError, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const error = actionError || monitor.error;

  // Pick up anything changed on other pages, such as a newly added employee.
  useEffect(() => {
    const controller = new AbortController();
    api('/admin/services', { token, signal: controller.signal }).then((data) => setCatalog(data.services)).catch((failure) => {
      if (!controller.signal.aborted) setError(failure.message);
    });
    return () => controller.abort();
  }, [token]);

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

  const service = params.get('service') || '';
  const search = params.get('q') || '';
  const serviceKey = (item) => String(item.serviceId ?? item.serviceName);
  const services = new Map((requests || []).map((item) => [serviceKey(item), item.serviceName]));
  for (const entry of catalog) services.set(String(entry.id), entry.name);
  const matching = (requests || []).filter((item) =>
    (!service || serviceKey(item) === service) && (!reference || item.reference === reference) &&
    [item.reference, item.customer?.displayName, item.employee?.displayName, item.area?.name, item.serviceName]
      .some((value) => value?.toLowerCase().includes(search.trim().toLowerCase()))
  );
  const visible = matching.filter((item) => filter === 'all' || item.status === filter);
  function changeFilter(key, value) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete('reference');
    setParams(next, { replace: true });
  }

  return (
    <section className="dash-section">
      <div className="dash-section__head">
        <h2>Request queue</h2>
        {updatedAt && <span className="muted admin-updated">Updated {updatedAt.toLocaleTimeString('en-IN', { hour12: false })}</span>}
      </div>

      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}

      <div className="dispatch-tools">
        <label>Service<select value={service} onChange={(event) => changeFilter('service', event.target.value)}>
          <option value="">All services</option>
          {[...services].sort((a,b) => a[1].localeCompare(b[1])).map(([key,name]) => <option key={key} value={key}>{name}</option>)}
        </select></label>
        <label>Search requests<input type="search" placeholder="Reference, name or area" value={search}
          onChange={(event) => changeFilter('q', event.target.value)} /></label>
        {params.size > 0 && <button type="button" className="chip" onClick={() => setParams({})}>Reset filters</button>}
      </div>
      {requests && <StatusBoard requests={matching} params={params} />}
      {reference && (
        <p className="admin-reference">Showing {reference}{' '}
          <button type="button" className="chip" onClick={() => setParams({})}>Show all requests</button>
        </p>
      )}

      {!requests && !error && <p className="loading-note">Loading requests…</p>}
      {requests && visible.length === 0 && <p className="muted">No requests in this view.</p>}

      {requests && visible.length > 0 && <div aria-hidden="true" className="dispatch-summary dispatch-columns"><span>Service / area</span><span>Customer / received</span><span>Status / employee</span><span>Assignment</span></div>}
      <ul className="dispatch-list">
        {visible.map((request) => (
          <RequestRow key={request.id} request={request} onAssign={(target, action) => setAssigning({ target, action })}
            onPatch={patchStatus} busy={busy} />
        ))}
      </ul>

      {assigning && (
        <AssignDialog
          request={assigning.target}
          action={assigning.action}
          token={token}
          onClose={() => { setAssigning(null); refresh(); }}
          onAssigned={handleAssigned}
        />
      )}
    </section>
  );
}
