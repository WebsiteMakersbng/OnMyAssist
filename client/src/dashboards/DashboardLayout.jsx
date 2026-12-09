import { useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowRight, Chevron } from '../components/Icons.jsx';
import './admin.css';

const TODAY = new Intl.DateTimeFormat('en-IN', {
  weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata'
});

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
  navigation,
  onSignOut,
  children
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef(null);
  const { pathname, hash } = useLocation();
  const initials = user.displayName.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join('');
  const isCustomer = variant === 'customer';

  return (
    <div className={isCustomer ? 'admin-workspace customer-workspace' : 'admin-workspace'}>
      <div className="admin-layout">
        <aside className="admin-sidebar" onKeyDown={(event) => {
          if (event.key !== 'Escape' || !menuOpen) return;
          setMenuOpen(false);
          menuButton.current?.focus();
        }}>
          <Link to={`/dashboard/${user.role}`} className="admin-brand">
            <img src="/brand-icon.png" width="40" height="40" alt="" />
            <span><strong>OnMyAssist</strong><small>{workspace}</small></span>
          </Link>

          <button ref={menuButton} type="button" className="dashboard-menu" aria-expanded={menuOpen} aria-controls="dashboard-menu"
            onClick={() => setMenuOpen((open) => !open)}>
            Menu <Chevron size={16} />
          </button>

          <div id="dashboard-menu" className="dashboard-menu-content" data-open={menuOpen}>
            <nav className="admin-nav" aria-label={`${workspace} navigation`} onClick={(event) => {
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
              <Link to="/">View website <ArrowRight size={14} /></Link>
              <button type="button" onClick={onSignOut}>Sign out</button>
            </div>
          </div>
        </aside>

        <div className="admin-main">
          <header className={isCustomer ? 'admin-heading customer-heading' : 'admin-heading'}>
            <div className="customer-heading__copy">
              <p className="admin-heading__date">
                {greeting && <span className="customer-heading__greeting">{greeting}</span>}
                {greeting && <span className="customer-heading__sep" aria-hidden="true">·</span>}
                <span>{TODAY.format(new Date())}</span>
              </p>
              <h1 id="dashboard-heading" tabIndex={-1}>{title}</h1>
              {intro && <p className="admin-heading__intro">{intro}</p>}
            </div>
            {action && <div className="customer-heading__actions">{action}</div>}
          </header>

          {children}
        </div>
      </div>
    </div>
  );
}
