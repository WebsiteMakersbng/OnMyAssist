import {t, useLocale, localeBcp47 } from '../../i18n.js';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api.js';
import { ArrowRight, Briefcase, Inbox, Pin } from '../../components/Icons.jsx';
import EmptyState from '../../components/EmptyState.jsx';
import StatusBoard from './StatusBoard.jsx';
import AnalyticsPanel from './AnalyticsPanel.jsx';
import { isDispatchable, needsReassignment, slaBreached, STATUS_LABELS } from './sections.js';

const REQUESTS = '/dashboard/admin/requests';
const formatDay = (value) => new Intl.DateTimeFormat(localeBcp47(), { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }).format(value);

function PanelLink({ to, children }) {
  useLocale();
  return <Link className="admin-panel__link" to={to}>{children} <ArrowRight size={15} /></Link>;
}

export default function AdminOverview({ token, monitor }) {
  useLocale();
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
  const sla = monitor.slaMinutes ?? 60;
  const slaBreaches = (requests || []).filter((request) => slaBreached(request, sla)).length;
  const declinedReassignment = (requests || []).filter(needsReassignment).length;

  return (
    <div className="admin-overview">
      {(error || monitor.error) && <p className="alert" role="alert">{error || monitor.error}</p>}

      <div className="admin-insights">
        <section className="admin-panel">
          <div className="admin-panel__head">
            <div><h2>{t('adminOverview.readyToAssign')}</h2><p>{t('adminOverview.readyText')}</p></div>
            <PanelLink to={REQUESTS + '?status=new&ready=1'}>{t('adminOverview.viewReady')}</PanelLink>
          </div>
          {requests && !readyServices.length && <p className="dashboard-empty">{t('adminOverview.noneReady')}</p>}
          {readyServices.map(([key, service]) => (
            <Link className="dispatch-service" key={key} to={REQUESTS + '?status=new&ready=1&service=' + encodeURIComponent(key)}>
              <span>{service.name}</span><strong>{service.count}</strong>
            </Link>
          ))}
          {awaitingPayment > 0 && <p className="dispatch-payment-note">{awaitingPayment} awaiting online payment</p>}
          {declinedReassignment > 0 && <p className="dispatch-payment-note">{declinedReassignment} declined, needs reassignment</p>}
          {slaBreaches > 0 && <p className="dispatch-payment-note sla-breach">{slaBreaches} breaching the {sla}-minute SLA</p>}
        </section>

        <section className="admin-panel">
          <div className="admin-panel__head">
            <div><h2>{t('adminOverview.areaCoverage')}</h2><p>{t('adminOverview.areaCoverageText')}</p></div>
            <PanelLink to="/dashboard/admin/areas">{t('adminOverview.viewAreas')}</PanelLink>
          </div>
          {areas && areas.length === 0 && (
            <EmptyState
              title={t('adminOverview.noCoverageYet')}
              guidance={t('adminOverview.noCoverageText')}
              actionLabel={t('adminOverview.addAreas')}
              actionTo="/dashboard/admin/areas"
            />
          )}
          {(!areas || areas.length > 0) && <div className="admin-coverage">
            <div className="admin-coverage__ring" style={{ '--coverage': `${coverage}%` }}>
              <strong>{areas && employeesLoaded ? `${coverage}%` : '—'}</strong>
            </div>
            <div>
              <strong>{areas && employeesLoaded ? `${covered} ${t('adminOverview.ofWord')} ${areas.length} ${t('adminOverview.coveredWord')}` : t('adminOverview.areaCoverage')}</strong>
              {areas && employeesLoaded && <p>{areas.length - covered} {t('adminOverview.withoutDriver')}</p>}
            </div>
          </div>}
          <Link className="admin-services-link" to="/dashboard/admin/services">
            <Briefcase size={17} />
            <span>{liveServices == null ? t('adminOverview.serviceCatalog') : `${liveServices} live ${liveServices === 1 ? t('adminOverview.serviceWord') : t('adminOverview.servicesWord')}`}</span>
            <ArrowRight size={15} />
          </Link>
          {services?.find((service) => service.slug === 'driver-assist') && (
            <p className="hint" role="status">
              Driver Assist booking: {services.find((service) => service.slug === 'driver-assist').driverBookingMode ?? 'legacy'} form
              {' · '}payments: {services.find((service) => service.slug === 'driver-assist').checkoutMode === 'live'
                ? t('adminOverview.liveOwner')
                : services.find((service) => service.slug === 'driver-assist').checkoutMode === 'test'
                  ? 'test/sandbox'
                  : t('adminOverview.offlineOnly')}
            </p>
          )}
        </section>
      </div>

      <AnalyticsPanel token={token} />

      {requests && <section className="admin-panel">
        <div className="admin-panel__head"><div><h2>{t('adminOverview.requestActivity')}</h2><p>{t('adminOverview.requestActivityText')}</p></div></div>
        <StatusBoard requests={requests} />
      </section>}

      <section className="admin-panel">
        <div className="admin-panel__head">
          <div><h2>{t('adminOverview.recentRequests')}</h2><p>{t('adminOverview.recentText')}</p></div>
          <PanelLink to={REQUESTS}>{t('statusBoard.allRequests')}</PanelLink>
        </div>
        {!requests?.length ? (
          <p className="muted">{requests ? t('adminOverview.noRequestsYet') : monitor.error ? t('adminOverview.requestDataUnavailable') : t('requestsPanel.loading')}</p>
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
                  <span className="admin-recent__area"><Pin size={14} /> {request.area?.name || t('adminOverview.noArea')}</span>
                  <time dateTime={request.createdAt}>{formatDay(new Date(request.createdAt))}</time>
                  <span className="admin-status" data-status={request.status}>
                    {request.status === 'assigned' ? t('adminStatus.assigned') : STATUS_LABELS[request.status]}
                  </span>
                  <span className="admin-recent__arrow"><ArrowRight size={15} /></span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {updatedAt && <p className="admin-sync"><span /> {t('common.updated')} {updatedAt.toLocaleTimeString(localeBcp47(), { hour: 'numeric', minute: '2-digit' })}</p>}
      </section>
    </div>
  );
}
