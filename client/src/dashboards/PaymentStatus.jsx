import { t, useLocale } from '../i18n.js';
import { Cash, PaymentCard } from '../components/Icons.jsx';
import { formatTripDateTime } from '../driverBooking.js';

const STATUS_LABELS = {
  offline_due: t('payStatus.dueAfterTrip'),
  online_pending: t('payment.online_pending'),
  paid: t('payment.paid'),
  closed_unpaid: t('payStatus.closedUnpaid'),
  refund_due: t('payStatus.refundDue'),
  refund_pending: t('payStatus.refundPending'),
  refunded: t('payStatus.refunded')
};

export default function PaymentStatus({ request, processing = false }) {
  useLocale();
  if (!request.paymentMethod) return null;
  const online = request.paymentMethod === 'online';
  const MethodIcon = online ? PaymentCard : Cash;
  return (
    <p className="payment-summary" role="status">
      <span className="payment-summary__method"><MethodIcon /> {online ? t('payStatus.payOnline') : t('payment.offline_due')}</span>
      <span className="payment-summary__status" data-status={request.paymentStatus}>
        {processing && request.paymentStatus === 'online_pending' ? t('payStatus.processing') : STATUS_LABELS[request.paymentStatus]}
      </span>
      {request.paymentStatus === 'online_pending' && request.paymentDeadline &&
        <small>{t('payStatus.payBy')} {formatTripDateTime(request.paymentDeadline)} {t('payStatus.hydTimeSuffix')}</small>}
    </p>
  );
}
