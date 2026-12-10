import { normalizeRiderCity, normalizeRiderPhone, phoneDigits } from '../../../../shared/driver-trip.mjs';
import { DRIVER_BOOKING_GROUP_LABELS, VEHICLE_LABELS, formatDistanceRate, formatTripDateTime } from '../../driverBooking.js';
import { normalizePin } from './driverDraft.js';
import { formatDuration, formatQuantity, formatRate } from '../../api.js';
import PickupCredit from './PickupCredit.jsx';

function show(field, value) {
  if (field.type === 'location') {
    return value?.lat && value?.lng ? `${value.lat}, ${value.lng}` : '';
  }
  if (field.type === 'date' && value) {
    const date = new Date(`${value}T00:00:00`);
    return Number.isNaN(date.getTime())
      ? value
      : date.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  }
  return String(value ?? '').trim();
}

function Group({ title, rows, onEdit }) {
  return (
    <section className="review__group">
      <div className="review__head">
        <h3>{title}</h3>
        <button type="button" className="text-link" onClick={onEdit} aria-label={`Edit ${title.toLowerCase()}`}>
          Edit
        </button>
      </div>
      <dl>
        {rows.map((row) => (
          <div key={row.key || row.label}>
            <dt>{row.label}</dt>
            <dd>{row.value || <span className="muted">Not given</span>}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function tripRows({ choices, settings, trip, pin }, bookerName) {
  const rows = Object.entries(DRIVER_BOOKING_GROUP_LABELS)
    .filter(([group]) => group !== 'rider')
    .map(([group, label]) => ({
      label,
      value: settings[group].choices.find(({ id }) => id === choices[group])?.label
    }));
  const pickup = normalizePin(pin);
  const local = ({ date, time }) => date && time ? formatTripDateTime(`${date}T${time}:00+05:30`) : '';
  return [
    ...rows,
    { label: 'Pickup address', value: trip.pickupAddress },
    ...(trip.pickupApartment ? [{ label: 'Apartment / home name and floor', value: trip.pickupApartment }] : []),
    ...(trip.pickupLandmark ? [{ label: 'Landmark', value: trip.pickupLandmark }] : []),
    ...(pickup ? [{ label: 'Pickup pin', value: `${pickup.lat}, ${pickup.lng}` }] : []),
    { label: 'Map credits', value: <PickupCredit /> },
    { label: 'Destination', value: trip.destination },
    ...(choices.timing === 'schedule' && trip.schedule ? [{ label: 'Scheduled pickup', value: local(trip.schedule) }] : []),
    ...(choices.tripType === 'round_trip' ? [
      { label: 'Return to', value: trip.pickupAddress },
      ...(trip.return?.date && trip.return?.time ? [{ label: 'Return time', value: local(trip.return) }] : [])
    ] : []),
    ...(bookerName ? [{ label: 'Booked by', value: bookerName }] : [])
  ];
}

function riderRows(rider, bookerName, accountPhone, selfPhone) {
  if (!rider) return [];
  const validAccountPhone = normalizeRiderPhone(accountPhone);
  if (rider.kind === 'self') {
    const phone = validAccountPhone || normalizeRiderPhone(selfPhone) ||
      (typeof selfPhone === 'string' ? selfPhone.trim() : '');
    return [
      { label: 'Rider', value: 'For me' },
      ...(bookerName ? [{ label: 'Primary rider', value: bookerName }] : []),
      { label: 'Rider phone', value: phone }
    ];
  }
  const city = normalizeRiderCity(rider.copy?.city);
  const backup = validAccountPhone && phoneDigits(validAccountPhone) !== phoneDigits(rider.copy?.phone)
    ? validAccountPhone
    : null;
  return [
    { label: 'Primary rider', value: rider.copy?.name },
    { label: 'Rider phone', value: rider.copy?.phone },
    ...(city ? [{ label: 'Rider city', value: city }] : []),
    ...(rider.contactId ? [] : [{ label: 'Rider choice', value: 'This trip only' }]),
    ...(backup ? [{ label: 'Backup booking phone', value: backup }] : [])
  ];
}

// Everything entered so far, with a way back to each page.
export default function Review({
  service, steps, areaName, answers, quote, driver, vehicle, ratePending, onConfirmRate, distanceRate,
  previousReview, bookerName, accountPhone, selfPhone, rider, onEdit
}) {
  const checkout = Boolean(service.checkout);
  return (
    <div className="review">
      {steps.map((step, index) => {
        if (step.id === 'review') return null;
        const rows =
          step.id === 'service'
            ? [
                { label: 'Service', value: service.name },
                ...(!service.bookingQuantity ? [{ label: 'Booking length', value: formatDuration(service.durationMinutes) }] : [])
              ]
            : [
                ...(step.asksArea ? [{ label: 'Area', value: areaName }] : []),
                ...(step.asksVehicle ? Object.entries(VEHICLE_LABELS).map(([key, label]) => ({
                  label, value: vehicle?.selections[key]?.label
                })) : []),
                ...(step.asksRider && rider ? riderRows(rider, bookerName, accountPhone, selfPhone) : []),
                ...(step.asksTrip && driver ? tripRows(driver, bookerName) : []),
                ...step.fields.map((field) => ({
                  key: field.key,
                  label: field.label,
                  value: show(field, answers[field.key])
                })),
                ...(step.asksQuantity ? [{
                  key: 'bookingQuantity',
                  label: 'Booking length',
                  value: quote ? formatQuantity(quote.quantity, quote.rateUnit) : ''
                }] : [])
              ];
        return <Group key={step.id} title={step.title} rows={rows} onEdit={() => onEdit(index)} />;
      })}
      {ratePending && (
        <div className="review__pricing">
          <p className="alert" role="status">
            {vehicle.reviewedRateAmount === service.rateAmount
              ? <>Confirm the current rate of {formatRate(service.rateAmount)} per hour.</>
              : <>The hourly rate changed from {formatRate(vehicle.reviewedRateAmount)} to {formatRate(service.rateAmount)} per hour.</>}
          </p>
          <button type="button" className="btn btn--ghost btn--small" onClick={onConfirmRate}>Confirm current hourly rate</button>
        </div>
      )}
      {driver ? (
        <div className="review__pricing">
          {previousReview && (
            <p className="alert" role="status">
              The booking terms changed. Review the current terms before sending.
              {previousReview.quote && <> Previous {checkout ? 'total' : 'hourly subtotal'} {formatRate(previousReview.quote.priceAmount)}.</>}
              {!checkout && previousReview.ratePerKmPaise != null && <> Previous distance rate {formatDistanceRate(previousReview.ratePerKmPaise)}.</>}
            </p>
          )}
          {quote && (
            <>
              <p className="review__price">{checkout ? 'Booking total' : 'Hourly subtotal'} <strong>{formatRate(quote.priceAmount)}</strong></p>
              <p className="hint">{formatQuantity(quote.quantity, quote.rateUnit)} at {formatRate(quote.rateAmount)} per hour</p>
            </>
          )}
          {!checkout && distanceRate != null && <p>Distance rate <strong>{formatDistanceRate(distanceRate)}</strong></p>}
          {driver.choices.tripArea && (
            <p className="hint">{driver.settings.tripArea.choices.find(({ id }) => id === driver.choices.tripArea)?.description}</p>
          )}
          {!checkout && <p className="hint">Dispatch will confirm the total by phone or message.</p>}
        </div>
      ) : quote && (
        <div className="review__pricing">
          <p className="review__price">Booking total <strong>{formatRate(quote.priceAmount)}</strong> · {service.paymentTiming}</p>
          <p className="hint">{formatQuantity(quote.quantity, quote.rateUnit)} at {formatRate(quote.rateAmount)} per hour</p>
        </div>
      )}
    </div>
  );
}
