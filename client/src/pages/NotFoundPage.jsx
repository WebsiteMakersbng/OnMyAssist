import { Link } from 'react-router-dom';
import { ArrowRight } from '../components/Icons.jsx';
import { t, useLocale } from '../i18n.js';

export default function NotFoundPage() {
  useLocale();
  return (
    <div className="page">
      <div className="shell">
        <header className="page-head">
          <h1>{t('notfound.title')}</h1>
          <p>
            {t('notfound.text')}
          </p>
        </header>
        <div className="band" style={{ borderTop: 'none' }}>
          <div className="hero__actions">
            <Link to="/" className="btn">
              {t('notfound.backHome')}
              <ArrowRight />
            </Link>
            <Link to="/services" className="text-link">
              {t('notfound.seeServices')}
              <ArrowRight size={14} />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
