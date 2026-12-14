import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Bell, Chevron, Search } from '../components/Icons.jsx';
import { localeBcp47, t, useLocale } from '../i18n.js';
import './admin.css';

export function DashboardJump({ to, index, children }) {
  const { hash } = useLocation();
  return <Link to={to} aria-current={hash === to || (!hash && index) ? 'location' : undefined}>{children}</Link>;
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
  alertCount = 0,
  navigation,
  onSignOut,
  children
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const menuButton = useRef(null);
  const { pathname, hash } = useLocation();
  const locale = useLocale();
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

  const isAdmin = user.role === 'admin';
  useEffect(() => { setAccountOpen(false); }, [pathname]);

  function focusPageSearch() {
    const input = document.querySelector('.admin-main input[type="search"]');
    if (input) {
      input.focus();
      input.scrollIntoView({ block: 'center' });
    }
  }

  return (
    <div className={`admin-workspace workspace--${user.role}${variant === 'customer' ? ' customer-workspace' : ''}`}>
      <div className="admin-layout">
        <aside className="admin-sidebar" onKeyDown={(event) => {
          if (event.key !== 'Escape' || !menuOpen) return;
          setMenuOpen(false);
          menuButton.current?.focus();
        }}>
          <Link to="/" className="admin-brand">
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
            {isAdmin && (
              <svg className="admin-heading__scene" viewBox="0 0 640 240" preserveAspectRatio="xMaxYMid slice" aria-hidden="true" focusable="false">
                <g fill="#0a1e38" opacity="0.85">
                  <rect x="322" y="152" width="26" height="88" />
                  <rect x="354" y="126" width="32" height="114" />
                  <rect x="392" y="164" width="22" height="76" />
                  <rect x="420" y="140" width="28" height="100" />
                  <rect x="606" y="150" width="24" height="90" />
                </g>
                <g fill="#ffd97a" opacity="0.75">
                  <rect x="361" y="136" width="5" height="7" /><rect x="372" y="150" width="5" height="7" />
                  <rect x="361" y="168" width="5" height="7" /><rect x="428" y="152" width="5" height="7" />
                  <rect x="438" y="170" width="5" height="7" /><rect x="612" y="162" width="5" height="7" />
                </g>
                <path d="M296 240C380 196 520 180 640 174v66Z" fill="#081830" />
                <path d="M252 238C342 200 432 196 500 150c48-31 78-66 96-98" fill="none" stroke="#67d7ff" strokeWidth="9" strokeLinecap="round" opacity="0.2" />
                <path d="M252 238C342 200 432 196 500 150c48-31 78-66 96-98" fill="none" stroke="#67d7ff" strokeWidth="3" strokeLinecap="round" opacity="0.95" />
                <path d="M596 20c-11 0-18 7.5-18 16.5 0 11 18 27 18 27s18-16 18-27C614 27.5 607 20 596 20Z" fill="#ff6a5e" />
                <circle cx="596" cy="36" r="6.5" fill="#ffffff" />
                <g transform="translate(436 146)">
                  <path d="M6 30 12 16q3-7 11-8h44q8 1 12 8l6 12q7 2 7 9v7H78a10 10 0 0 0-20 0H34a10 10 0 0 0-20 0H0v-7q0-7 6-7Z" fill="#d7e4f2" />
                  <path d="M21 17l5-6h40l6 6Z" fill="#33506f" />
                  <rect x="45" y="11" width="3" height="6" fill="#d7e4f2" />
                  <rect x="84" y="30" width="7" height="4" rx="2" fill="#ffe9a8" />
                  <circle cx="24" cy="44" r="7" fill="#0a1e38" /><circle cx="24" cy="44" r="3" fill="#9db4cc" />
                  <circle cx="68" cy="44" r="7" fill="#0a1e38" /><circle cx="68" cy="44" r="3" fill="#9db4cc" />
                </g>
                <g fill="#ffffff" opacity="0.55">
                  <circle cx="410" cy="34" r="1.6" /><circle cx="470" cy="22" r="1.3" /><circle cx="540" cy="40" r="1.5" />
                </g>
              </svg>
            )}
            <div className="admin-heading__side">
              {isAdmin && (
                <div className="admin-heading__tools">
                  <button type="button" className="admin-heading__tool" onClick={focusPageSearch} aria-label={t('adminShell.searchPage')}>
                    <Search size={18} />
                  </button>
                  <Link className="admin-heading__tool" to="/dashboard/admin/issues"
                    aria-label={alertCount > 0 ? `${t('adminShell.notifications')} · ${alertCount} ${t('adminShell.openIssues')}` : t('adminShell.notifications')}>
                    <Bell size={18} />
                    {alertCount > 0 && <span className="admin-heading__tool-dot" aria-hidden="true" />}
                  </Link>
                  <div className="admin-heading__account" onKeyDown={(event) => { if (event.key === 'Escape') setAccountOpen(false); }}>
                    <button type="button" className="admin-heading__avatar" aria-haspopup="menu" aria-expanded={accountOpen}
                      aria-label={t('adminShell.accountMenu')} onClick={() => setAccountOpen((open) => !open)}>
                      {initials}
                    </button>
                    {accountOpen && (
                      <div className="admin-heading__menu" role="menu">
                        <Link to="/dashboard/admin/profile" role="menuitem" onClick={() => setAccountOpen(false)}>{t('nav.profile')}</Link>
                        <button type="button" role="menuitem" onClick={() => { setAccountOpen(false); onSignOut(); }}>{t('common.signOut')}</button>
                      </div>
                    )}
                  </div>
                </div>
              )}
              {action && <div className="admin-heading__actions">{action}</div>}
            </div>
          </header>

          {children}
        </div>
      </div>
    </div>
  );
}
