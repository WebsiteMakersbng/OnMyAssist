import { Link } from 'react-router-dom';
import { ArrowRight, Briefcase, Calendar, Check, IdCard, Phone, Pin, Shield } from '../components/Icons.jsx';
import { useServices } from '../useServices.js';
import './about.css';

const practices = [
  [IdCard, 'In-person interviews', 'A coordinator meets applicants in Hyderabad and checks that their documents match.'],
  [Shield, 'Supervised trial jobs', 'We observe a paid trial before a professional works with a customer on their own.'],
  [Phone, 'One coordinator per booking', 'You have someone to call from your first enquiry through to completion.'],
  [Calendar, 'Clear before you confirm', 'Your coordinator can explain who covers your area, when they’re available, and what the job will cost.'],
  [Check, 'Follow-up after the job', 'Coordinators review feedback and complaints. Repeat problems take a professional off the roster.'],
  [Pin, 'Local to Hyderabad', 'Ask your coordinator about coverage in your area and availability for same-day bookings.']
];

export default function AboutPage() {
  const { services } = useServices();

  return (
    <div className="about-page">
      <div className="shell">
        <header className="about-section" id="our-story" aria-labelledby="about-story-title">
          <div className="about-story">
            <img src="/images/about-office.jpg" alt="Office corridor with glass partitions" width="1400" height="935" fetchPriority="high" />
            <div>
              <p className="about-kicker">Our story</p>
              <h1 id="about-story-title">It started with a 2am airport run.</h1>
              <p>A friend needed a driver and spent an hour deciding whether to call a number from a group chat. We started OnMyAssist to make that decision easier.</p>
              <p>Today, a local coordinator checks who’s coming and stays available if your plans change. That’s what we wanted for that airport run, and it’s how we handle bookings today.</p>
            </div>
          </div>
          <dl className="about-facts">
            <div><dt>Where we work</dt><dd>Hyderabad</dd></div>
            <div><dt>Point of contact</dt><dd>One coordinator</dd></div>
            <div><dt>Office availability</dt><dd>7 days a week</dd></div>
          </dl>
        </header>

        <section className="about-section about-vetting" id="vetting" aria-labelledby="about-vetting-title">
          <div className="about-heading">
            <p className="about-kicker">How we work</p>
            <h2 id="about-vetting-title">What you can expect from us</h2>
          </div>
          <ul className="about-practices">
            {practices.map(([Icon, title, body]) => (
              <li key={title}>
                <span><Icon size={21} /></span>
                <h3>{title}</h3>
                <p>{body}</p>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="about-professionals about-section" aria-labelledby="about-professionals-title">
        <div className="shell">
          <div className="about-heading">
            <p className="about-kicker">Who we work with</p>
            <h2 id="about-professionals-title">Help for work, home, and the road</h2>
          </div>
          {services.length ? (
            <ul className="about-service-grid">
              {services.map((service) => (
                <li key={service.slug}>
                  <Link to={`/services#${encodeURIComponent(service.slug)}`}>
                    <img src={service.imageUrl} alt="" width="1200" height="800" loading="lazy" />
                    <span>{service.name}<ArrowRight size={16} /></span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : <Link className="text-link" to="/services">Browse services <ArrowRight size={16} /></Link>}
        </div>
      </section>

      <section className="shell about-section" aria-labelledby="about-close-title">
        <div className="about-close">
          <span className="about-close__icon"><Briefcase size={26} /></span>
          <div>
            <h2 id="about-close-title">Have a particular job in mind?</h2>
            <p>Ask about coverage, availability, and the rate. Personal protection is unarmed, and we decline debt collection and recovery work. We only ask for access to a home or vehicle when someone is present.</p>
            <Link className="btn" to="/contact">Talk to a coordinator <ArrowRight /></Link>
          </div>
        </div>
      </section>
    </div>
  );
}
