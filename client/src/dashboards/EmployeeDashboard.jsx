import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { ArrowRight, Briefcase, Calendar, Check, Clock, Close, Inbox } from '../components/Icons.jsx';
import DashboardLayout from './DashboardLayout.jsx';
import EmployeeAvailability from './EmployeeAvailability.jsx';
import CurrentJobsPanel from './employee/CurrentJobsPanel.jsx';
import EmployeeOverview from './employee/EmployeeOverview.jsx';
import JobHistoryPanel from './employee/JobHistoryPanel.jsx';
import OffersPanel from './employee/OffersPanel.jsx';
import {
  clearSectionQueryParams,
  customerGreeting,
  EMPLOYEE_ROUTE_META,
  reconcileEmployeeHash
} from './employee/employeeUtils.js';
import { useEmployeeAvailability } from './employee/useAvailability.js';
import './employee.css';

function playBeep() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const context = new Ctx();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = 880;
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.16, context.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.4);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.42);
    oscillator.onended = () => context.close().catch(() => {});
  } catch {
    // Browsers block audio until a gesture; that is fine.
  }
}

export default function EmployeeDashboard({ token, section = '', user, onSignOut }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const ownerKey = token && user?.id != null ? `${token}:${user.id}` : null;

  const [dataState, setDataState] = useState({ ownerKey: null, data: null, initialError: '', staleError: '' });
  const [checkedState, setCheckedState] = useState({ ownerKey: null, at: null });
  const [actionErrorState, setActionErrorState] = useState({ ownerKey: null, id: null, message: '' });
  const [busyId, setBusyId] = useState(null);
  const [missingState, setMissingState] = useState({ ownerKey: null, kind: null, id: null, dismissed: false });
  const [reloadTick, setReloadTick] = useState(0);

  const activeOwnerRef = useRef(ownerKey);
  activeOwnerRef.current = ownerKey;
  const loadVersion = useRef(0);
  const knownPending = useRef(new Set());
  const hasLoadedForOwner = useRef(false);
  const reconciledHashRef = useRef(null);

  const availability = useEmployeeAvailability(token);
  const meta = EMPLOYEE_ROUTE_META[section] ?? EMPLOYEE_ROUTE_META[''];

  const load = useCallback(async (expectedOwner, expectedToken) => {
    if (!expectedOwner || !expectedToken) return;
    const version = ++loadVersion.current;
    try {
      const result = await api('/employee/assignments', { token: expectedToken });
      if (version !== loadVersion.current || activeOwnerRef.current !== expectedOwner) return;
      const ids = result.pending.map((item) => item.id);
      const fresh = ids.filter((id) => !knownPending.current.has(id));
      knownPending.current = new Set(ids);
      if (hasLoadedForOwner.current && fresh.length) playBeep();
      hasLoadedForOwner.current = true;
      setDataState({ ownerKey: expectedOwner, data: result, initialError: '', staleError: '' });
      setCheckedState({ ownerKey: expectedOwner, at: new Date() });
    } catch (loadError) {
      if (version !== loadVersion.current || activeOwnerRef.current !== expectedOwner) return;
      setDataState((current) => {
        if (current.ownerKey === expectedOwner && current.data !== null) {
          return { ...current, staleError: loadError.message || 'Could not refresh your jobs.' };
        }
        return {
          ownerKey: expectedOwner,
          data: null,
          initialError: loadError.message || 'Could not load your jobs.',
          staleError: ''
        };
      });
    }
  }, []);

  useEffect(() => {
    loadVersion.current += 1;
    knownPending.current = new Set();
    hasLoadedForOwner.current = false;
    reconciledHashRef.current = null;
    setMissingState({ ownerKey, kind: null, id: null, dismissed: false });
    setBusyId(null);
    if (!ownerKey || !token) return undefined;
    load(ownerKey, token);
    const timer = window.setInterval(() => load(ownerKey, token), 10000);
    const onFocus = () => load(ownerKey, token);
    window.addEventListener('focus', onFocus);
    return () => {
      loadVersion.current += 1;
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [ownerKey, token, reloadTick, load]);

  async function act(item, action, body) {
    if (!ownerKey || !token) return;
    const ownerAtStart = ownerKey;
    const active = () => activeOwnerRef.current === ownerAtStart;
    setBusyId(item.id);
    setActionErrorState({ ownerKey: ownerAtStart, id: null, message: '' });
    try {
      await api(`/employee/assignments/${item.id}/${action}`, {
        method: 'POST',
        token,
        ...(body ? { body: JSON.stringify(body) } : {})
      });
    } catch (failure) {
      if (active()) {
        setActionErrorState({ ownerKey: ownerAtStart, id: item.id, message: failure.message });
      }
    } finally {
      if (active()) {
        await load(ownerAtStart, token);
        setBusyId(null);
      }
    }
  }

  // Gated synchronous values for the active { token, userId } identity.
  const data = dataState.ownerKey === ownerKey ? dataState.data : null;
  const initialError = dataState.ownerKey === ownerKey ? dataState.initialError : '';
  const staleError = dataState.ownerKey === ownerKey ? dataState.staleError : '';
  const dataLoading = data === null && !initialError;
  const lastChecked = checkedState.ownerKey === ownerKey ? checkedState.at : null;
  const actionError = actionErrorState.ownerKey === ownerKey && actionErrorState.id != null
    ? { id: actionErrorState.id, message: actionErrorState.message }
    : null;
  const missing = missingState.ownerKey === ownerKey && !missingState.dismissed && missingState.id != null
    ? missingState
    : null;

  const pendingCount = data?.pending?.length ?? 0;
  const activeCount = data?.active?.length ?? 0;

  // Pending-count prefix, kept from the single-page dashboard.
  useEffect(() => {
    document.title = pendingCount
      ? `(${pendingCount}) ${meta.documentTitle.replace(': OnMyAssist', ' · OnMyAssist')}`
      : meta.documentTitle;
  }, [meta.documentTitle, pendingCount]);

  // Legacy hash reconciliation, mirroring the customer dashboard.
  useEffect(() => {
    if (!data) return;
    const hashKey = `${ownerKey}:${section}:${location.hash}`;
    const outcome = reconcileEmployeeHash({
      hash: location.hash,
      section,
      searchParams,
      data
    });

    if (outcome.clearMissing) {
      setMissingState((current) => (
        current.ownerKey === ownerKey && current.id != null
          ? { ownerKey, kind: null, id: null, dismissed: false }
          : current
      ));
    }

    if (outcome.action === 'redirect') {
      navigate(outcome.to, { replace: true, state: location.state });
      return;
    }

    if (outcome.action === 'clear-filters') {
      if (reconciledHashRef.current === hashKey) return;
      const { next, changed } = clearSectionQueryParams(searchParams, outcome.keys);
      if (changed) {
        const nextSearch = next.toString();
        navigate(
          { pathname: location.pathname, search: nextSearch ? `?${nextSearch}` : '', hash: location.hash },
          { replace: true, state: location.state }
        );
      }
      return;
    }

    if (outcome.action === 'missing') {
      if (reconciledHashRef.current === hashKey) return;
      reconciledHashRef.current = hashKey;
      setMissingState({ ownerKey, kind: outcome.kind, id: outcome.id, dismissed: false });
      return;
    }

    if (outcome.action === 'focus') {
      if (reconciledHashRef.current === hashKey) return;
      const target = document.getElementById(`${outcome.kind}-${outcome.id}`);
      if (!target) return;
      reconciledHashRef.current = hashKey;
      target.scrollIntoView({ block: 'center' });
      target.focus({ preventScroll: true });
    }
  }, [ownerKey, section, location.pathname, location.hash, location.state, searchParams, data, navigate]);

  const retryData = () => setReloadTick((value) => value + 1);
  const jobs = { busy: busyId !== null, actionError, act };

  const primary = pendingCount
    ? { to: '/dashboard/employee/offers', label: 'Review offers' }
    : activeCount
      ? { to: '/dashboard/employee/current', label: 'View current jobs' }
      : { to: '/dashboard/employee/availability', label: 'Manage availability' };

  const navigation = (
    <>
      <NavLink to="/dashboard/employee" end>
        <Calendar size={18} /> Overview
      </NavLink>
      <NavLink to="/dashboard/employee/offers">
        <Inbox size={18} /> New offers
        {pendingCount > 0 && (
          <span className="admin-nav__count" aria-label={`${pendingCount} awaiting reply`}>{pendingCount}</span>
        )}
      </NavLink>
      <NavLink to="/dashboard/employee/current">
        <Briefcase size={18} /> Current jobs
        {activeCount > 0 && (
          <span className="admin-nav__count" aria-label={`${activeCount} current`}>{activeCount}</span>
        )}
      </NavLink>
      <NavLink to="/dashboard/employee/availability">
        <Clock size={18} /> Availability
      </NavLink>
      <NavLink to="/dashboard/employee/history">
        <Check size={18} /> Job history
      </NavLink>
    </>
  );

  const greeting = customerGreeting(user?.displayName);

  return (
    <DashboardLayout
      user={user}
      workspace="Driver workspace"
      roleLabel="Driver"
      greeting={greeting}
      title={meta.title}
      intro={meta.intro}
      action={
        <>
          {section && (
            <Link to="/dashboard/employee" className="btn btn--ghost btn--small customer-back-pill">
              Overview
            </Link>
          )}
          <Link to={primary.to} className="btn dashboard-primary customer-cta-pill">
            {primary.label} <ArrowRight size={17} />
          </Link>
        </>
      }
      navigation={navigation}
      onSignOut={onSignOut}
    >
      {missing && (
        <div className="dashboard-feedback customer-missing-notice" role="status">
          <p className="alert">
            {missing.kind === 'offer' ? 'Offer' : 'Job'} #{missing.id} could not be found on your account.
          </p>
          <button
            type="button"
            className="btn btn--ghost btn--small"
            onClick={() => setMissingState({ ownerKey, kind: missing.kind, id: missing.id, dismissed: true })}
            aria-label="Dismiss missing job notice"
          >
            <Close size={14} /> Dismiss
          </button>
        </div>
      )}

      {staleError && data && (
        <div className="dashboard-feedback customer-stale-notice">
          <p className="alert" role="alert">
            {staleError} Showing your last checked jobs.
          </p>
          <button type="button" className="btn btn--ghost btn--small" onClick={retryData}>
            Try again
          </button>
        </div>
      )}

      {!section && (
        <EmployeeOverview
          data={data}
          dataLoading={dataLoading}
          dataInitialError={initialError}
          onRetryData={retryData}
          services={availability.services}
          servicesLoading={availability.loading}
          servicesLoadError={availability.loadError}
          onRetryServices={availability.retry}
        />
      )}

      {section === 'offers' && (
        <OffersPanel data={data} initialError={initialError} onRetry={retryData} jobs={jobs} lastChecked={lastChecked} />
      )}

      {section === 'current' && (
        <CurrentJobsPanel data={data} initialError={initialError} onRetry={retryData} jobs={jobs} />
      )}

      {section === 'availability' && (
        <EmployeeAvailability
          services={availability.services}
          loading={availability.loading}
          loadError={availability.loadError}
          error={availability.error}
          savingId={availability.savingId}
          onToggle={availability.changeAvailability}
          onRetry={availability.retry}
        />
      )}

      {section === 'history' && (
        <JobHistoryPanel data={data} initialError={initialError} onRetry={retryData} />
      )}
    </DashboardLayout>
  );
}
