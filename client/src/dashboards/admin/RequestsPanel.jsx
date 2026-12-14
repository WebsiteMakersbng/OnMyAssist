import {t, useLocale, localeBcp47 } from '../../i18n.js';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, formatDuration, formatRate } from '../../api.js';
import EmptyState from '../../components/EmptyState.jsx';
import LoadingState from '../../components/LoadingState.jsx';
import AnswerList from '../AnswerList.jsx';
import PaymentStatus from '../PaymentStatus.jsx';
import AssignDialog from './AssignDialog.jsx';
import { EditBookingDialog, RequestNotesThread } from './BookingCorrection.jsx';

import { formatWait, isDispatchable, needsReassignment, slaBreached, STATUS_LABELS, waitMinutes, waitStartedAt } from './sections.js';
import { ISSUE_CATEGORY_LABELS } from './IssuesPanel.jsx';

import StatusBoard from './StatusBoard.jsx';
import { Calendar, Car, Check, Clock, Close, Refresh, User } from '../../components/Icons.jsx';

const ASSIGNMENT_LABELS = { pending: t('adminStatus.assigned'), accepted: t('outcome.accepted'), declined: t('outcome.declined'), cancelled: t('outcome.withdrawn') };

const STATUS_ICONS = { new: User, assigned: Clock, accepted: Check, in_progress: Refresh, completed: Check, cancelled: Close };

function clockOf(value) {
  return new Date(value).toLocaleTimeString(localeBcp47(), { hour: '2-digit', minute: '2-digit', hour12: false });
}

function AssignmentTimeline({ assignments }) {
  useLocale();
  if (!assignments?.length) return null;
  return (
    <ul className="assign-timeline" aria-label={t('requests.assignmentHistory')}>
      {assignments.map((assignment) => (
        <li key={assignment.id}>
          <strong>{assignment.employee.displayName}</strong> · {ASSIGNMENT_LABELS[assignment.status] || assignment.status}
          {assignment.assignedByName && <> · assigned by {assignment.assignedByName}</>}
          {assignment.note && <> · “{assignment.note}”</>} · {clockOf(assignment.respondedAt || assignment.assignedAt)}
        </li>
      ))}
    </ul>
  );
}

function FavoriteDispatchStatus({ request }) {
  const favorite = request.favoriteDispatch;
  if (!favorite?.state) return null;
  const when = (value) => value
    ? new Date(value).toLocaleString(localeBcp47(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
    : null;
  return (
    <div className="favourite-dispatch-status">
      <p className="hint">
        Favourite dispatch: <strong>{favorite.state}</strong>
        {favorite.expiresAt && <> · window ends {when(favorite.expiresAt)}</>}
        {favorite.openedAt && <> · opened to all drivers {when(favorite.openedAt)}</>}
      </p>
      {favorite.selected?.length > 0 && (
        <ul className="assign-timeline" aria-label="Favourite driver offers">
          {favorite.selected.map((entry) => (
            <li key={entry.employeeId}>
              <strong>{entry.displayName || entry.employeeId}</strong> · {entry.outcome}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const PAYMENT_EXCEPTIONS = {
  ambiguous_order: t('requestsExc.multipleOrders'),
  order_mismatch: t('requestsExc.orderMismatch'),
  provider_amount_rejected: t('requestsExc.amountRejected'),
  provider_amount_outside_limit: t('requestsExc.amountLimit'),
  payment_reference_mismatch: t('requestsExc.referenceMismatch'),
  payment_amount_currency_mismatch: t('requestsExc.amountCurrencyMismatch'),
  captured_payment_mismatch: t('requestsExc.secondPayment'),
  refund_reference_or_amount_mismatch: t('requestsExc.refundMismatch'),
  conflicting_refund: t('requestsExc.secondRefund'),
  test_checkout_unavailable: t('requestsExc.gatewayUnavailable'),
  provider_reference_missing: t('requestsExc.referenceNotFound'),
  provider_unavailable: t('requestsExc.statusUnavailable')
};

export function DispatchPayment({ request, busy, onPayment }) {
  useLocale();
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
        <ul aria-label={t('requests.previousRefunds')}>
          {paymentDetails.refundAudit.map((record) => (
            <li key={record.reference}>{record.reference} · Staff #{record.userId} · {clockOf(record.at)}</li>
          ))}
        </ul>
      )}
      {paymentMethod === 'online' && (
        <button type="button" className="btn btn--ghost btn--small" disabled={busy}
          onClick={() => onPayment(request, 'verify')}>{t('card.refreshPaymentStatus')}</button>
      )}
      {action && (
        <form onSubmit={(event) => {
          event.preventDefault();
          onPayment(request, action, reference).then((saved) => {
            if (saved) setReference('');
          });
        }}>
          {refund && paymentStatus === 'refund_due' && <p className="hint">{t('requests.refundInstructionText')}</p>}
          <div className="field">
            <label htmlFor={`reference-${request.id}`}>{collection ? t('requests.collectionReference') : t('requests.refundReference')}</label>
            <input id={`reference-${request.id}`} value={reference} onChange={(event) => setReference(event.target.value)}
              required maxLength={collection ? 120 : 64} disabled={busy} />
          </div>
          <button type="submit" className="btn btn--small" disabled={busy}>
            {collection ? t('requests.recordCollection') : t('requests.verifyRefund')}
          </button>
        </form>
      )}
    </div>
  );
}

export function FlagIssueDialog({ request, token, onClose, onFlagged }) {
  useLocale();
  const dialogRef = useRef(null);
  const [category, setCategory] = useState('complaint');
  const [detail, setDetail] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, []);

  async function flag(event) {
    event.preventDefault();
    if (!detail.trim()) return;
    setBusy(true);
    setError('');
    try {
      await api(`/admin/requests/${request.id}/issues`, {
        method: 'POST', token, body: JSON.stringify({ category, detail: detail.trim() })
      });
      onFlagged(request);
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialogRef} className="modal" aria-labelledby="flag-issue-title"
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
      <div className="modal__head">
        <div>
          <h3 id="flag-issue-title">Flag issue · {request.reference}</h3>
          <p className="muted">{request.serviceName} · {request.customer?.displayName}</p>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label={t('requests.closeFlagDialog')} disabled={busy}>✕</button>
      </div>
      {error && <p className="alert" role="alert">{error}</p>}
      <form onSubmit={flag}>
        <div className="field">
          <label htmlFor="flag-issue-category">{t('card.category')}</label>
          <select id="flag-issue-category" value={category} disabled={busy}
            onChange={(event) => setCategory(event.target.value)}>
            {Object.entries(ISSUE_CATEGORY_LABELS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="flag-issue-detail">{t('job.detailWord')}</label>
          <textarea id="flag-issue-detail" value={detail} disabled={busy} maxLength={2000} required
            autoFocus onChange={(event) => setDetail(event.target.value)}
            placeholder={t('requests.whatHappenedPlaceholder')} />
        </div>
        <div className="request__actions">
          <button type="submit" className="btn btn--small" disabled={busy || !detail.trim()}>
            {busy ? t('requests.flagging') : t('requests.flagIssue')}
          </button>
          <button type="button" className="btn btn--ghost btn--small" disabled={busy} onClick={onClose}>{t('job.goBack')}</button>
        </div>
      </form>
    </dialog>
  );
}

function RequestRow({ request, token, onAssign, onPatch, onPayment, onFlag, onEdit, onCoverage, busy, now, slaMinutes }) {
  useLocale();
  const [confirmation, setConfirmation] = useState(null);
  const [notesOpened, setNotesOpened] = useState(false);
  const dispatchable = isDispatchable(request);
  const actionable = dispatchable && ['assigned', 'accepted', 'in_progress'].includes(request.status);
  const canCancel = actionable || Boolean(request.paymentMethod) && request.status === 'new';
  const exception = request.paymentDetails?.exceptionCode;
  const assignmentAction = request.status === 'assigned' || request.assignments?.at(-1)?.status === 'declined'
    ? t('requests.transferWord')
    : t('requests.assignWord');
  const selected = confirmation?.current === request.status ? confirmation : null;
  const assignmentPending = ['new', 'assigned'].includes(request.status);
  const customerInitials = (request.customer?.displayName || '').trim().split(/\s+/).slice(0, 2)
    .map((word) => word[0] || '').join('').toUpperCase();
  const StatusIcon = STATUS_ICONS[request.status] || Close;

  function confirm(next, label, impact) {
    setConfirmation({ current: request.status, next, label, impact });
  }

  return (
    <li className="dispatch-row" data-stage={request.status} aria-busy={busy || undefined}>
      <div className="dispatch-summary">
        <div className="dispatch-service-cell">
          <span className="dispatch-service-icon" aria-hidden="true"><Car size={36} /></span>
          <div>
            <strong>{request.serviceName}</strong>
            <small>{request.reference} · {request.pickupAreaText ? `${t('booking.pickupArea')}: ${request.pickupAreaText}` : request.pickupPostalCode ? `${t('booking.pickupPostalCode')}: ${request.pickupPostalCode}` : request.area?.name || t('adminOverview.noArea')}</small>
            <PaymentStatus request={request} />
          </div>
        </div>
        <div className="dispatch-customer">
          <span className="dispatch-avatar" aria-hidden="true">{customerInitials}</span>
          <div>
            <strong>{request.customer?.displayName}</strong>
            <small className="dispatch-date"><Calendar size={14} /><span>{new Date(request.createdAt).toLocaleDateString(localeBcp47(), { day: 'numeric', month: 'short', year: 'numeric' })} · {clockOf(request.createdAt)}</span></small>
          </div>
        </div>
        <div><span className="dispatch-badge" data-stage={request.status}><StatusIcon size={14} />{STATUS_LABELS[request.status]}</span>
          <small>{request.employee?.displayName || (request.assignments?.at(-1)?.status === 'declined' ? t('requests.previousDeclined') : '')}</small>
          {request.assignedByName && <small>Assigned by {request.assignedByName}</small>}
          {request.favoriteDispatch?.state && (
            <small>Favourite dispatch: {request.favoriteDispatch.state}</small>
          )}
          {request.pickupCoverageState && (
            <small>{t(request.pickupCoverageState === 'pending'
              ? 'card.pickupCoveragePending'
              : request.pickupCoverageState === 'approved'
                ? 'card.pickupCoverageConfirmed'
                : 'card.pickupCoverageDeclined')}</small>
          )}
          {['new', 'assigned'].includes(request.status) && (
            <small className={slaBreached(request, slaMinutes, now) ? 'sla-breach' : undefined}>
              {request.status === 'new' ? t('requests.waitingWord') : t('adminStatus.assigned')} {formatWait(waitMinutes(request, now))}
              {slaBreached(request, slaMinutes, now) ? t('requests.overSlaPrefix') : ''}
            </small>
          )}
        </div>
        <div className="dispatch-summary__action">
          {assignmentPending && (dispatchable
            ? <button type="button" className="btn btn--small" disabled={busy}
              onClick={() => onAssign(request, assignmentAction)}>{assignmentAction} driver</button>
            : <span className="dispatch-payment-note">{t('requests.awaitingOnlinePayment')}</span>)}
          <button type="button" className="icon-btn" aria-label={t('requests.rowActions')}
            onClick={(event) => {
              const details = event.currentTarget.closest('li')?.querySelector('details.dispatch-details');
              if (details) { details.open = true; details.querySelector('summary')?.focus(); }
            }}>⋮</button>
        </div>
      </div>
      {exception && <p className="alert">{PAYMENT_EXCEPTIONS[exception] || exception}</p>}
      <details className="dispatch-details" onToggle={(event) => { if (event.target.open) setNotesOpened(true); }}><summary>{t('card.bookingDetails')}</summary>
        <p>{request.driverBookingSnapshot?.pricing && t('review.hourlySubtotalSpace')}{formatRate(request.priceAmount)} · {formatDuration(request.durationMinutes)} {request.employee?.phone && ' · ' + request.employee.phone}</p>
        <AnswerList request={request} dispatch />
        <DispatchPayment request={request} busy={busy} onPayment={onPayment} />
        <AssignmentTimeline assignments={request.assignments} />
        <FavoriteDispatchStatus request={request} />
        {notesOpened && <RequestNotesThread request={request} token={token} />}
        {selected ? <div className="dashboard-confirm">
          <p><strong>{selected.label} {request.reference}?</strong> {selected.impact}</p>
          <div className="request__actions">
            <button type="button" className={`btn btn--small${selected.next === 'cancelled' ? ' btn--danger' : ''}`}
              disabled={busy} onClick={async () => {
                if (await onPatch(request, selected.next)) setConfirmation(null);
              }}>{busy ? t('profile.saving') : `Confirm ${selected.next === 'completed' ? t('requests.completionWord') : selected.next === 'cancelled' ? t('requests.cancellationWord') : t('requests.unassignWord')}`}</button>
            <button type="button" className="btn btn--ghost btn--small" disabled={busy} onClick={() => setConfirmation(null)}>{t('job.goBack')}</button>
          </div>
        </div> : <div className="request__actions">
          {(request.status === 'assigned' || request.status === 'accepted') && (
            <button
              type="button"
              className="btn btn--ghost btn--small"
              onClick={() => confirm('new', t('requests.unassign'), t('requests.unassignText'))}
              disabled={busy}
            >
              {t('requests.unassign')}
            </button>
          )}
          {actionable && (
            <button
              type="button"
              className="btn btn--ghost btn--small"
              onClick={() => confirm(t('chart.completedLower'), t('requests.completeWord'), t('requests.completeText'))}
              disabled={busy}
            >
              {t('job.markCompleted')}
            </button>
          )}
          {canCancel && (
            <button
              type="button"
              className="btn btn--ghost btn--small btn--danger"
              onClick={() => confirm(t('charts.cancelledLower'), t('card.cancelBooking'), request.paymentStatus === 'paid'
                ? t('requests.cancelRefundText') : t('requests.cancelCloseText'))}
              disabled={busy}
            >
              {t('common.cancel')}
            </button>
          )}
          {request.pickupCoverageState === 'pending' && request.status === 'new' && (
            <>
              <button
                type="button"
                className="btn btn--small"
                onClick={() => onCoverage(request, 'approve')}
                disabled={busy}
              >
                {t('requests.approvePickup')}
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--small btn--danger"
                onClick={() => {
                  if (window.confirm(`${t('requests.declinePickup')} ${request.reference}? ${t('card.pickupCoverageDeclinedText')}`)) {
                    onCoverage(request, 'decline');
                  }
                }}
                disabled={busy}
              >
                {t('requests.declinePickup')}
              </button>
            </>
          )}
          <button
            type="button"
            className="btn btn--ghost btn--small"
            onClick={() => onFlag(request)}
            disabled={busy}
          >
            {t('requests.flagIssue')}
          </button>
          {![t('chart.completedLower'), t('charts.cancelledLower')].includes(request.status) && (
            <button
              type="button"
              className="btn btn--ghost btn--small"
              onClick={() => onEdit(request)}
              disabled={busy}
            >
              {t('card.editBooking')}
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
  useLocale();
  const { requests, updatedAt, refresh, replaceRequest } = monitor;
  const [params, setParams] = useSearchParams();
  const filter = Object.keys(STATUS_LABELS).find((key) => key === params.get('status')) || 'all';
  const reference = params.get('reference') || '';
  const [catalog, setCatalog] = useState([]);
  const [assigning, setAssigning] = useState(null);
  const [flagging, setFlagging] = useState(null);
  const [editing, setEditing] = useState(null);
  const [flagMessage, setFlagMessage] = useState('');
  const [oldestFirst, setOldestFirst] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [actionError, setError] = useState('');
  // AUD-048: busy is scoped per request id so one in-flight action does
  // not freeze the whole queue; only the acted row disables.
  const [busyIds, setBusyIds] = useState({});
  const setBusyFor = (id, on) => setBusyIds((current) => {
    if (on) return { ...current, [id]: true };
    const next = { ...current };
    delete next[id];
    return next;
  });
  const error = actionError || monitor.error;

  // Wait badges stay live between polls without changing the refresh
  // cadence itself (Batch 7 owns polling).
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 20000);
    return () => clearInterval(timer);
  }, []);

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
    setBusyFor(request.id, true);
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
      setBusyFor(request.id, false);
    }
  }

  async function paymentAction(request, action, reference) {
    setBusyFor(request.id, true);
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
      setBusyFor(request.id, false);
    }
  }

  async function coverageAction(request, decision) {
    setBusyFor(request.id, true);
    setError('');
    try {
      const data = await api(`/admin/requests/${request.id}/pickup-coverage`, {
        method: 'POST',
        token,
        body: JSON.stringify({ decision })
      });
      replaceRequest(data.request);
      return true;
    } catch (failure) {
      if (failure.request) replaceRequest(failure.request);
      setError(failure.message);
      return false;
    } finally {
      setBusyFor(request.id, false);
    }
  }

  const service = params.get(t('adminOverview.serviceWord')) || '';
  const search = params.get('q') || '';
  const readyOnly = filter === 'new' && params.get('ready') === '1';
  const coveragePendingOnly = params.get('coveragePending') === '1';
  const serviceKey = (item) => String(item.serviceId ?? item.serviceName);
  const services = new Map((requests || []).map((item) => [serviceKey(item), item.serviceName]));
  for (const entry of catalog) services.set(String(entry.id), entry.name);
  const matching = (requests || []).filter((item) =>
    (!service || serviceKey(item) === service) && (!reference || item.reference === reference) &&
    [item.reference, item.customer?.displayName, item.employee?.displayName, item.area?.name, item.pickupAreaText, item.pickupPostalCode, item.serviceName]
      .some((value) => value?.toLowerCase().includes(search.trim().toLowerCase()))
  );
  const filtered = matching.filter((item) =>
    (filter === 'all' || item.status === filter) && (!readyOnly || isDispatchable(item))
    && (!coveragePendingOnly || item.pickupCoverageState === 'pending')
  );
  const visible = oldestFirst
    ? [...filtered].sort((a, b) => new Date(waitStartedAt(a)).getTime() - new Date(waitStartedAt(b)).getTime())
    : filtered;
  const declinedReassignment = (requests || []).filter(needsReassignment).length;
  function changeFilter(key, value) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete('reference');
    setParams(next, { replace: true });
  }
  function exportCsv() {
    const rows = [
      ['Reference', 'Service', 'Area', 'Customer', 'Received', 'Status', 'Driver', 'Amount'],
      ...visible.map((item) => [
        item.reference, item.serviceName, item.pickupAreaText || item.pickupPostalCode || item.area?.name || '',
        item.customer?.displayName || '', item.createdAt, STATUS_LABELS[item.status] || item.status,
        item.employee?.displayName || '', item.priceAmount ?? ''
      ])
    ];
    const csv = rows.map((row) => row.map((value) => `"${String(value ?? '').replaceAll('"', '""')}"`).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'requests.csv';
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <>
      {requests && <StatusBoard requests={matching} params={params} />}
      <section className="dash-section">
      <div className="dash-section__head">
        <h2>{t('requests.findRequests')}</h2>
        <span className="admin-section__tools">
          {updatedAt && <span className="muted admin-updated">{t('common.updated')} {updatedAt.toLocaleTimeString(localeBcp47(), { hour12: false })}</span>}
          <button type="button" className="icon-btn" onClick={refresh} aria-label={t('requests.retryQueue')}><Refresh size={16} /></button>
          <button type="button" className="btn btn--ghost btn--small" onClick={exportCsv}>{t('requests.export')}</button>
        </span>
      </div>

      {error && (
        <div className="dashboard-feedback">
          <p className="alert" role="alert">{error}</p>
          {monitor.error && <button type="button" className="btn btn--ghost btn--small" onClick={refresh}>{t('requests.retryQueue')}</button>}
        </div>
      )}

      <div className="dispatch-tools">
        <label>{t('booking.service')}<select value={service} onChange={(event) => changeFilter(t('adminOverview.serviceWord'), event.target.value)}>
          <option value="">{t('requests.allServices')}</option>
          {[...services].sort((a,b) => a[1].localeCompare(b[1])).map(([key,name]) => <option key={key} value={key}>{name}</option>)}
        </select></label>
        <label>{t('requests.searchLabel')}<input type="search" placeholder={t('requests.searchPlaceholder')} value={search}
          onChange={(event) => changeFilter('q', event.target.value)} /></label>
        {params.size > 0 && <button type="button" className="chip" onClick={() => setParams({})}>{t('common.resetFilters')}</button>}
      </div>
      {declinedReassignment > 0 && <p className="dispatch-payment-note">{declinedReassignment} declined, needs reassignment</p>}
      {flagMessage && <p role="status">{flagMessage}</p>}
      <div className="dispatch-results">
        <button type="button" className="chip" aria-pressed={oldestFirst}
          onClick={() => setOldestFirst((current) => !current)}>{t('requests.oldestFirst')}</button>
        {filter === 'new' && <button type="button" className="chip" aria-pressed={readyOnly}
          onClick={() => changeFilter('ready', readyOnly ? '' : '1')}>{t('requests.readyOnly')}</button>}
        <button type="button" className="chip" aria-pressed={coveragePendingOnly}
          onClick={() => changeFilter('coveragePending', coveragePendingOnly ? '' : '1')}>{t('card.pickupCoveragePending')}</button>
      </div>
      {reference && (
        <p className="admin-reference">Showing {reference}{' '}
          <button type="button" className="chip" onClick={() => setParams({})}>{t('requests.showAll')}</button>
        </p>
      )}

      {!requests && !error && <LoadingState label={t('requestsPanel.loading')} />}
      {requests && visible.length === 0 && params.size > 0 && (
        <EmptyState
          title={t('requests.noMatch')}
          guidance={t('requests.noMatchText')}
          actionLabel={t('common.clearFilters')}
          onAction={() => setParams({})}
        />
      )}
      {requests && visible.length === 0 && params.size === 0 && (
        <EmptyState
          title={t('requests.noneYet')}
          guidance={t('requests.noneText')}
        />
      )}

      {requests && visible.length > 0 && <div aria-hidden="true" className="dispatch-summary dispatch-columns"><span>{t('requests.serviceAreaLabel')}</span><span>{t('requests.customerReceivedLabel')}</span><span>{t('requests.statusDriverLabel')}</span><span>{t('requests.assignmentWord')}</span></div>}
      <ul className="dispatch-list">
        {visible.map((request) => (
          <RequestRow key={request.id} request={request} token={token} onAssign={(target, action) => setAssigning({ target, action })}
            onPatch={patchStatus} onPayment={paymentAction} onCoverage={coverageAction} onFlag={(target) => setFlagging(target)}
            onEdit={(target) => setEditing(target)}
            busy={Boolean(busyIds[request.id])} now={now} slaMinutes={monitor.slaMinutes} />
        ))}
      </ul>
      {monitor.nextCursor && (
        <div className="load-more-row">
          <button type="button" className="btn btn--ghost btn--small" disabled={monitor.loadingMore}
            onClick={() => monitor.loadMoreRequests()}>
            {monitor.loadingMore ? t('history.loadingMore') : t('requests.loadMore')}
          </button>
        </div>
      )}

      {flagging && (
        <FlagIssueDialog
          request={flagging}
          token={token}
          onClose={() => setFlagging(null)}
          onFlagged={(target) => {
            setFlagging(null);
            setFlagMessage(`${t('requests.issueFlaggedPrefix')} ${target.reference}. ${t('requests.issueFlaggedTail')}`);
          }}
        />
      )}

      {editing && (
        <EditBookingDialog
          request={editing}
          token={token}
          onClose={() => setEditing(null)}
          onSaved={(updated) => { replaceRequest(updated); setEditing(null); }}
        />
      )}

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
    </>
  );
}
