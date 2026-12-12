import { t, useLocale } from '../i18n.js';
import { Calendar, Pin } from '../components/Icons.jsx';
import { formatTripDateTime } from '../driverBooking.js';

export default function TripSummary({ request }) {
  useLocale();
  const trip = request.driverBookingSnapshot?.trip;
  if (!trip || !(trip.scheduleAt || trip.pickupAddress || trip.destination)) return null;

  return (
    <div className="trip-summary">
      {trip.scheduleAt && (
        <p><Calendar /><span><strong>{t('review.scheduledPickup')}</strong><time dateTime={trip.scheduleAt}>{formatTripDateTime(trip.scheduleAt)} IST</time></span></p>
      )}
      {trip.pickupAddress && <p><Pin /><span><strong>{t('answers.pickupWord')}</strong>{trip.pickupAddress}</span></p>}
      {trip.pickupApartment && <p><Pin /><span><strong>{t('review.apartmentFloor')}</strong>{trip.pickupApartment}</span></p>}
      {trip.pickupLandmark && <p><Pin /><span><strong>{t('review.landmark')}</strong>{trip.pickupLandmark}</span></p>}
      {trip.destination && <p><Pin /><span><strong>{t('review.destination')}</strong>{trip.destination}</span></p>}
    </div>
  );
}
