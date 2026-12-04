import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api.js';
import { ArrowRight, Briefcase, Check, Clock, IdCard, Inbox, Pin } from '../../components/Icons.jsx';
import StatusBoard from './StatusBoard.jsx';
import { STATUS_LABELS } from './sections.js';

const REQUESTS = '/dashboard/admin/requests';
const DAY = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });

function PanelLink({ to, children }) {
  return <Link className="admin-panel__link" to={to}>{children} <ArrowRight size={15} /></Link>;
}

export default function AdminOverview({ token, monitor }) {
  const [areas, setAreas] = useState(null);
  const [services, setServices] = useState(null);
  const [error, setError] = useState('');
  const { requests, employees, employeesLoaded, updatedAt } = monitor;

  useEffect(() => {
    let active = true;
    Promise.all([api('/admin/areas', { token }), api('/admin/services', { token })])
      .then(([areaData, serviceData]) => {
        if (!active) return;
        setAreas(areaData.areas);
        setServices(serviceData.services);
      })
      .catch((loadError) => {
        if (active) setError(loadError.message);
      });
    return () => { active = false; };
  }, [token]);

  const activeStaff = employees.filter((employee) => employee.isActive);
  const staffedAreas = new Set(activeStaff.map((employee) => employee.area?.id));
  const covered = areas?.filter((area) => staffedAreas.has(area.id)).length;
  const coverage = areas?.length ? Math.round(covered / areas.length * 100) : 0;
  const liveServices = services?.filter((service) => service.isActive).length;

  return (
    <div className="admin-overview">
      {(error || monitor.error) && <p className="alert" role="alert">{error || monitor.error}</p>}

      {requests && <StatusBoard requests={requests} />}
      <div className="admin-insights">
        <section className="admin-panel">
          <div className="admin-panel__head"><div><h2>Unassigned by service</h2></div><PanelLink to={REQUESTS + '?status=new'}>Open queue</PanelLink></div>
          {services?.filter((service) => service.isActive || requests?.some((r) => r.serviceId === service.id && r.status === 'new')).map((service) =>
            <Link className="dispatch-service" key={service.id} to={REQUESTS + '?status=new&service=' + service.id}>
              <span>{service.name}</span><strong>{requests?.filter((r) => r.serviceId === service.id && r.status === 'new').length ?? '—'}</strong>
            </Link>)}
        </section>

        <section className="admin-panel">
          <div className="admin-panel__head">
            <div><h2>Area coverage</h2><p>Areas with an active employee</p></div>
            <PanelLink to="/dashboard/admin/areas">View areas</PanelLink>
          </div>
          <div className="admin-coverage">
            <div className="admin-coverage__ring" style={{ '--coverage': `${coverage}%` }}>
              <strong>{areas && employeesLoaded ? `${coverage}%` : '—'}</strong>
            </div>
            <div>
              <strong>{areas && employeesLoaded ? `${covered} of ${areas.length} areas` : 'Area coverage'}</strong>
              {areas && employeesLoaded && <p>{areas.length - covered} without an active employee</p>}
            </div>
          </div>
          <Link className="admin-services-link" to="/dashboard/admin/services">
            <Briefcase size={17} />
            <span>{liveServices == null ? 'Service catalog' : `${liveServices} live services`}</span>
            <ArrowRight size={15} />
          </Link>
        </section>
      </div>

      <section className="admin-panel">
        <div className="admin-panel__head">
          <div><h2>Recent requests</h2><p>Latest bookings from customers</p></div>
          <PanelLink to={REQUESTS}>All requests</PanelLink>
        </div>
        {!requests?.length ? (
          <p className="muted">{requests ? 'No booking requests yet.' : monitor.error ? 'Request data unavailable.' : 'Loading requests…'}</p>
        ) : (
          <ul className="admin-recent">
            {requests.slice(0, 5).map((request) => (
              <li key={request.id}>
                <Link to={REQUESTS + '?reference=' + encodeURIComponent(request.reference)}>
                  <span className="admin-recent__icon"><Inbox size={18} /></span>
                  <span className="admin-recent__service">
                    <strong>{request.serviceName}</strong>
                    <small>{request.reference} · {request.customer.displayName}</small>
                  </span>
                  <span className="admin-recent__area"><Pin size={14} /> {request.area?.name || 'No area'}</span>
                  <time dateTime={request.createdAt}>{DAY.format(new Date(request.createdAt))}</time>
                  <span className="admin-status" data-status={request.status}>
                    {request.status === 'assigned' ? 'Awaiting reply' : STATUS_LABELS[request.status]}
                  </span>
                  <span className="admin-recent__arrow"><ArrowRight size={15} /></span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {updatedAt && <p className="admin-sync"><span /> Updated {updatedAt.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</p>}
      </section>
    </div>
  );
}
