import { t, useLocale } from '../i18n.js';
import { Link } from 'react-router-dom';
import { formatQuantity, formatRate } from '../api.js';
import { DRIVER_BOOKING_GROUP_LABELS, VEHICLE_LABELS, formatDistanceRate, formatTripDateTime } from '../driverBooking.js';
import PickupCredit from '../components/booking/PickupCredit.jsx';

function LocationValue({ value, fullPrecision }) {
  useLocale();
  const href = `https://www.google.com/maps?q=${value.lat},${value.lng}`;
  return (
    <>
      <a href={href} target="_blank" rel="noreferrer" className="text-link">
        {fullPrecision ? value.lat : value.lat.toFixed(5)}, {fullPrecision ? value.lng : value.lng.toFixed(5)}
      </a>
      {value.accuracy != null && <span className="muted"> · within {value.accuracy} m</span>}
    </>
  );
}

// Shows a submitted request's answers as label/value rows.
export default function AnswerList({ request: { answers, driverBookingSnapshot, quote, paymentMethod }, dispatch = false }) {
  useLocale();
  const { pricing, trip, choices, vehicle } = driverBookingSnapshot ?? {};
  const rider = trip?.riderContact;
  const digits = (phone) => phone?.replace(/\D/g, '');
  const visibleAnswers = trip && rider
    ? answers?.filter((answer) => answer.key !== 'contact_phone' || digits(answer.value) !== digits(rider.phone))
    : answers;
  if (!answers?.length && !driverBookingSnapshot) return <p className="muted">{t('answers.noDetails')}</p>;
  return (
    <dl className="answers">
      {vehicle && Object.entries(VEHICLE_LABELS).map(([key, label]) => vehicle[key] && (
        <div key={key}><dt>{label}</dt><dd>{vehicle[key].label}</dd></div>
      ))}
      {choices && Object.entries(DRIVER_BOOKING_GROUP_LABELS).filter(([group]) => choices[group]).map(([group, title]) => (
        <div key={`driver-booking-${group}`}>
          <dt>{title}</dt>
          <dd>{choices?.[group]?.label}</dd>
        </div>
      ))}
      {driverBookingSnapshot?.pickupPin && (
        <div>
          <dt>{t('review.pickupPin')}</dt>
          <dd><LocationValue value={driverBookingSnapshot.pickupPin} fullPrecision /></dd>
        </div>
      )}
      {(driverBookingSnapshot?.pickupPin || trip?.pickupAddress) && (
        <div><dt>{t('review.mapCredits')}</dt><dd><PickupCredit /></dd></div>
      )}
      {trip && (
        <>
          {trip.pickupAddress && <div><dt>{t('review.pickupAddress')}</dt><dd>{trip.pickupAddress}</dd></div>}
          {trip.pickupApartment && <div><dt>{t('review.apartmentFloor')}</dt><dd>{trip.pickupApartment}</dd></div>}
          {trip.pickupLandmark && <div><dt>{t('review.landmark')}</dt><dd>{trip.pickupLandmark}</dd></div>}
          {trip.destination && <div><dt>{t('review.destination')}</dt><dd>{trip.destination}</dd></div>}
          {trip.scheduleAt && <div><dt>{t('answers.scheduledPickupHyd')}</dt><dd>{formatTripDateTime(trip.scheduleAt)}</dd></div>}
          {choices?.tripType?.id === 'round_trip' && trip.pickupAddress && <div><dt>{t('review.returnTo')}</dt><dd>{trip.pickupAddress}</dd></div>}
          {trip.returnAt && <div><dt>{t('answers.returnTimeHyd')}</dt><dd>{formatTripDateTime(trip.returnAt)}</dd></div>}
          {rider && (
            <div>
              <dt>{t('review.primaryRider')}</dt>
              <dd>{rider.name} · <a className="text-link" href={`tel:${rider.phone.replace(/[^\d+]/g, '')}`}>{rider.phone}</a></dd>
            </div>
          )}
          {rider?.city && <div><dt>{t('review.riderCity')}</dt><dd>{rider.city}</dd></div>}
        </>
      )}
      {visibleAnswers?.map((answer) => (
        <div key={answer.key}>
          <dt>{trip && answer.key === 'contact_phone' ? t('review.backupPhone') : answer.label}</dt>
          <dd>
            {answer.type === 'location' ? <LocationValue value={answer.value} /> : String(answer.value)}
          </dd>
        </div>
      ))}
      {paymentMethod && quote && (
        <div>
          <dt>{t('review.bookingTotal')}</dt>
          <dd>{formatRate(quote.priceAmount)} · {formatQuantity(quote.quantity, quote.rateUnit)} at {formatRate(quote.rateAmount)} per hour</dd>
        </div>
      )}
      {pricing && (
        <>
          {quote && (
            <div>
              <dt>{t('review.hourlySubtotal')}</dt>
              <dd>{formatRate(quote.priceAmount)} · {formatQuantity(quote.quantity, quote.rateUnit)} at {formatRate(quote.rateAmount)} per hour</dd>
            </div>
          )}
          <div><dt>{t('review.distanceRate')}</dt><dd>{formatDistanceRate(pricing.ratePerKmPaise)}</dd></div>
          <div>
            <dt>{t('answers.finalTotal')}</dt>
            <dd>{dispatch
              ? t('answers.distanceConfirmText')
              : <><Link to="/contact" className="text-link">{t('answers.contactUs')}</Link> {t('answers.confirmedTotalTail')}</>}</dd>
          </div>
        </>
      )}
    </dl>
  );
}
