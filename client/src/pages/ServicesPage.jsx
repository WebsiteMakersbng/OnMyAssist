import { useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { formatDuration, formatQuantity, formatRate } from '../api.js';
import { useAreas } from '../useAreas.js';
import { useServices } from '../useServices.js';
import { ArrowRight, Calendar, Check, Pin, Shield } from '../components/Icons.jsx';
import './public-pages.css';

const STEPS = [
  ['Choose a service', 'See the rate, booking length, and what’s included before sending a request.'],
  ['Share your plans', 'Tell us where and when you need help, then review and send your request.'],
  ['Get confirmation', 'A coordinator checks the details. You can follow the request in your dashboard.']
];

function ServiceCard({ service }) {
  return (
    <li>
      <article className="catalog-card" id={service.slug}>
        <img src={service.imageUrl} alt="" width="1200" height="800" loading="lazy" />
        <div className="catalog-card__body">
          <p className="catalog-card__category">{service.category}</p>
          <h3>{service.name}</h3>
          <p className="catalog-card__tagline">{service.tagline}</p>
          <div className="catalog-card__rate">
            <strong>{formatRate(service.rateAmount)}</strong> / {service.rateUnit}
            <span>{service.bookingQuantity
              ? `${formatQuantity(service.bookingQuantity.min, service.rateUnit)} minimum`
              : `${formatDuration(service.durationMinutes)} booking length`}
            </span>
          </div>
          <details className="catalog-card__details">
            <summary>What’s included</summary>
            <p>{service.description}</p>
            {service.includes.length > 0 && (
              <ul>
                {service.includes.map((item) => <li key={item}><Check /> {item}</li>)}
              </ul>
            )}
            <p><strong>Payment</strong> · {service.paymentTiming}</p>
          </details>
          <Link className="catalog-card__book" to={`/book?service=${encodeURIComponent(service.slug)}`} aria-label={`Book ${service.name}`}>
            Book service <ArrowRight size={16} />
          </Link>
        </div>
      </article>
    </li>
  );
}

export default function ServicesPage() {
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
              <p className="catalog-hero__badge"><Pin size={15} /> Services across Hyderabad</p>
              <h1>Reliable help, wherever your day takes you.</h1>
              <p className="catalog-hero__description">From a driver for your own car to help around the house, see what’s included and send a booking request in a few steps.</p>
              {services.length > 0 && (
                <form className="catalog-booking" aria-label="Start a booking" onSubmit={startBooking}>
                  <label>
                    Service
                    <select name="service" required defaultValue="">
                      <option value="" disabled>Choose a service</option>
                      {services.map((service) => <option key={service.slug} value={service.slug}>{service.name}</option>)}
                    </select>
                  </label>
                  <label>
                    Area
                    <select name="area" defaultValue="">
                      <option value="">Choose an area</option>
                      {areas.map((area) => <option key={area.id} value={area.id}>{area.name}</option>)}
                    </select>
                  </label>
                  <button className="btn" type="submit">Start booking <ArrowRight /></button>
                </form>
              )}
              <a className="catalog-hero__browse" href="#browse-services">Browse services <ArrowRight size={15} /></a>
            </div>

            <div className="catalog-hero__media">
              <img src="/images/hero-driver.jpg" alt="View from inside a car as a driver holds the steering wheel" width="1200" height="800" fetchPriority="high" />
              <div className="catalog-hero__notes">
                <div><Calendar size={19} /><strong>Start with your schedule</strong><span>Pick a date and time in your request.</span></div>
                <Link to="/about#vetting"><Shield size={19} /><strong>Vetted professionals</strong><span>See how we check our team <ArrowRight size={14} /></span></Link>
              </div>
            </div>
          </header>

          <section className="catalog-browse" id="browse-services" aria-labelledby="catalog-title">
            <div className="catalog-heading">
              <h2 id="catalog-title">Browse services</h2>
              <p>Compare rates and see what each booking covers.</p>
            </div>
            {state === 'loading' && <p className="loading-note" role="status">Loading services…</p>}
            {state === 'error' && (
              <p className="loading-note" role="alert">The service list did not load. Refresh the page or <Link to="/contact" className="text-link">contact the office</Link>.</p>
            )}
            {state === 'ready' && services.length === 0 && <p className="loading-note">No services are listed right now.</p>}
            {services.length > 0 && (
              <ul className="catalog-grid">{services.map((service) => <ServiceCard key={service.slug} service={service} />)}</ul>
            )}
          </section>
        </div>
      </div>

      <section className="catalog-process shell" aria-labelledby="catalog-process-title">
        <div className="catalog-heading"><h2 id="catalog-process-title">How booking works</h2></div>
        <ol className="catalog-steps">
          {STEPS.map(([title, description], index) => (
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
            <h2>Know who you’re booking</h2>
            <p>Our Hyderabad team meets applicants and reviews their documents before offering them work.</p>
            <Link to="/about#vetting">How vetting works <ArrowRight size={16} /></Link>
          </div>
          <ul>
            <li><Check size={18} /> In-person interviews</li>
            <li><Check size={18} /> Document checks</li>
            <li><Check size={18} /> Supervised trial jobs</li>
            <li><Check size={18} /> A coordinator for every booking</li>
          </ul>
        </div>
      </section>
    </div>
  );
}
