import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { ArrowRight, Briefcase, Calendar, Check, Clock, Close, Inbox, PaymentCard } from '../components/Icons.jsx';
import DashboardLayout from './DashboardLayout.jsx';
import EmployeeAvailability from './EmployeeAvailability.jsx';
import CurrentJobsPanel from './employee/CurrentJobsPanel.jsx';
import EarningsPanel from './employee/EarningsPanel.jsx';
import EmployeeOverview from './employee/EmployeeOverview.jsx';
import JobHistoryPanel from './employee/JobHistoryPanel.jsx';
import OffersPanel from './employee/OffersPanel.jsx';
import OpenJobsPanel from './employee/OpenJobsPanel.jsx';
import {
  clearSectionQueryParams,
  customerGreeting,
  EMPLOYEE_ROUTE_META,
  reconcileEmployeeHash
} from './employee/employeeUtils.js';
import { useEmployeeAvailability } from './employee/useAvailability.js';
import ProfilePanel from './ProfilePanel.jsx';
import Toasts, { useToasts } from '../components/Toasts.jsx';
import { t, useLocale } from '../i18n.js';
import './employee.css';

// Sound is opt-in (AUD-004): browsers block autoplay audio, so the beep
// only plays after the driver has interacted with the page at least once.
function playBeep(unlocked) {
  if (!unlocked) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const context = new Ctx();
    if (context.state === 'suspended') context.resume().catch(() => {});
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

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

function bufferToBase64Url(buffer) {
  return btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Enable browser push alerts for job offers (AUD-075). Subscribing needs
// permission plus a configured VAPID key; without one the button explains
// that offers still arrive through the dashboard polling and outbox.
function EnableAlertsButton({ token }) {
  useLocale();
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);

  async function enable() {
    setPending(true);
    setMessage('');
    try {
      if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
        setMessage(t('employeeShell.pushUnsupported'));
        return;
      }
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setMessage(t('employeeShell.pushAllowText'));
        return;
      }
      const { publicKey } = await api('/employee/push-vapid-key', { token });
      if (!publicKey) {
        setMessage(t('employeeShell.pushNotConfigured'));
        return;
      }
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey)
      });
      await api('/employee/push-subscriptions', {
        method: 'POST',
        token,
        body: JSON.stringify({
          endpoint: subscription.endpoint,
          p256dh: bufferToBase64Url(subscription.getKey('p256dh')),
          auth: bufferToBase64Url(subscription.getKey('auth')),
          userAgent: navigator.userAgent
        })
      });
      setMessage(t('employeeShell.pushEnabled'));
    } catch (failure) {
      setMessage(failure.message || t('employeeShell.pushEnableFailed'));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="push-alerts">
      <button type="button" className="btn btn--ghost btn--small" disabled={pending} onClick={enable}>
        {pending ? t('employeeShell.enablingAlerts') : t('employeeShell.enableAlerts')}
      </button>
      {message && <span className="hint" role="status"> {message}</span>}
    </div>
  );
}

export default function EmployeeDashboard({ token, section = '', user, onSignOut }) {
  useLocale();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const ownerKey = user?.id != null ? `u:${user.id}` : null;

  const [dataState, setDataState] = useState({ ownerKey: null, data: null, initialError: '', staleError: '' });
  const [checkedState, setCheckedState] = useState({ ownerKey: null, at: null });
  const [actionErrorState, setActionErrorState] = useState({ ownerKey: null, id: null, message: '' });
  const [busyId, setBusyId] = useState(null);
  const { toasts, push: pushToast, dismiss: dismissToast } = useToasts();
  useLocale();
  const [missingState, setMissingState] = useState({ ownerKey: null, kind: null, id: null, dismissed: false });
  const [offerAlert, setOfferAlert] = useState(null);
  const [openCountState, setOpenCountState] = useState({ ownerKey: null, count: 0 });
  const [reloadTick, setReloadTick] = useState(0);

  const activeOwnerRef = useRef(ownerKey);
  activeOwnerRef.current = ownerKey;
  const loadVersion = useRef(0);
  const knownPending = useRef(new Set());
  const hasLoadedForOwner = useRef(false);
  const audioUnlockedRef = useRef(false);
  const reconciledHashRef = useRef(null);

  const availability = useEmployeeAvailability(token);
  const meta = EMPLOYEE_ROUTE_META[section] ?? EMPLOYEE_ROUTE_META[''];

  const load = useCallback(async (expectedOwner, expectedToken) => {
    if (!expectedOwner) return;
    const version = ++loadVersion.current;
    try {
      const result = await api('/employee/assignments', { token: expectedToken });
      if (version !== loadVersion.current || activeOwnerRef.current !== expectedOwner) return;
      const ids = result.pending.map((item) => item.id);
      const fresh = ids.filter((id) => !knownPending.current.has(id));
      knownPending.current = new Set(ids);
      if (hasLoadedForOwner.current && fresh.length) {
        playBeep(audioUnlockedRef.current);
        setOfferAlert({ ownerKey: expectedOwner, count: ids.length });
      }
      hasLoadedForOwner.current = true;
      setDataState({ ownerKey: expectedOwner, data: result, initialError: '', staleError: '' });
      setCheckedState({ ownerKey: expectedOwner, at: new Date() });
      // Open-queue badge count (AUD-046), best-effort alongside assignments.
      api('/employee/open-requests', { token: expectedToken })
        .then((openResult) => {
          if (version === loadVersion.current && activeOwnerRef.current === expectedOwner) {
            setOpenCountState({ ownerKey: expectedOwner, count: openResult.requests?.length ?? 0 });
          }
        })
        .catch(() => {});
    } catch (loadError) {
      if (version !== loadVersion.current || activeOwnerRef.current !== expectedOwner) return;
      setDataState((current) => {
        if (current.ownerKey === expectedOwner && current.data !== null) {
          return { ...current, staleError: loadError.message || t('employeeShell.refreshJobsFailed') };
        }
        return {
          ownerKey: expectedOwner,
          data: null,
          initialError: loadError.message || t('employeeShell.loadJobsFailed'),
          staleError: ''
        };
      });
    }
  }, []);

  // First pointer/key interaction unlocks the opt-in offer sound (AUD-004).
  useEffect(() => {
    const unlock = () => { audioUnlockedRef.current = true; };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  useEffect(() => {
    loadVersion.current += 1;
    knownPending.current = new Set();
    hasLoadedForOwner.current = false;
    setOfferAlert(null);
    reconciledHashRef.current = null;
    setMissingState({ ownerKey, kind: null, id: null, dismissed: false });
    setBusyId(null);
    if (!ownerKey) return undefined;
    load(ownerKey, token);
    // Pause polling while the tab is hidden (AUD-050); refresh on return.
    const timer = window.setInterval(() => {
      if (!document.hidden) load(ownerKey, token);
    }, 10000);
    const onFocus = () => load(ownerKey, token);
    const onVisibility = () => {
      if (!document.hidden) load(ownerKey, token);
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      loadVersion.current += 1;
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [ownerKey, token, reloadTick, load]);

  async function act(item, action, body) {
    if (!ownerKey) return;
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
      // AUD-069: success confirmation toast (errors stay inline on the card).
      if (active()) {
        const reference = item.request?.reference || '';
        const verbs = {
          accept: [t('employeeShell.jobAccepted'), '/dashboard/employee/current', t('nav.currentJobs')],
          decline: [t('employeeShell.jobDeclined'), '/dashboard/employee/history', t('employeeShell.viewHistory')],
          start: [t('employeeShell.jobStarted'), '/dashboard/employee/current', t('nav.currentJobs')],
          arrive: [t('employeeShell.markedArrived'), '/dashboard/employee/current', t('nav.currentJobs')],
          complete: [t('employeeShell.jobCompleted'), '/dashboard/employee/history', t('employeeShell.viewHistory')],
          'request-cancel': [t('employeeShell.cancellationRequested'), '/dashboard/employee/current', t('nav.currentJobs')]
        };
        const [verb, to, linkLabel] = verbs[action] || [t('employeeShell.done'), '/dashboard/employee/current', t('nav.currentJobs')];
        pushToast({
          id: `job-${item.id}-${action}`,
          message: reference ? `${verb} · ${reference}` : verb,
          to,
          linkLabel
        });
      }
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
  async function fileIssue(item, category, detail) {
    await api(`/employee/requests/${item.request.id}/issues`, {
      method: 'POST',
      token,
      body: JSON.stringify({ category, detail })
    });
  }
  const jobs = {
    // AUD-048: busy is scoped to the acted assignment id; other cards
    // stay actionable while one request is in flight.
    busyId,
    busy: busyId !== null,
    actionError,
    act,
    askDispatch: (item, category, detail) => fileIssue(item, category, detail),
    reportIssue: (item, category, detail) => fileIssue(item, category, detail),
    shareLocation: (item, fix) => api(`/employee/requests/${item.request.id}/location`, {
      method: 'POST',
      token,
      body: JSON.stringify(fix)
    })
  };
  const openCount = openCountState.ownerKey === ownerKey ? openCountState.count : 0;

  const primary = pendingCount
    ? { to: '/dashboard/employee/offers', label: t('employeeShell.reviewJobOffers') }
    : activeCount
      ? { to: '/dashboard/employee/current', label: t('employeeShell.viewCurrentJobs') }
      : { to: '/dashboard/employee/availability', label: t('employeeShell.manageAvailability') };

  const navigation = (
    <>
      <NavLink to="/dashboard/employee" end>
        <Calendar size={18} /> {t('nav.overview')}
      </NavLink>
      <NavLink to="/dashboard/employee/offers">
        <Inbox size={18} /> {t('nav.newJobOffers')}
        {pendingCount > 0 && (
          <span className="admin-nav__count" aria-label={`${pendingCount} ${t('employeeShell.awaitingReply')}`}>{pendingCount}</span>
        )}
      </NavLink>
      <NavLink to="/dashboard/employee/open">
        <Briefcase size={18} /> {t('nav.openJobs')}
        {openCount > 0 && (
          <span className="admin-nav__count" aria-label={`${openCount} ${t('employeeShell.openJobsWord2')}`}>{openCount}</span>
        )}
      </NavLink>
      <NavLink to="/dashboard/employee/current">
        <Briefcase size={18} /> {t('nav.currentJobs')}
        {activeCount > 0 && (
          <span className="admin-nav__count" aria-label={`${activeCount} ${t('employeeShell.currentWord')}`}>{activeCount}</span>
        )}
      </NavLink>
      <NavLink to="/dashboard/employee/availability">
        <Clock size={18} /> {t('nav.availability')}
      </NavLink>
      <NavLink to="/dashboard/employee/history">
        <Check size={18} /> {t('nav.jobHistory')}
      </NavLink>
      <NavLink to="/dashboard/employee/earnings">
        <PaymentCard size={18} /> {t('nav.earnings')}
      </NavLink>
      <NavLink to="/dashboard/employee/profile">
        <Check size={18} /> {t('nav.profile')}
      </NavLink>
    </>
  );

  const greeting = customerGreeting(user?.displayName);

  return (
    <DashboardLayout
      user={user}
      workspace={t('employeeShell.driverWorkspace')}
      roleLabel={t('role.employee')}
      greeting={greeting}
      title={meta.title}
      intro={meta.intro}
      action={
        <>
          {section && (
            <Link to="/dashboard/employee" className="btn btn--ghost btn--small customer-back-pill">
              {t('nav.overview')}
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
            {missing.kind === 'offer' ? t('employeeShell.jobOffer') : t('employeeShell.jobWord')} #{missing.id} {t('employeeShell.notFoundTail')}
          </p>
          <button
            type="button"
            className="btn btn--ghost btn--small"
            onClick={() => setMissingState({ ownerKey, kind: missing.kind, id: missing.id, dismissed: true })}
            aria-label={t('employeeShell.dismissMissingJob')}
          >
            <Close size={14} /> {t('common.dismiss')}
          </button>
        </div>
      )}

      {offerAlert?.ownerKey === ownerKey && pendingCount > 0 && (
        <div className="dashboard-feedback customer-stale-notice" role="status" aria-live="polite">
          <p className="alert">
            {pendingCount === 1
              ? t('employeeShell.newOfferAlert')
              : `${t('employeeShell.youHave')} ${pendingCount} ${t('employeeShell.offersAwaitingReplyTail')}`}
            {' '}Please review them soon — offers also arrive by notification.
          </p>
          <Link to="/dashboard/employee/offers" className="btn btn--ghost btn--small">
            {t('employeeShell.reviewOffers')}
          </Link>
          <button
            type="button"
            className="btn btn--ghost btn--small"
            onClick={() => setOfferAlert(null)}
            aria-label={t('employeeShell.dismissNewOffer')}
          >
            <Close size={14} /> {t('common.dismiss')}
          </button>
        </div>
      )}

      {staleError && data && (
        <div className="dashboard-feedback customer-stale-notice">
          <p className="alert" role="alert">
            {staleError} Showing your last checked jobs.
          </p>
          <button type="button" className="btn btn--ghost btn--small" onClick={retryData}>
            {t('common.tryAgain')}
          </button>
        </div>
      )}

      {!section && <EnableAlertsButton token={token} />}

      {!section && (
        <EmployeeOverview
          token={token}
          user={user}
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

      {section === 'open' && (
        <OpenJobsPanel token={token} onClaimed={retryData} />
      )}

      {section === 'current' && (
        <CurrentJobsPanel data={data} initialError={initialError} onRetry={retryData} jobs={jobs} />
      )}

      {section === 'availability' && (
        <EmployeeAvailability
          token={token}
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

      {section === 'earnings' && (
        <EarningsPanel token={token} />
      )}

      {section === 'profile' && (
        <ProfilePanel user={user} />
      )}

      <Toasts toasts={toasts} onDismiss={dismissToast} />

      {/* Mobile bottom tab bar (AUD-050); desktop keeps the sidebar. */}
      <nav className="mobile-tabbar" aria-label={t('employeeShell.driverSections')}>
        <NavLink to="/dashboard/employee/offers">
          <Inbox size={20} />
          <span>{t('employeeShell.offers')}</span>
          {pendingCount > 0 && <span className="mobile-tabbar__badge" aria-label={`${pendingCount} ${t('employeeShell.awaitingReply')}`}>{pendingCount}</span>}
        </NavLink>
        <NavLink to="/dashboard/employee/open">
          <Briefcase size={20} />
          <span>{t('nav.openJobs')}</span>
          {openCount > 0 && <span className="mobile-tabbar__badge" aria-label={`${openCount} ${t('employeeShell.openJobsWord2')}`}>{openCount}</span>}
        </NavLink>
        <NavLink to="/dashboard/employee/current">
          <Briefcase size={20} />
          <span>{t('employeeShell.current')}</span>
        </NavLink>
        <NavLink to="/dashboard/employee/history">
          <Check size={20} />
          <span>{t('employeeShell.history')}</span>
        </NavLink>
        <NavLink to="/dashboard/employee/availability">
          <Clock size={20} />
          <span>{t('nav.availability')}</span>
        </NavLink>
      </nav>
    </DashboardLayout>
  );
}
