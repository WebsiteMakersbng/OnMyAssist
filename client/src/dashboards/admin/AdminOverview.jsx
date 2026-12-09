import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api.js';
import { ArrowRight, Briefcase, Inbox, Pin } from '../../components/Icons.jsx';
import StatusBoard from './StatusBoard.jsx';
import { isDispatchable, STATUS_LABELS } from './sections.js';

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
  const unassigned = requests?.filter((request) => request.status === 'new');
  const awaitingPayment = unassigned?.filter((request) => !isDispatchable(request)).length;
  const ready = new Map();
  for (const request of unassigned ?? []) {
    if (!isDispatchable(request)) continue;
    const key = String(request.serviceId ?? request.serviceName);
    const service = ready.get(key) ?? { name: request.serviceName, count: 0 };
    ready.set(key, { ...service, count: service.count + 1 });
  }
  const readyServices = [...ready].sort((a, b) => b[1].count - a[1].count || a[1].name.localeCompare(b[1].name));

  return (
    <div className="admin-overview">
      {(error || monitor.error) && <p className="alert" role="alert">{error || monitor.error}</p>}

      <div className="admin-insights">
        <section className="admin-panel">
          <div className="admin-panel__head">
            <div><h2>Ready to assign</h2><p>Unassigned requests you can dispatch now</p></div>
            <PanelLink to={REQUESTS + '?status=new&ready=1'}>View ready</PanelLink>
          </div>
          {requests && !readyServices.length && <p className="dashboard-empty">No requests ready to assign.</p>}
          {readyServices.map(([key, service]) => (
            <Link className="dispatch-service" key={key} to={REQUESTS + '?status=new&ready=1&service=' + encodeURIComponent(key)}>
              <span>{service.name}</span><strong>{service.count}</strong>
            </Link>
          ))}
          {awaitingPayment > 0 && <p className="dispatch-payment-note">{awaitingPayment} awaiting online payment</p>}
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
              <strong>{areas && employeesLoaded ? `${covered} of ${areas.length} covered` : 'Area coverage'}</strong>
              {areas && employeesLoaded && <p>{areas.length - covered} without an active employee</p>}
            </div>
          </div>
          <Link className="admin-services-link" to="/dashboard/admin/services">
            <Briefcase size={17} />
            <span>{liveServices == null ? 'Service catalog' : `${liveServices} live ${liveServices === 1 ? 'service' : 'services'}`}</span>
            <ArrowRight size={15} />
          </Link>
        </section>
      </div>

      {requests && <section className="admin-panel">
        <div className="admin-panel__head"><div><h2>Request activity</h2><p>Open the queue by status</p></div></div>
        <StatusBoard requests={requests} />
      </section>}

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
