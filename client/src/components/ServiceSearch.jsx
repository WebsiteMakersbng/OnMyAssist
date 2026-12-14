import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { filterServicesByName } from '../../../shared/pickup-area.mjs';
import { t, useLocale } from '../i18n.js';
import { ArrowRight, Search } from './Icons.jsx';
import GalaxyButton from './GalaxyButton.jsx';

// Plain service-name search for Home and Services (spec 0017 AC-1).
// Results carry direct booking links with no area parameter; an empty
// search keeps the existing default booking action (first bookable).
export default function ServiceSearch({ services = [], submitLabel, className = '', barClassName = '', resultsClassName = 'service-search__results' }) {
  useLocale();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const searching = query.trim() !== '';
  const matches = filterServicesByName(services, query);
  const target = matches.find((service) => service.bookable !== false);

  function handleSubmit(event) {
    event.preventDefault();
    if (!target) return;
    navigate(`/book?service=${encodeURIComponent(target.slug)}`);
  }

  const barFields = (
    <>
      <label className="service-search__field">
        <span className="booking__label">{t('services.searchServices')}</span>
        <span className="service-search__control">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('services.searchServicesPlaceholder')}
          />
        </span>
      </label>
      <GalaxyButton type="submit" disabled={!target}>
        {submitLabel || t('services.startBooking')} <ArrowRight />
      </GalaxyButton>
    </>
  );

  return (
    <form className={className} aria-label={t('common.startBooking')} onSubmit={handleSubmit}>
      {barClassName ? <div className={barClassName}>{barFields}</div> : barFields}
      {searching && (
        matches.length > 0 ? (
          <ul className={resultsClassName}>
            {matches.map((service) => (
              <li key={service.slug}>
                {service.bookable === false ? (
                  <>
                    <span>{service.name}</span>{' '}
                    <span className="service-search__unavailable">{t('services.comingSoonWaitlist')}</span>
                  </>
                ) : (
                  <Link
                    to={`/book?service=${encodeURIComponent(service.slug)}`}
                    aria-label={`${t('common.book')} ${service.name}`}
                  >
                    {service.name}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="service-search__empty" role="status">{t('services.noSearchResults')}</p>
        )
      )}
    </form>
  );
}
