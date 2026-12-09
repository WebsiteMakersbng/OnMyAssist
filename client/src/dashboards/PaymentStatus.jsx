import { Cash, PaymentCard } from '../components/Icons.jsx';
import { formatTripDateTime } from '../driverBooking.js';

const STATUS_LABELS = {
  offline_due: 'Payment due after the trip',
  online_pending: 'Online payment pending',
  paid: 'Paid',
  closed_unpaid: 'Closed without payment',
  refund_due: 'Full refund due',
  refund_pending: 'Refund pending',
  refunded: 'Refunded'
};

export default function PaymentStatus({ request, processing = false }) {
  if (!request.paymentMethod) return null;
  const online = request.paymentMethod === 'online';
  const MethodIcon = online ? PaymentCard : Cash;
  return (
    <p className="payment-summary" role="status">
      <span className="payment-summary__method"><MethodIcon /> {online ? 'Pay online' : 'Pay offline'}</span>
      <span className="payment-summary__status" data-status={request.paymentStatus}>
        {processing && request.paymentStatus === 'online_pending' ? 'Payment processing' : STATUS_LABELS[request.paymentStatus]}
      </span>
      {request.paymentStatus === 'online_pending' && request.paymentDeadline &&
        <small>Pay by {formatTripDateTime(request.paymentDeadline)} (Hyderabad time)</small>}
    </p>
  );
}
