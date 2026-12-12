import { t } from '../i18n.js';
import { Link } from 'react-router-dom';

export default function Wordmark() {
  return (
    <Link to="/" className="wordmark" aria-label={t('wordmark.homeLabel')}>
      <img className="wordmark__symbol" src="/brand-symbol.png" width="240" height="107" alt="" />
      <img className="wordmark__symbol wordmark__symbol--light" src="/brand-symbol-light.png" width="240" height="107" alt="" />
      <span aria-hidden="true">ONMY<span className="wordmark__accent">ASSIST</span></span>
    </Link>
  );
}
