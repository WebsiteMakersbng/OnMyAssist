import { t, useLocale } from '../../i18n.js';
import { formatDistanceRate } from '../../driverBooking.js';

export default function TripCategoryFields({ choices, category, pending, showDistanceRate, error, onSelect, onConfirm }) {
  useLocale();
  const message = error || (pending && t(category ? 'booking.optionChanged' : 'booking.previousOptionUnavailable'));

  return (
    <fieldset className="trip-category" data-invalid={Boolean(message)}
      aria-describedby={message ? 'trip-category-error' : undefined}>
      <legend>{t('booking.tripType')}</legend>
      <div className="trip-category__choices">
        {choices.map(({ id, label, imageUrl }) => (
          <label className="trip-category__choice" key={id}>
            <input type="radio" name="trip-area" value={id} required
              checked={category?.id === id} aria-invalid={Boolean(message)}
              onChange={() => onSelect(id)} />
            <span className="trip-category__tile">
              <img src={imageUrl || '/images/trip-category/outline/default.png'} alt="" width="32" height="32" />
              <span>{label}</span>
            </span>
          </label>
        ))}
      </div>
      {message && <p className="field__error" id="trip-category-error">{message}</p>}
      {category && pending && (
        <button className="text-link" type="button" onClick={onConfirm}>Confirm {category.label}</button>
      )}
      {category && (category.description || showDistanceRate) && (
        <div className="trip-category__details" role="status">
          {category.description && <p>{category.description}</p>}
          {showDistanceRate && <p>{t('booking.selectedDistanceRate')} <strong>{formatDistanceRate(category.ratePerKmPaise)}</strong></p>}
        </div>
      )}
      {category && showDistanceRate && <p className="hint">{t('booking.dispatchConfirmDistanceText')}</p>}
    </fieldset>
  );
}
