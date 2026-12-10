import { useState } from 'react';
import { formatDuration, formatRate } from '../../api.js';
import { Phone, Pin } from '../../components/Icons.jsx';
import AnswerList from '../AnswerList.jsx';
import PaymentStatus from '../PaymentStatus.jsx';
import TripSummary from '../TripSummary.jsx';
import { outcomeOf, OUTCOME_LABELS, OUTCOME_STAGE } from './employeeUtils.js';

const ACTIVE_BADGES = {
  accepted: { label: 'Accepted', modifier: 'confirmed' },
  in_progress: { label: 'In progress', modifier: 'confirmed' }
};

const HISTORY_BADGES = {
  declined: { label: 'Declined', modifier: 'cancelled' },
  cancelled: { label: 'Withdrawn', modifier: 'cancelled' },
  completed: { label: 'Completed', modifier: 'completed' }
};

function historyBadge(item) {
  if (item.request?.status === 'completed') return HISTORY_BADGES.completed;
  if (item.request?.status === 'cancelled') return HISTORY_BADGES.cancelled;
  return HISTORY_BADGES[item.status] || { label: item.status, modifier: '' };
}

function badgeClass(modifier) {
  return modifier ? `badge badge--${modifier}` : 'badge';
}

export function JobFacts({ request, assignedAt }) {
  return (
    <dl className="jobfacts">
      <div>
        <dt>Area</dt>
        <dd>{request.area?.name || 'Not specified'}</dd>
      </div>
      <div>
        <dt>Customer</dt>
        <dd>{request.customer?.displayName || request.customer?.username || 'Customer'}</dd>
      </div>
      <div>
        <dt>{request.driverBookingSnapshot?.pricing ? 'Hourly subtotal' : 'Price'}</dt>
        <dd>{formatRate(request.priceAmount)}</dd>
      </div>
      <div>
        <dt>Duration</dt>
        <dd>{formatDuration(request.durationMinutes)}</dd>
      </div>
      {assignedAt && (
        <div>
          <dt>Assigned</dt>
          <dd>{new Date(assignedAt).toLocaleString('en-IN')}</dd>
        </div>
      )}
    </dl>
  );
}

export function DeclineControl({ id, busy, onConfirm }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');

  if (!open) {
    return (
      <button
        type="button"
        className="btn btn--ghost btn--small btn--danger"
        onClick={() => setOpen(true)}
        disabled={busy}
      >
        Decline
      </button>
    );
  }

  return (
    <div className="decline">
      <div className="field">
        <label htmlFor={`decline-note-${id}`}>
          Reason <span className="hint">(optional)</span>
        </label>
        <textarea
          id={`decline-note-${id}`}
          autoFocus
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder="Let the office know why, e.g. already booked that day."
        />
      </div>
      <div className="jobactions">
        <button
          type="button"
          className="btn btn--danger btn--small"
          onClick={() => onConfirm(note)}
          disabled={busy}
        >
          Confirm decline
        </button>
        <button type="button" className="btn btn--ghost btn--small" onClick={() => setOpen(false)} disabled={busy}>
          Cancel
        </button>
      </div>
    </div>
  );
}

export function OfferCard({ item, busy, failure, onAccept, onDecline }) {
  const { request } = item;
  return (
    <li className="request job" id={`offer-${item.id}`} tabIndex={-1}>
      <div className="request__head">
        <div>
          <strong>{request.serviceName}</strong>
          <span className="muted"> · {request.reference}</span>
        </div>
        <span className="badge badge--new">New offer</span>
      </div>
      <TripSummary request={request} />
      <JobFacts request={request} assignedAt={item.assignedAt} />
      <PaymentStatus request={request} />
      {failure && <p className="alert" role="alert">{failure}</p>}
      <details className="dashboard-details">
        <summary>Job details</summary>
        <AnswerList request={request} />
      </details>
      <div className="jobactions">
        <button
          type="button"
          className="btn btn--small"
          onClick={() => onAccept(item)}
          disabled={busy}
        >
          Accept job
        </button>
        <DeclineControl
          id={item.id}
          busy={busy}
          onConfirm={(note) => onDecline(item, note)}
        />
      </div>
    </li>
  );
}

export function ActiveJobCard({ item, busy, failure, onStart, onComplete }) {
  const [confirming, setConfirming] = useState(false);
  const { request } = item;
  const badge = ACTIVE_BADGES[request.status] || { label: request.status, modifier: '' };
  const { pickupPin, trip } = request.driverBookingSnapshot ?? {};
  const phone = trip?.riderContact?.phone?.replace(/[^\d+]/g, '');
  const pickup = pickupPin ? `${pickupPin.lat},${pickupPin.lng}` : trip?.pickupAddress;
  return (
    <li className="request job" id={`job-${item.id}`} tabIndex={-1}>
      <div className="request__head">
        <div>
          <strong>{request.serviceName}</strong>
          <span className="muted"> · {request.reference}</span>
        </div>
        <span className={badgeClass(badge.modifier)}>{badge.label}</span>
      </div>
      <TripSummary request={request} />
      <JobFacts request={request} />
      <PaymentStatus request={request} />
      {(phone || pickup) && <div className="jobactions">
        {phone && <a className="btn btn--ghost btn--small" href={`tel:${phone}`}><Phone /> Call rider</a>}
        {pickup && <a className="btn btn--ghost btn--small" target="_blank" rel="noreferrer"
          href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(pickup)}`}><Pin /> Open pickup in Maps</a>}
      </div>}
      <details className="dashboard-details">
        <summary>Job details</summary>
        <AnswerList request={request} />
      </details>
      {failure && <p className="alert" role="alert">{failure}</p>}
      {confirming ? (
        <div className="dashboard-confirm">
          <p>Complete {request.reference}? The customer will see the job is finished.</p>
          <div className="jobactions">
            <button type="button" className="btn btn--small" disabled={busy} onClick={() => onComplete(item)}>Confirm completion</button>
            <button type="button" className="btn btn--ghost btn--small" disabled={busy} onClick={() => setConfirming(false)}>Go back</button>
          </div>
        </div>
      ) : (
        <div className="jobactions">
          {request.status === 'accepted' && (
            <button type="button" className="btn btn--small" onClick={() => onStart(item)} disabled={busy}>Start job</button>
          )}
          <button type="button" className={`btn btn--small${request.status === 'accepted' ? ' btn--ghost' : ''}`}
            onClick={() => setConfirming(true)} disabled={busy}>Mark completed</button>
        </div>
      )}
    </li>
  );
}

export function HistoryJobCard({ item }) {
  const badge = historyBadge(item);
  const outcome = outcomeOf({ ...item, group: 'history' });
  return (
    <li className="request job job--compact" id={`history-${item.id}`} tabIndex={-1}>
      <div className="request__head">
        <div>
          <strong>{item.request.serviceName}</strong>
          <span className="muted">
            {' '}· {item.request.reference} · {new Date(item.assignedAt).toLocaleDateString('en-IN')}
          </span>
        </div>
        <span className={badgeClass(badge.modifier)} data-stage={OUTCOME_STAGE[outcome]}>{badge.label || OUTCOME_LABELS[outcome]}</span>
      </div>
      {item.request.driverBookingSnapshot?.pricing && (
        <details className="dashboard-details">
          <summary>Booking details</summary>
          <AnswerList request={item.request} />
        </details>
      )}
      {item.note && <p className="muted request__meta">Note: {item.note}</p>}
    </li>
  );
}
