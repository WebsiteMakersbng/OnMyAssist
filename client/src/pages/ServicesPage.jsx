import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { formatDuration, formatRate } from '../api.js';
import { useServices } from '../useServices.js';
import { ArrowRight, Check } from '../components/Icons.jsx';

export default function ServicesPage() {
  const { services, state } = useServices();
  const { hash } = useLocation();

  // The cards arrive after the first render, so jump to the linked one once they exist.
  useEffect(() => {
    if (state === 'ready' && hash) document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [state, hash]);

  return (
    <div className="page">
      <div className="shell">
        <header className="page-head">
          <h1>Everything we can arrange for you.</h1>
          <p>
            Drivers, protection officers, home help, car and bike rental and car wash. A
            coordinator confirms every booking before it starts.
          </p>
        </header>

        {state === 'loading' && <p className="loading-note">Loading services…</p>}

        {state === 'error' && (
          <p className="loading-note">
            The service list did not load. Refresh the page, or{' '}
            <Link to="/contact" className="text-link">contact the office</Link>.
          </p>
        )}

        {state === 'ready' &&
          services.map((service) => (
            <article className="service" id={service.slug} key={service.slug}>
              <div>
                <div className="service__head">
                  <h2 className="service__name">{service.name}</h2>
                  <span className="service__category">{service.category}</span>
                </div>
                <p className="service__tagline">{service.tagline}</p>
                <p className="service__desc">{service.description}</p>

                <dl className="service__meta">
                  <div>
                    <dt>Rate</dt>
                    <dd>
                      {formatRate(service.rateAmount)} / {service.rateUnit}
                    </dd>
                  </div>
                  <div>
                    <dt>Payment</dt>
                    <dd>{service.paymentTiming}</dd>
                  </div>
                </dl>

                {service.includes.length > 0 && (
                  <ul className="includes">
                    {service.includes.map((item) => (
                      <li key={item}>
                        <Check />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                )}

                <p className="service__actions">
                  <Link to={`/book?service=${service.slug}`} className="btn">
                    Book {service.name.toLowerCase()}
                    <ArrowRight size={14} />
                  </Link>
                </p>
              </div>

              <figure className="service__figure">
                <img
                  src={service.imageUrl}
                  alt={`${service.name} at OnMyAssist`}
                  width="1200"
                  height="800"
                  loading="lazy"
                />
              </figure>
            </article>
          ))}

        {services.length > 0 && (
          <section className="rates-card">
            <h2>What the rate covers</h2>
            <div className="rates-card__scroll">
              <table className="rates">
                <thead>
                  <tr>
                    <th scope="col">Service</th>
                    <th scope="col">Booking length</th>
                    <th scope="col">Payment</th>
                  </tr>
                </thead>
                <tbody>
                  {services.map((service) => (
                    <tr key={service.slug}>
                      <td>{service.name}</td>
                      <td>{formatDuration(service.durationMinutes)}</td>
                      <td>{service.paymentTiming}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted rates-card__note">
              These rates cover Hyderabad. A coordinator confirms the final amount before the
              booking is accepted.
            </p>
          </section>
        )}
      </div>
    </div>
  );
}
