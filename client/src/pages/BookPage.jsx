import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api, bookingQuote, formatDuration, formatQuantity, formatRate } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { useAreas } from '../useAreas.js';
import { useServices } from '../useServices.js';
import { normalizeRiderPhone, structuredTripFields } from '../../../shared/driver-trip.mjs';
import { formatDistanceRate } from '../driverBooking.js';
import DriverTripFields from '../components/booking/DriverTripFields.jsx';
import { changedTerms, reviewTerms, selectedCategory, syncDriverDraft, tripPayload } from '../components/booking/driverDraft.js';
import LoginDialog from '../components/LoginDialog.jsx';
import ServiceFields from '../components/ServiceFields.jsx';
import VehicleFields from '../components/booking/VehicleFields.jsx';
import { syncVehicleDraft, vehiclePayload, VEHICLE_GROUPS } from '../components/booking/vehicleDraft.js';
import BookingRecovery from '../components/booking/BookingRecovery.jsx';
import { readPendingBooking, savePendingBooking, submitSavedBooking } from '../components/booking/checkoutDraft.js';
import Review from '../components/booking/Review.jsx';
import ServicePicker from '../components/booking/ServicePicker.jsx';
import StepBar from '../components/booking/StepBar.jsx';
import { buildSteps, clearDraft, readDraftFor, saveDraft } from '../components/booking/steps.js';
import {
  basicRiderPayload, detachRider, resolveRider, RIDER_CONTACT, RIDER_SELF, validateRider, withRider
} from '../components/booking/riderDraft.js';
import RiderFields from '../components/booking/RiderFields.jsx';
import { useTripContacts } from '../components/booking/useTripContacts.js';
import { ArrowRight, Cash, Check, PaymentCard, Phone } from '../components/Icons.jsx';

const EMPTY_ANSWERS = {};
const RIDER_CONTACT_PREFIX = 'driverBooking.trip.riderContact.';
const RIDER_CITY_KEY = `${RIDER_CONTACT_PREFIX}city`;

function restoreAnswers(draft) {
  if (draft.slug !== 'driver-assist') return draft.answers;
  const { transmission, contact_phone, ...answers } = draft.answers ?? {};
  return answers;
}

function ServiceSummary({ service, quote, distanceRate }) {
  return (
    <aside className="book__aside">
      <figure className="book__photo">
        <img src={service.imageUrl} alt="" width="1200" height="800" />
        <figcaption>
          <span>{service.category}</span>
          <strong>{service.name}</strong>
        </figcaption>
      </figure>
      <div className="book__info">
        <p>{service.description}</p>
        <dl className="book__facts">
          <div>
            <dt>{service.bookingQuantity ? 'Minimum booking' : 'Booking length'}</dt>
            <dd>{service.bookingQuantity
              ? formatQuantity(service.bookingQuantity.min, service.rateUnit)
              : formatDuration(service.durationMinutes)}
            </dd>
          </div>
          <div>
            <dt>Rate</dt>
            <dd>
              {formatRate(service.rateAmount)} / {service.rateUnit}
            </dd>
          </div>
          {quote && (
            <div>
              <dt>{service.driverBookingMode === 'structured' && !service.checkout ? 'Hourly subtotal' : 'Booking total'}</dt>
              <dd>{formatRate(quote.priceAmount)}</dd>
            </div>
          )}
          {distanceRate != null && (
            <div><dt>Distance rate</dt><dd>{formatDistanceRate(distanceRate)}</dd></div>
          )}
        </dl>
        {distanceRate != null && <p className="hint">Dispatch will confirm the total by phone or message.</p>}
        {service.includes.length > 0 && (
          <ul className="includes">
            {service.includes.map((item) => (
              <li key={item}>
                <Check />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="book__help">
          <Phone /> Need help? Call <a href="tel:+914012345678">+91 40 1234 5678</a>
        </p>
      </div>
    </aside>
  );
}

// The booking flow. The page being shown is in the address (?step=), so the browser's
// back and forward buttons move through it.
function BookingFlow({ services, areas, onPending, onBooked, recoveredFailure }) {
  const { token, user, signOut, refreshAccount } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const customerId = user?.role === 'customer' ? user.id : null;
  const accountPhone = user?.role === 'customer' ? normalizeRiderPhone(user.phone) : undefined;

  const [draft] = useState(() => readDraftFor(customerId, {
    services,
    accountPhone: user?.role === 'customer' ? user.phone : null
  }));
  const [areaId, setAreaId] = useState(draft.areaId || '');
  const [rider, setRider] = useState(() => {
    const draftService = services.find((entry) => entry.slug === draft.slug) || services[0];
    return draft.rider ? resolveRider(draft.rider, draftService) : null;
  });
  const [entries, setEntries] = useState(() => {
    const restored = draft.slug ? restoreAnswers(draft) ?? EMPTY_ANSWERS : EMPTY_ANSWERS;
    return {
      [draft.slug]: {
        answers: restored,
        selfPhone: draft.selfPhone ?? '',
        quantity: draft.quantity, driver: draft.driver, vehicle: draft.vehicle, paymentMethod: draft.paymentMethod
      }
    };
  });
  const [progress, setProgress] = useState({ slug: draft.slug, index: draft.reached || 0 });
  const [errors, setErrors] = useState(recoveredFailure?.details ?? {});
  const [problem, setProblem] = useState(() => recoveredFailure && {
    step: recoveredFailure.details?.selfPhone ? 'details' : 'review',
    message: recoveredFailure.message,
    code: recoveredFailure.code
  });
  const [sending, setSending] = useState(false);
  const [askLogin, setAskLogin] = useState(false);
  const [accountRefreshFailed, setAccountRefreshFailed] = useState(false);
  const [serviceUpdates, setServiceUpdates] = useState({});
  const contactsState = useTripContacts({ token, customerId });

  const named = services.find((entry) => entry.slug === params.get('service'));
  const baseService = named || services.find((entry) => entry.slug === draft.slug) || services[0];
  const service = serviceUpdates[baseService.slug] ?? baseService;
  const {
    answers = EMPTY_ANSWERS, selfPhone = '', quantity = service.bookingQuantity?.min ?? 1,
    driver: savedDriver, vehicle: savedVehicle, paymentMethod
  } = entries[service.slug] || {};
  const settings = service.driverBookingSettings;
  const options = service.driverVehicleOptions;
  const vehicle = useMemo(() => syncVehicleDraft(savedVehicle, options, service.rateAmount),
    [savedVehicle, options, service.rateAmount]);
  const ratePending = vehicle?.ratePending;
  const needsVehicle = options && Object.keys(VEHICLE_GROUPS).some((key) =>
    !vehicle.selections[key] || vehicle.pending[key]);
  const homeDate = params.get('date');
  const rawDriver = useMemo(() => {
    if (service.driverBookingMode !== 'structured') return null;
    return settings === savedDriver?.settings && !homeDate
      ? savedDriver
      : syncDriverDraft(savedDriver, answers, settings, homeDate);
  }, [service.driverBookingMode, savedDriver, answers, settings, homeDate]);
  const unavailable = service.driverBookingMode === 'unavailable';
  const riderValue = resolveRider(rider, service);
  // The rider copy on the structured snapshot follows the Details choice. A saved
  // contact no longer on the account list keeps its copied details as This trip only.
  const driver = useMemo(
    () => (rawDriver ? withRider(rawDriver, riderValue) : rawDriver),
    [rawDriver, riderValue]
  );
  const quote = bookingQuote(service, quantity);
  const category = selectedCategory(driver);
  const checkout = service.checkout;
  const terms = driver && reviewTerms(quote, category, category?.ratePerKmPaise, checkout?.terms);
  const onlineAvailable = Boolean(checkout?.methods.includes('online') && quote &&
    quote.priceAmount * 100 >= 100 && quote.priceAmount * 100 <= checkout.onlineMaxAmountPaise);
  const reviewedQuote = driver?.reviewed && !changedTerms(driver.reviewed, terms) ? driver.reviewed.quote : quote;
  const previousReview = driver?.previousReview ?? (changedTerms(driver?.reviewed, terms) ? driver.reviewed : null);
  const steps = buildSteps(service, areas);
  const last = steps.length - 1;

  // Arriving with a service already chosen (from another page) starts at the second step.
  const defaultPlanner = services.length === 1 && service.slug === 'driver-assist' &&
    (driver || unavailable) && !params.has('service') && !params.has('step');
  const opening = named || defaultPlanner ? 1 : 0;
  const reached = Math.min(last, Math.max(progress.slug === service.slug ? progress.index : 0, opening));
  const wanted = params.get('step') ? steps.findIndex((entry) => entry.id === params.get('step')) : opening;
  const current = Math.max(0, Math.min(wanted, reached));
  const step = steps[current];

  const inFlight = useRef(false);
  const formRef = useRef(null);
  const headingRef = useRef(null);
  const shownStep = useRef(step.asksTrip ? null : step.id);
  const visit = useRef(location.key);
  visit.current = location.key;
  const mounted = useRef(true);
  const customerIdRef = useRef(customerId);
  customerIdRef.current = customerId;
  useEffect(() => () => { mounted.current = false; }, []);

  function updateEntry(update) {
    setEntries((entered) => ({ ...entered, [service.slug]: update(entered[service.slug] || {}) }));
  }

  useEffect(() => {
    if (vehicle !== savedVehicle) updateEntry((entry) => entry.vehicle === savedVehicle ? { ...entry, vehicle } : entry);
  }, [vehicle, savedVehicle, service.slug]);

  function setAnswer(key, value) {
    updateEntry((entry) => ({ ...entry, answers: { ...entry.answers, [key]: value } }));
  }

  // An area or date picked on the home page fills the form, then leaves the address.
  useEffect(() => {
    const area = params.get('area');
    const date = params.get('date');
    if (unavailable || (!area && !date)) return;
    if (areas.some(({ id }) => String(id) === area)) setAreaId(area);
    const dateField = service.formFields.find((field) => field.type === 'date');
    if (date && settings) {
      updateEntry((entry) => ({
        ...entry, driver: syncDriverDraft(entry.driver, entry.answers ?? EMPTY_ANSWERS, settings, date)
      }));
    }
    else if (date && dateField) setAnswer(dateField.key, date);
    setParams(
      (next) => {
        next.delete('area');
        next.delete('date');
        return next;
      },
      { replace: true }
    );
  }, [params, service, setParams, settings, unavailable, areas]);

  useEffect(() => {
    if (unavailable || customerId == null) return;
    saveDraft({
      slug: service.slug, areaId, answers, selfPhone, quantity, reached, ownerId: customerId,
      driver: driver ?? savedDriver, rider: riderValue, vehicle, paymentMethod
    });
  }, [service.slug, areaId, answers, selfPhone, quantity, reached, customerId, driver, riderValue, savedDriver, vehicle, unavailable, paymentMethod]);

  // The contact list refreshes on Details entry and whenever the window regains focus.
  const onDetails = step.id === 'details';
  useEffect(() => {
    if (!onDetails || customerId == null) return undefined;
    contactsState.refresh();
    const refresh = () => contactsState.refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [onDetails, customerId]);

  // Once the current account's list has loaded, a selected ID that is absent keeps
  // its copied rider as This trip only. A list that failed to load proves nothing.
  useEffect(() => {
    if (!rider?.contactId || !contactsState.contacts) return;
    if (contactsState.contacts.some(({ id }) => id === rider.contactId)) return;
    setRider((current) => (current?.contactId === rider.contactId ? detachRider(current) : current));
  }, [contactsState.contacts, rider?.contactId]);

  function focusProblem() {
    if (problem?.code === 'restore_rider_city') {
      const city = formRef.current?.querySelector('[id="rider-city"], [id$="-city"]');
      if (city) {
        city.scrollIntoView({ block: 'center' });
        city.focus({ preventScroll: true });
        return true;
      }
    }
    const field = formRef.current?.querySelector('[data-invalid="true"]');
    if (!field) return false;
    field.scrollIntoView({ block: 'center' });
    field.querySelector('input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)')?.focus({ preventScroll: true });
    return true;
  }

  // After moving to another page, put the reader at its start (or at the field to fix).
  useEffect(() => {
    if (shownStep.current === step.id) return;
    shownStep.current = step.id;
    setAskLogin(false);
    if (focusProblem()) return;
    headingRef.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }, [step.id]);

  function go(index, { replace = false, slug = service.slug } = {}) {
    setParams(
      (next) => {
        next.set('service', slug);
        next.set('step', steps[index].id);
        return next;
      },
      { replace, state: replace ? location.state : { from: step.id } }
    );
  }

  function goBack() {
    // If the previous history entry is the previous step, really go back to it.
    if (location.state?.from === steps[current - 1].id) navigate(-1);
    else go(current - 1, { replace: true });
  }

  function chooseService(slug) {
    setErrors({});
    setProblem(null);
    // A different service asks different questions, so later steps must be revisited.
    if (slug !== service.slug) setProgress({ slug, index: 0 });
    setParams(
      (next) => {
        next.set('service', slug);
        next.set('step', 'service');
        return next;
      },
      { replace: true }
    );
  }

  const booking = () => ({
    serviceId: service.id,
    areaId: areaId ? Number(areaId) : undefined,
    quantity: checkout && quantity !== '' ? Number(quantity) : quantity,
    answers: Object.fromEntries(
      Object.entries(answers).filter(([key]) => key !== 'contact_phone' && (!driver || !structuredTripFields.has(key)))
    ),
    ...(!driver && { rider: basicRiderPayload(riderValue) })
  });

  const clearError = (key) => {
    setProblem(null);
    setErrors((shown) => {
      const cleared = Object.keys(shown).filter((field) => field === key ||
        (key === 'driverBooking.rider' && field.startsWith(RIDER_CONTACT_PREFIX)) ||
        (key === 'rider' && field.startsWith('rider.')));
      if (!cleared.length) return shown;
      const next = { ...shown };
      for (const field of cleared) delete next[field];
      return next;
    });
  };

  function advance() {
    const next = current + 1;
    setErrors({});
    setProblem(null);
    setProgress({ slug: service.slug, index: Math.max(reached, next) });
    go(next);
  }

  // The rider now lives on Details, so its trip keys belong there, not to Location.
  const ownsError = (page, key) => page.keys.includes(key) ||
    (page.asksTrip && key.startsWith('driverBooking.') && !key.startsWith(RIDER_CONTACT_PREFIX)) ||
    (page.asksRider && (key === 'rider' || key === 'selfPhone' || key.startsWith('rider.') || key.startsWith(RIDER_CONTACT_PREFIX))) ||
    (page.asksVehicle && key.startsWith('vehicle.'));

  async function refreshVerifiedAccount() {
    const ownerAtStart = customerIdRef.current;
    setAccountRefreshFailed(false);
    try {
      const refreshed = await refreshAccount();
      if (!mounted.current || customerIdRef.current !== ownerAtStart || !refreshed) return;
      if (normalizeRiderPhone(refreshed.phone)) {
        clearError('selfPhone');
      } else {
        window.requestAnimationFrame(focusProblem);
      }
    } catch {
      if (mounted.current && customerIdRef.current === ownerAtStart) setAccountRefreshFailed(true);
    }
  }

  useEffect(() => {
    if (!recoveredFailure?.details?.selfPhone) return;
    showProblem(
      { message: recoveredFailure.message, code: recoveredFailure.code, details: recoveredFailure.details },
      { replace: true }
    );
    refreshVerifiedAccount();
  }, []);

  // Shows the server's complaints, on whichever page holds the first of them.
  function showProblem(failure, navigation) {
    const details = failure.details || {};
    const found = steps.findIndex((entry) => Object.keys(details).some((key) => ownsError(entry, key)));
    const target = found < 0 ? current : found;
    setErrors(details);
    setProblem({ step: steps[target].id, message: failure.message, code: failure.code });
    if (target !== current) go(target, navigation);
    else window.requestAnimationFrame(focusProblem);
  }

  function changeDriver(update) {
    updateEntry((entry) => ({ ...entry, driver: update(entry.driver?.settings === settings ? entry.driver : driver) }));
  }

  function requireLocation(nextDriver, navigation) {
    const details = Object.fromEntries(nextDriver.pending.map((key) => [
      `driverBooking.${key}`,
      key === 'pickupPin' ? 'Review your pickup details.' : nextDriver.choices[key]
        ? 'This option changed. Confirm it or choose another.'
        : 'Your previous option is unavailable. Choose again.'
    ]));
    showProblem({ message: 'Check the updated booking options.', details }, navigation);
  }

  function requireVehicle(draft, navigation) {
    const details = {};
    for (const key of Object.keys(VEHICLE_GROUPS)) {
      if (!draft.selections[key] || draft.pending[key]) details[`vehicle.${key}Id`] = 'Select or confirm a choice.';
    }
    showProblem({ message: 'Check your vehicle choices.', details }, navigation);
  }

  function changeVehicle(key, choice) {
    const pending = { ...vehicle.pending };
    delete pending[key];
    updateEntry((entry) => ({
      ...entry,
      vehicle: { ...vehicle, pending, selections: choice
        ? { ...vehicle.selections, [key]: { id: choice.id, label: choice.label } }
        : vehicle.selections }
    }));
    clearError(`vehicle.${key}Id`);
  }

  function saveReview(nextDriver, checked, previous = null) {
    updateEntry((entry) => ({ ...entry, driver: { ...nextDriver, reviewed: checked, previousReview: previous } }));
  }

  async function runBooking(activeToken, activeUser) {
    if (inFlight.current) return;
    if (step.id === 'service') {
      advance();
      return;
    }
    if (unavailable || !options) return;
    if (needsVehicle && (!driver || Object.keys(vehicle.pending).length > 0)) {
      requireVehicle(vehicle);
      return;
    }
    if (step.id === 'review' && ratePending) return;
    if (step.id === 'review' && checkout && !paymentMethod) {
      showProblem({ message: 'Choose how to pay.', details: { paymentMethod: 'Choose a payment method.' } });
      return;
    }
    if (driver?.pending.length) {
      requireLocation(driver);
      return;
    }

    const reviewing = step.id === 'review';
    if (step.asksRider || reviewing) {
      // The Details rider must be complete before continuing past Details or submitting.
      const riderProblems = validateRider(riderValue, {
        structured: Boolean(driver),
        accountPhone: user?.role === 'customer' ? user.phone : null,
        selfPhone
      });
      if (Object.keys(riderProblems).length) {
        showProblem({ message: 'Check the rider details.', details: riderProblems });
        return;
      }
      if (riderValue.kind === RIDER_CONTACT && !riderValue.copy) {
        showProblem({ message: 'Check the rider details.', details: driver
          ? { [`${RIDER_CONTACT_PREFIX}name`]: 'Choose a saved contact or add a rider.' }
          : { 'rider.name': 'Choose a saved contact or add a rider.' } });
        return;
      }
    }

    const startedOn = visit.current;
    const stillHere = () => visit.current === startedOn;
    const enteringReview = current + 1 === last;
    const request = booking();
    const tokenForSend = activeToken || (user?.role === 'customer' ? token : null);
    const actionOwner = (activeUser ?? user)?.role === 'customer' ? (activeUser ?? user).id : null;
    let nextRider = riderValue;
    let nextDriver = driver ? withRider(driver, nextRider) : driver;
    let nextVehicle = vehicle;
    let nextRate = service.rateAmount;
    let nextQuote = quote;
    let nextCheckout = checkout;
    async function refreshService() {
      let latestServices;
      try {
        ({ services: latestServices } = await api('/services'));
      } catch {
        if (stillHere()) setProblem({
          step: step.id, message: 'The current booking settings did not load.', code: 'booking_settings_load_failed'
        });
        return null;
      }
      if (!stillHere()) return null;
      const latest = latestServices.find(({ id }) => id === service.id);
      if (!latest) throw new Error('That service is no longer offered.');
      setServiceUpdates((current) => ({ ...current, [service.slug]: latest }));
      return latest;
    }

    inFlight.current = true;
    setSending(true);
    setAskLogin(false);
    setProblem(null);

    try {
      const needsSelfPhone = nextRider.kind === RIDER_SELF && !accountPhone;
      const trimmedSelfPhone = typeof selfPhone === 'string' ? selfPhone.trim() : '';
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const currentRequest = {
          ...request,
          ...(!nextDriver && { rider: basicRiderPayload(nextRider) }),
          ...(needsSelfPhone && trimmedSelfPhone && { selfPhone: trimmedSelfPhone }),
          vehicle: vehiclePayload(nextVehicle, nextRate),
          ...(nextDriver && { driverBooking: tripPayload(nextDriver) }),
          ...(nextCheckout && {
            pricingVersion: nextCheckout.pricingVersion,
            checkoutTerms: nextCheckout.terms,
            quantity: request.quantity === '' ? '' : Number(request.quantity),
            ...(reviewing && { paymentMethod })
          })
        };
        try {
          const checked = await api('/booking/check', {
            method: 'POST',
            ...(tokenForSend && { token: tokenForSend }),
            ...(actionOwner != null && { headers: { 'X-Booking-Customer-Id': String(actionOwner) } }),
            body: JSON.stringify(reviewing && (!nextDriver || nextCheckout) ? { ...currentRequest, quote: nextQuote } : currentRequest)
          });
          if (!stillHere()) return;
          if (checked.driverVehicleOptions) {
            setServiceUpdates((updates) => ({
              ...updates,
              [service.slug]: { ...(updates[service.slug] ?? service), driverVehicleOptions: checked.driverVehicleOptions,
                ...(checked.driverBookingSettings && { driverBookingSettings: checked.driverBookingSettings })
              }
            }));
          }
          const checkedTerms = nextDriver && reviewTerms(checked.quote, selectedCategory(nextDriver), checked.ratePerKmPaise, checked.checkout?.terms);
          if (reviewing && changedTerms(terms, checkedTerms)) {
            // The hourly setup can change without a booking settings revision.
            if (!await refreshService()) return;
            saveReview(nextDriver, checkedTerms, previousReview ?? terms);
            setProblem({ step: 'review', message: 'Review the current booking terms and try again.' });
            return;
          }

          if (!reviewing) {
            if (enteringReview && nextDriver) {
              if (changedTerms(reviewTerms(nextQuote, selectedCategory(nextDriver), undefined, nextCheckout?.terms), checkedTerms) && !await refreshService()) return;
              saveReview(nextDriver, checkedTerms, previousReview ??
                (changedTerms(driver?.reviewed, checkedTerms) ? driver.reviewed : null));
            }
            advance();
            return;
          }

          if (nextDriver) saveReview(nextDriver, checkedTerms);
          if (!tokenForSend) {
            setAskLogin(true);
            return;
          }

          const ownerId = actionOwner;
          const reviewed = {
            ...currentRequest,
            quote: checked.quote,
            ...(nextDriver && !nextCheckout && { ratePerKmPaise: checked.ratePerKmPaise })
          };
          let result;
          if (nextCheckout) {
            const pending = savePendingBooking(reviewed, ownerId);
            try {
              result = await submitSavedBooking(pending, tokenForSend);
            } catch (failure) {
              if (failure.bookingRejected) throw failure;
              if ([401, 403].includes(failure.status)) signOut();
              onPending(pending);
              return;
            }
          } else {
            result = await api('/customer/requests', {
              method: 'POST', token: tokenForSend, body: JSON.stringify(reviewed),
              headers: { 'X-Booking-Customer-Id': String(ownerId) }
            });
          }
          onBooked(result.request, ownerId);
          return;
        } catch (failure) {
          if (!stillHere()) return;
          if (['booking_checkout_changed', 'booking_client_outdated'].includes(failure.code)) {
            const latest = await refreshService();
            if (!latest) return;
            updateEntry((entry) => ({ ...entry, paymentMethod: undefined }));
            showProblem({ message: 'Booking checkout changed. Review the current terms before booking.' });
            return;
          }
          if (failure.code === 'driver_booking_unconfigured') {
            setServiceUpdates((updates) => ({
              ...updates, [service.slug]: { ...service, driverBookingMode: 'unavailable' }
            }));
            return;
          }
          if (['driver_vehicle_terms_changed', 'driver_booking_review_required'].includes(failure.code)) {
            const latest = await refreshService();
            if (!latest?.driverVehicleOptions) return;
            if ((latest.driverBookingMode === 'structured') !== Boolean(nextDriver)) {
              showProblem({ message: 'Reload to use the current Driver Assist booking form.', code: 'booking_client_outdated' });
              return;
            }
            nextRate = latest.rateAmount;
            nextCheckout = latest.checkout;
            nextVehicle = syncVehicleDraft(nextVehicle, latest.driverVehicleOptions, nextRate);
            updateEntry((entry) => ({ ...entry, quantity, vehicle: nextVehicle }));
            nextQuote = bookingQuote(latest, quantity);
            let changed = false;
            if (nextDriver) {
              nextDriver = syncDriverDraft(nextDriver, answers, latest.driverBookingSettings);
              const updatedTerms = reviewTerms(nextQuote, selectedCategory(nextDriver), undefined, nextCheckout?.terms);
              const before = reviewing ? terms : driver?.reviewed;
              changed = changedTerms(before, updatedTerms);
              saveReview(nextDriver, updatedTerms, changed ? previousReview ?? before : previousReview);
            }
            if (Object.keys(nextVehicle.pending).length || Object.keys(VEHICLE_GROUPS).some((key) => !nextVehicle.selections[key])) {
              requireVehicle(nextVehicle);
              return;
            }
            if (nextDriver?.pending.length) {
              requireLocation(nextDriver);
              return;
            }
            if (!nextQuote) {
              showProblem({
                message: 'The minimum or maximum booking length changed.',
                details: { bookingQuantity: 'Choose a booking length within the updated limits.' }
              });
              return;
            }
            if (reviewing && (changed || nextVehicle.ratePending)) {
              setProblem({ step: 'review', message: 'Review the current booking terms before sending.' });
              return;
            }
            continue;
          }
          if (failure.details?.paymentMethod) {
            await refreshService();
            if (stillHere()) showProblem(failure);
          } else if (failure.details?.bookingQuantity && (reviewing || enteringReview || step.asksQuantity)) {
            if (!await refreshService()) return;
            updateEntry((entry) => ({ ...entry, quantity }));
            showProblem(failure);
          } else if (failure.status === 401 || failure.status === 403) {
            signOut();
            setAskLogin(true);
          } else if (failure.status === 400 && failure.details?.selfPhone && (step.asksRider || reviewing)) {
            showProblem(failure);
            refreshVerifiedAccount();
          } else if (!reviewing && failure.details && !(enteringReview && nextDriver)) {
            const own = Object.entries(failure.details).filter(([key]) => ownsError(step, key));
            if (own.length) {
              showProblem({ message: 'Check the highlighted fields.', details: Object.fromEntries(own) });
            } else advance();
          } else showProblem(failure);
          return;
        }
      }
      showProblem({ message: 'Booking settings changed again. Try once more to check the current terms.' });
    } catch (failure) {
      if (stillHere()) showProblem(failure);
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    runBooking();
  }

  useEffect(() => {
    if (unavailable || step.id === 'service' || step.asksTrip) return;
    const where = steps.findIndex((page) => page.asksVehicle || page.asksTrip);
    if (current <= where || where < 0) return;
    const navigation = { replace: true };
    if (driver?.pending.length) requireLocation(driver, navigation);
    else if (needsVehicle) requireVehicle(vehicle, navigation);
    else if (driver && step.id === 'review' && !quote) {
      showProblem({ message: 'Check your booking length.', details: { bookingQuantity: 'Choose a booking length within the current limits.' } });
    }
  }, [step.id, step.asksTrip, current, unavailable, driver?.pending, needsVehicle, vehicle, Boolean(quote)]);

  const areaName = areas.find((area) => String(area.id) === String(areaId))?.name;
  const choosing = step.id === 'service';
  const showUnavailable = unavailable && !choosing;

  const pickupArea = step.asksArea && (
    <div className="field" data-invalid={errors.areaId ? 'true' : 'false'}>
      <label htmlFor="answer-area">{driver ? 'Pickup area' : 'Your area'}</label>
      <select
        id="answer-area"
        required
        aria-invalid={errors.areaId ? 'true' : 'false'}
        aria-describedby={errors.areaId ? 'answer-area-error' : undefined}
        value={areaId}
        onChange={(event) => {
          setAreaId(event.target.value);
          clearError('areaId');
        }}
      >
        <option value="">Choose your area…</option>
        {areas.map((area) => (
          <option key={area.id} value={area.id}>
            {area.name}
          </option>
        ))}
      </select>
      {errors.areaId && (
        <p className="field__error" id="answer-area-error">
          {errors.areaId}
        </p>
      )}
    </div>
  );

  return (
    <>
      <StepBar
        steps={steps}
        current={current}
        reached={reached}
        onSelect={(index) => {
          if (inFlight.current) return;
          setProblem(null);
          if (index !== current) go(index);
        }}
      />

      <div className={`book__grid${choosing ? ' book__grid--wide' : ''}`}>
        <form className="book__panel" onSubmit={handleSubmit} ref={formRef} noValidate>
          <p className="book__count">
            Step {current + 1} of {steps.length}
            {!choosing && ` · ${service.name}`}
          </p>
          <h2 className="book__heading" ref={headingRef} tabIndex={-1}>
            {step.heading}
          </h2>

          {showUnavailable && (
            <p className="alert" role="alert">Driver Assist booking is temporarily unavailable</p>
          )}
          {!showUnavailable && (
            <fieldset className="book__controls" disabled={sending}>
              {choosing && (
                <ServicePicker services={services} selected={service.slug} onChoose={chooseService} />
              )}

              {!step.asksTrip && pickupArea}

              {step.asksTrip && driver && (
                <DriverTripFields
                  driver={driver}
                  checkout={Boolean(checkout)}
                  serviceId={service.id}
                  areaId={areaId ? Number(areaId) : undefined}
                  pickupArea={pickupArea}
                  errors={errors}
                  onChoice={(group, value) => {
                    changeDriver((data) => ({
                      ...data, choices: { ...data.choices, [group]: value },
                      ...(group === 'tripArea' && { reviewed: undefined, previousReview }),
                      pending: data.pending.filter((key) => key !== group)
                    }));
                    clearError(`driverBooking.${group}`);
                  }}
                  onTrip={(key, value, path) => {
                    changeDriver((data) => ({
                      ...data, trip: { ...data.trip, [key]: value },
                      ...(key === 'pickupAddress' && { pin: undefined })
                    }));
                    clearError(`driverBooking.trip.${path}`);
                  }}
                  onPickup={(pickupAddress, pin) => {
                    changeDriver((data) => ({
                      ...data, pin, trip: { ...data.trip, pickupAddress },
                      pending: pin ? data.pending.filter((key) => key !== 'pickupPin') : data.pending
                    }));
                    if (pin) clearError('driverBooking.trip.pickupAddress');
                    clearError('driverBooking.pickupPin');
                  }}
                  onConfirm={(key) => {
                    changeDriver((data) => ({ ...data, pending: data.pending.filter((item) => item !== key) }));
                    clearError(`driverBooking.${key}`);
                  }}
                />
              )}

              {step.asksVehicle && (
                <VehicleFields options={options} vehicle={vehicle} errors={errors}
                  onSelect={changeVehicle} onConfirm={changeVehicle} />
              )}

              {step.asksRider && (
                <RiderFields
                  rider={riderValue}
                  service={service}
                  errors={errors}
                  accountPhone={user?.role === 'customer' ? user.phone : null}
                  selfPhone={selfPhone}
                  onSelfPhoneChange={(value) => {
                    updateEntry((entry) => ({ ...entry, selfPhone: value }));
                    clearError('selfPhone');
                  }}
                  accountRefreshFailed={accountRefreshFailed}
                  onRetryAccount={refreshVerifiedAccount}
                  contacts={contactsState.contacts}
                  loading={contactsState.loading}
                  failed={contactsState.failed}
                  busy={contactsState.busy}
                  news={contactsState.news}
                  removedNotice={contactsState.removedNotice}
                  onChange={(next) => {
                    setRider(next);
                    setAccountRefreshFailed(false);
                    for (const key of Object.keys(errors)) {
                      if (key === 'rider' || key === 'selfPhone' || key.startsWith('rider.') || key.startsWith(RIDER_CONTACT_PREFIX)) clearError(key);
                    }
                  }}
                  onRetryContacts={() => contactsState.refresh()}
                  onOpenContacts={() => contactsState.refresh()}
                  onSaveContact={(values, options) => contactsState.save(values, { id: options.id })}
                  onRemoveContact={(contactId) => contactsState.remove(contactId)}
                />
              )}

              {step.fields.length > 0 && (
                <ServiceFields
                  key={`${service.slug}-${step.id}`}
                  fields={step.fields}
                  answers={answers}
                  errors={errors}
                  onChange={(key, value) => {
                    setAnswer(key, value);
                    clearError(key);
                  }}
                />
              )}

              {step.asksQuantity && (
                <div className="field" data-invalid={errors.bookingQuantity ? 'true' : 'false'}>
                  <label htmlFor="booking-quantity">Number of {service.rateUnit}s</label>
                  <input
                    id="booking-quantity"
                    type="number"
                    inputMode="numeric"
                    min={service.bookingQuantity.min}
                    max={service.bookingQuantity.max}
                    step="1"
                    required
                    aria-invalid={Boolean(errors.bookingQuantity)}
                    aria-describedby="booking-quantity-hint"
                    value={quantity}
                    onChange={(event) => {
                      const quantity = event.target.value;
                      updateEntry((entry) => ({
                        ...entry, quantity,
                        ...(driver && { driver: { ...driver, reviewed: undefined, previousReview } })
                      }));
                      clearError('bookingQuantity');
                    }}
                  />
                  <p id="booking-quantity-hint" className={errors.bookingQuantity ? 'field__error' : 'hint'}>
                    {errors.bookingQuantity || `Minimum ${formatQuantity(service.bookingQuantity.min, service.rateUnit)}.`}
                  </p>
                </div>
              )}

              {step.id === 'review' && (
                <Review
                  service={service}
                  steps={steps}
                  areaName={areaName}
                  answers={answers}
                  quote={reviewedQuote}
                  driver={driver}
                  vehicle={vehicle}
                  ratePending={ratePending}
                  onConfirmRate={() => {
                    updateEntry((entry) => ({ ...entry, vehicle: { ...vehicle, reviewedRateAmount: service.rateAmount, ratePending: false } }));
                    setProblem(null);
                  }}
                  distanceRate={terms?.ratePerKmPaise}
                  previousReview={previousReview}
                  rider={riderValue}
                  bookerName={user?.role === 'customer' ? user.displayName : undefined}
                  accountPhone={user?.role === 'customer' ? user.phone : null}
                  selfPhone={selfPhone}
                  onEdit={(index) => go(index)}
                />
              )}

              {step.id === 'review' && checkout && (
                <fieldset className="review__group booking-payment" data-invalid={Boolean(errors.paymentMethod)}
                  aria-describedby={errors.paymentMethod ? 'booking-payment-error' : undefined}>
                  <legend>Payment method</legend>
                  <label className="booking-payment__option">
                    <input type="radio" name="paymentMethod" value="online" disabled={!onlineAvailable}
                      checked={paymentMethod === 'online'} onChange={() => {
                        updateEntry((entry) => ({ ...entry, paymentMethod: 'online' }));
                        clearError('paymentMethod');
                      }} />
                    <span className="booking-payment__icon"><PaymentCard size={20} /></span>
                    <span className="booking-payment__copy">
                      <strong>Pay online now</strong>
                      <small>{onlineAvailable ? 'Razorpay Test Mode' : 'Unavailable for this booking'}</small>
                    </span>
                  </label>
                  <label className="booking-payment__option">
                    <input type="radio" name="paymentMethod" value="offline" checked={paymentMethod === 'offline'}
                      onChange={() => {
                        updateEntry((entry) => ({ ...entry, paymentMethod: 'offline' }));
                        clearError('paymentMethod');
                      }} />
                    <span className="booking-payment__icon"><Cash size={20} /></span>
                    <span className="booking-payment__copy">
                      <strong>Pay offline</strong>
                      <small>Payment is due after the trip</small>
                    </span>
                  </label>
                  {errors.paymentMethod && <p id="booking-payment-error" className="field__error">{errors.paymentMethod}</p>}
                </fieldset>
              )}

            </fieldset>
          )}

          {problem?.step === step.id && (
            <p className="alert" role="alert">
              {problem.message}
              {problem.code === 'booking_settings_load_failed' && (
                <> <button type="button" className="text-link" onClick={() => runBooking()}>Retry</button></>
              )}
              {problem.code === 'booking_client_outdated' && (
                <> <button type="button" className="text-link" onClick={() => window.location.reload()}>Reload booking</button></>
              )}
            </p>
          )}

          <div className="book__nav">
            {current > 0 && (
              <button type="button" className="btn btn--ghost btn--large" disabled={sending} onClick={goBack}>
                Back
              </button>
            )}
            <button type="submit" className="btn btn--large book__next" disabled={sending || showUnavailable || (!choosing && !options) || (step.id === 'review' && ratePending)}>
              {step.id === 'review'
                ? sending
                  ? 'Sending…'
                  : checkout ? 'Book now' : 'Send request'
                : sending
                  ? 'Checking…'
                  : step.asksTrip ? 'Continue' : choosing && driver ? 'Next' : `Next: ${steps[current + 1].title}`}
              <ArrowRight />
            </button>
          </div>
          {step.id === 'review' && !showUnavailable && user?.role !== 'customer' && (
            <p className="book__note">You will be asked to sign in before it is sent.</p>
          )}
        </form>

        {!choosing && !showUnavailable && <ServiceSummary service={service} quote={step.id === 'review' ? reviewedQuote : quote} distanceRate={terms?.ratePerKmPaise} />}
      </div>

      {askLogin && (
        <LoginDialog serviceName={service.name} onSignedIn={runBooking} onClose={() => setAskLogin(false)} />
      )}
    </>
  );
}

export default function BookPage() {
  const navigate = useNavigate();
  const { user, checking, checkFailed, retrySessionCheck } = useAuth();
  const [pending, setPending] = useState(readPendingBooking);
  const [recoveredFailure, setRecoveredFailure] = useState(null);
  const { services, state, retry } = useServices();
  const { areas, state: areaState } = useAreas();
  const loading = state === 'loading' || areaState === 'loading';
  const failed = state === 'error' || areaState === 'error';
  const customer = user?.role === 'customer' ? user : null;

  function onBooked(request, ownerId) {
    clearDraft();
    setRecoveredFailure(null);
    setPending(null);
    navigate(`/dashboard/customer/current#booking-${request.id}`, {
      replace: true, state: { submitted: request, ownerId, openCheckout: request.paymentMethod === 'online' }
    });
  }

  function onPending(next) {
    setRecoveredFailure(null);
    setPending(next);
  }

  function onRejected(failure) {
    setRecoveredFailure(failure);
    setPending(null);
    retry();
  }

  function onEntrySignedIn() {
    // The dialog already updated the session. The gate drops away and the flow
    // mounts on the same booking address, so the normal draft and step rules apply.
  }

  // A recovered submission keeps its own sign in panel and its existing account
  // binding, so it is never gated by this entry dialog. While checking a cached
  // or cross-tab updated session, keep the form hidden until verification finishes.
  const gated = !pending && (checking || checkFailed || !customer);

  return (
    <div className="book">
      <div className="shell">
        <header className="book__head">
          <p className="eyebrow">Book a service</p>
          <h1>Tell us what you need.</h1>
        </header>

        {gated && checking && <p className="loading-note">Checking your account…</p>}

        {gated && !checking && checkFailed && (
          <div className="book__panel">
            <p className="alert" role="alert">Your account could not be checked.</p>
            <button type="button" className="btn" onClick={retrySessionCheck}>Retry</button>
          </div>
        )}

        {gated && !checking && !checkFailed && (
          <LoginDialog
            mode="entry"
            serviceName="Driver Assist"
            onSignedIn={onEntrySignedIn}
            onClose={() => navigate('/services')}
          />
        )}

        {!pending && !gated && loading && !failed && <p className="loading-note">Loading the booking form…</p>}

        {!pending && !gated && failed && (
          <p className="alert" role="alert">
            The booking form did not load.{' '}
            <button type="button" className="text-link" onClick={areaState === 'error' ? () => window.location.reload() : retry}>Retry</button>
          </p>
        )}

        {!pending && !gated && !loading && !failed && services.length === 0 && (
          <p className="loading-note">
            No services are open for booking right now.{' '}
            <Link to="/contact" className="text-link">Send us an enquiry</Link>.
          </p>
        )}

        {pending && <BookingRecovery pending={pending} onBooked={onBooked} onRejected={onRejected} />}
        {!pending && !gated && !loading && !failed && services.length > 0 && (
          <BookingFlow key={customer.id} services={services} areas={areas} onPending={onPending} onBooked={onBooked}
            recoveredFailure={recoveredFailure} />
        )}
      </div>
    </div>
  );
}
