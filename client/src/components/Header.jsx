import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import Wordmark from './Wordmark.jsx';
import GalaxyButton from './GalaxyButton.jsx';
import { Chevron } from './Icons.jsx';
import { useAuth } from '../auth/AuthContext.jsx';
import { t, useLocale } from '../i18n.js';

const links = [
  { to: '/', get label() { return t('mkt.home'); }, end: true },
  { to: '/services', get label() { return t('common.services'); } },
  { to: '/about', get label() { return t('mkt.about'); } },
  { to: '/contact', get label() { return t('common.contact'); } }
];

export default function Header() {
  useLocale();
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const overlayHero = location.pathname === '/' || location.pathname === '/contact';
  const { user } = useAuth();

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
      data-overlay-hero={overlayHero}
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
          {open ? t('common.close') : t('common.menu')}
        </button>

        <nav className="nav" data-open={open} id="primary-nav" aria-label={t('mkt.mainNav')}>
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
                  {link.to === '/services' && <Chevron size={12} />}
                </NavLink>
              </li>
            ))}
          </ul>
          {user ? (
            <Link
              to={`/dashboard/${user.role}`}
              className="btn btn--small btn--tint nav__cta"
              onClick={() => setOpen(false)}
            >
              {t('common.dashboard')}
            </Link>
          ) : (
            <Link
              to="/login"
              className="btn btn--small btn--tint nav__cta"
              onClick={() => setOpen(false)}
            >
              {t('common.signIn')}
            </Link>
          )}
          <GalaxyButton to="/book" className="btn--small nav__cta" onClick={() => setOpen(false)}>
            {t('common.bookNow')}
          </GalaxyButton>
        </nav>
      </div>
    </header>
  );
}
