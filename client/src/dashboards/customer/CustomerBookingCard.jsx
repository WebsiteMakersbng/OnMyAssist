import { formatDuration, formatRate } from '../../api.js';
import { Briefcase, Clock, Phone, Pin } from '../../components/Icons.jsx';
import AnswerList from '../AnswerList.jsx';
import PaymentStatus from '../PaymentStatus.jsx';
import TripSummary from '../TripSummary.jsx';
import { isFinished, STATUS_LABELS } from './customerUtils.js';

const DATE = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Kolkata'
});

export default function CustomerBookingCard({ request, payment }) {
  const finished = isFinished(request);
  const paymentState = payment.results[request.id];
  const showRefresh = !finished || ['online_pending', 'refund_due', 'refund_pending'].includes(request.paymentStatus);

  return (
    <li id={`booking-${request.id}`} className="customer-booking" tabIndex={-1}>
      <div className="customer-booking__head">
        <span className="admin-recent__icon"><Briefcase size={18} /></span>
        <div>
          <h3>{request.serviceName}</h3>
          <p>{request.reference} · {DATE.format(new Date(request.createdAt))}</p>
        </div>
        <span className="admin-status" data-status={request.status}>
          {STATUS_LABELS[request.status] || request.status}
        </span>
      </div>

      <TripSummary request={request} />

      <div className="customer-booking__facts">
        <span>{request.driverBookingSnapshot?.pricing && 'Hourly subtotal '}{formatRate(request.priceAmount)}</span>
        <span><Clock size={15} /> {formatDuration(request.durationMinutes)}</span>
        {request.area && <span><Pin size={15} /> {request.area.name}</span>}
      </div>

      <PaymentStatus request={request} processing={paymentState?.processing} />

      {request.paymentMethod === 'online' && (
        <>
          {paymentState?.message && <p className="hint" role="status">{paymentState.message}</p>}
          {(!finished || showRefresh) && (
            <div className="request__actions">
              {!finished && request.paymentStatus === 'online_pending' && paymentState?.retryAvailable !== false && (
                <button
                  type="button"
                  className="btn btn--small"
                  disabled={payment.busy != null}
                  onClick={() => payment.act(request.id, true)}
                >
                  Continue payment
                </button>
              )}
              {showRefresh && (
                <button
                  type="button"
                  className="btn btn--ghost btn--small"
                  disabled={payment.busy != null}
                  onClick={() => payment.act(request.id, false)}
                >
                  {payment.busy === request.id ? 'Checking payment…' : 'Refresh payment status'}
                </button>
              )}
            </div>
          )}
        </>
      )}

      {request.employee && (
        <div className="customer-booking__professional">
          <div>
            <small>Your professional</small>
            <strong>{request.employee.displayName}</strong>
          </div>
          {request.employee.phone && (
            <a className="admin-panel__link" href={`tel:${request.employee.phone}`}>
              <Phone size={14} /> Call
            </a>
          )}
        </div>
      )}

      <details className="dashboard-details">
        <summary>Booking details</summary>
        <AnswerList request={request} />
      </details>
    </li>
  );
}
