import { DRIVER_BOOKING_GROUP_LABELS, formatDistanceRate, formatTripDateTime } from '../../driverBooking.js';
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
  const rows = Object.entries(DRIVER_BOOKING_GROUP_LABELS).map(([group, label]) => ({
    label,
    value: settings[group].choices.find(({ id }) => id === choices[group])?.label
  }));
  const pickup = normalizePin(pin);
  const local = ({ date, time }) => date && time ? formatTripDateTime(`${date}T${time}:00+05:30`) : '';
  return [
    ...rows,
    { label: 'Pickup address', value: trip.pickupAddress },
    ...(pickup ? [{ label: 'Pickup pin', value: `${pickup.lat}, ${pickup.lng}` }] : []),
    { label: 'Map credits', value: <PickupCredit /> },
    { label: 'Destination', value: trip.destination },
    ...(choices.timing === 'schedule' && trip.schedule ? [{ label: 'Scheduled pickup', value: local(trip.schedule) }] : []),
    ...(choices.tripType === 'round_trip' ? [
      { label: 'Return to', value: trip.pickupAddress },
      ...(trip.return?.date && trip.return?.time ? [{ label: 'Return time', value: local(trip.return) }] : [])
    ] : []),
    ...(choices.rider === 'add_contact' ? [
      { label: 'Primary rider', value: trip.riderContact?.name },
      { label: 'Rider phone', value: trip.riderContact?.phone }
    ] : bookerName ? [{ label: 'Primary rider', value: bookerName }] : [])
  ];
}

// Everything entered so far, with a way back to each page.
export default function Review({ service, steps, areaName, answers, quote, driver, distanceRate, previousReview, bookerName, onEdit }) {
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
      {driver ? (
        <div className="review__pricing">
          {previousReview && (
            <p className="alert" role="status">
              The booking terms changed. Review the current terms before sending.
              {previousReview.quote && <> Previous hourly subtotal {formatRate(previousReview.quote.priceAmount)}.</>}
              {previousReview.ratePerKmPaise != null && <> Previous distance rate {formatDistanceRate(previousReview.ratePerKmPaise)}.</>}
            </p>
          )}
          {quote && (
            <>
              <p className="review__price">Hourly subtotal <strong>{formatRate(quote.priceAmount)}</strong></p>
              <p className="hint">{formatQuantity(quote.quantity, quote.rateUnit)} at {formatRate(quote.rateAmount)} per hour</p>
            </>
          )}
          {distanceRate != null && <p>Distance rate <strong>{formatDistanceRate(distanceRate)}</strong></p>}
          {driver.choices.tripArea && (
            <p className="hint">{driver.settings.tripArea.choices.find(({ id }) => id === driver.choices.tripArea)?.description}</p>
          )}
          <p className="hint">Dispatch will confirm the total by phone or message.</p>
        </div>
      ) : quote && (
        <p className="review__price">
          Total <strong>{formatRate(quote.priceAmount)}</strong> · {service.paymentTiming}
        </p>
      )}
    </div>
  );
}
