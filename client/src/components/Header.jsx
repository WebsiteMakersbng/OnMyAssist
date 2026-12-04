import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import Wordmark from './Wordmark.jsx';
import { useAuth } from '../auth/AuthContext.jsx';

const links = [
  { to: '/', label: 'Home', end: true },
  { to: '/services', label: 'Services' },
  { to: '/about', label: 'About' },
  { to: '/contact', label: 'Contact' }
];

export default function Header() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const { token, user } = useAuth();

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <header
      className="header"
      data-home={location.pathname === '/'}
      data-scrolled={scrolled}
      data-menu-open={open}
    >
      <div className="shell header__inner">
        <Wordmark />

        <button
          type="button"
          className="nav-toggle"
          aria-expanded={open}
          aria-controls="primary-nav"
          onClick={() => setOpen((value) => !value)}
        >
          {open ? 'Close' : 'Menu'}
        </button>

        <nav className="nav" data-open={open} id="primary-nav" aria-label="Main">
          <ul className="nav__links">
            {links.map((link) => (
              <li key={link.to}>
                <NavLink
                  to={link.to}
                  end={link.end}
                  className="nav__link"
                  onClick={() => setOpen(false)}
                >
                  {link.label}
                </NavLink>
              </li>
            ))}
          </ul>
          {token && user ? (
            <Link
              to={`/dashboard/${user.role}`}
              className="btn btn--small btn--tint nav__cta"
              onClick={() => setOpen(false)}
            >
              Dashboard
            </Link>
          ) : (
            <Link
              to="/login"
              className="btn btn--small btn--tint nav__cta"
              onClick={() => setOpen(false)}
            >
              Sign in
            </Link>
          )}
          <Link to="/book" className="btn btn--small nav__cta" onClick={() => setOpen(false)}>
            Book now
          </Link>
        </nav>
      </div>
    </header>
  );
}
