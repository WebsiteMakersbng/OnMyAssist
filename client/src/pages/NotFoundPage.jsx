import { Link } from 'react-router-dom';
import { ArrowRight } from '../components/Icons.jsx';

export default function NotFoundPage() {
  return (
    <div className="page">
      <div className="shell">
        <header className="page-head">
          <h1>This page does not exist.</h1>
          <p>
            The link is old, or the address has a typo. The site has four pages, so the one
            you want is one click away.
          </p>
        </header>
        <div className="band" style={{ borderTop: 'none' }}>
          <div className="hero__actions">
            <Link to="/" className="btn">
              Back to home
              <ArrowRight />
            </Link>
            <Link to="/services" className="text-link">
              See services
              <ArrowRight size={14} />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
