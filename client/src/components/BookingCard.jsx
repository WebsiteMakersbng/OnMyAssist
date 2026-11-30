import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatRate } from '../api.js';
import { useAreas } from '../useAreas.js';
import { today } from './ServiceFields.jsx';
import { ArrowRight, Calendar, Pin } from './Icons.jsx';

// Quick booking: collects service, area and date, then hands off to the booking page.
export default function BookingCard({ services }) {
  const navigate = useNavigate();
  const { areas } = useAreas();
  const [picked, setPicked] = useState('');
  const [area, setArea] = useState('');
  const [date, setDate] = useState('');
  const selected = services.find((service) => service.slug === picked) || services[0];

  function handleSubmit(event) {
    event.preventDefault();
    const params = new URLSearchParams();
    if (selected) params.set('service', selected.slug);
    if (area) params.set('area', area);
    if (date) params.set('date', date);
    navigate(`/book?${params}`);
  }

  return (
    <form className="booking" onSubmit={handleSubmit}>
      {services.length > 0 && (
        <fieldset className="booking__services">
          <legend className="visually-hidden">Service</legend>
          {services.map((service) => (
            <label className="pill" key={service.slug}>
              <input
                type="radio"
                name="booking-service"
                value={service.slug}
                checked={selected.slug === service.slug}
                onChange={() => setPicked(service.slug)}
              />
              <span>{service.name}</span>
            </label>
          ))}
        </fieldset>
      )}

      <div className="booking__fields">
        <label className="booking__input">
          <Pin size={18} />
          <span>
            <span className="booking__label">Your area</span>
            <select value={area} onChange={(event) => setArea(event.target.value)}>
              <option value="">Choose your area</option>
              {areas.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name}
                </option>
              ))}
            </select>
          </span>
        </label>
        <label className="booking__input">
          <Calendar size={18} />
          <span>
            <span className="booking__label">Date needed</span>
            <input
              type="date"
              min={today()}
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </span>
        </label>
      </div>

      <div className="booking__foot">
        <p className="booking__rate" aria-live="polite">
          {selected ? (
            <>
              <strong>{formatRate(selected.rateAmount)}</strong> per {selected.rateUnit} ·{' '}
              {selected.paymentTiming}
            </>
          ) : (
            'A coordinator confirms your rate before you book.'
          )}
        </p>
        <button type="submit" className="btn btn--large">
          Continue booking
          <ArrowRight />
        </button>
      </div>
    </form>
  );
}
