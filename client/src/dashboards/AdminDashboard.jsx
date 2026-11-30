import { useRef, useState } from 'react';
import { NavLink } from 'react-router-dom';
import AdminOverview from './admin/AdminOverview.jsx';
import AreasPanel from './admin/AreasPanel.jsx';
import EmployeesPanel from './admin/EmployeesPanel.jsx';
import RequestsPanel from './admin/RequestsPanel.jsx';
import ServicesPanel from './admin/ServicesPanel.jsx';
import { useRequestMonitor } from './admin/useRequestMonitor.js';
import './admin.css';

const LINKS = [
  { to: '/dashboard/admin', label: 'Overview', end: true },
  { to: '/dashboard/admin/requests', label: 'Requests' },
  { to: '/dashboard/admin/employees', label: 'Employees' },
  { to: '/dashboard/admin/areas', label: 'Areas' },
  { to: '/dashboard/admin/services', label: 'Services' }
];

// `section` is the sub page from the address; without one the tiles are shown.
export default function AdminDashboard({ token, section }) {
  const monitor = useRequestMonitor(token);
  const [editingService, setEditingService] = useState(null);
  const serviceDraft = useRef(null);
  const unassigned = monitor.requests?.filter((item) => item.status === 'new').length || 0;

  return (
    <>
      {section && (
        <nav className="admin-nav" aria-label="Admin pages">
          {LINKS.map((link) => (
            <NavLink key={link.to} to={link.to} end={link.end}>
              {link.label}
              {link.label === 'Requests' && unassigned > 0 && (
                <span className="admin-nav__count" aria-label={`${unassigned} to assign`}>
                  {unassigned}
                </span>
              )}
            </NavLink>
          ))}
        </nav>
      )}

      {!section && <AdminOverview token={token} monitor={monitor} />}
      {section === 'requests' && <RequestsPanel token={token} monitor={monitor} />}
      {section === 'employees' && <EmployeesPanel token={token} />}
      {section === 'areas' && <AreasPanel token={token} />}
      {section === 'services' && (
        <ServicesPanel
          token={token}
          editing={editingService}
          setEditing={setEditingService}
          draftRef={serviceDraft}
        />
      )}

      {monitor.toast && (
        <div className="toast" role="status">
          {monitor.toast.message}
        </div>
      )}
    </>
  );
}
