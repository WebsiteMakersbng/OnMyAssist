import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAreas } from '../useAreas.js';
import { ArrowRight, Pin } from './Icons.jsx';

export default function BookingCard({ services }) {
  const navigate = useNavigate();
  const { areas } = useAreas();
  const [picked, setPicked] = useState('');
  const [area, setArea] = useState('');
  const selected = services.find((service) => service.slug === picked) || services[0];

  function handleSubmit(event) {
    event.preventDefault();
    const params = new URLSearchParams();
    if (selected) params.set('service', selected.slug);
    if (area) params.set('area', area);
    navigate(`/book?${params}`);
  }

  return (
    <form className="booking" aria-label="Start booking" onSubmit={handleSubmit}>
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

      <div className="booking__bar">
        <label className="booking__input">
          <Pin size={21} />
          <span className="booking__location">
            <span className="booking__label">Location</span>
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
        <button type="submit" className="btn">
          Book now
          <ArrowRight />
        </button>
      </div>
    </form>
  );
}
