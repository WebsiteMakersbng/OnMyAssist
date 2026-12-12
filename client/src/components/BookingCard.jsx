import { t, useLocale } from '../i18n.js';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAreas } from '../useAreas.js';
import { ArrowRight, Car, Pin } from './Icons.jsx';
import GalaxyButton from './GalaxyButton.jsx';

export default function BookingCard({ service }) {
  useLocale();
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
    <form className="booking" aria-label={t('common.startBooking')} onSubmit={handleSubmit}>
      <div className="booking__bar">
        {service && (
          <p className="booking__service">
            <Car size={18} />
            {service.name}
          </p>
        )}
        <label className="booking__input">
          <Pin size={21} />
          <span className="booking__location">
            <span className="booking__label">{t('booking.location')}</span>
            <select value={area} onChange={(event) => setArea(event.target.value)}>
              <option value="">{t('home.chooseArea')}</option>
              {areas.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name}
                </option>
              ))}
            </select>
          </span>
        </label>
        <GalaxyButton type="submit" disabled={!service}>
          {t('common.bookNow')}
          <ArrowRight />
        </GalaxyButton>
      </div>
    </form>
  );
}
