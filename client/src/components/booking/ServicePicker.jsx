import { t, useLocale } from '../../i18n.js';
import { formatRate } from '../../api.js';
import { Check } from '../Icons.jsx';

export default function ServicePicker({ services, selected, onChoose }) {
  useLocale();
  return (
    <fieldset className="picker">
      <legend className="visually-hidden">{t('booking.service')}</legend>
      {services.map((service) => {
        const isSelected = service.slug === selected;
        return (
          <button
            type="button"
            className="picker__card"
            key={service.slug}
            aria-pressed={isSelected}
            onClick={() => onChoose(service.slug)}
          >
            <img src={service.imageUrl} alt="" width="1200" height="800" />
            <span className="picker__tick" aria-hidden="true">
              <Check />
            </span>
            <span className="picker__body">
              <strong>{service.name}</strong>
              <span className="picker__rate">
                <b>{formatRate(service.rateAmount)}</b> / {service.rateUnit}
              </span>
            </span>
          </button>
        );
      })}
    </fieldset>
  );
}
