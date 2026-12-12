import { useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowRight, Chevron } from '../components/Icons.jsx';
import { LOCALES, localeBcp47, setLocale, t, useLocale } from '../i18n.js';
import { OFFICE_PHONE_LABEL, OFFICE_PHONE_TEL, OFFICE_WHATSAPP_URL } from './employee/employeeUtils.js';
import './admin.css';

export function DashboardJump({ to, index, children }) {
  const { hash } = useLocation();
  return <Link to={to} aria-current={hash === to || (!hash && index) ? 'location' : undefined}>{children}</Link>;
}

function initialTheme() {
  try {
    const stored = localStorage.getItem('oma.theme');
    if (stored === 'dark' || stored === 'light') return stored;
  } catch { /* storage unavailable */ }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export default function DashboardLayout({
  user,
  workspace,
  roleLabel,
  title,
  intro,
  greeting,
  variant = 'default',
  action,
  navigation,
  onSignOut,
  children
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef(null);
  const { pathname, hash } = useLocation();
  const locale = useLocale();
  const [theme, setTheme] = useState(initialTheme);
  const initials = user.displayName.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join('');
  // AUD-060: one heading treatment and structure for every persona;
  // only the workspace wrapper class (accent) differs. AUD-061: the
  // workspace label follows the persona role, translated.
  const workspaceKey = user.role === 'customer'
    ? 'workspace.bookings'
    : user.role === 'employee'
      ? 'workspace.jobs'
      : 'workspace.operations';
  const workspaceLabel = t(workspaceKey);

  const today = useMemo(() => new Intl.DateTimeFormat(localeBcp47(), {
    weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata'
  }), [locale]);

  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem('oma.theme', next);
    } catch { /* storage unavailable */ }
  }

  return (
    <div className={`admin-workspace workspace--${user.role}${variant === 'customer' ? ' customer-workspace' : ''}`}>
      <div className="admin-layout">
        <aside className="admin-sidebar" onKeyDown={(event) => {
          if (event.key !== 'Escape' || !menuOpen) return;
          setMenuOpen(false);
          menuButton.current?.focus();
        }}>
          <Link to={`/dashboard/${user.role}`} className="admin-brand">
            <img src="/brand-icon.png" width="40" height="40" alt="" />
            <span><strong>{t('title.brand')}</strong><small>{workspaceLabel}</small></span>
          </Link>

          <button ref={menuButton} type="button" className="dashboard-menu" aria-expanded={menuOpen} aria-controls="dashboard-menu"
            onClick={() => setMenuOpen((open) => !open)}>
            {t('common.menu')} <Chevron size={16} />
          </button>

          <div id="dashboard-menu" className="dashboard-menu-content" data-open={menuOpen}>
            <nav className="admin-nav" aria-label={`${workspaceLabel} ${t('layout.navigationWord')}`} onClick={(event) => {
              const link = event.target.closest('a');
              if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              setMenuOpen(false);
              if (link.pathname === pathname && link.hash === hash) {
                document.getElementById(hash.slice(1) || 'dashboard-heading')?.focus();
              }
            }}>
              {navigation}
            </nav>
            <div className="admin-sidebar__footer">
              <div className="admin-account">
                <span aria-hidden="true">{initials}</span>
                <div><strong>{user.displayName}</strong><small>{roleLabel}</small></div>
              </div>
              <a href={OFFICE_PHONE_TEL}>{t('common.callOffice')} · {OFFICE_PHONE_LABEL}</a>
              <a href={OFFICE_WHATSAPP_URL} target="_blank" rel="noreferrer">{t('common.whatsappOffice')}</a>
              <Link to="/">{t('common.viewWebsite')} <ArrowRight size={14} /></Link>
              <button type="button" onClick={toggleTheme} aria-pressed={theme === 'dark'}>
                {theme === 'dark' ? t('common.themeLight') : t('common.themeDark')}
              </button>
              <label className="admin-sidebar__pref">
                {t('common.language')}
                <select
                  value={locale}
                  aria-label={t('common.language')}
                  onChange={(event) => setLocale(event.target.value)}
                >
                  {LOCALES.map((entry) => (
                    <option key={entry.id} value={entry.id}>{entry.label}</option>
                  ))}
                </select>
              </label>
              <button type="button" onClick={onSignOut}>{t('common.signOut')}</button>
            </div>
          </div>
        </aside>

        <div className="admin-main">
          <header className="admin-heading">
            <div className="admin-heading__copy">
              <p className="admin-heading__date">
                {greeting && <span className="admin-heading__greeting">{greeting}</span>}
                {greeting && <span className="admin-heading__sep" aria-hidden="true">·</span>}
                <span>{today.format(new Date())}</span>
              </p>
              <h1 id="dashboard-heading" tabIndex={-1}>{title}</h1>
              {intro && <p className="admin-heading__intro">{intro}</p>}
            </div>
            {action && <div className="admin-heading__actions">{action}</div>}
          </header>

          {children}
        </div>
      </div>
    </div>
  );
}
