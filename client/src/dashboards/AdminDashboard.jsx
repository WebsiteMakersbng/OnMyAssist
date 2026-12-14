import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, NavLink } from 'react-router-dom';
import { Alert, ArrowRight, Briefcase, Calendar, Car, Cash, IdCard, Inbox, Mail, PaymentCard, Pin, Shield, Sliders, User, Users } from '../components/Icons.jsx';
import { api } from '../api.js';
import AdminOverview from './admin/AdminOverview.jsx';
import AreasPanel from './admin/AreasPanel.jsx';
import AuditLogPanel from './admin/AuditLogPanel.jsx';
import CustomersPanel from './admin/CustomersPanel.jsx';
import EmployeesPanel from './admin/EmployeesPanel.jsx';
import EnquiriesPanel from './admin/EnquiriesPanel.jsx';
import HiringPanel from './admin/HiringPanel.jsx';
import IssuesPanel from './admin/IssuesPanel.jsx';
import RequestsPanel from './admin/RequestsPanel.jsx';
import FinancePanel from './admin/FinancePanel.jsx';
import PayoutsPanel from './admin/PayoutsPanel.jsx';
import ServicesPanel from './admin/ServicesPanel.jsx';
import { useRequestMonitor } from './admin/useRequestMonitor.js';
import { isDispatchable } from './admin/sections.js';
import DashboardLayout from './DashboardLayout.jsx';
import Toasts from '../components/Toasts.jsx';
import { t, useLocale } from '../i18n.js';
import ProfilePanel from './ProfilePanel.jsx';

// AUD-038: nav sections per admin sub-role (server enforces; this only
// hides what the role cannot use). Missing role = super (legacy admins).
const ROLE_SECTIONS = {
  super: null,
  dispatch: ['', 'requests', 'enquiries', 'customers', 'issues', 'finance', 'employees', 'audit-log', 'services', 'areas', 'profile'],
  finance: ['', 'finance', 'payouts', 'audit-log', 'customers', 'profile'],
  readonly: ['', 'requests', 'enquiries', 'customers', 'issues', 'finance', 'employees', 'payouts', 'audit-log', 'services', 'areas', 'profile']
};

function visibleSections(adminRole) {
  const role = ROLE_SECTIONS[adminRole] === undefined ? null : adminRole;
  return ROLE_SECTIONS[role] ?? null;
}

const LINKS = [
  { section: '', labelKey: 'nav.overview', label: t('nav.overview'), icon: Calendar },
  { section: 'requests', labelKey: 'nav.requestQueue', label: t('nav.requestQueue'), icon: Car },
  { section: 'enquiries', labelKey: 'nav.enquiries', label: t('nav.enquiries'), icon: Mail },
  { section: 'customers', labelKey: 'nav.customers', label: t('nav.customers'), icon: Users },
  { section: 'issues', labelKey: 'nav.issues', label: t('nav.issues'), icon: Alert },
  { section: 'finance', labelKey: 'nav.finance', label: t('nav.finance'), icon: Cash },
  { section: 'employees', labelKey: 'nav.drivers', label: t('nav.drivers'), icon: IdCard },
  { section: 'hiring', labelKey: 'nav.hiring', label: t('nav.hiring'), icon: Briefcase },
  { section: 'payouts', labelKey: 'nav.driverPayouts', label: t('nav.driverPayouts'), icon: PaymentCard },
  { section: 'audit-log', labelKey: 'nav.auditLog', label: t('nav.auditLog'), icon: Shield },
  { section: 'services', labelKey: 'nav.servicesForms', label: t('nav.servicesForms'), icon: Sliders },
  { section: 'areas', labelKey: 'nav.serviceAreas', label: t('nav.serviceAreas'), icon: Pin },
  { section: 'profile', labelKey: 'nav.profile', label: t('nav.profile'), icon: User }
];

const SECTION_INTROS = {
  requests: 'adminShell.introRequests',
  enquiries: 'adminShell.introEnquiries',
  customers: 'adminShell.introCustomers',
  issues: 'adminShell.introIssues',
  finance: 'adminShell.introFinance',
  employees: 'adminShell.introEmployees',
  hiring: 'adminShell.introHiring',
  payouts: 'adminShell.introPayouts',
  'audit-log': 'adminShell.introAuditLog',
  services: 'adminShell.introServices',
  areas: 'adminShell.introAreas',
  profile: 'adminShell.introProfile'
};

export default function AdminDashboard({ token, section, user, onSignOut }) {
  useLocale();
  useLocale();
  const monitor = useRequestMonitor(token);
  const [editingService, setEditingService] = useState(null);
  const [openIssues, setOpenIssues] = useState(0);
  const serviceDraft = useRef(null);
  const unassigned = monitor.requests?.filter((item) => item.status === 'new' && isDispatchable(item)).length;
  const allowed = visibleSections(user?.adminRole);
  const links = allowed ? LINKS.filter((link) => allowed.includes(link.section)) : LINKS;
  const page = LINKS.find((item) => item.section === (section || ''));
  const sectionAllowed = !section || !allowed || allowed.includes(section);

  const refreshIssueCount = useCallback(() => {
    api('/admin/issues?status=open', { token })
      .then((data) => setOpenIssues(data.issues.length))
      .catch(() => {});
  }, [token]);

  useEffect(() => { refreshIssueCount(); }, [refreshIssueCount, section]);

  if (!sectionAllowed) return <Navigate to="/dashboard/admin" replace />;

  const navigation = links.map(({ section: path, labelKey, icon: Icon }) => (
    <Fragment key={path}>
      {(path === '' || path === 'services') && <span className="dispatch-nav-label">{path ? t('nav.configurationGroup') : t('nav.operationsGroup')}</span>}
      <NavLink to={path ? `/dashboard/admin/${path}` : '/dashboard/admin'} end={!path}>
        <Icon size={18} />
        {t(labelKey)}
        {path === 'requests' && unassigned > 0 && (
          <span className="admin-nav__count" aria-label={`${unassigned} ${t('adminShell.readyToAssign')}`}>{unassigned}</span>
        )}
        {path === 'issues' && openIssues > 0 && (
          <span className="admin-nav__count" aria-label={`${openIssues} ${t('adminShell.openIssues')}`}>{openIssues}</span>
        )}
      </NavLink>
    </Fragment>
  ));

  const adminRole = user?.adminRole || 'super';

  return (
    <DashboardLayout
      user={user}
      workspace={t('workspace.operations')}
      roleLabel={`${t('role.admin')} · ${t(`adminRole.${adminRole}`)}`}
      title={section ? t(page.labelKey) : t('adminShell.overviewTitle')}
      intro={t(section && SECTION_INTROS[section] ? SECTION_INTROS[section] : 'adminShell.overviewText')}
      alertCount={openIssues}
      action={!section && links.some((link) => link.section === 'requests') && <Link className="btn dashboard-primary" to="/dashboard/admin/requests">
        {t('adminShell.openRequestQueue')} <ArrowRight size={17} />
      </Link>}
      navigation={navigation}
      onSignOut={onSignOut}
    >
      {!section && <AdminOverview token={token} monitor={monitor} />}
      {section === 'requests' && <RequestsPanel token={token} monitor={monitor} />}
      {section === 'enquiries' && <EnquiriesPanel token={token} />}
      {section === 'customers' && <CustomersPanel token={token} />}
      {section === 'issues' && <IssuesPanel token={token} onOpenCountChange={setOpenIssues} />}
      {section === 'audit-log' && <AuditLogPanel token={token} />}
      {section === 'finance' && <FinancePanel token={token} />}
      {section === 'employees' && <EmployeesPanel token={token} monitor={monitor} />}
      {section === 'hiring' && <HiringPanel token={token} />}
      {section === 'payouts' && <PayoutsPanel token={token} />}
      {section === 'areas' && <AreasPanel token={token} />}
      {section === 'services' && (
        <ServicesPanel token={token} editing={editingService} setEditing={setEditingService} draftRef={serviceDraft} />
      )}
      {section === 'profile' && <ProfilePanel user={user} />}

      <Toasts toasts={monitor.toasts} onDismiss={monitor.dismissToast} />
    </DashboardLayout>
  );
}
