import { Link } from 'react-router-dom';
import { ArrowRight } from '../components/Icons.jsx';
import { useServices } from '../useServices.js';

const principles = [
  {
    title: 'A coordinator meets the applicant',
    body: 'Interviews happen in Hyderabad, in person. If the documents do not match the person in front of the coordinator, the application ends there.'
  },
  {
    title: 'The first job is supervised',
    body: 'A coordinator watches one paid trial job before the professional works alone with a customer.'
  },
  {
    title: 'One coordinator owns the booking',
    body: 'You get a name and a phone number. The same person handles the booking from the enquiry to the close.'
  },
  {
    title: 'Complaints end placements',
    body: 'A coordinator reviews ratings, incident notes, and complaints after every assignment. Repeat problems take the professional off the roster.'
  }
];

export default function AboutPage() {
  const { services } = useServices();

  return (
    <div className="page">
      <div className="shell">
        <header className="page-head">
          <h1>We place people we have met ourselves.</h1>
          <p>
            OnMyAssist is a Hyderabad company that supplies drivers, protection officers,
            household help, vehicle rental and car wash to families and businesses. A coordinator interviews each applicant
            before we offer them a booking.
          </p>
        </header>

        <section className="band" style={{ borderTop: 'none', paddingInline: 0 }}>
          <div className="prose prose--lead">
            <p>
              A friend needed a driver for a 2am airport run and spent an hour deciding whether
              the number in a chat group was reliable. That hour is a bad way to choose who
              drives your car.
            </p>
            <p>
              The fix is not an app. It is an office where someone has met the driver, read the
              paperwork, and answers the phone when the plan changes. That is the whole
              business, and it does not scale by adding features.
            </p>
            <p>
              We serve Hyderabad, and a coordinator stays with every booking from the first
              request to the close.
            </p>
          </div>

          <div className="stats">
            <div className="stat">
              <div className="stat__value">180+</div>
              <div className="stat__label">Professionals on the roster</div>
            </div>
            <div className="stat">
              <div className="stat__value">{services.length || '–'}</div>
              <div className="stat__label">Services offered</div>
            </div>
            <div className="stat">
              <div className="stat__value">1</div>
              <div className="stat__label">City served</div>
            </div>
          </div>

          <figure style={{ margin: 0 }}>
            <img
              src="/images/about-office.jpg"
              alt="A quiet office corridor with glass partitions and warm lighting"
              width="1400"
              height="935"
              loading="lazy"
              style={{ width: '100%', borderRadius: 'var(--radius-img)', aspectRatio: '16/9', objectFit: 'cover' }}
            />
          </figure>
        </section>

        <section className="band" id="vetting">
          <h2 style={{ fontSize: 'var(--step-3)', letterSpacing: '-0.025em', marginBottom: 'var(--s-6)' }}>
            How vetting works
          </h2>
          <p className="muted" style={{ maxWidth: '52ch', marginBottom: 'var(--s-8)' }}>
            Four checks in a set order. Failing one ends the application, and the coordinator
            tells the applicant which check failed.
          </p>
          <div className="principles">
            {principles.map((item, index) => (
              <div className="principle" key={item.title}>
                <span className="principle__num">{String(index + 1).padStart(2, '0')}</span>
                <div>
                  <h3>{item.title}</h3>
                  <p>{item.body}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="band">
          <div className="vet">
            <div>
              <h2 className="vet__title">What we do not do.</h2>
              <p className="vet__body">
                We turn down work that falls outside these limits, and we say so before taking
                a booking rather than after.
              </p>
            </div>
            <div className="prose">
              <p>
                We do not supply armed guards. We do not take debt collection or recovery work.
                Our officers keep a family or a venue calm, and they do not apply pressure.
              </p>
              <p>
                We do not check your background. We do not ask for access to your home or
                vehicle when nobody is present. Drivers work alongside you in the car, and a
                supervisor checks in after the first home help visit.
              </p>
              <p>
                We serve Hyderabad and do not dispatch outside it. Same-day bookings work.
                Same-minute dispatch does not.
              </p>
            </div>
          </div>
        </section>
      </div>

      <div className="shell">
        <section className="close">
          <div>
            <h2>Ask which professional covers your area.</h2>
            <p>
              We will name the professional, describe their experience, and quote the rate
              before you commit.
            </p>
          </div>
          <div>
            <Link to="/contact" className="btn">
              Talk to a coordinator
              <ArrowRight />
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
