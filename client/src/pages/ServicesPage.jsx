import { useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { formatDuration, formatQuantity, formatRate, paymentTimingLabel } from '../api.js';
import { useAreas } from '../useAreas.js';
import { useServices } from '../useServices.js';
import { ArrowRight, Calendar, Check, Pin, Shield } from '../components/Icons.jsx';
import GalaxyButton from '../components/GalaxyButton.jsx';
import './public-pages.css';
import { t, useLocale } from '../i18n.js';

const STEPS = [
  { get title() { return t('services.step1Title'); }, get description() { return t('services.step1Text'); } },
  { get title() { return t('services.step2Title'); }, get description() { return t('services.step2Text'); } },
  { get title() { return t('services.step3Title'); }, get description() { return t('services.step3Text'); } }
];

function ServiceCard({ service }) {
  useLocale();
  const paused = service.bookable === false;
  return (
    <li>
      <article className="catalog-card" id={service.slug}>
        <img src={service.imageUrl} alt="" width="1200" height="800" loading="lazy" />
        <div className="catalog-card__body">
          <p className="catalog-card__category">{service.category}</p>
          <h3>{service.name}</h3>
          <p className="catalog-card__tagline">{service.tagline}</p>
          {paused ? (
            <>
              <p className="catalog-card__waitlist" role="status">
                {t('services.comingSoonWaitlist')}
              </p>
              <details className="catalog-card__details">
                <summary>{t('services.whatsIncluded')}</summary>
                <p>{service.description}</p>
                {service.includes.length > 0 && (
                  <ul>
                    {service.includes.map((item) => <li key={item}><Check /> {item}</li>)}
                  </ul>
                )}
              </details>
              <Link className="btn btn--press catalog-card__book" to={`/contact?service=${encodeURIComponent(service.slug)}`} aria-label={`${t('services.notifyMeAbout')} ${service.name}`}>
                {t('services.notifyMe')} <ArrowRight size={16} />
              </Link>
            </>
          ) : (
            <>
              <div className="catalog-card__rate">
                <strong>{formatRate(service.rateAmount)}</strong> / {service.rateUnit}
                <span>{service.bookingQuantity
                  ? `${formatQuantity(service.bookingQuantity.min, service.rateUnit)} ${t('services.minimum')}`
                  : `${formatDuration(service.durationMinutes)} ${t('services.bookingLength')}`}
                </span>
              </div>
              <details className="catalog-card__details">
                <summary>{t('services.whatsIncluded')}</summary>
                <p>{service.description}</p>
                {service.includes.length > 0 && (
                  <ul>
                    {service.includes.map((item) => <li key={item}><Check /> {item}</li>)}
                  </ul>
                )}
                <p><strong>{t('services.payment')}</strong> · {paymentTimingLabel(service.paymentTiming)}</p>
              </details>
              <Link className="btn btn--press catalog-card__book" to={`/book?service=${encodeURIComponent(service.slug)}`} aria-label={`${t('common.book')} ${service.name}`}>
                {t('services.bookService')} <ArrowRight size={16} />
              </Link>
            </>
          )}
        </div>
      </article>
    </li>
  );
}

export default function ServicesPage() {
  useLocale();
  const { services, state } = useServices();
  const { areas } = useAreas();
  const { hash } = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    if (state === 'ready' && hash) document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [state, hash]);

  function startBooking(event) {
    event.preventDefault();
    const params = new URLSearchParams();
    for (const [key, value] of new FormData(event.currentTarget)) {
      if (value) params.set(key, value);
    }
    navigate(`/book?${params}`);
  }

  return (
    <div className="public-page">
      <div className="catalog-top">
        <div className="shell">
          <header className="catalog-hero">
            <div className="catalog-hero__copy">
              <p className="catalog-hero__badge"><Pin size={15} /> {t('services.servingHyderabadHeading')}</p>
              <h1>{t('services.vettedDriverHeading')}</h1>
              <p className="catalog-hero__description">{t('services.vettedDriverText')}</p>
              {services.some((service) => service.bookable !== false) && (
                <form className="catalog-booking" aria-label={t('services.startABooking')} onSubmit={startBooking}>
                  <label>
                    {t('contact.serviceLabel')}
                    <select name="service" defaultValue={services.find((service) => service.bookable !== false)?.slug}>
                      {services.filter((service) => service.bookable !== false).map((service) => <option key={service.slug} value={service.slug}>{service.name}</option>)}
                    </select>
                  </label>
                  <label>
                    {t('services.area')}
                    <select name="area" defaultValue="">
                      <option value="">{t('services.chooseArea')}</option>
                      {areas.map((area) => <option key={area.id} value={area.id}>{area.name}</option>)}
                    </select>
                  </label>
                  <GalaxyButton type="submit">{t('services.startBooking')} <ArrowRight /></GalaxyButton>
                </form>
              )}
              <a className="catalog-hero__browse" href="#browse-services">{t('services.seeWhatsIncluded')} <ArrowRight size={15} /></a>
            </div>

            <div className="catalog-hero__media">
              <img src="/images/hero-driver.jpg" alt={t('services.heroAlt')} width="1200" height="800" fetchPriority="high" />
              <div className="catalog-hero__notes">
                <div><Calendar size={19} /><strong>{t('services.startWithSchedule')}</strong><span>{t('services.startWithScheduleText')}</span></div>
                <Link to="/about#vetting"><Shield size={19} /><strong>{t('services.vettedProfessionals')}</strong><span>{t('services.seeHowWeCheck')} <ArrowRight size={14} /></span></Link>
              </div>
            </div>
          </header>
        </div>
      </div>

      <section className="catalog-browse-band">
        <div className="shell">
          <section className="catalog-browse" id="browse-services" aria-labelledby="catalog-title">
            <div className="catalog-heading">
              <h2 id="catalog-title">{t('services.driverAssistDetails')}</h2>
              <p>{t('services.rateCoversText')}</p>
            </div>
            {state === 'loading' && <p className="loading-note" role="status">{t('home.loadingServices')}</p>}
            {state === 'error' && (
              <p className="loading-note" role="alert">{t('home.servicesLoadErrorShort')} <Link to="/contact" className="text-link">{t('home.contactOffice')}</Link>.</p>
            )}
            {state === 'ready' && services.length === 0 && <p className="loading-note">{t('services.noneListed')}</p>}
            {services.length > 0 && (
              <ul className="catalog-grid">{services.map((service) => <ServiceCard key={service.slug} service={service} />)}</ul>
            )}
          </section>
        </div>
      </section>

      <section className="catalog-process" aria-labelledby="catalog-process-title">
        <div className="shell">
        <div className="catalog-heading"><h2 id="catalog-process-title">{t('services.howBookingWorks')}</h2></div>
        <ol className="catalog-steps">
          {STEPS.map(({ title, description }, index) => (
            <li key={title}>
              <span className="catalog-step" aria-hidden="true">{index + 1}</span>
              <h3>{title}</h3>
              <p>{description}</p>
            </li>
          ))}
        </ol>

        <div className="catalog-trust">
          <div>
            <Shield size={26} />
            <h2>{t('services.knowWhoBooking')}</h2>
            <p>{t('services.knowWhoBookingText')}</p>
            <Link to="/about#vetting">{t('mkt.howVettingWorks')} <ArrowRight size={16} /></Link>
          </div>
          <ul>
            <li><Check size={18} /> {t('services.inPersonInterviews')}</li>
            <li><Check size={18} /> {t('services.documentChecks')}</li>
            <li><Check size={18} /> {t('services.supervisedTrialJobs')}</li>
            <li><Check size={18} /> {t('services.coordinatorEveryBooking')}</li>
          </ul>
        </div>
        </div>
      </section>
    </div>
  );
}
