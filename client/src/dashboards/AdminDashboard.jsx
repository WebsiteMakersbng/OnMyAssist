import { Fragment, useRef, useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { ArrowRight, Briefcase, Calendar, IdCard, Inbox, PaymentCard, Pin } from '../components/Icons.jsx';
import AdminOverview from './admin/AdminOverview.jsx';
import AreasPanel from './admin/AreasPanel.jsx';
import EmployeesPanel from './admin/EmployeesPanel.jsx';
import RequestsPanel from './admin/RequestsPanel.jsx';
import PayoutsPanel from './admin/PayoutsPanel.jsx';
import ServicesPanel from './admin/ServicesPanel.jsx';
import { useRequestMonitor } from './admin/useRequestMonitor.js';
import { isDispatchable } from './admin/sections.js';
import DashboardLayout from './DashboardLayout.jsx';

const LINKS = [
  { section: '', label: 'Overview', icon: Calendar },
  { section: 'requests', label: 'Request queue', icon: Inbox },
  { section: 'employees', label: 'Employees', icon: IdCard },
  { section: 'payouts', label: 'Employee payouts', icon: PaymentCard },
  { section: 'services', label: 'Services & forms', icon: Briefcase },
  { section: 'areas', label: 'Service areas', icon: Pin }
];

export default function AdminDashboard({ token, section, user, onSignOut }) {
  const monitor = useRequestMonitor(token);
  const [editingService, setEditingService] = useState(null);
  const serviceDraft = useRef(null);
  const unassigned = monitor.requests?.filter((item) => item.status === 'new' && isDispatchable(item)).length;
  const page = LINKS.find((item) => item.section === (section || ''));

  const navigation = LINKS.map(({ section: path, label, icon: Icon }) => (
    <Fragment key={path}>
      {(path === '' || path === 'services') && <span className="dispatch-nav-label">{path ? 'Configuration' : 'Operations'}</span>}
      <NavLink to={path ? `/dashboard/admin/${path}` : '/dashboard/admin'} end={!path}>
        <Icon size={18} />
        {label}
        {path === 'requests' && unassigned > 0 && (
          <span className="admin-nav__count" aria-label={`${unassigned} ready to assign`}>{unassigned}</span>
        )}
      </NavLink>
    </Fragment>
  ));

  return (
    <DashboardLayout
      user={user}
      workspace="Operations"
      roleLabel="Administrator"
      title={section ? page.label : 'Operations overview'}
      intro={!section && 'Track bookings, assign work, and see where your team is available.'}
      action={!section && <Link className="btn dashboard-primary" to="/dashboard/admin/requests">
        Open request queue <ArrowRight size={17} />
      </Link>}
      navigation={navigation}
      onSignOut={onSignOut}
    >
      {!section && <AdminOverview token={token} monitor={monitor} />}
      {section === 'requests' && <RequestsPanel token={token} monitor={monitor} />}
      {section === 'employees' && <EmployeesPanel token={token} monitor={monitor} />}
      {section === 'payouts' && <PayoutsPanel token={token} />}
      {section === 'areas' && <AreasPanel token={token} />}
      {section === 'services' && (
        <ServicesPanel token={token} editing={editingService} setEditing={setEditingService} draftRef={serviceDraft} />
      )}

      {monitor.toast && <div className="toast" role="status">{monitor.toast.message}</div>}
    </DashboardLayout>
  );
}
