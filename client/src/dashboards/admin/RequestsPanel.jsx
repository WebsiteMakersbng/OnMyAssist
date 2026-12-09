import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, formatDuration, formatRate } from '../../api.js';
import AnswerList from '../AnswerList.jsx';
import PaymentStatus from '../PaymentStatus.jsx';
import AssignDialog from './AssignDialog.jsx';

import { isDispatchable, STATUS_LABELS } from './sections.js';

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

const PAYMENT_EXCEPTIONS = {
  ambiguous_order: 'More than one Razorpay order matched this booking.',
  order_mismatch: 'The Razorpay order does not match this booking.',
  provider_amount_rejected: 'Razorpay rejected the booking amount.',
  provider_amount_outside_limit: 'The booking exceeds the configured Razorpay Test Mode amount limit.',
  payment_reference_mismatch: 'The Razorpay payment reference does not match this booking.',
  payment_amount_currency_mismatch: 'The Razorpay payment amount or currency does not match.',
  captured_payment_mismatch: 'A second captured payment was reported for this booking.',
  refund_reference_or_amount_mismatch: 'The refund does not match the captured payment and full amount.',
  conflicting_refund: 'Razorpay reported a second refund while the current refund is active.',
  test_checkout_unavailable: 'Razorpay Test Mode is unavailable.',
  provider_reference_missing: 'Razorpay could not find the provider reference.',
  provider_unavailable: 'Razorpay status is temporarily unavailable.'
};

function DispatchPayment({ request, busy, onPayment }) {
  const [reference, setReference] = useState('');
  const { paymentMethod, paymentStatus, paymentDetails } = request;
  if (!paymentMethod) return null;
  const staff = paymentDetails?.staff;
  const collection = request.status === 'completed' && paymentStatus === 'offline_due';
  const refund = ['refund_due', 'refund_pending', 'refunded'].includes(paymentStatus);
  const action = collection ? 'collection' : refund ? 'refund' : null;

  return (
    <div>
      {paymentDetails?.orderId && <p>Razorpay order {paymentDetails.orderId}</p>}
      {paymentDetails?.capturedPaymentId && <p>Captured payment {paymentDetails.capturedPaymentId}</p>}
      {paymentDetails?.refundId && <p>
        Refund {paymentDetails.refundId} · {paymentDetails.refundStatus} · {formatRate(paymentDetails.refundAmountPaise / 100)}
      </p>}
      {staff && <p>Recorded {staff.action} {staff.reference} · Staff #{staff.userId} · {clockOf(staff.at)}</p>}
      {paymentDetails?.cancelledBy && <p>Cancelled by staff #{paymentDetails.cancelledBy} · {clockOf(paymentDetails.closedAt)}</p>}
      {Boolean(paymentDetails?.refundAudit?.length) && (
        <ul aria-label="Previous staff refund records">
          {paymentDetails.refundAudit.map((record) => (
            <li key={record.reference}>{record.reference} · Staff #{record.userId} · {clockOf(record.at)}</li>
          ))}
        </ul>
      )}
      {paymentMethod === 'online' && (
        <button type="button" className="btn btn--ghost btn--small" disabled={busy}
          onClick={() => onPayment(request, 'verify')}>Refresh payment status</button>
      )}
      {action && (
        <form onSubmit={(event) => {
          event.preventDefault();
          onPayment(request, action, reference).then((saved) => {
            if (saved) setReference('');
          });
        }}>
          {refund && paymentStatus === 'refund_due' && <p className="hint">Issue the full refund in Razorpay Test Mode before recording its reference here.</p>}
          <div className="field">
            <label htmlFor={`reference-${request.id}`}>{collection ? 'Collection reference' : 'Razorpay refund reference'}</label>
            <input id={`reference-${request.id}`} value={reference} onChange={(event) => setReference(event.target.value)}
              required maxLength={collection ? 120 : 64} disabled={busy} />
          </div>
          <button type="submit" className="btn btn--small" disabled={busy}>
            {collection ? 'Record collection' : 'Verify and record refund'}
          </button>
        </form>
      )}
    </div>
  );
}

function RequestRow({ request, onAssign, onPatch, onPayment, busy }) {
  const [confirmation, setConfirmation] = useState(null);
  const dispatchable = isDispatchable(request);
  const actionable = dispatchable && ['assigned', 'accepted', 'in_progress'].includes(request.status);
  const canCancel = actionable || Boolean(request.paymentMethod) && request.status === 'new';
  const exception = request.paymentDetails?.exceptionCode;
  const assignmentAction = request.status === 'assigned' || request.assignments?.at(-1)?.status === 'declined'
    ? 'Transfer'
    : 'Assign';
  const selected = confirmation?.current === request.status ? confirmation : null;
  const assignmentPending = ['new', 'assigned'].includes(request.status);

  function confirm(next, label, impact) {
    setConfirmation({ current: request.status, next, label, impact });
  }

  return (
    <li className="dispatch-row">
      <div className="dispatch-summary">
        <div><strong>{request.serviceName}</strong><small>{request.reference} · {request.area?.name || 'No area'}</small></div>
        <div><strong>{request.customer?.displayName}</strong><small>{new Date(request.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })} · {clockOf(request.createdAt)}</small></div>
        <div><span className="dispatch-badge" data-stage={request.status}>{STATUS_LABELS[request.status]}</span>
          <small>{request.employee?.displayName || (request.assignments?.at(-1)?.status === 'declined' ? 'Previous offer declined' : '')}</small></div>
        {assignmentPending && <div className="dispatch-summary__action">
          {dispatchable
            ? <button type="button" className="btn btn--small" disabled={busy}
              onClick={() => onAssign(request, assignmentAction)}>{assignmentAction} employee</button>
            : <span className="dispatch-payment-note">Awaiting online payment</span>}
        </div>}
      </div>
      <PaymentStatus request={request} />
      {exception && <p className="alert">{PAYMENT_EXCEPTIONS[exception] || exception}</p>}
      <details className="dispatch-details"><summary>Booking details</summary>
        <p>{request.driverBookingSnapshot?.pricing && 'Hourly subtotal '}{formatRate(request.priceAmount)} · {formatDuration(request.durationMinutes)} {request.employee?.phone && ' · ' + request.employee.phone}</p>
        <AnswerList request={request} dispatch />
        <DispatchPayment request={request} busy={busy} onPayment={onPayment} />
        <AssignmentTimeline assignments={request.assignments} />
        {selected ? <div className="dashboard-confirm">
          <p><strong>{selected.label} {request.reference}?</strong> {selected.impact}</p>
          <div className="request__actions">
            <button type="button" className={`btn btn--small${selected.next === 'cancelled' ? ' btn--danger' : ''}`}
              disabled={busy} onClick={async () => {
                if (await onPatch(request, selected.next)) setConfirmation(null);
              }}>{busy ? 'Saving…' : `Confirm ${selected.next === 'completed' ? 'completion' : selected.next === 'cancelled' ? 'cancellation' : 'unassign'}`}</button>
            <button type="button" className="btn btn--ghost btn--small" disabled={busy} onClick={() => setConfirmation(null)}>Go back</button>
          </div>
        </div> : <div className="request__actions">
          {(request.status === 'assigned' || request.status === 'accepted') && (
            <button
              type="button"
              className="btn btn--ghost btn--small"
              onClick={() => confirm('new', 'Unassign', 'The booking will return to the unassigned queue.')}
              disabled={busy}
            >
              Unassign
            </button>
          )}
          {actionable && (
            <button
              type="button"
              className="btn btn--ghost btn--small"
              onClick={() => confirm('completed', 'Complete', 'The customer will see the job is finished.')}
              disabled={busy}
            >
              Mark completed
            </button>
          )}
          {canCancel && (
            <button
              type="button"
              className="btn btn--ghost btn--small btn--danger"
              onClick={() => confirm('cancelled', 'Cancel booking', request.paymentStatus === 'paid'
                ? 'A full refund will be due.' : 'The booking will close.')}
              disabled={busy}
            >
              Cancel
            </button>
          )}
        </div>}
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
      return true;
    } catch (patchError) {
      setError(patchError.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function paymentAction(request, action, reference) {
    setBusy(true);
    setError('');
    try {
      const data = await api(`/admin/requests/${request.id}/payment/${action}`, {
        method: 'POST', token, body: JSON.stringify(reference === undefined ? {} : { reference })
      });
      replaceRequest(data.request);
      return true;
    } catch (failure) {
      if (failure.request) replaceRequest(failure.request);
      setError(failure.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const service = params.get('service') || '';
  const search = params.get('q') || '';
  const readyOnly = filter === 'new' && params.get('ready') === '1';
  const serviceKey = (item) => String(item.serviceId ?? item.serviceName);
  const services = new Map((requests || []).map((item) => [serviceKey(item), item.serviceName]));
  for (const entry of catalog) services.set(String(entry.id), entry.name);
  const matching = (requests || []).filter((item) =>
    (!service || serviceKey(item) === service) && (!reference || item.reference === reference) &&
    [item.reference, item.customer?.displayName, item.employee?.displayName, item.area?.name, item.serviceName]
      .some((value) => value?.toLowerCase().includes(search.trim().toLowerCase()))
  );
  const visible = matching.filter((item) =>
    (filter === 'all' || item.status === filter) && (!readyOnly || isDispatchable(item))
  );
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
        <h2>Find requests</h2>
        {updatedAt && <span className="muted admin-updated">Updated {updatedAt.toLocaleTimeString('en-IN', { hour12: false })}</span>}
      </div>

      {error && (
        <div className="dashboard-feedback">
          <p className="alert" role="alert">{error}</p>
          {monitor.error && <button type="button" className="btn btn--ghost btn--small" onClick={refresh}>Retry queue</button>}
        </div>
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
      {filter === 'new' && <div className="dispatch-results">
        <button type="button" className="chip" aria-pressed={readyOnly}
          onClick={() => changeFilter('ready', readyOnly ? '' : '1')}>Ready to assign only</button>
      </div>}
      {reference && (
        <p className="admin-reference">Showing {reference}{' '}
          <button type="button" className="chip" onClick={() => setParams({})}>Show all requests</button>
        </p>
      )}

      {!requests && !error && <p className="loading-note">Loading requests…</p>}
      {requests && visible.length === 0 && <p className="dashboard-empty">{params.size ? 'No requests match these filters.' : 'No booking requests yet.'}</p>}

      {requests && visible.length > 0 && <div aria-hidden="true" className="dispatch-summary dispatch-columns"><span>Service / area</span><span>Customer / received</span><span>Status / employee</span><span>Assignment</span></div>}
      <ul className="dispatch-list">
        {visible.map((request) => (
          <RequestRow key={request.id} request={request} onAssign={(target, action) => setAssigning({ target, action })}
            onPatch={patchStatus} onPayment={paymentAction} busy={busy} />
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
