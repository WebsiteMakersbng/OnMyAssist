import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAreas } from '../useAreas.js';
import { ArrowRight, Pin } from './Icons.jsx';

export default function BookingCard({ service }) {
  const navigate = useNavigate();
  const { areas } = useAreas();
  const [area, setArea] = useState('');

  function handleSubmit(event) {
    event.preventDefault();
    if (!service) return;
    const params = new URLSearchParams({ service: service.slug });
    if (area) params.set('area', area);
    navigate(`/book?${params}`);
  }

  return (
    <form className="booking" aria-label="Start booking" onSubmit={handleSubmit}>
      {service && <p className="booking__service">{service.name}</p>}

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
        <button type="submit" className="btn" disabled={!service}>
          Book now
          <ArrowRight />
        </button>
      </div>
    </form>
  );
}
