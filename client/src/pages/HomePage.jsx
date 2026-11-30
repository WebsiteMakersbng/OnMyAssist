import { Link } from 'react-router-dom';
import { formatRate } from '../api.js';
import { useServices } from '../useServices.js';
import BookingCard from '../components/BookingCard.jsx';
import {
  ArrowRight,
  Briefcase,
  Check,
  Chevron,
  Clock,
  IdCard,
  Phone,
  Pin,
  Refresh,
  Search,
  Shield,
  Star
} from '../components/Icons.jsx';

const checks = [
  {
    icon: IdCard,
    tone: 'indigo',
    term: 'Identity',
    detail: 'A coordinator matches the photo ID and address proof to the applicant in person.'
  },
  {
    icon: Search,
    tone: 'amber',
    term: 'Background',
    detail: 'Police verification where the role needs it, plus employment history for drivers and officers.'
  },
  {
    icon: Star,
    tone: 'rose',
    term: 'Skill',
    detail: 'A coordinator watches one trial job before the first customer booking.'
  },
  {
    icon: Refresh,
    tone: 'teal',
    term: 'Ongoing',
    detail: 'Ratings and incident notes are reviewed after every assignment. Repeat problems end the placement.'
  }
];

const steps = [
  {
    title: 'Send the job details',
    body: 'Pick a service, fill in the area and details, then sign in to send it.'
  },
  {
    title: 'Get a name and a rate',
    body: 'A coordinator confirms the professional, the rate and the arrival time before anyone leaves.'
  },
  {
    title: 'Pay at booking or after',
    body: 'Each service shows when payment is due, so nothing comes as a surprise.'
  }
];

const faqs = [
  {
    q: 'How does booking work?',
    a: 'Pick a service, fill in the details and sign in to send your request. A coordinator reads it, picks the professional and confirms the rate with you. There is no bidding on your job.'
  },
  {
    q: 'How do you check your professionals?',
    a: 'A coordinator meets every applicant in person, checks their identity and background, and watches a trial job before the first customer booking.'
  },
  {
    q: 'Can I book for today?',
    a: 'Same-day bookings work. Same-minute dispatch does not, so send the request as early as you can.'
  },
  {
    q: 'Which areas do you cover?',
    a: 'Hyderabad and its suburbs. We do not dispatch outside the city.'
  },
  {
    q: 'Do you supply armed guards?',
    a: 'No. Our protection officers are unarmed, and we do not take debt collection or recovery work.'
  },
  {
    q: 'When can I reach a coordinator?',
    a: 'Monday to Saturday, 8am to 9pm, and Sunday, 9am to 6pm. A booking made after hours is confirmed the next morning.'
  }
];

// The three large tiles beside the booking card.
function Mosaic({ services }) {
  return (
    <div className="mosaic">
      {services.slice(0, 3).map((service, index) => (
        <Link
          key={service.slug}
          to={`/services#${service.slug}`}
          className={`tile tile--${index + 1}`}
        >
          <img
            src={service.slug === 'driver-assist' ? '/images/hero-driver.jpg' : service.imageUrl}
            alt=""
            fetchPriority={index === 0 ? 'high' : 'auto'}
          />
          <span className="tile__body">
            <span className="tile__tag">{service.category}</span>
            <strong className="tile__name">{service.name}</strong>
            <span className="tile__rate">
              {formatRate(service.rateAmount)} / {service.rateUnit}
              <ArrowRight size={14} />
            </span>
          </span>
        </Link>
      ))}
    </div>
  );
}

export default function HomePage() {
  const { services, state } = useServices();
  const hourly = services.filter((service) => service.rateUnit === 'hour');
  const lowest = hourly.length ? Math.min(...hourly.map((service) => service.rateAmount)) : null;

  return (
    <>
      <section className="hero">
        <div className="shell hero__grid">
          <div className="hero__copy">
            <p className="eyebrow">Drivers · Protection · Home help · Rentals · Car wash</p>
            <h1 className="hero__title">
              Checked in person. <span>Ready for your car, family and home.</span>
            </h1>
            <p className="hero__body">
              A coordinator meets every professional and checks their documents before you ever
              see their name.
            </p>
            <BookingCard services={services} />
            <ul className="hero__proof">
              <li><Shield /> Verified in person</li>
              <li><Clock /> Same-day booking</li>
              <li><Pin /> Hyderabad and suburbs</li>
            </ul>
          </div>

          {state === 'ready' && services.length > 0 ? (
            <Mosaic services={services} />
          ) : (
            <div className="mosaic">
              <div className="tile tile--solo">
                <img
                  src="/images/hero-driver.jpg"
                  alt="A driver at the wheel of a car at dusk"
                />
              </div>
            </div>
          )}
        </div>
      </section>

      <section className="facts" aria-label="At a glance">
        <div className="shell">
          <ul className="facts__grid">
            <li>
              <span className="icon-tile icon-tile--indigo"><Shield size={20} /></span>
              <strong>4 checks</strong>
              <span>before and after the first booking</span>
            </li>
            <li>
              <span className="icon-tile icon-tile--amber"><Clock size={20} /></span>
              <strong>Same day</strong>
              <span>bookings, when plans change late</span>
            </li>
            <li>
              <span className="icon-tile icon-tile--teal"><Briefcase size={20} /></span>
              <strong>{lowest === null ? 'Clear rates' : `From ${formatRate(lowest)}`}</strong>
              <span>{lowest === null ? 'confirmed before you book' : 'per hour, confirmed before you book'}</span>
            </li>
            <li>
              <span className="icon-tile icon-tile--rose"><Phone size={20} /></span>
              <strong>7 days</strong>
              <span>a coordinator you can call</span>
            </li>
          </ul>
        </div>
      </section>

      <section className="band" id="why">
        <div className="shell">
          <header className="section-head">
            <p className="eyebrow">Why OnMyAssist</p>
            <h2>Someone accountable behind every booking.</h2>
          </header>

          <div className="bento">
            <article className="feature feature--wide feature--indigo">
              <div>
                <h3>You know who is coming</h3>
                <p>
                  We share the professional's name before the visit, and one coordinator stays
                  with your booking from enquiry to close.
                </p>
                <Link to="/contact" className="arrow-link">
                  Talk to a coordinator <ArrowRight size={14} />
                </Link>
              </div>
              <div className="mock" aria-hidden="true">
                <p className="mock__title">Before your visit</p>
                <p className="mock__row"><Check /> Professional named</p>
                <p className="mock__row"><Check /> Rate confirmed</p>
                <p className="mock__row"><Check /> Arrival time agreed</p>
              </div>
            </article>

            <article className="feature feature--amber">
              <h3>Rates up front</h3>
              <p>The price and payment timing are on the page before you ask.</p>
              {services.length > 0 && (
                <dl className="ratecard">
                  {services.map((service) => (
                    <div key={service.slug}>
                      <dt>{service.name}</dt>
                      <dd>{formatRate(service.rateAmount)}<small>/{service.rateUnit}</small></dd>
                    </div>
                  ))}
                </dl>
              )}
            </article>

            <article className="feature feature--soft">
              <h3>Your car, our driver</h3>
              <p>Sit back on a late night, a hospital run or a long drive home.</p>
              <Link to="/services#driver-assist" className="arrow-link">
                See driver service <ArrowRight size={14} />
              </Link>
            </article>

            <article className="feature feature--wide feature--photo">
              <img src="/images/about-office.jpg" alt="" loading="lazy" />
              <div>
                <h3>An office you can reach</h3>
                <p>Interviews happen in Hyderabad, face to face, and so does follow-up.</p>
                <Link to="/about" className="arrow-link">
                  About us <ArrowRight size={14} />
                </Link>
              </div>
            </article>
          </div>
        </div>
      </section>

      <section className="band band--soft" id="services">
        <div className="shell">
          <header className="section-head section-head--split">
            <div>
              <p className="eyebrow">Services</p>
              <h2>Book what the day needs.</h2>
            </div>
            <Link to="/services" className="btn btn--ghost">
              Compare all services <ArrowRight />
            </Link>
          </header>

          {state === 'loading' && <p className="loading-note">Loading services…</p>}

          {state === 'error' && (
            <p className="loading-note">
              The service list did not load. Refresh the page, or{' '}
              <Link to="/contact" className="text-link">send us what you need</Link>.
            </p>
          )}

          {state === 'ready' && (
            <ul className="offer-grid">
              {services.map((service) => (
                <li key={service.slug} className="offer">
                  <img src={service.imageUrl} alt="" width="1200" height="800" loading="lazy" />
                  <div className="offer__body">
                    <span className="offer__tag">{service.category}</span>
                    <h3>{service.name}</h3>
                    <p>{service.tagline}</p>
                    <div className="offer__foot">
                      <span className="offer__rate">
                        <strong>{formatRate(service.rateAmount)}</strong> / {service.rateUnit}
                      </span>
                      <Link
                        to={`/book?service=${service.slug}`}
                        className="round-link"
                        aria-label={`Book ${service.name}`}
                      >
                        <ArrowRight />
                      </Link>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="band band--dark">
        <div className="shell">
          <header className="section-head">
            <p className="eyebrow">How it works</p>
            <h2>You send the details. We send a name.</h2>
          </header>
          <ol className="steps">
            {steps.map((step, index) => (
              <li className="step" key={step.title}>
                <span className="step__num">{index + 1}</span>
                <h3>{step.title}</h3>
                <p>{step.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="band" id="vetting">
        <div className="shell">
          <header className="section-head section-head--center">
            <p className="eyebrow">Safety first</p>
            <h2>We interview every person we place.</h2>
            <p>Four checks stand between an applicant and your front door.</p>
          </header>
          <ul className="check-grid">
            {checks.map(({ icon: Icon, tone, term, detail }) => (
              <li className="check-card" key={term}>
                <span className={`icon-tile icon-tile--${tone}`}><Icon size={22} /></span>
                <h3>{term}</h3>
                <p>{detail}</p>
              </li>
            ))}
          </ul>
          <p className="band__more">
            <Link to="/about#vetting" className="arrow-link">
              Read how vetting works <ArrowRight size={14} />
            </Link>
          </p>
        </div>
      </section>

      <section className="band band--soft" id="faq">
        <div className="shell faq">
          <header className="section-head">
            <p className="eyebrow">FAQ</p>
            <h2>Questions, answered.</h2>
            <p>
              Still unsure? Call <a href="tel:+914012345678" className="text-link">+91 40 1234 5678</a>.
            </p>
          </header>
          <div className="faq__list">
            {faqs.map((item) => (
              <details className="faq__item" key={item.q} name="home-faq">
                <summary>
                  {item.q}
                  <Chevron />
                </summary>
                <p>{item.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="band">
        <div className="shell promos">
          <article className="promo promo--amber">
            <h2>Planning an event or booking for your office?</h2>
            <p>Send the dates and headcount. A coordinator replies the same working day.</p>
            <Link to="/contact" className="btn btn--dark">
              Send an enquiry <ArrowRight />
            </Link>
          </article>
          <article className="promo promo--indigo">
            <h2>Already on our roster?</h2>
            <p>See the jobs the office assigns to you, accept them and mark them done.</p>
            <Link to="/login?role=employee" className="btn btn--light">
              Employee sign in <ArrowRight />
            </Link>
          </article>
        </div>
      </section>
    </>
  );
}
