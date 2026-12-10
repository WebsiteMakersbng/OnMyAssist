import { useEffect } from 'react';
import { Navigate, useLocation, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import AdminDashboard from '../dashboards/AdminDashboard.jsx';
import { ADMIN_SECTIONS } from '../dashboards/admin/sections.js';
import { CUSTOMER_SECTIONS } from '../dashboards/customer/customerUtils.js';
import { EMPLOYEE_SECTIONS } from '../dashboards/employee/employeeUtils.js';
import CustomerDashboard from '../dashboards/CustomerDashboard.jsx';
import EmployeeDashboard from '../dashboards/EmployeeDashboard.jsx';

const ROLES = ['customer', 'employee', 'admin'];

export default function DashboardPage() {
  const { role, section } = useParams();
  const { search, hash } = useLocation();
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

  if (!token || !user) {
    return <Navigate to={`/login?role=${activeRole || 'customer'}`} replace />;
  }

  if (staleSession) {
    return <Navigate to="/login" replace />;
  }

  if (user.role !== activeRole) {
    return <Navigate to={`/dashboard/${user.role}`} replace />;
  }

  if (section && !(
    (activeRole === 'admin' && ADMIN_SECTIONS.includes(section)) ||
    (activeRole === 'customer' && CUSTOMER_SECTIONS.includes(section)) ||
    (activeRole === 'employee' && EMPLOYEE_SECTIONS.includes(section))
  )) {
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

  if (activeRole === 'customer') {
    return <CustomerDashboard token={token} section={section || ''} user={user} onSignOut={handleSignOut} />;
  }

  return <EmployeeDashboard token={token} section={section || ''} user={user} onSignOut={handleSignOut} />;
}
