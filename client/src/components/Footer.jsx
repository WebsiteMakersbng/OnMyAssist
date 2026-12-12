import { Link } from 'react-router-dom';
import Wordmark from './Wordmark.jsx';
import PolicyLinks from './PolicyLinks.jsx';
import { useServices } from '../useServices.js';
import { t, useLocale } from '../i18n.js';
import { Instagram, LinkedIn, Mail, Phone, Pin, XSocial, Youtube } from './Icons.jsx';

const socials = [
  { label: 'LinkedIn', slug: 'linkedin', Icon: LinkedIn },
  { label: 'Instagram', slug: 'instagram', Icon: Instagram },
  { label: 'YouTube', slug: 'youtube', Icon: Youtube },
  { label: 'X', slug: 'x', Icon: XSocial }
];

export default function Footer() {
  useLocale();
  const { services } = useServices();

  return (
    <footer className="footer">
      <div className="shell">
        <div className="footer__top">
          <div>
            <Wordmark />
            <p className="footer__blurb">
              {t('mkt.footerBlurb')}
            </p>
            <ul className="footer__social">
              {socials.map(({ label, slug, Icon }) => (
                <li key={label}>
                  <a href="#" className={`social-link social-link--${slug}`} aria-label={`OnMyAssist on ${label}`}>
                    <Icon size={16} />
                  </a>
                </li>
              ))}
            </ul>
          </div>

          <div className="footer__col">
            <h3>{t('common.services')}</h3>
            <ul>
              {services.map((service) => (
                <li key={service.slug}>
                  <Link to={`/services#${service.slug}`}>{service.name}</Link>
                </li>
              ))}
              {services.length === 0 && (
                <li><Link to="/services">{t('common.driverAssist')}</Link></li>
              )}
            </ul>
          </div>

          <div className="footer__col">
            <h3>{t('mkt.company')}</h3>
            <ul>
              <li><Link to="/about">{t('common.aboutUs')}</Link></li>
              <li><Link to="/about#vetting">{t('mkt.howVettingWorks')}</Link></li>
              <li><Link to="/contact">{t('common.contact')}</Link></li>
            </ul>
          </div>

          <div className="footer__col">
            <h3>{t('common.signIn')}</h3>
            <ul>
              <li><Link to="/login?role=customer">{t('mkt.customers')}</Link></li>
              <li><Link to="/login?role=employee">{t('nav.drivers')}</Link></li>
              <li><Link to="/login?role=admin">{t('role.admin')}</Link></li>
            </ul>
          </div>

          <div className="footer__col footer__office">
            <h3>{t('mkt.office')}</h3>
            <ul>
              <li><Phone size={14} /><a href="tel:+914012345678">+91 40 1234 5678</a></li>
              <li><Mail size={14} /><a href="mailto:hello@onmyassist.in">hello@onmyassist.in</a></li>
              <li><Pin size={14} />{t('mkt.banjaraHills')}</li>
            </ul>
          </div>
        </div>

        <div className="footer__bottom">
          <span>© {new Date().getFullYear()} OnMyAssist. {t('mkt.servingHyderabad')}</span>
          <PolicyLinks />
          <span className="footer__credit">{t('mkt.photoCredit')}</span>
        </div>
      </div>
    </footer>
  );
}
