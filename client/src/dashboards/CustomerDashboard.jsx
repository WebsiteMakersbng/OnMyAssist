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

function isAuthError(error) {
  return error?.status === 401 || (error?.status === 403 && error?.code === 'booking_account_changed');
}

export default function CustomerDashboard({ token, section = '', user, onSignOut }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { signOut, refreshAccount } = useAuth();

  const ownerKey = token && user?.id != null ? `${token}:${user.id}` : null;
  const submitted = location.state?.ownerId === user.id ? location.state.submitted : null;

  const [requestState, setRequestState] = useState({
    ownerKey: null,
    requests: null,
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

  const activeOwnerRef = useRef(ownerKey);
  activeOwnerRef.current = ownerKey;
  const inFlight = useRef(null);
  const loadRevision = useRef(0);
  const consumedCheckout = useRef(null);
  const reconciledHashRef = useRef(null);

  const handleAuthError = useCallback((failure) => {
    if (failure?.status === 401) {
      signOut();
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
    if (!expectedOwner || !expectedToken) return Promise.resolve();
    if (!force && inFlight.current != null) return Promise.resolve();
    const revision = loadRevision.current;
    return api('/customer/requests', { token: expectedToken })
      .then((data) => {
        if (activeOwnerRef.current !== expectedOwner || revision !== loadRevision.current) return;
        if (!force && inFlight.current != null) return;
        setRequestState({
          ownerKey: expectedOwner,
          requests: data.requests ?? [],
          initialError: '',
          staleError: ''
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
              staleError: loadError.message || 'Could not refresh your bookings.'
            };
          }
          return {
            ownerKey: expectedOwner,
            requests: null,
            initialError: loadError.message || 'Could not load your bookings.',
            staleError: ''
          };
        });
      });
  }, [handleAuthError]);

  useEffect(() => {
    loadRevision.current += 1;
    inFlight.current = null;
    reconciledHashRef.current = null;
    setMissingState({ ownerKey, id: null, dismissed: false });
    if (!ownerKey || !token) return undefined;
    fetchRequests(ownerKey, token, { force: true });
    const timer = window.setInterval(() => {
      fetchRequests(ownerKey, token);
    }, 15000);
    return () => {
      loadRevision.current += 1;
      window.clearInterval(timer);
    };
  }, [ownerKey, token, reloadTick, fetchRequests]);

  async function act(id, open) {
    if (inFlight.current || !ownerKey || !token) return;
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
      show(state, finish?.failed ? 'Razorpay reported a failed attempt.' : '');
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
        <Calendar size={18} /> Overview
      </NavLink>
      <NavLink to="/dashboard/customer/current">
        <Inbox size={18} /> Current bookings
        {activeCount > 0 && (
          <span className="admin-nav__count" aria-label={`${activeCount} active`}>{activeCount}</span>
        )}
      </NavLink>
      <NavLink to="/dashboard/customer/history">
        <Check size={18} /> Booking history
      </NavLink>
      <NavLink to="/dashboard/customer/contacts">
        <Users size={18} /> Saved trip contacts
      </NavLink>
    </>
  );

  const greeting = customerGreeting(user?.displayName);

  return (
    <DashboardLayout
      user={user}
      workspace="Bookings"
      roleLabel="Customer"
      variant="customer"
      greeting={greeting}
      title={meta.title}
      intro={meta.intro}
      action={
        <>
          {section && (
            <Link to="/dashboard/customer" className="btn btn--ghost btn--small customer-back-pill">
              Overview
            </Link>
          )}
          <Link to="/book" className="btn dashboard-primary customer-cta-pill">
            Book a service <ArrowRight size={17} />
          </Link>
        </>
      }
      navigation={navigation}
      onSignOut={onSignOut}
    >
      {missingBookingId != null && (
        <div className="dashboard-feedback customer-missing-notice" role="status">
          <p className="alert">
            Booking #{missingBookingId} could not be found on your account.
          </p>
          <button
            type="button"
            className="btn btn--ghost btn--small"
            onClick={() => setMissingState({ ownerKey, id: missingBookingId, dismissed: true })}
            aria-label="Dismiss missing booking notice"
          >
            <Close size={14} /> Dismiss
          </button>
        </div>
      )}

      {requestsStaleError && (
        <div className="dashboard-feedback customer-stale-notice">
          <p className="alert" role="alert">
            {requestsStaleError} Showing your last loaded bookings.
          </p>
          <button type="button" className="btn btn--ghost btn--small" onClick={retryRequests}>
            Try again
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
        />
      )}

      {section === 'history' && (
        <HistoryBookingsPanel
          requests={requests}
          initialError={requestsInitialError}
          onRetry={retryRequests}
          payment={payment}
        />
      )}

      {section === 'contacts' && (
        <ContactsPanel contactsState={contactsState} />
      )}
    </DashboardLayout>
  );
}
