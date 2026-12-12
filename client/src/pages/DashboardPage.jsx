import { lazy, useEffect } from 'react';
import { Navigate, useLocation, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { ADMIN_SECTIONS } from '../dashboards/admin/sections.js';
import { CUSTOMER_SECTIONS } from '../dashboards/customer/customerUtils.js';
import { EMPLOYEE_SECTIONS } from '../dashboards/employee/employeeUtils.js';
import { ForcedPasswordChange } from '../dashboards/ProfilePanel.jsx';

const AdminDashboard = lazy(() => import('../dashboards/AdminDashboard.jsx'));
const CustomerDashboard = lazy(() => import('../dashboards/CustomerDashboard.jsx'));
const EmployeeDashboard = lazy(() => import('../dashboards/EmployeeDashboard.jsx'));
const ROLES = ['customer', 'employee', 'admin'];

export default function DashboardPage() {
  const { role, section } = useParams();
  const { pathname, search, hash } = useLocation();
  const { token, user, signOut } = useAuth();
  const activeRole = ROLES.includes(role) ? role : null;
  const staleSession = Boolean(user && !ROLES.includes(user.role));

  useEffect(() => {
    if (staleSession) signOut();
  }, [staleSession, signOut]);

  if (role === 'driver') {
    const pathname = section ? `/dashboard/employee/${section}` : '/dashboard/employee';
    return <Navigate to={{ pathname, search, hash }} replace />;
  }

  // Signed-out deep links survive the login round trip (AUD-029): carry the
  // full intended path, section, search, and hash; LoginPage validates it.
  const loginPath = `/login?role=${activeRole || 'customer'}&returnTo=${encodeURIComponent(`${pathname}${search}${hash}`)}`;

  if (!user) {
    return <Navigate to={loginPath} replace />;
  }

  if (staleSession) {
    return <Navigate to={loginPath} replace />;
  }

  if (user.role !== activeRole) {
    return <Navigate to={`/dashboard/${user.role}`} replace />;
  }

  if (section && section !== 'profile' && !(
    (activeRole === 'admin' && ADMIN_SECTIONS.includes(section)) ||
    (activeRole === 'customer' && CUSTOMER_SECTIONS.includes(section)) ||
    (activeRole === 'employee' && EMPLOYEE_SECTIONS.includes(section))
  )) {
    return <Navigate to={`/dashboard/${activeRole}`} replace />;
  }

  // Seeded/generated passwords must rotate before any dashboard use; the
  // profile section stays reachable so the change form has a home (AUD-001).
  if (user.mustChangePassword && section !== 'profile') {
    return (
      <div className="shell">
        <ForcedPasswordChange user={user} />
      </div>
    );
  }

  function handleSignOut() {
    api('/auth/logout', { method: 'POST', token })
      .catch(() => {})
      .finally(() => signOut());
  }

  if (activeRole === 'admin') {
    return <AdminDashboard token={token} section={section} user={user} onSignOut={handleSignOut} />;
  }

  if (activeRole === 'customer') {
    return <CustomerDashboard token={token} section={section || ''} user={user} onSignOut={handleSignOut} />;
  }

  return <EmployeeDashboard token={token} section={section || ''} user={user} onSignOut={handleSignOut} />;
}
