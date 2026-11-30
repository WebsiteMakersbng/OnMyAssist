import { formatRate } from '../../api.js';
import { Check } from '../Icons.jsx';

export default function ServicePicker({ services, selected, onChoose }) {
  return (
    <fieldset className="picker">
      <legend className="visually-hidden">Service</legend>
      {services.map((service) => (
        <label className="picker__card" key={service.slug}>
          <input
            type="radio"
            name="service"
            value={service.slug}
            checked={service.slug === selected}
            onChange={() => onChoose(service.slug)}
          />
          <img src={service.imageUrl} alt="" width="1200" height="800" />
          <span className="picker__tick" aria-hidden="true">
            <Check />
          </span>
          <span className="picker__body">
            <strong>{service.name}</strong>
            <span>{service.tagline}</span>
            <span className="picker__rate">
              <b>{formatRate(service.rateAmount)}</b> / {service.rateUnit}
            </span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
