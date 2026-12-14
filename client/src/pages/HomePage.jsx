import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatRate } from '../api.js';
import { useServices } from '../useServices.js';
import HeroBookingBar from '../components/HeroBookingBar.jsx';
import GalaxyButton from '../components/GalaxyButton.jsx';
import { t, useLocale } from '../i18n.js';
import {
  ArrowRight,
  Briefcase,
  Car,
  Check,
  Chevron,
  Clock,
  IdCard,
  Phone,
  Refresh,
  Search,
  Shield,
  Star,
  Users
} from '../components/Icons.jsx';

const checks = [
  {
    icon: IdCard,
    tone: 'indigo',
    get term() { return t('home.checkIdentity'); },
    get detail() { return t('home.checkIdentityText'); }
  },
  {
    icon: Search,
    tone: 'amber',
    get term() { return t('home.checkBackground'); },
    get detail() { return t('home.checkBackgroundText'); }
  },
  {
    icon: Star,
    tone: 'amber',
    get term() { return t('home.checkSkill'); },
    get detail() { return t('home.checkSkillText'); }
  },
  {
    icon: Refresh,
    tone: 'indigo',
    get term() { return t('home.checkOngoing'); },
    get detail() { return t('home.checkOngoingText'); }
  }
];

const faqs = [
  {
    get q() { return t('home.faq1Q'); },
    get a() { return t('home.faq1A'); }
  },
  {
    get q() { return t('home.faq2Q'); },
    get a() { return t('home.faq2A'); }
  },
  {
    get q() { return t('home.faq3Q'); },
    get a() { return t('home.faq3A'); }
  },
  {
    get q() { return t('home.faq4Q'); },
    get a() { return t('home.faq4A'); }
  },
  {
    get q() { return t('home.faq5Q'); },
    get a() { return t('home.faq5A'); }
  }
];

const testimonials = [
  {
    name: 'Priya Sharma',
    get text() { return t('home.testimonial1Text'); }
  },
  {
    name: 'Rohan Mehta',
    get text() { return t('home.testimonial2Text'); }
  },
  {
    name: 'Ananya Reddy',
    get text() { return t('home.testimonial3Text'); }
  },
  {
    name: 'Vikram Singh',
    get text() { return t('home.testimonial4Text'); }
  },
  {
    name: 'Kavitha Nair',
    get text() { return t('home.testimonial5Text'); }
  },
  {
    name: 'Arjun Patel',
    get text() { return t('home.testimonial6Text'); }
  }
];

function TestimonialCard({ name, text, index }) {
  const initials = name.split(' ').map((part) => part[0]).join('');
  return (
    <li className={`tst-card tst-card--${index % 2 === 0 ? 'mint' : 'white'}`}>
      <span className="tst-card__stars" aria-hidden="true">
        <Star size={14} /><Star size={14} /><Star size={14} /><Star size={14} /><Star size={14} />
      </span>
      <span className="visually-hidden">{t('home.fiveStars')}</span>
      <p>{text}</p>
      <div className="tst-card__head">
        <span className="tst-card__avatar" aria-hidden="true">{initials}</span>
        <div>
          <strong>{name}</strong>
          <span>{t('home.customer')}</span>
        </div>
      </div>
    </li>
  );
}

// One endless row of testimonial cards drifting right to left, in its own
// white section right below "Why choose us". The list is rendered twice so
// the loop wraps without a seam; hovering pauses it, and the arrows beside
// the heading step one card at a time.
function TestimonialMarquee() {
  useLocale();
  const viewportRef = useRef(null);
  const trackRef = useRef(null);
  const motion = useRef({ hover: false, step: null });

  useEffect(() => {
    const viewport = viewportRef.current;
    const track = trackRef.current;
    if (!viewport || !track) return undefined;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const BASE_SPEED = 30; // px per second, content moves right to left
    const STEP_SPEED = 260; // px per second while an arrow step runs
    let raf = 0;
    let last = performance.now();

    const tick = (now) => {
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      const sets = track.children;
      const setWidth = sets.length === 2 ? sets[1].offsetLeft - sets[0].offsetLeft : 0;
      if (setWidth > 0) {
        const state = motion.current;
        let move = 0;
        if (state.step) {
          const amount = Math.min(state.step.remaining, STEP_SPEED * dt);
          move = state.step.dir * amount;
          state.step.remaining -= amount;
          if (state.step.remaining <= 0.5) state.step = null;
        } else if (!reduced.matches && !state.hover && !document.hidden) {
          move = BASE_SPEED * dt;
        }
        viewport.scrollLeft += move;
        if (viewport.scrollLeft >= setWidth) viewport.scrollLeft -= setWidth;
        if (viewport.scrollLeft < 0) viewport.scrollLeft += setWidth;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    const pause = () => { motion.current.hover = true; };
    const resume = () => { motion.current.hover = false; };
    viewport.addEventListener('pointerenter', pause);
    viewport.addEventListener('pointerleave', resume);

    return () => {
      cancelAnimationFrame(raf);
      viewport.removeEventListener('pointerenter', pause);
      viewport.removeEventListener('pointerleave', resume);
    };
  }, []);

  const stepBy = (dir) => {
    const track = trackRef.current;
    if (!track || track.children.length !== 2) return;
    const set = track.children[0];
    if (set.children.length < 2) return;
    motion.current.step = {
      dir,
      remaining: set.children[1].offsetLeft - set.children[0].offsetLeft
    };
  };

  return (
    <section className="band" id="testimonials" aria-labelledby="testimonials-heading">
      <div className="shell">
        <header className="section-head section-head--split tst-head">
          <div>
            <p className="eyebrow">{t('home.testimonialsEyebrow')}</p>
            <h2 id="testimonials-heading">{t('home.whatTheySay')}</h2>
          </div>
          <div className="tst-controls">
            <button type="button" className="tst-arrow tst-arrow--prev" onClick={() => stepBy(-1)} aria-label={t('home.testimonialsPrev')}>
              <Chevron size={15} />
            </button>
            <button type="button" className="tst-arrow tst-arrow--next" onClick={() => stepBy(1)} aria-label={t('home.testimonialsNext')}>
              <Chevron size={15} />
            </button>
          </div>
        </header>
        <div className="tst-viewport" ref={viewportRef}>
          <div className="tst-track" ref={trackRef}>
            <ul className="tst-set">
              {testimonials.map((item, index) => (
                <TestimonialCard key={item.name} name={item.name} text={item.text} index={index} />
              ))}
            </ul>
            <ul className="tst-set" aria-hidden="true">
              {testimonials.map((item, index) => (
                <TestimonialCard key={`echo-${item.name}`} name={item.name} text={item.text} index={index} />
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}

function VisitChecklist({ className = '', decorative = false }) {
  useLocale();
  return (
    <div className={`mock ${className}`} aria-hidden={decorative || undefined}>
      <p className="mock__title">{t('home.beforeVisit')}</p>
      <ul>
        <li className="mock__row"><Check /> {t('home.professionalNamed')}</li>
        <li className="mock__row"><Check /> {t('home.rateConfirmed')}</li>
        <li className="mock__row"><Check /> {t('home.arrivalAgreed')}</li>
      </ul>
    </div>
  );
}

export default function HomePage() {
  useLocale();
  const { services, state } = useServices();
  const bookableServices = services.filter((service) => service.bookable !== false);
  // The hero video autoplays everywhere; the poster image behind it
  // shows until the first frame loads or if the video fails to load.
  const [videoFailed, setVideoFailed] = useState(false);
  const hourly = bookableServices.filter((service) => service.rateUnit === 'hour');
  const lowest = hourly.length ? Math.min(...hourly.map((service) => service.rateAmount)) : null;

  return (
    <>
      <section className="hero">
        <img
          className="hero__video"
          src="/images/home-driver-hero.webp"
          alt=""
          width="1280"
          height="720"
          fetchPriority="high"
          aria-hidden="true"
        />
        {!videoFailed && (
          <video
            className="hero__video"
            src="/images/home-driver-hero.mp4"
            autoPlay
            muted
            loop
            playsInline
            preload="auto"
            aria-hidden="true"
            onError={() => setVideoFailed(true)}
          />
        )}
        <div className="shell">
          <div className="hero__copy">
            <h1 className="visually-hidden">
              {t('home.heroTitle')}{' '}
              <span>{t('home.heroTitleAccent')}</span>
            </h1>
            <HeroBookingBar services={services} state={state} />
            <ul className="hero__checks">
              <li><span className="hero__check-icon"><Check size={12} /></span>{t('home.beforeVisit')}</li>
              <li><span className="hero__check-icon"><Check size={12} /></span>{t('home.heroVerified')}</li>
              <li><span className="hero__check-icon"><Check size={12} /></span>{t('home.rateConfirmed')}</li>
              <li><span className="hero__check-icon"><Check size={12} /></span>{t('home.arrivalAgreed')}</li>
            </ul>
          </div>
        </div>
        <svg className="hero__wave" viewBox="0 0 1440 90" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 52 C240 84 520 96 760 78 C1000 60 1240 28 1440 44 L1440 90 L0 90 Z" fill="#ffffff" />
          <path d="M0 52 C240 84 520 96 760 78 C1000 60 1240 28 1440 44" fill="none" stroke="#d9a441" strokeWidth="2.5" />
          <path d="M0 64 C260 96 540 106 780 88 C1020 70 1260 42 1440 56" fill="none" stroke="rgb(217 164 65 / 45%)" strokeWidth="1.5" />
        </svg>
      </section>

      <section className="band" id="why">
        <div className="shell">
          <div className="bento">
            <article className="feature feature--wide feature--heading">
              <div className="section-head">
                <p className="eyebrow">{t('home.whyOnMyAssist')}</p>
                <h2>{t('home.accountable')}</h2>
              </div>
            </article>

            {bookableServices[0] && (
              <article className="feature feature--photo service-tile">
                <img src={bookableServices[0].imageUrl} alt="" loading="lazy" />
                <div>
                  <h3>{bookableServices[0].name}</h3>
                  <p>{bookableServices[0].tagline}</p>
                  <div className="service-tile__foot">
                    <span className="service-tile__rate">
                      <strong>{formatRate(bookableServices[0].rateAmount)}</strong> / {bookableServices[0].rateUnit}
                    </span>
                    <Link
                      to={`/book?service=${bookableServices[0].slug}`}
                      className="btn btn--small btn--press"
                      aria-label={`${t('common.book')} ${bookableServices[0].name}`}
                    >
                      {t('common.book')} <ArrowRight size={15} />
                    </Link>
                  </div>
                </div>
              </article>
            )}

            <article className="feature feature--soft">
              <span className="feature__icon"><Car size={28} /></span>
              <h3>{t('home.yourCarOurDriver')}</h3>
              <p>{t('home.yourCarOurDriverText')}</p>
              <Link to="/services#driver-assist" className="arrow-link">
                {t('home.seeDriverService')} <ArrowRight size={14} />
              </Link>
            </article>

            <article className="feature feature--wide feature--indigo">
              <div>
                <span className="feature__icon"><Users size={26} /></span>
                <h3>{t('home.knowWhoIsComing')}</h3>
                <p className="feature__visit-summary">
                  {t('home.knowWhoIsComingText')}
                </p>
                <Link to="/contact" className="arrow-link">
                  {t('home.talkToCoordinator')} <ArrowRight size={14} />
                </Link>
              </div>
              <VisitChecklist decorative />
            </article>
          </div>

        </div>
      </section>

      <section className="facts" id="highlights" aria-labelledby="highlights-heading">
        <div className="shell facts__layout">
          <header className="section-head section-head--split facts__head">
            <div>
              <p className="eyebrow">{t('home.atAGlance')}</p>
              <h2 id="highlights-heading">{t('home.bookWithConfidence')}</h2>
            </div>
            <GalaxyButton to="/about" className="btn--small">
              {t('home.aboutCta')}
            </GalaxyButton>
          </header>
          <div className="facts__left">
          <ul className="facts__grid">
            <li>
              <span className="facts__art" aria-hidden="true"><Shield size={56} /></span>
              <strong>{t('home.fourChecks')}</strong>
              <span>{t('home.beforeAfterBooking')}</span>
            </li>
            <li>
              <span className="facts__art" aria-hidden="true"><Clock size={56} /></span>
              <strong>{t('home.sameDay')}</strong>
              <span>{t('home.sameDayText')}</span>
            </li>
            <li>
              <span className="facts__art" aria-hidden="true"><Briefcase size={56} /></span>
              <strong>{lowest === null ? t('home.clearRates') : `${t('home.from')} ${formatRate(lowest)}`}</strong>
              <span>{lowest === null ? t('home.confirmedBeforeYouBook') : t('home.perHourConfirmed')}</span>
            </li>
            <li>
              <span className="facts__art" aria-hidden="true"><Phone size={56} /></span>
              <strong>{t('home.sevenDays')}</strong>
              <span>{t('home.coordinatorYouCanCall')}</span>
            </li>
          </ul>
          </div>
        </div>
      </section>

      <TestimonialMarquee />

      <section className="band band--sky" id="vetting" aria-labelledby="vetting-heading">
        <div className="shell home-vetting">
          <h2 id="vetting-heading" className="visually-hidden">{t('home.safetyChecks')}</h2>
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
            <h2 id="faq-heading" className="faq__heading">{t('home.faq')}</h2>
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
            <div className="promo__body">
              <span className="promo__label"><Briefcase size={13} />{t('home.groupBookings')}</span>
              <h2>{t('home.groupHeading')}</h2>
              <p>{t('home.groupText')}</p>
              <Link to="/contact" className="btn btn--small">
                {t('common.sendEnquiry')} <ArrowRight />
              </Link>
            </div>
          </article>
          <article className="promo">
            <img className="promo__image" src="/images/hero-driver.jpg" alt="" loading="lazy" />
            <div className="promo__body">
              <span className="promo__label"><Users size={13} />{t('home.employeePortal')}</span>
              <h2>{t('home.alreadyOnRoster')}</h2>
              <p>{t('home.employeePortalText')}</p>
              <Link to="/login?role=employee" className="btn btn--small">
                {t('home.employeeSignIn')} <ArrowRight />
              </Link>
            </div>
          </article>
        </div>
      </section>

    </>
  );
}
