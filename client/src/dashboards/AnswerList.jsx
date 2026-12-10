import { Link } from 'react-router-dom';
import { formatQuantity, formatRate } from '../api.js';
import { DRIVER_BOOKING_GROUP_LABELS, VEHICLE_LABELS, formatDistanceRate, formatTripDateTime } from '../driverBooking.js';
import PickupCredit from '../components/booking/PickupCredit.jsx';

function LocationValue({ value, fullPrecision }) {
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
  const { pricing, trip, choices, vehicle } = driverBookingSnapshot ?? {};
  const rider = trip?.riderContact;
  const digits = (phone) => phone?.replace(/\D/g, '');
  const visibleAnswers = trip && rider
    ? answers?.filter((answer) => answer.key !== 'contact_phone' || digits(answer.value) !== digits(rider.phone))
    : answers;
  if (!answers?.length && !driverBookingSnapshot) return <p className="muted">No details were asked for.</p>;
  return (
    <dl className="answers">
      {vehicle && Object.entries(VEHICLE_LABELS).map(([key, label]) => vehicle[key] && (
        <div key={key}><dt>{label}</dt><dd>{vehicle[key].label}</dd></div>
      ))}
      {choices && Object.entries(DRIVER_BOOKING_GROUP_LABELS).map(([group, title]) => (
        <div key={`driver-booking-${group}`}>
          <dt>{title}</dt>
          <dd>{choices?.[group]?.label}</dd>
        </div>
      ))}
      {driverBookingSnapshot?.pickupPin && (
        <div>
          <dt>Pickup pin</dt>
          <dd><LocationValue value={driverBookingSnapshot.pickupPin} fullPrecision /></dd>
        </div>
      )}
      {(driverBookingSnapshot?.pickupPin || trip?.pickupAddress) && (
        <div><dt>Map credits</dt><dd><PickupCredit /></dd></div>
      )}
      {trip && (
        <>
          {trip.pickupAddress && <div><dt>Pickup address</dt><dd>{trip.pickupAddress}</dd></div>}
          {trip.pickupApartment && <div><dt>Apartment / home name and floor</dt><dd>{trip.pickupApartment}</dd></div>}
          {trip.pickupLandmark && <div><dt>Landmark</dt><dd>{trip.pickupLandmark}</dd></div>}
          {trip.destination && <div><dt>Destination</dt><dd>{trip.destination}</dd></div>}
          {trip.scheduleAt && <div><dt>Scheduled pickup (Hyderabad)</dt><dd>{formatTripDateTime(trip.scheduleAt)}</dd></div>}
          {choices?.tripType?.id === 'round_trip' && trip.pickupAddress && <div><dt>Return to</dt><dd>{trip.pickupAddress}</dd></div>}
          {trip.returnAt && <div><dt>Return time (Hyderabad)</dt><dd>{formatTripDateTime(trip.returnAt)}</dd></div>}
          {rider && (
            <div>
              <dt>Primary rider</dt>
              <dd>{rider.name} · <a className="text-link" href={`tel:${rider.phone.replace(/[^\d+]/g, '')}`}>{rider.phone}</a></dd>
            </div>
          )}
          {rider?.city && <div><dt>Rider city</dt><dd>{rider.city}</dd></div>}
        </>
      )}
      {visibleAnswers?.map((answer) => (
        <div key={answer.key}>
          <dt>{trip && answer.key === 'contact_phone' ? 'Backup booking phone' : answer.label}</dt>
          <dd>
            {answer.type === 'location' ? <LocationValue value={answer.value} /> : String(answer.value)}
          </dd>
        </div>
      ))}
      {paymentMethod && quote && (
        <div>
          <dt>Booking total</dt>
          <dd>{formatRate(quote.priceAmount)} · {formatQuantity(quote.quantity, quote.rateUnit)} at {formatRate(quote.rateAmount)} per hour</dd>
        </div>
      )}
      {pricing && (
        <>
          {quote && (
            <div>
              <dt>Hourly subtotal</dt>
              <dd>{formatRate(quote.priceAmount)} · {formatQuantity(quote.quantity, quote.rateUnit)} at {formatRate(quote.rateAmount)} per hour</dd>
            </div>
          )}
          <div><dt>Distance rate</dt><dd>{formatDistanceRate(pricing.ratePerKmPaise)}</dd></div>
          <div>
            <dt>Final total</dt>
            <dd>{dispatch
              ? 'Confirm the category, billable kilometres, and total by phone or message. Add the hourly subtotal to the distance charge.'
              : <><Link to="/contact" className="text-link">Contact us</Link> for the confirmed total.</>}</dd>
          </div>
        </>
      )}
    </dl>
  );
}
