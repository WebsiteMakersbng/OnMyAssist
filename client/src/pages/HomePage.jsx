import { useRef, useState } from 'react';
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

function VisitChecklist({ className = '', decorative = false }) {
  return (
    <div className={`mock ${className}`} aria-hidden={decorative || undefined}>
      <p className="mock__title">Before your visit</p>
      <ul>
        <li className="mock__row"><Check /> Professional named</li>
        <li className="mock__row"><Check /> Rate confirmed</li>
        <li className="mock__row"><Check /> Arrival time agreed</li>
      </ul>
    </div>
  );
}

export default function HomePage() {
  const { services, state } = useServices();
  const heroVideo = useRef(null);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [autoPlayVideo] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const hourly = services.filter((service) => service.rateUnit === 'hour');
  const lowest = hourly.length ? Math.min(...hourly.map((service) => service.rateAmount)) : null;

  return (
    <>
      <section className="hero">
        <video
          ref={heroVideo}
          className="hero__video"
          src="/images/hero-pexels-9519379.mp4"
          poster="/images/hero-pexels-9519379.webp"
          autoPlay={autoPlayVideo}
          muted
          loop
          playsInline
          preload="none"
          aria-hidden="true"
          onPlaying={() => setVideoPlaying(true)}
          onPause={() => setVideoPlaying(false)}
        />
        <div className="shell">
          <div className="hero__copy">
            <h1 className="visually-hidden">OnMyAssist</h1>
            <BookingCard services={services} />
            <VisitChecklist className="hero__checklist" />
          </div>
        </div>
        <button
          className="hero__playback"
          type="button"
          onClick={() => {
            const video = heroVideo.current;
            if (video.paused) video.play().catch(() => {});
            else video.pause();
          }}
        >
          {videoPlaying ? 'Pause video' : 'Play video'}
        </button>
      </section>

      <section className="band" id="why">
        <div className="shell">
          <header className="section-head section-head--split">
            <div>
              <p className="eyebrow">Why OnMyAssist</p>
              <h2>Someone accountable behind every booking.</h2>
            </div>
            <Link to="/book" className="btn why-book">
              Book now
              <span className="why-book__arrow" aria-hidden="true"><ArrowRight size={18} /></span>
            </Link>
          </header>

          <div className="bento">
            <article className="feature feature--wide feature--indigo">
              <div>
                <h3>You know who is coming</h3>
                <p className="feature__visit-summary">
                  We share the professional's name before the visit, and one coordinator stays
                  with your booking from enquiry to close.
                </p>
                <Link to="/contact" className="arrow-link">
                  Talk to a coordinator <ArrowRight size={14} />
                </Link>
              </div>
              <VisitChecklist decorative />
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
              <p className="services-intro">Choose a service, see the rate up front, and book when you’re ready.</p>
            </div>
            <Link to="/services" className="btn btn--ghost services-compare">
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
                        className="btn btn--light btn--small"
                        aria-label={`Book ${service.name}`}
                      >
                        Book <ArrowRight size={15} />
                      </Link>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="facts" id="highlights" aria-labelledby="highlights-heading">
        <div className="shell">
          <header className="section-head section-head--center">
            <p className="eyebrow">At a glance</p>
            <h2 id="highlights-heading">Book with confidence.</h2>
          </header>
          <ul className="facts__grid">
            <li>
              <span className="facts__art" aria-hidden="true"><Shield size={56} /></span>
              <strong>4 checks</strong>
              <span>before and after the first booking</span>
            </li>
            <li>
              <span className="facts__art" aria-hidden="true"><Clock size={56} /></span>
              <strong>Same day</strong>
              <span>bookings, when plans change late</span>
            </li>
            <li>
              <span className="facts__art" aria-hidden="true"><Briefcase size={56} /></span>
              <strong>{lowest === null ? 'Clear rates' : `From ${formatRate(lowest)}`}</strong>
              <span>{lowest === null ? 'confirmed before you book' : 'per hour, confirmed before you book'}</span>
            </li>
            <li>
              <span className="facts__art" aria-hidden="true"><Phone size={56} /></span>
              <strong>7 days</strong>
              <span>a coordinator you can call</span>
            </li>
          </ul>
        </div>
      </section>

      <section className="band band--soft" id="vetting" aria-labelledby="vetting-heading">
        <div className="shell home-vetting">
          <h2 id="vetting-heading" className="visually-hidden">Safety checks</h2>
          <ul className="check-grid">
            {checks.map(({ icon: Icon, tone, term, detail }) => (
              <li className="check-card" key={term}>
                <span className={`icon-tile icon-tile--${tone}`} aria-hidden="true"><Icon size={22} /></span>
                <h3>{term}</h3>
                <p>{detail}</p>
              </li>
            ))}
          </ul>
          <section className="faq__list" id="faq" aria-labelledby="faq-heading">
            <h2 id="faq-heading" className="eyebrow faq__heading">Frequently asked questions</h2>
            {faqs.map((item) => (
              <details className="faq__item" key={item.q} name="home-faq">
                <summary>
                  {item.q}
                  <Chevron />
                </summary>
                <p>{item.a}</p>
              </details>
            ))}
          </section>
        </div>
      </section>

      <section className="band">
        <div className="shell promos">
          <article className="promo">
            <img className="promo__image" src="/images/about-office.jpg" alt="" loading="lazy" />
            <span className="promo__label">Group bookings</span>
            <h2>Planning an event or booking for your office?</h2>
            <p>Send the dates and headcount. A coordinator replies the same working day.</p>
            <Link to="/contact" className="btn btn--light btn--small">
              Send an enquiry <ArrowRight />
            </Link>
          </article>
          <article className="promo">
            <img className="promo__image" src="/images/hero-driver.jpg" alt="" loading="lazy" />
            <span className="promo__label">Employee portal</span>
            <h2>Already on our roster?</h2>
            <p>See the jobs the office assigns to you, accept them and mark them done.</p>
            <Link to="/login?role=employee" className="btn btn--light btn--small">
              Employee sign in <ArrowRight />
            </Link>
          </article>
        </div>
      </section>
    </>
  );
}
