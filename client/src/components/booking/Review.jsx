import {t, useLocale, localeBcp47 } from '../../i18n.js';
import { normalizeRiderCity, normalizeRiderPhone, phoneDigits } from '../../../../shared/driver-trip.mjs';
import { DRIVER_BOOKING_GROUP_LABELS, VEHICLE_LABELS, formatDistanceRate, formatTripDateTime } from '../../driverBooking.js';
import { favoriteIdsOf, normalizePin } from './driverDraft.js';
import { isValidPostalCode } from '../../../../shared/pickup-area.mjs';
import { formatDuration, formatQuantity, formatRate } from '../../api.js';
import PickupCredit from './PickupCredit.jsx';
import PolicyLinks from '../PolicyLinks.jsx';
import { Car, Clock, Edit, IdCard, Phone, Pin, Tag } from '../Icons.jsx';

const stepIcons = { plan: Car, where: Pin, when: Clock, details: IdCard };

function show(field, value) {
  if (field.type === 'location') {
    return value?.lat != null && value?.lng != null && value.lat !== '' && value.lng !== ''
      ? `${value.lat}, ${value.lng}` : '';
  }
  if (field.type === 'date' && value) {
    const date = new Date(`${value}T00:00:00`);
    return Number.isNaN(date.getTime())
      ? value
      : date.toLocaleDateString(localeBcp47(), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  }
  return String(value ?? '').trim();
}

function Group({ step, rows, onEdit }) {
  useLocale();
  const { id, title } = step;
  const Icon = stepIcons[id] || Tag;
  return (
    <section className="review__group review__card" data-wide={rows.length > 5}>
      <div className="review__head">
        <h3><span className="review__icon"><Icon size={18} /></span>{title}</h3>
        <button type="button" className="review__edit" onClick={onEdit} aria-label={`${t('common.edit')} ${title.toLowerCase()}`}>
          <Edit size={14} /> {t('common.edit')}
        </button>
      </div>
      <dl>
        {rows.map((row) => (
          <div key={row.key || row.label}>
            <dt>{row.label}</dt>
            <dd>{row.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function tripRows(driver, bookerName, favourites = []) {
  const { choices, settings, trip, pin } = driver;
  const rows = Object.entries(DRIVER_BOOKING_GROUP_LABELS)
    .filter(([group]) => group !== 'rider' && group !== 'tripArea' &&
      !(group === 'driverPreference' && choices.driverPreference === 'favorite'))
    .map(([group, label]) => ({
      label,
      value: settings[group].choices.find(({ id }) => id === choices[group])?.label
    }));
  if (choices.driverPreference === 'favorite') {
    const names = favoriteIdsOf(driver).map((id) => (
      favourites.find((entry) => Number(entry.employeeId) === id)?.displayName || `#${id}`
    ));
    rows.push({ label: t('review.favouriteDrivers'), value: names.join(', ') });
  }
  const pickup = normalizePin(pin);
  const local = ({ date, time }) => date && time ? formatTripDateTime(`${date}T${time}:00+05:30`) : '';
  return [
    ...rows,
    { label: t('review.pickupAddress'), value: trip.pickupAddress },
    ...(trip.pickupApartment ? [{ label: t('booking.apartmentFloor'), value: trip.pickupApartment }] : []),
    ...(trip.pickupLandmark ? [{ label: t('booking.landmark'), value: trip.pickupLandmark }] : []),
    ...(pickup ? [
      { label: t('review.pickupPin'), value: `${pickup.lat}, ${pickup.lng}` },
      { label: t('review.mapCredits'), value: <PickupCredit /> }
    ] : []),
    ...(driver.postalProof && isValidPostalCode(driver.postalCode) ? [
      { label: t('booking.pickupPostalCode'), value: driver.postalCode.trim() }
    ] : []),
    ...(choices.tripType === 'one_way' ? [{ label: t('booking.destination'), value: trip.destination }] : []),
    ...(trip.approxDistanceKm ? [{ label: t('review.approxDistance'), value: `${trip.approxDistanceKm} km (${t('review.estimateOnly')})` }] : []),
    ...(choices.timing === 'schedule' && trip.schedule ? [{ label: t('review.scheduledPickup'), value: local(trip.schedule) }] : []),
    ...(choices.tripType === 'round_trip' ? [
      { label: t('review.returnTo'), value: trip.pickupAddress },
      ...(trip.return?.date && trip.return?.time ? [{ label: t('review.returnTime'), value: local(trip.return) }] : [])
    ] : []),
    ...(bookerName ? [{ label: t('review.bookedBy'), value: bookerName }] : [])
  ];
}

function riderRows(rider, bookerName, accountPhone, selfPhone) {
  if (!rider) return [];
  const validAccountPhone = normalizeRiderPhone(accountPhone);
  if (rider.kind === 'self') {
    const phone = validAccountPhone || normalizeRiderPhone(selfPhone) ||
      (typeof selfPhone === 'string' ? selfPhone.trim() : '');
    return [
      { label: t('review.rider'), value: t('review.forMe') },
      ...(bookerName ? [{ label: t('review.primaryRider'), value: bookerName }] : []),
      { label: t('review.riderPhone'), value: phone }
    ];
  }
  const city = normalizeRiderCity(rider.copy?.city);
  const backup = validAccountPhone && phoneDigits(validAccountPhone) !== phoneDigits(rider.copy?.phone)
    ? validAccountPhone
    : null;
  return [
    { label: t('review.primaryRider'), value: rider.copy?.name },
    { label: t('review.riderPhone'), value: rider.copy?.phone },
    ...(city ? [{ label: t('review.riderCity'), value: city }] : []),
    ...(rider.contactId ? [] : [{ label: t('review.riderChoice'), value: t('review.thisTripOnly') }]),
    ...(backup ? [{ label: t('review.backupPhone'), value: backup }] : [])
  ];
}

// Everything entered so far, with a way back to each page.
export default function Review({
  service, steps, areaName, coveragePending = false, answers, quote, driver, vehicle, ratePending, onConfirmRate, distanceRate,
  previousReview, bookerName, accountPhone, selfPhone, rider, tripCategory, favourites = [], onEdit, children
}) {
  useLocale();
  const checkout = Boolean(service.checkout);
  return (
    <div className="review">
      <div className="review__details">
        {steps.map((step, index) => {
          if (step.id === 'review') return null;
          if (step.id === 'service') {
            return (
              <section className="review__service" key={step.id} aria-label={step.title}>
                <span className="review__icon"><Car size={20} /></span>
                <div>
                  <small>{step.title}</small>
                  <h3>{service.name}</h3>
                </div>
                <button type="button" className="review__edit" onClick={() => onEdit(index)} aria-label={`${t('common.edit')} ${step.title.toLowerCase()}`}>
                  <Edit size={14} /> {t('common.edit')}
                </button>
              </section>
            );
          }
          const rows = [
            ...(step.asksArea ? [{ label: t('review.area'), value: areaName }] : []),
            ...(step.asksVehicle ? Object.entries(VEHICLE_LABELS).map(([key, label]) => ({
              label, value: vehicle?.selections[key]?.label
            })) : []),
            ...(step.asksTripCategory && tripCategory ? [{
              label: t('booking.tripType'),
              value: tripCategory.label
            }] : []),
            ...(step.asksRider && rider ? riderRows(rider, bookerName, accountPhone, selfPhone) : []),
            ...(step.asksTrip && driver ? tripRows(driver, bookerName, favourites) : []),
            ...step.fields.map((field) => ({
              key: field.key,
              label: field.label,
              value: show(field, answers[field.key])
            })),
            ...(step.asksQuantity && quote ? [{
              key: 'bookingQuantity',
              label: t('review.bookingLength'),
              value: formatQuantity(quote.quantity, quote.rateUnit)
            }] : [])
          ].filter(({ value }) => value != null && value !== '');
          return rows.length > 0 && <Group key={step.id} step={step} rows={rows} onEdit={() => onEdit(index)} />;
        })}
      </div>
      <div className="review__receipt">
        {ratePending && (
          <div className="review__pricing">
            <p className="alert" role="status">
              {vehicle.reviewedRateAmount === service.rateAmount
                ? <>Confirm the current rate of {formatRate(service.rateAmount)} per hour.</>
                : <>The hourly rate changed from {formatRate(vehicle.reviewedRateAmount)} to {formatRate(service.rateAmount)} per hour.</>}
            </p>
            <button type="button" className="btn btn--ghost btn--small" onClick={onConfirmRate}>{t('review.confirmHourlyRate')}</button>
          </div>
        )}
        {driver ? (
          <div className="review__pricing">
            {coveragePending && (
              <>
                <p className="alert" role="status">{t('booking.pickupCoveragePendingNote')}</p>
                {driver.choices?.driverPreference === 'favorite' && (
                  <p className="hint">{t('booking.pickupCoverageGeneralDispatch')}</p>
                )}
              </>
            )}
            {previousReview && (
              <p className="alert" role="status">
                The booking terms changed. Review the current terms before sending.
                {previousReview.quote && <> Previous {checkout ? 'total' : t('review.hourlySubtotalLower')} {formatRate(previousReview.quote.priceAmount)}.</>}
                {!checkout && previousReview.ratePerKmPaise != null && <> Previous distance rate {formatDistanceRate(previousReview.ratePerKmPaise)}.</>}
              </p>
            )}
            {quote && (
              <>
                <p className="review__price review__price--total">
                  <span>{checkout ? t('review.bookingTotal') : t('review.hourlySubtotal')}</span>
                  <strong>{formatRate(quote.priceAmount)}</strong>
                </p>
                <p className="hint">{formatQuantity(quote.quantity, quote.rateUnit)} at {formatRate(quote.rateAmount)} per hour</p>
              </>
            )}
            {!checkout && distanceRate != null && <p>{t('review.distanceRate')} <strong>{formatDistanceRate(distanceRate)}</strong></p>}
            {!checkout && distanceRate != null && quote && Number(driver.trip?.approxDistanceKm) > 0 && (
              <>
                <p className="review__price">
                  {t('review.estimatedTotal')} ({t('review.estimateOnly')}) <strong>{formatRate(quote.priceAmount + Math.round((distanceRate * Number(driver.trip.approxDistanceKm)) / 100))}</strong>
                </p>
                <p className="hint">
                  {formatRate(quote.priceAmount)} {t('review.hourlySubtotalLower')} + {formatRate(Math.round((distanceRate * Number(driver.trip.approxDistanceKm)) / 100))}
                  {' '}{t('review.forAbout')} {driver.trip.approxDistanceKm} km {t('review.atRate')} {formatDistanceRate(distanceRate)}. {t('review.distanceBilledOnActual')}
                </p>
              </>
            )}
            {!checkout && distanceRate != null && !(quote && Number(driver.trip?.approxDistanceKm) > 0) && (
              <p className="hint">{t('review.distanceBilledOnActual')}</p>
            )}
            {driver.choices.tripArea && (
              <p className="hint">{driver.settings.tripArea.choices.find(({ id }) => id === driver.choices.tripArea)?.description}</p>
            )}
            {!checkout && <p className="hint">{t('review.dispatchConfirmTotal')}</p>}
          </div>
        ) : quote && (
          <div className="review__pricing">
            <p className="review__price review__price--total">
              <span>{t('review.bookingTotal')}</span>
              <strong>{formatRate(quote.priceAmount)}</strong>
            </p>
            <p className="hint">{service.bookingQuantity
              ? <>{formatQuantity(quote.quantity, quote.rateUnit)} at {formatRate(quote.rateAmount)} per hour</>
              : formatDuration(service.durationMinutes)}</p>
            <p className="hint">{service.paymentTiming}</p>
          </div>
        )}
        {!service.bookingQuantity && !quote && (
          <p className="hint">{t('review.bookingLength')} · {formatDuration(service.durationMinutes)}</p>
        )}
        {children}
        <p className="review__help">
          <Phone /> {t('booking.needHelpCall')} <a href="tel:+914012345678">+91 40 1234 5678</a>
        </p>
        <PolicyLinks keepPageOpen />
      </div>
    </div>
  );
}
