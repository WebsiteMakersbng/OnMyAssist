import { Link } from 'react-router-dom';
import Wordmark from './Wordmark.jsx';
import { useServices } from '../useServices.js';

export default function Footer() {
  const { services } = useServices();

  return (
    <footer className="footer">
      <div className="shell">
        <div className="footer__top">
          <div>
            <Wordmark />
            <p className="footer__blurb">
              Drivers, protection officers, home help, car and bike rental and car wash in
              Hyderabad, with a coordinator behind every booking.
            </p>
          </div>

          <div className="footer__col">
            <h3>Services</h3>
            <ul>
              {services.map((service) => (
                <li key={service.slug}>
                  <Link to={`/services#${service.slug}`}>{service.name}</Link>
                </li>
              ))}
              {services.length === 0 && (
                <li><Link to="/services">All services</Link></li>
              )}
            </ul>
          </div>

          <div className="footer__col">
            <h3>Company</h3>
            <ul>
              <li><Link to="/about">About us</Link></li>
              <li><Link to="/about#vetting">How vetting works</Link></li>
              <li><Link to="/contact">Contact</Link></li>
            </ul>
          </div>

          <div className="footer__col">
            <h3>Sign in</h3>
            <ul>
              <li><Link to="/login?role=customer">Customers</Link></li>
              <li><Link to="/login?role=employee">Employees</Link></li>
              <li><Link to="/login?role=admin">Admin</Link></li>
            </ul>
          </div>

          <div className="footer__col">
            <h3>Office</h3>
            <ul>
              <li><a href="tel:+914012345678">+91 40 1234 5678</a></li>
              <li><a href="mailto:hello@onmyassist.in">hello@onmyassist.in</a></li>
              <li>Banjara Hills, Hyderabad</li>
            </ul>
          </div>
        </div>

        <div className="footer__bottom">
          <span>© {new Date().getFullYear()} OnMyAssist. Serving Hyderabad.</span>
          <span className="footer__credit">Photography from Unsplash, and public-domain images from rawpixel.</span>
        </div>
      </div>
    </footer>
  );
}
