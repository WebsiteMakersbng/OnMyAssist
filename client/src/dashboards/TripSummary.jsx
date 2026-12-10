import { Calendar, Pin } from '../components/Icons.jsx';
import { formatTripDateTime } from '../driverBooking.js';

export default function TripSummary({ request }) {
  const trip = request.driverBookingSnapshot?.trip;
  if (!trip || !(trip.scheduleAt || trip.pickupAddress || trip.destination)) return null;

  return (
    <div className="trip-summary">
      {trip.scheduleAt && (
        <p><Calendar /><span><strong>Scheduled pickup</strong><time dateTime={trip.scheduleAt}>{formatTripDateTime(trip.scheduleAt)} IST</time></span></p>
      )}
      {trip.pickupAddress && <p><Pin /><span><strong>Pickup</strong>{trip.pickupAddress}</span></p>}
      {trip.pickupApartment && <p><Pin /><span><strong>Apartment / home name and floor</strong>{trip.pickupApartment}</span></p>}
      {trip.pickupLandmark && <p><Pin /><span><strong>Landmark</strong>{trip.pickupLandmark}</span></p>}
      {trip.destination && <p><Pin /><span><strong>Destination</strong>{trip.destination}</span></p>}
    </div>
  );
}
