import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { resolvePickupArea } from '../../../shared/pickup-area.mjs';
import { useAreas } from '../useAreas.js';
import { t, useLocale } from '../i18n.js';
import { ArrowRight, Car, Pin, Search } from './Icons.jsx';
import GalaxyButton from './GalaxyButton.jsx';

// Home hero booking bar (spec 0018): service dropdown, plain location
// field, and Book Now, in that order. Submit opens booking for the
// chosen service, carrying ?area=<id> only when the typed location
// exactly matches one supported area. Services keeps ServiceSearch.
export default function HeroBookingBar({ services = [], state = 'ready' }) {
  useLocale();
  const navigate = useNavigate();
  const { areas } = useAreas();
  // Driver Assist is the default selection (our one bookable service);
  // the fallback below covers lists where it is absent or paused.
  const [picked, setPicked] = useState('driver-assist');
  const [location, setLocation] = useState('');

  const bookable = services.filter((service) => service.bookable !== false);
  const fallback = bookable.find((service) => service.slug === 'driver-assist') || bookable[0];
  const foundSlug = bookable.some((service) => service.slug === picked) ? picked : (fallback?.slug || '');
  // While the list is empty (still loading) the select must not sit
  // blank: display the default service, but keep submit blocked
  // until a real bookable slug exists.
  const slug = foundSlug || 'driver-assist';
  const disabled = state !== 'ready' || !foundSlug;

  function handleSubmit(event) {
    event.preventDefault();
    if (!foundSlug) return;
    const trimmed = location.trim();
    const resolved = trimmed ? resolvePickupArea(areas, trimmed) : null;
    const areaParam = resolved?.status === 'matched' ? `&area=${encodeURIComponent(resolved.areaId)}` : '';
    navigate(`/book?service=${encodeURIComponent(slug)}${areaParam}`);
  }

  return (
    <form className="booking hero-booking-bar" aria-label={t('common.startBooking')} onSubmit={handleSubmit}>
      <div className="booking__bar hero-booking-bar__bar">
        <label className="hero-booking-bar__field">
          <span className="hero-booking-bar__icon" aria-hidden="true"><Car size={24} /></span>
          <span className="hero-booking-bar__text">
            <span className="booking__label">{t('home.heroService')}</span>
            <select value={slug} disabled={disabled} onChange={(event) => setPicked(event.target.value)}>
              {bookable.length > 0 ? bookable.map((service) => (
                <option key={service.slug} value={service.slug}>{service.name}</option>
              )) : (
                <option value="driver-assist">Driver Assist</option>
              )}
            </select>
          </span>
        </label>
        <span className="hero-booking-bar__divider" aria-hidden="true" />
        <label className="hero-booking-bar__field hero-booking-bar__field--location">
          <span className="hero-booking-bar__icon" aria-hidden="true"><Pin size={24} /></span>
          <span className="hero-booking-bar__text">
            <span className="booking__label">{t('booking.location')}</span>
            <input
              type="text"
              value={location}
              onChange={(event) => setLocation(event.target.value)}
              placeholder={t('home.heroLocationPlaceholder')}
            />
          </span>
        </label>
        <GalaxyButton type="submit" disabled={disabled} ariaLabel={t('common.bookNow')}>
          <span className="hero-submit-text">{t('common.bookNow')} <ArrowRight /></span>
          <span className="hero-submit-icon" aria-hidden="true"><Search size={20} /></span>
        </GalaxyButton>
      </div>
    </form>
  );
}
