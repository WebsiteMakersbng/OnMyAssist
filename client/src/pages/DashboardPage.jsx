import { useEffect } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import AdminDashboard from '../dashboards/AdminDashboard.jsx';
import { ADMIN_SECTIONS } from '../dashboards/admin/sections.js';
import CustomerDashboard from '../dashboards/CustomerDashboard.jsx';
import EmployeeDashboard from '../dashboards/EmployeeDashboard.jsx';

const ROLES = ['customer', 'employee', 'admin'];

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

  if (activeRole === 'admin') {
    return <AdminDashboard token={token} section={section} user={user} onSignOut={handleSignOut} />;
  }

  const Dashboard = activeRole === 'customer' ? CustomerDashboard : EmployeeDashboard;
  return <Dashboard token={token} user={user} onSignOut={handleSignOut} />;
}
