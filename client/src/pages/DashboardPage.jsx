import { useEffect } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import AdminDashboard from '../dashboards/AdminDashboard.jsx';
import { ADMIN_SECTIONS } from '../dashboards/admin/sections.js';
import CustomerDashboard from '../dashboards/CustomerDashboard.jsx';
import EmployeeDashboard from '../dashboards/EmployeeDashboard.jsx';

const ROLES = ['customer', 'employee', 'admin'];

const COPY = {
  customer: {
    title: 'Welcome back.',
    message: 'Follow your requests here. A coordinator confirms each booking and names your professional.'
  },
  employee: {
    title: 'Your jobs, at a glance.',
    message:
      'Assignments from the office land here. Accept the ones you can take, then start and finish them as you go.'
  },
  admin: {
    title: 'The control desk.',
    message:
      'Pick a tile to assign requests, manage your team and areas, or set up services.'
  }
};

export default function DashboardPage() {
  const { role, section } = useParams();
  const { token, user, signOut } = useAuth();
  const activeRole = ROLES.includes(role) ? role : null;
  const staleSession = Boolean(user && !ROLES.includes(user.role));

  useEffect(() => {
    if (staleSession) signOut();
  }, [staleSession, signOut]);

  if (!token || !user) {
    return <Navigate to={`/login?role=${activeRole || 'customer'}`} replace />;
  }

  if (staleSession) {
    return <Navigate to="/login" replace />;
  }

  if (user.role !== activeRole) {
    return <Navigate to={`/dashboard/${user.role}`} replace />;
  }

  // Only the admin dashboard has sub pages.
  if (section && !(activeRole === 'admin' && ADMIN_SECTIONS.includes(section))) {
    return <Navigate to={`/dashboard/${activeRole}`} replace />;
  }

  function handleSignOut() {
    api('/auth/logout', { method: 'POST', token })
      .catch(() => {})
      .finally(() => signOut());
  }

  const copy = COPY[activeRole];

  const accountBar = (
    <div className="account-bar">
      <p>
        Signed in as <strong>{user.displayName}</strong> <span className="muted">({user.username})</span>
      </p>
      <button type="button" className="btn btn--ghost btn--small" onClick={handleSignOut}>
        Sign out
      </button>
    </div>
  );

  return (
    <div className="page">
      <div className="shell">
        {/* Sub pages skip the banner so their content starts at the top. */}
        {!section && (
          <header className="page-head">
            <h1>{copy.title}</h1>
            <p>{copy.message}</p>
          </header>
        )}

        {accountBar}

        {activeRole === 'customer' && <CustomerDashboard token={token} />}
        {activeRole === 'employee' && <EmployeeDashboard token={token} />}
        {activeRole === 'admin' && <AdminDashboard token={token} section={section} />}
      </div>
    </div>
  );
}
