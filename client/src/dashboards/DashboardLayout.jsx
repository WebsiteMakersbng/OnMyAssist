import { Link } from 'react-router-dom';
import { ArrowRight } from '../components/Icons.jsx';
import './admin.css';

const TODAY = new Intl.DateTimeFormat('en-IN', {
  weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata'
});

export default function DashboardLayout({ user, workspace, roleLabel, title, intro, navigation, onSignOut, children }) {
  const initials = user.displayName.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join('');

  return (
    <div className="admin-workspace">
      <div className="admin-layout">
        <aside className="admin-sidebar">
          <Link to={`/dashboard/${user.role}`} className="admin-brand">
            <img src="/brand-icon.png" width="40" height="40" alt="" />
            <span><strong>OnMyAssist</strong><small>{workspace}</small></span>
          </Link>

          <nav className="admin-nav" aria-label={`${workspace} navigation`}>
            {navigation}
          </nav>

          <div className="admin-sidebar__footer">
            <Link to="/">View website <ArrowRight size={14} /></Link>
            <button type="button" onClick={onSignOut}>Sign out</button>
          </div>
        </aside>

        <div className="admin-main">
          <header className="admin-heading">
            <div>
              <p className="admin-heading__date">{TODAY.format(new Date())}</p>
              <h1>{title}</h1>
              {intro && <p className="admin-heading__intro">{intro}</p>}
            </div>
            <div className="admin-account">
              <span aria-hidden="true">{initials}</span>
              <div><strong>{user.displayName}</strong><small>{roleLabel}</small></div>
            </div>
          </header>

          {children}
        </div>
      </div>
    </div>
  );
}
