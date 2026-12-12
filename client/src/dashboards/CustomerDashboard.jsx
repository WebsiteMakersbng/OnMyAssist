import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { ArrowRight, Calendar, Check, Close, Inbox, Users } from '../components/Icons.jsx';
import { useTripContacts } from '../components/booking/useTripContacts.js';
import DashboardLayout from './DashboardLayout.jsx';
import ContactsPanel from './customer/ContactsPanel.jsx';
import CurrentBookingsPanel from './customer/CurrentBookingsPanel.jsx';
import CustomerOverview from './customer/CustomerOverview.jsx';
import HistoryBookingsPanel from './customer/HistoryBookingsPanel.jsx';
import {
  clearSectionQueryParams,
  CUSTOMER_ROUTE_META,
  customerGreeting,
  isFinished,
  reconcileCustomerHash
} from './customer/customerUtils.js';
import { startCheckout } from './razorpayCheckout.js';
import ProfilePanel from './ProfilePanel.jsx';
import Toasts, { useToasts } from '../components/Toasts.jsx';
import { t, useLocale } from '../i18n.js';

function isAuthError(error) {
  return error?.status === 401 || (error?.status === 403 && error?.code === 'booking_account_changed');
}

export default function CustomerDashboard({ token, section = '', user, onSignOut }) {
  useLocale();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { signOut, refreshAccount } = useAuth();

  const ownerKey = user?.id != null ? `u:${user.id}` : null;
  const submitted = location.state?.ownerId === user.id ? location.state.submitted : null;

  const [requestState, setRequestState] = useState({
    ownerKey: null,
    requests: null,
    nextCursor: null,
    initialError: '',
    staleError: ''
  });
  const [paymentState, setPaymentState] = useState({
    ownerKey: null,
    results: {},
    busyId: null
  });
  const [missingState, setMissingState] = useState({
    ownerKey: null,
    id: null,
    dismissed: false
  });
  const [reloadTick, setReloadTick] = useState(0);
  const { toasts, push: pushToast, dismiss: dismissToast } = useToasts();
  useLocale();

  const activeOwnerRef = useRef(ownerKey);
  activeOwnerRef.current = ownerKey;
  const inFlight = useRef(null);
  const loadRevision = useRef(0);
  const nextCursorRef = useRef(null);
  const loadedIdsRef = useRef(new Set());
  const loadingMoreRef = useRef(false);
  const [loadingMoreRequests, setLoadingMoreRequests] = useState(false);
  const consumedCheckout = useRef(null);
  const reconciledHashRef = useRef(null);

  const handleAuthError = useCallback((failure) => {
    if (failure?.status === 401) {
      signOut({ expired: true });
      return;
    }
    if (failure?.status === 403 && failure?.code === 'booking_account_changed') {
      refreshAccount().catch(() => signOut());
    }
  }, [signOut, refreshAccount]);

  const contactsState = useTripContacts({
    token,
    customerId: user?.id,
    onAuthError: handleAuthError
  });

  const meta = CUSTOMER_ROUTE_META[section] ?? CUSTOMER_ROUTE_META[''];

  useEffect(() => {
    document.title = meta.documentTitle;
  }, [meta.documentTitle]);

  const fetchRequests = useCallback((expectedOwner, expectedToken, { force = false } = {}) => {
    if (!expectedOwner) return Promise.resolve();
    if (!force && inFlight.current != null) return Promise.resolve();
    const revision = loadRevision.current;
    return api('/customer/requests?limit=100', { token: expectedToken })
      .then((data) => {
        if (activeOwnerRef.current !== expectedOwner || revision !== loadRevision.current) return;
        if (!force && inFlight.current != null) return;
        const incoming = data.requests ?? [];
        setRequestState((current) => {
          const previous = current.ownerKey === expectedOwner ? current.requests : null;
          const incomingIds = new Set(incoming.map((request) => request.id));
          const extras = (previous || []).filter(
            (request) => loadedIdsRef.current.has(request.id) && !incomingIds.has(request.id)
          );
          if (!extras.length) {
            loadedIdsRef.current = new Set();
            nextCursorRef.current = data.nextCursor ?? null;
          }
          return {
            ownerKey: expectedOwner,
            requests: extras.length ? [...incoming, ...extras] : incoming,
            nextCursor: nextCursorRef.current,
            initialError: '',
            staleError: ''
          };
        });
      })
      .catch((loadError) => {
        if (activeOwnerRef.current !== expectedOwner || revision !== loadRevision.current) return;
        if (isAuthError(loadError)) {
          handleAuthError(loadError);
          return;
        }
        setRequestState((current) => {
          if (current.ownerKey === expectedOwner && current.requests !== null) {
            return {
              ...current,
              staleError: loadError.message || t('customerShell.refreshFailed')
            };
          }
          return {
            ownerKey: expectedOwner,
            requests: null,
            initialError: loadError.message || t('customerShell.loadFailed'),
            staleError: ''
          };
        });
      });
  }, [handleAuthError]);

  useEffect(() => {
    loadRevision.current += 1;
    inFlight.current = null;
    reconciledHashRef.current = null;
    nextCursorRef.current = null;
    loadedIdsRef.current = new Set();
    setMissingState({ ownerKey, id: null, dismissed: false });
    if (!ownerKey) return undefined;
    fetchRequests(ownerKey, token, { force: true });
    // Pause polling while the tab is hidden (AUD-050); refresh on return.
    const timer = window.setInterval(() => {
      if (!document.hidden) fetchRequests(ownerKey, token);
    }, 15000);
    const onVisibility = () => {
      if (!document.hidden) fetchRequests(ownerKey, token);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      loadRevision.current += 1;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [ownerKey, token, reloadTick, fetchRequests]);

  const loadMoreRequests = useCallback(async () => {
    if (!ownerKey || !nextCursorRef.current || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    setLoadingMoreRequests(true);
    const expectedOwner = ownerKey;
    try {
      const data = await api(`/customer/requests?limit=100&cursor=${encodeURIComponent(nextCursorRef.current)}`, { token });
      if (activeOwnerRef.current !== expectedOwner) return;
      const incoming = data.requests ?? [];
      for (const request of incoming) loadedIdsRef.current.add(request.id);
      nextCursorRef.current = data.nextCursor ?? null;
      setRequestState((current) => {
        if (current.ownerKey !== expectedOwner || !current.requests) return current;
        const known = new Set(current.requests.map((request) => request.id));
        return {
          ...current,
          requests: [...current.requests, ...incoming.filter((request) => !known.has(request.id))],
          nextCursor: nextCursorRef.current,
          staleError: ''
        };
      });
    } catch (loadError) {
      if (activeOwnerRef.current === expectedOwner && !isAuthError(loadError)) {
        setRequestState((current) => (current.ownerKey === expectedOwner
          ? { ...current, staleError: loadError.message || t('customerShell.loadMoreFailed') }
          : current));
      }
    } finally {
      loadingMoreRef.current = false;
      setLoadingMoreRequests(false);
    }
  }, [ownerKey, token]);

  async function act(id, open) {
    if (inFlight.current || !ownerKey) return;
    inFlight.current = id;
    const ownerAtStart = ownerKey;
    const tokenAtStart = token;
    const active = () => activeOwnerRef.current === ownerAtStart;

    setPaymentState((current) => ({
      ownerKey: ownerAtStart,
      results: current.ownerKey === ownerAtStart ? current.results : {},
      busyId: id
    }));

    function show(view, message = '') {
      if (!active()) return;
      setPaymentState((current) => ({
        ownerKey: ownerAtStart,
        busyId: current.ownerKey === ownerAtStart ? current.busyId : null,
        results: {
          ...(current.ownerKey === ownerAtStart ? current.results : {}),
          [id]: { ...view, message }
        }
      }));
      if (!view.paymentStatus) return;
      loadRevision.current += 1;
      setRequestState((current) => {
        const list = current.ownerKey === ownerAtStart && current.requests
          ? current.requests
          : (submitted ? [submitted] : null);
        if (!list) return current;
        return {
          ownerKey: ownerAtStart,
          initialError: '',
          staleError: '',
          requests: list.map((request) => (
            request.id === id
              ? {
                ...request,
                status: view.status,
                paymentStatus: view.paymentStatus,
                paymentDeadline: view.paymentDeadline
              }
              : request
          ))
        };
      });
    }

    try {
      let finish;
      if (open) {
        finish = await startCheckout(
          id,
          tokenAtStart,
          (view) => show({ ...view, retryAvailable: false }),
          active
        );
        if (!finish) return;
      }
      const state = await api(`/customer/requests/${id}/payment/verify`, {
        method: 'POST',
        token: tokenAtStart,
        body: JSON.stringify(finish?.confirmation ?? {})
      });
      show(state, finish?.failed ? t('customerShell.razorpayFailed') : '');
      // AUD-069: confirm the refresh; checkout failures stay inline.
      if (active() && !finish?.failed) {
        pushToast({
          id: `payment-refresh-${id}`,
          message: open ? t('customerShell.paymentConfirmed') : t('customerShell.paymentStatusRefreshed'),
          to: `/dashboard/customer/current#booking-${id}`,
          linkLabel: t('customerShell.viewBooking')
        });
      }
    } catch (failure) {
      if (!active()) return;
      if (isAuthError(failure)) {
        handleAuthError(failure);
        return;
      }
      show(failure.payment ?? {}, failure.message);
    } finally {
      inFlight.current = null;
      if (active()) {
        setPaymentState((current) => (
          current.ownerKey === ownerAtStart ? { ...current, busyId: null } : current
        ));
        loadRevision.current += 1;
        fetchRequests(ownerAtStart, tokenAtStart, { force: true });
        if (open) document.getElementById(`booking-${id}`)?.focus({ preventScroll: true });
      }
    }
  }

  // Gated synchronous values for the active { token, userId } identity.
  const requests = requestState.ownerKey === ownerKey ? requestState.requests : null;
  const requestsInitialError = requestState.ownerKey === ownerKey ? requestState.initialError : '';
  const requestsStaleError = requestState.ownerKey === ownerKey ? requestState.staleError : '';
  const requestsLoading = requests === null && !requestsInitialError;
  const paymentResults = paymentState.ownerKey === ownerKey ? paymentState.results : {};
  const busyPayment = paymentState.ownerKey === ownerKey ? paymentState.busyId : null;
  const requestsNextCursor = requestState.ownerKey === ownerKey ? requestState.nextCursor : null;
  const missingBookingId = missingState.ownerKey === ownerKey && !missingState.dismissed
    ? missingState.id
    : null;

  // Launch Razorpay checkout at most once per submitted online booking.
  useEffect(() => {
    if (!submitted || !location.state?.openCheckout || section !== 'current') return;
    const checkoutKey = `${ownerKey}:${submitted.id}`;
    if (consumedCheckout.current === checkoutKey) return;
    consumedCheckout.current = checkoutKey;
    navigate(`${location.pathname}${location.search}${location.hash}`, {
      replace: true,
      state: { ...location.state, openCheckout: false }
    });
    act(submitted.id, true);
  }, [ownerKey, section, submitted, location.state, location.pathname, location.search, location.hash, navigate]);

  // Unified legacy hash reconciliation after requests finish loading.
  useEffect(() => {
    if (!requests) return;
    const hashKey = `${ownerKey}:${section}:${location.hash}`;
    const outcome = reconcileCustomerHash({
      hash: location.hash,
      section,
      searchParams,
      requests,
      submitted
    });

    if (outcome.clearMissing) {
      setMissingState((current) => (
        current.ownerKey === ownerKey && current.id != null
          ? { ownerKey, id: null, dismissed: false }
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
      setMissingState({ ownerKey, id: outcome.id, dismissed: false });
      return;
    }

    if (outcome.action === 'focus') {
      if (reconciledHashRef.current === hashKey) return;
      const target = document.getElementById(`booking-${outcome.id}`);
      if (!target) return;
      reconciledHashRef.current = hashKey;
      target.scrollIntoView({ block: 'center' });
      target.focus({ preventScroll: true });
    }
  }, [ownerKey, section, location.pathname, location.hash, location.state, searchParams, requests, submitted, navigate]);

  const activeCount = requests ? requests.filter((request) => !isFinished(request)).length : 0;
  const retryRequests = () => setReloadTick((value) => value + 1);
  const payment = { results: paymentResults, act, busy: busyPayment };

  const contactsInitialError = contactsState.contacts === null && contactsState.failed;

  const navigation = (
    <>
      <NavLink to="/dashboard/customer" end>
        <Calendar size={18} /> {t('nav.overview')}
      </NavLink>
      <NavLink to="/dashboard/customer/current">
        <Inbox size={18} /> {t('nav.currentBookings')}
        {activeCount > 0 && (
          <span className="admin-nav__count" aria-label={`${activeCount} ${t('customerShell.activeWord')}`}>{activeCount}</span>
        )}
      </NavLink>
      <NavLink to="/dashboard/customer/history">
        <Check size={18} /> {t('nav.bookingHistory')}
      </NavLink>
      <NavLink to="/dashboard/customer/contacts">
        <Users size={18} /> {t('nav.savedContacts')}
      </NavLink>
      <NavLink to="/dashboard/customer/profile">
        <Users size={18} /> {t('nav.profile')}
      </NavLink>
    </>
  );

  const greeting = customerGreeting(user?.displayName);

  return (
    <DashboardLayout
      user={user}
      workspace={t('workspace.bookings')}
      roleLabel={t('role.customer')}
      variant="customer"
      greeting={greeting}
      title={meta.title}
      intro={meta.intro}
      action={
        <>
          {section && (
            <Link to="/dashboard/customer" className="btn btn--ghost btn--small customer-back-pill">
              {t('nav.overview')}
            </Link>
          )}
          <Link to="/book" className="btn dashboard-primary customer-cta-pill">
            {t('customerShell.bookAService')} <ArrowRight size={17} />
          </Link>
        </>
      }
      navigation={navigation}
      onSignOut={onSignOut}
    >
      {missingBookingId != null && (
        <div className="dashboard-feedback customer-missing-notice" role="status">
          <p className="alert">
            {t('customerShell.bookingWord')} #{missingBookingId} {t('employeeShell.notFoundTail')}
          </p>
          <button
            type="button"
            className="btn btn--ghost btn--small"
            onClick={() => setMissingState({ ownerKey, id: missingBookingId, dismissed: true })}
            aria-label={t('customerShell.dismissMissingBooking')}
          >
            <Close size={14} /> {t('common.dismiss')}
          </button>
        </div>
      )}

      {requestsStaleError && (
        <div className="dashboard-feedback customer-stale-notice">
          <p className="alert" role="alert">
            {requestsStaleError} Showing your last loaded bookings.
          </p>
          <button type="button" className="btn btn--ghost btn--small" onClick={retryRequests}>
            {t('common.tryAgain')}
          </button>
        </div>
      )}

      {!section && (
        <CustomerOverview
          requests={requests}
          requestsLoading={requestsLoading}
          requestsInitialError={requestsInitialError}
          onRetryRequests={retryRequests}
          contacts={contactsState.contacts}
          contactsLoading={contactsState.loading}
          contactsInitialError={contactsInitialError}
          contactsErrorMessage={contactsState.errorMessage}
          onRetryContacts={contactsState.refresh}
        />
      )}

      {section === 'current' && (
        <CurrentBookingsPanel
          requests={requests}
          submitted={submitted}
          initialError={requestsInitialError}
          onRetry={retryRequests}
          payment={payment}
          token={token}
        />
      )}

      {section === 'history' && (
        <HistoryBookingsPanel
          requests={requests}
          initialError={requestsInitialError}
          onRetry={retryRequests}
          payment={payment}
          token={token}
          hasMoreRequests={Boolean(requestsNextCursor)}
          loadingMoreRequests={loadingMoreRequests}
          onLoadMoreRequests={loadMoreRequests}
        />
      )}

      {section === 'contacts' && (
        <ContactsPanel contactsState={contactsState} />
      )}

      {section === 'profile' && (
        <ProfilePanel user={user} />
      )}
      <Toasts toasts={toasts} onDismiss={dismissToast} />
    </DashboardLayout>
  );
}
