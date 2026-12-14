import { t, useLocale } from '../i18n.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api, bookingQuote, formatDuration, formatQuantity, formatRate } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { useAreas } from '../useAreas.js';
import { useServices } from '../useServices.js';
import { isTripDate, normalizeRiderPhone, structuredTripFields, tripPickupWindow } from '../../../shared/driver-trip.mjs';
import { resolvePickupArea, validatePickupAreaText } from '../../../shared/pickup-area.mjs';
import DriverTripFields from '../components/booking/DriverTripFields.jsx';
import TripCategoryFields from '../components/booking/TripCategoryFields.jsx';
import { changedTerms, favoriteIdsOf, reviewTerms, selectedCategory, syncDriverDraft, syncLegacyTripCategory, tripPayload } from '../components/booking/driverDraft.js';
import FavouriteDriverDialog from '../components/booking/FavouriteDriverDialog.jsx';
import LoginDialog from '../components/LoginDialog.jsx';
import ServiceFields from '../components/ServiceFields.jsx';
import VehicleFields from '../components/booking/VehicleFields.jsx';
import { syncVehicleDraft, vehiclePayload, VEHICLE_GROUPS } from '../components/booking/vehicleDraft.js';
import BookingRecovery from '../components/booking/BookingRecovery.jsx';
import { readPendingBooking, savePendingBooking, submitSavedBooking } from '../components/booking/checkoutDraft.js';
import Review from '../components/booking/Review.jsx';
import ServicePicker from '../components/booking/ServicePicker.jsx';
import StepBar from '../components/booking/StepBar.jsx';
import {
  buildSteps, clearDraft, firstBlockingStep, isDriverAssistService, legacyReachedFor, ownsError,
  readDraft, readDraftFor, restoreDraftFor, saveDraft
} from '../components/booking/steps.js';
import {
  basicRiderPayload, detachRider, resolveRider, RIDER_CONTACT, RIDER_SELF, validateRider, withRider
} from '../components/booking/riderDraft.js';
import RiderFields from '../components/booking/RiderFields.jsx';
import { useTripContacts } from '../components/booking/useTripContacts.js';
import { ArrowRight, Cash, Clock, PaymentCard, Phone, Pin, Star } from '../components/Icons.jsx';
import './booking-review.css';

const EMPTY_ANSWERS = {};
const RIDER_CONTACT_PREFIX = 'driverBooking.trip.riderContact.';
const RIDER_CITY_KEY = `${RIDER_CONTACT_PREFIX}city`;
const PIN_LOCATION_FAILURES = new Set([
  'pickup_postal_proof_invalid', 'pickup_postal_code_unsupported', 'pickup_postal_code_required',
  'pickup_staff_review_required', 'pickup_pin_coverage_not_ready'
]);

function restoreAnswers(draft) {
  if (draft.slug !== 'driver-assist') return draft.answers;
  const { transmission, contact_phone, ...answers } = draft.answers ?? {};
  return answers;
}

function ServiceSummary({ service, quote, distanceRate }) {
  useLocale();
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
        <dl className="book__facts">
          <div>
            <dt>{service.bookingQuantity ? t('booking.minimumBooking') : t('review.bookingLength')}</dt>
            <dd>{service.bookingQuantity
              ? formatQuantity(service.bookingQuantity.min, service.rateUnit)
              : formatDuration(service.durationMinutes)}
            </dd>
          </div>
          <div>
            <dt>{t('booking.rate')}</dt>
            <dd>
              {formatRate(service.rateAmount)} / {service.rateUnit}
            </dd>
          </div>
          {quote && (
            <div>
              <dt>{service.driverBookingMode === 'structured' && !service.checkout ? t('review.hourlySubtotal') : t('review.bookingTotal')}</dt>
              <dd>{formatRate(quote.priceAmount)}</dd>
            </div>
          )}
        </dl>
        {distanceRate != null && service.driverBookingMode === 'structured' && !service.checkout && (
          <p className="hint">{t('review.dispatchConfirmTotal')} {t('review.distanceBilledOnActual')}</p>
        )}
        <p className="book__help">
          <Phone /> {t('booking.needHelpCall')} <a href="tel:+914012345678">+91 40 1234 5678</a>
        </p>
      </div>
    </aside>
  );
}

// t('booking.bookAgain') seed (AUD-024): the dashboard stores a rebook snapshot in
// sessionStorage (oma.rebook); on mount it becomes the starting draft
// (guest sentinel rules apply via restoreDraftFor) and the key is cleared.
// The wizard revalidates everything against current terms; no payment or
// status is copied.
function istLocalParts(iso) {
  const shifted = new Date(Date.parse(iso) + 19_800_000);
  return { date: shifted.toISOString().slice(0, 10), time: shifted.toISOString().slice(11, 16) };
}

function rebookDraftFor(snapshot, ownerId, options) {
  if (!snapshot || typeof snapshot !== 'object' || !snapshot.serviceSlug) return null;
  const booking = snapshot.driverBooking;
  const trip = booking?.trip ?? {};
  const driverTrip = {
    pickupAddress: trip.pickupAddress,
    destination: trip.destination,
    ...(trip.pickupApartment ? { pickupApartment: trip.pickupApartment } : {}),
    ...(trip.pickupLandmark ? { pickupLandmark: trip.pickupLandmark } : {}),
    ...(trip.approxDistanceKm != null ? { approxDistanceKm: String(trip.approxDistanceKm) } : {}),
    ...(trip.scheduleAt ? { schedule: istLocalParts(trip.scheduleAt) } : {}),
    ...(trip.returnAt ? { return: istLocalParts(trip.returnAt) } : {}),
    ...(trip.riderContact ? { riderContact: trip.riderContact } : {})
  };
  const selections = {};
  if (booking?.vehicle?.carTypeId) {
    selections.carType = { id: booking.vehicle.carTypeId, label: booking.vehicle.carTypeLabel ?? booking.vehicle.carTypeId };
  }
  if (booking?.vehicle?.transmissionId) {
    selections.transmission = { id: booking.vehicle.transmissionId, label: booking.vehicle.transmissionLabel ?? booking.vehicle.transmissionId };
  }
  const rider = trip.riderContact?.city ? {
    kind: 'contact',
    contactId: null,
    copy: { name: trip.riderContact.name, phone: trip.riderContact.phone, city: trip.riderContact.city },
    detached: true
  } : undefined;
  return restoreDraftFor({
    slug: snapshot.serviceSlug,
    areaId: snapshot.areaId ?? '',
    pickupAreaText: snapshot.pickupAreaText ?? '',
    answers: snapshot.answers ?? {},
    quantity: snapshot.quantity ?? undefined,
    reached: 0,
    flowVersion: 2,
    reachedStep: 'service',
    ownerId,
    ...(rider && { rider }),
    ...(Object.keys(selections).length > 0 && { vehicle: { selections, pending: {} } }),
    ...(booking && {
      driver: {
        // Rebooking starts with On demand (spec 0016) so the customer
        // makes a fresh favourite choice.
        choices: { ...booking.choices, driverPreference: 'on_demand' },
        trip: driverTrip,
        pin: booking.pickupPin ?? undefined
      }
    })
  }, ownerId, options);
}

function readRebookDraft(ownerId, options) {
  try {
    const raw = window.sessionStorage.getItem('oma.rebook');
    if (!raw) return null;
    window.sessionStorage.removeItem('oma.rebook');
    return rebookDraftFor(JSON.parse(raw), ownerId ?? 'guest', options);
  } catch {
    return null;
  }
}

// The booking flow. The page being shown is in the address (?step=), so the browser's
// back and forward buttons move through it.
function BookingFlow({ services, areas, onPending, onBooked, recoveredFailure }) {
  useLocale();
  const { token, user, signOut, refreshAccount } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const customerId = user?.role === 'customer' ? user.id : null;
  const accountPhone = user?.role === 'customer' ? normalizeRiderPhone(user.phone) : undefined;

  const [draft] = useState(() => {
    const options = { services, areas, accountPhone: user?.role === 'customer' ? user.phone : null };
    return readRebookDraft(customerId, options) ?? readDraftFor(customerId, options);
  });
  const [areaId, setAreaId] = useState(draft.areaId || '');
  // Typed pickup (spec 0017): older drafts and presets carry only an
  // area ID, so prefill the text from the catalog when it still exists.
  const [pickupAreaText, setPickupAreaText] = useState(() => {
    if (typeof draft.pickupAreaText === 'string' && draft.pickupAreaText) return draft.pickupAreaText;
    if (draft.areaId) {
      return areas.find(({ id }) => String(id) === String(draft.areaId))?.name ?? '';
    }
    return '';
  });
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
  const [progress, setProgress] = useState(() => ({
    slug: draft.slug,
    step: draft.reachedStep ?? null
  }));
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
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickupCoverage, setPickupCoverage] = useState(null);
  const pickerButton = useRef(null);
  const [favouritesAttempt, setFavouritesAttempt] = useState(0);
  const [favouritesResult, setFavouritesResult] = useState(null);
  const favouritesKey = customerId == null ? null : `${customerId}:${favouritesAttempt}`;
  const currentFavourites = favouritesResult?.key === favouritesKey ? favouritesResult : null;
  const favourites = currentFavourites?.drivers ?? [];
  const favouritesStatus = currentFavourites?.status ?? 'loading';
  useEffect(() => {
    if (favouritesKey == null) return undefined;
    let active = true;
    api('/customer/booking-favourites', { token })
      .then((data) => {
        if (active) {
          setFavouritesResult({ key: favouritesKey, status: 'ready', drivers: data.favourites });
        }
      })
      .catch(() => { if (active) setFavouritesResult({ key: favouritesKey, status: 'error' }); });
    return () => { active = false; };
  }, [favouritesKey, token]);

  const named = services.find((entry) => entry.slug === params.get('service'));
  const baseService = named || services.find((entry) => entry.slug === draft.slug) || services[0];
  const service = serviceUpdates[baseService.slug] ?? baseService;
  const driverAssist = isDriverAssistService(service);
  const {
    answers = EMPTY_ANSWERS, selfPhone = '', quantity = service.bookingQuantity?.min ?? 1,
    driver: savedDriver, vehicle: savedVehicle, paymentMethod
  } = entries[service.slug] || {};
  const settings = service.driverBookingSettings;
  const options = service.driverVehicleOptions;
  const vehicle = useMemo(() => syncVehicleDraft(savedVehicle, options, service.rateAmount),
    [savedVehicle, options, service.rateAmount]);
  const ratePending = vehicle?.ratePending;
  const needsVehicle = Boolean(options && Object.keys(VEHICLE_GROUPS).some((key) =>
    !vehicle.selections[key] || vehicle.pending[key]));

  const appliedPresetsRef = useRef({ slug: null, area: null, date: null });
  if (appliedPresetsRef.current.slug !== service.slug) {
    appliedPresetsRef.current = { slug: service.slug, area: null, date: null };
  }
  const urlArea = params.get('area');
  const urlDate = params.get('date');
  const homeDate = appliedPresetsRef.current.date === urlDate ? null : urlDate;
  const rawDriver = useMemo(() => {
    if (service.driverBookingMode !== 'structured' || !settings) return null;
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
  // Exact-match resolution of the typed pickup against the loaded
  // catalog; null while the text is invalid or the catalog is not in.
  const typedPickup = useMemo(() => {
    const checked = validatePickupAreaText(pickupAreaText);
    return checked.ok ? resolvePickupArea(areas, checked.text) : null;
  }, [areas, pickupAreaText]);
  const pinMode = Boolean(driver && service.pickupPinCodeCoverageEnabled);
  const coveragePending = Boolean(driver && (pinMode
    ? pickupCoverage?.status === 'pending'
    : service.pickupCoverageReviewEnabled && typedPickup?.status === 'pending'));
  const legacyDriver = useMemo(() => syncLegacyTripCategory(savedDriver, service.driverTripArea),
    [savedDriver, service.driverTripArea]);
  const tripCategoryDraft = driver ?? legacyDriver;
  const tripCategory = selectedCategory(tripCategoryDraft);
  const quote = bookingQuote(service, quantity);
  const category = selectedCategory(driver);
  const checkout = service.checkout;
  const terms = driver && reviewTerms(quote, category, category?.ratePerKmPaise, checkout?.terms);
  const onlineAvailable = Boolean(checkout?.methods.includes('online') && quote &&
    quote.priceAmount * 100 >= 100 && quote.priceAmount * 100 <= checkout.onlineMaxAmountPaise);
  const reviewedQuote = driver?.reviewed && !changedTerms(driver.reviewed, terms) ? driver.reviewed.quote : quote;
  const previousReview = driver?.previousReview ?? (changedTerms(driver?.reviewed, terms) ? driver.reviewed : null);
  const steps = useMemo(() => buildSteps(service, areas), [service, areas]);
  const last = steps.length - 1;

  // Arriving with a service already chosen (from another page) starts at the first booking step.
  const defaultPlanner = services.length === 1 && service.slug === 'driver-assist' &&
    (driver || unavailable) && !params.has('service') && !params.has('step');
  const opening = (named || defaultPlanner) && steps.length > 1 ? 1 : 0;
  const storedProgress = typeof progress === 'object' && progress !== null
    ? (progress[service.slug] ?? (progress.slug === service.slug ? progress.step : null))
    : null;
  const rawEarnedIndex = storedProgress ? steps.findIndex((entry) => entry.id === storedProgress) : -1;
  const earnedIndex = unavailable
    ? Math.min(last, Math.max(rawEarnedIndex, 0))
    : Math.min(last, Math.max(rawEarnedIndex, opening));
  const earnedStepId = steps[earnedIndex].id;

  const blocker = useMemo(() => {
    if (unavailable) return null;
    return firstBlockingStep(steps, {
      service, areas, areaId, pickupAreaText, pickupPinMode: pinMode, answers, quantity, vehicle,
      driver, tripCategoryDraft, rider: riderValue, accountPhone, selfPhone
    });
  }, [unavailable, steps, service, areas, areaId, pickupAreaText, pinMode, answers, quantity, vehicle, driver, tripCategoryDraft, riderValue, accountPhone, selfPhone]);

  const accessibleIndex = unavailable
    ? earnedIndex
    : blocker ? Math.min(earnedIndex, blocker.index) : earnedIndex;

  const rawStepParam = params.get('step');
  const matchedStepIndex = rawStepParam ? steps.findIndex((entry) => entry.id === rawStepParam) : -1;
  const wanted = rawStepParam
    ? (matchedStepIndex >= 0 ? matchedStepIndex : opening)
    : opening;
  const current = unavailable
    ? Math.max(0, Math.min(wanted, last))
    : Math.max(0, Math.min(wanted, accessibleIndex));
  const step = steps[current];

  const inFlight = useRef(false);
  const coverageReviewRef = useRef(false);
  useEffect(() => {
    coverageReviewRef.current = Boolean(driver?.coverageReviewRequested);
  }, [driver?.coverageReviewRequested]);
  const formRef = useRef(null);
  const headingRef = useRef(null);
  const shownStep = useRef(step.asksTrip ? null : step.id);
  const visit = useRef({ key: location.key });
  if (visit.current.key !== location.key) visit.current = { key: location.key };
  const mounted = useRef(true);
  const customerIdRef = useRef(customerId);
  customerIdRef.current = customerId;
  const stepIdRef = useRef(step.id);
  stepIdRef.current = step.id;
  const loginPurposeRef = useRef('submit');
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  function updateEntry(update) {
    setEntries((entered) => ({ ...entered, [service.slug]: update(entered[service.slug] || {}) }));
  }

  useEffect(() => {
    if (vehicle !== savedVehicle) updateEntry((entry) => entry.vehicle === savedVehicle ? { ...entry, vehicle } : entry);
  }, [vehicle, savedVehicle, service.slug]);

  function setAnswer(key, value) {
    updateEntry((entry) => ({ ...entry, answers: { ...entry.answers, [key]: value } }));
  }

  const booking = () => ({
    serviceId: service.id,
    ...(!pinMode && { areaId: areaId ? Number(areaId) : undefined }),
    ...(driver && !pinMode && { pickupAreaText }),
    ...(pinMode && {
      pickupPostalProof: driver.postalProof ?? null,
      requestPickupCoverageReview: Boolean(coverageReviewRef.current || driver.coverageReviewRequested)
    }),
    quantity: checkout && quantity !== '' ? Number(quantity) : quantity,
    answers: Object.fromEntries(
      Object.entries(answers).filter(([key]) => key !== 'contact_phone' && (!driver || !structuredTripFields.has(key)))
    ),
    ...(!driver && { rider: basicRiderPayload(riderValue), tripCategoryId: tripCategory?.id })
  });

  const trimmedSelfPhone = typeof selfPhone === 'string' ? selfPhone.trim() : '';
  const needsSelfPhone = riderValue.kind === RIDER_SELF && !accountPhone;

  function computeInputOnlyKey(vehicleObj = vehicle, driverObj = driver) {
    const snap = booking();
    let driverInputs = null;
    if (driverObj) {
      const { revision: _rev, ...rest } = tripPayload(driverObj);
      driverInputs = rest;
    }
    return JSON.stringify({
      slug: service.slug,
      areaId: snap.areaId ?? null,
      pickupAreaText: driverObj ? pickupAreaText : undefined,
      pickupPostalCode: driverObj?.postalCode ?? null,
      pickupPostalProof: driverObj?.postalProof ?? null,
      coverageReviewRequested: Boolean(driverObj?.coverageReviewRequested),
      quantity: snap.quantity ?? null,
      answers: snap.answers,
      rider: driverObj ? null : snap.rider,
      tripCategoryId: snap.tripCategoryId,
      selfPhone: needsSelfPhone ? trimmedSelfPhone : '',
      carTypeId: vehicleObj?.selections?.carType?.id ?? '',
      transmissionId: vehicleObj?.selections?.transmission?.id ?? '',
      driverBooking: driverInputs
    });
  }

  function computeServiceTermsKey(serviceObj = service) {
    return JSON.stringify({
      id: serviceObj.id,
      rateAmount: serviceObj.rateAmount,
      mode: serviceObj.driverBookingMode ?? null,
      vehicleRev: serviceObj.driverVehicleOptions?.revision ?? null,
      driverRev: serviceObj.driverBookingSettings?.revision ?? null,
      pricingVersion: serviceObj.checkout?.pricingVersion ?? null,
      checkoutTerms: serviceObj.checkout?.terms ?? null,
      pickupPinCodeCoverageEnabled: serviceObj.pickupPinCodeCoverageEnabled ?? false,
      pickupCoverageReviewEnabled: serviceObj.pickupCoverageReviewEnabled ?? false
    });
  }

  const inputOnlyKey = computeInputOnlyKey(vehicle, driver);
  const serviceTermsKey = computeServiceTermsKey(service);
  const reviewCheckKey = `${customerId ?? 'guest'}:${accountPhone ?? ''}:${serviceTermsKey}:${inputOnlyKey}`;
  const inputOnlyKeyRef = useRef(inputOnlyKey);
  inputOnlyKeyRef.current = inputOnlyKey;

  const [verifiedReview, setVerifiedReview] = useState(null);
  const [reviewCheckState, setReviewCheckState] = useState({ key: null, status: 'idle', message: '', code: null });
  const reviewReady = verifiedReview?.key === reviewCheckKey;

  // An area or date picked on the home page fills the form, then leaves the address
  // once saved. While loading/unavailable/unconfigured, keep parameters in the URL.
  const presetPendingCommitRef = useRef(false);
  const settingsReady = service.driverBookingMode !== 'structured' || Boolean(settings);
  const dateField = service.formFields.find((field) => field.type === 'date');
  const pickupWindow = tripPickupWindow();
  const validUrlArea = Boolean(urlArea && areas.some(({ id }) => String(id) === urlArea));
  const validUrlDate = Boolean(urlDate && isTripDate(urlDate) && (
    settings
      ? settings.timing.choices.some(({ id }) => id === 'schedule') && urlDate >= pickupWindow.date && urlDate <= pickupWindow.lastDate
      : dateField && urlDate >= pickupWindow.date
  ));

  useEffect(() => {
    if (unavailable || !settingsReady || (!urlArea && !urlDate)) return;
    let changed = false;
    if (validUrlArea && appliedPresetsRef.current.area !== urlArea) {
      appliedPresetsRef.current.area = urlArea;
      if (areaId !== urlArea) {
        setAreaId(urlArea);
        setPickupAreaText(areas.find((area) => String(area.id) === String(urlArea))?.name ?? '');
        changed = true;
      }
    }
    if (validUrlDate && appliedPresetsRef.current.date !== urlDate) {
      appliedPresetsRef.current.date = urlDate;
      if (settings) {
        updateEntry((entry) => ({
          ...entry,
          driver: syncDriverDraft(entry.driver, entry.answers ?? EMPTY_ANSWERS, settings, urlDate)
        }));
        changed = true;
      } else if (dateField) {
        setAnswer(dateField.key, urlDate);
        changed = true;
      }
    }
    if (changed) presetPendingCommitRef.current = true;
  }, [urlArea, urlDate, unavailable, settingsReady, validUrlArea, validUrlDate, areaId, settings, dateField]);

  useEffect(() => {
    if (unavailable || !settingsReady) return;
    let saved = false;
    let canDeleteValidPresets = true;
    if (customerId == null) {
      const existing = readDraft();
      if (existing.ownerId != null && existing.ownerId !== 'guest') {
        canDeleteValidPresets = false;
        saved = true;
      }
    }
    if (!saved) {
      saved = saveDraft({
        slug: service.slug,
        flowVersion: 2,
        reachedStep: earnedStepId,
        reached: legacyReachedFor(earnedStepId, steps),
        areaId,
        pickupAreaText,
        answers,
        selfPhone,
        quantity,
        ownerId: customerId ?? 'guest',
        driver: tripCategoryDraft ?? savedDriver,
        rider: riderValue,
        vehicle,
        paymentMethod
      });
    }
    if (presetPendingCommitRef.current) {
      presetPendingCommitRef.current = false;
      return;
    }
    if (urlArea || urlDate) {
      const areaApplied = !validUrlArea || (saved && canDeleteValidPresets && appliedPresetsRef.current.area === urlArea && areaId === urlArea);
      const dateApplied = !validUrlDate || (saved && canDeleteValidPresets && appliedPresetsRef.current.date === urlDate);
      const removeArea = Boolean(urlArea && areaApplied);
      const removeDate = Boolean(urlDate && dateApplied);
      if (removeArea || removeDate) {
        setParams((next) => {
          if (removeArea) next.delete('area');
          if (removeDate) next.delete('date');
          return next;
        }, { replace: true });
      }
    }
  }, [
    service.slug, earnedStepId, steps, areaId, pickupAreaText, answers, selfPhone, quantity,
    customerId, tripCategoryDraft, riderValue, savedDriver, vehicle, unavailable,
    settingsReady, paymentMethod, urlArea, urlDate, validUrlArea, validUrlDate
  ]);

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
        city.scrollIntoView?.({ block: 'center' });
        city.focus({ preventScroll: true });
        return true;
      }
    }
    const field = formRef.current?.querySelector('[data-invalid="true"]');
    if (!field) return false;
    field.scrollIntoView?.({ block: 'center' });
    field.querySelector('input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)')?.focus({ preventScroll: true });
    return true;
  }

  // After moving to another page, put the reader at its start (or at the field to fix).
  useEffect(() => {
    if (shownStep.current === step.id) return;
    shownStep.current = step.id;
    setAskLogin(false);
    setPickerOpen(false);
    if (focusProblem()) return;
    headingRef.current?.focus({ preventScroll: true });
    window.scrollTo?.({ top: 0 });
  }, [step.id]);

  function go(index, { replace = false, slug = service.slug, targetSteps = steps } = {}) {
    setParams(
      (next) => {
        next.set('service', slug);
        next.set('step', targetSteps[index].id);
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

  function updateProgressFor(slug, stepId) {
    setProgress((prev) => {
      const bySlug = typeof prev === 'object' && prev !== null
        ? (prev.slug ? { [prev.slug]: prev.step } : prev)
        : {};
      return { ...bySlug, [slug]: stepId };
    });
  }

  function startOver() {
    if (!window.confirm(t('booking.startOverConfirm'))) return;
    clearDraft();
    setAreaId('');
    setPickupAreaText('');
    setRider(null);
    setEntries({ [service.slug]: { answers: EMPTY_ANSWERS, selfPhone: '' } });
    updateProgressFor(service.slug, 'service');
    setVerifiedReview(null);
    setPickupCoverage(null);
    coverageReviewRef.current = false;
    setReviewCheckState({ key: null, status: 'idle', message: '', code: null });
    setErrors({});
    setProblem(null);
    setAskLogin(false);
    go(0, { replace: true });
  }

  function activateService(slug) {
    if (inFlight.current) return;
    const targetBase = services.find((entry) => entry.slug === slug);
    if (!targetBase) return;
    const targetService = serviceUpdates[slug] ?? targetBase;
    const targetSteps = buildSteps(targetService, areas);
    const destIndex = targetSteps.length > 1 ? 1 : 0;
    const destStep = targetSteps[destIndex];
    setErrors({});
    setProblem(null);
    setVerifiedReview(null);
    setReviewCheckState({ key: null, status: 'idle', message: '', code: null });

    if (targetService.driverBookingMode !== 'unavailable') {
      setProgress((prev) => {
        const bySlug = typeof prev === 'object' && prev !== null
          ? (prev.slug ? { [prev.slug]: prev.step } : prev)
          : {};
        if (slug === service.slug) {
          const existingStep = bySlug[slug];
          const existingIdx = existingStep ? targetSteps.findIndex((entry) => entry.id === existingStep) : -1;
          return { ...bySlug, [slug]: targetSteps[Math.max(existingIdx, destIndex)].id };
        }
        return { ...bySlug, [slug]: destStep.id };
      });
    }

    go(destIndex, { slug, targetSteps });
  }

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

  function changePickupArea(value) {
    setPickupAreaText(value);
    setAreaId('');
    clearError('pickupAreaText');
    clearError('areaId');
  }

  function advance() {
    const next = current + 1;
    setErrors({});
    setProblem(null);
    updateProgressFor(service.slug, steps[Math.max(earnedIndex, next)].id);
    go(next);
  }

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
    if (!recoveredFailure) return;
    const returnToLocation = PIN_LOCATION_FAILURES.has(recoveredFailure.code);
    if (!returnToLocation && !recoveredFailure.details) return;
    if (recoveredFailure.pickupCoverage) setPickupCoverage(recoveredFailure.pickupCoverage);
    showProblem(
      {
        message: recoveredFailure.message, code: recoveredFailure.code, details: recoveredFailure.details,
        ...(returnToLocation && { step: 'where' })
      },
      { replace: true }
    );
    if (recoveredFailure.details?.selfPhone) refreshVerifiedAccount();
  }, []);

  // Shows the server's complaints, on whichever page holds the first of them.
  function showProblem(failure, navigation) {
    const details = failure.details || {};
    const found = steps.findIndex((entry) => Object.keys(details).some((key) => ownsError(entry, key)));
    const stepped = failure.step ? steps.findIndex((entry) => entry.id === failure.step) : -1;
    const target = stepped >= 0 ? stepped : found < 0 ? current : found;
    setErrors(details);
    setProblem({ step: steps[target].id, message: failure.message, code: failure.code });
    if (target !== current) go(target, navigation);
    else window.requestAnimationFrame(focusProblem);
  }

  function changeDriver(update) {
    updateEntry((entry) => {
      const previous = entry.driver;
      const current = driver
        ? (previous?.settings === settings ? previous : driver)
        : (previous?.legacyTripArea === service.driverTripArea ? previous : legacyDriver);
      return { ...entry, driver: update(current) };
    });
  }

  function changeTripChoice(group, value) {
    changeDriver((data) => ({
      ...data, choices: { ...data.choices, [group]: value },
      ...(group === 'tripArea' && { reviewed: undefined, previousReview }),
      pending: data.pending.filter((key) => key !== group)
    }));
    clearError(`driverBooking.${group}`);
    if (group === 'tripType' && value === 'round_trip') clearError('driverBooking.trip.destination');
  }

  function reloadFavourites() {
    setFavouritesAttempt((current) => current + 1);
  }

  function openFavouritePicker() {
    if (customerId == null) {
      loginPurposeRef.current = 'favourites';
      setAskLogin(true);
      return;
    }
    reloadFavourites();
    setPickerOpen(true);
  }

  function closeFavouritePicker() {
    setPickerOpen(false);
    window.requestAnimationFrame(() => pickerButton.current?.focus());
  }

  function confirmFavouriteDrivers(ids) {
    changeDriver((data) => ({
      ...data,
      choices: { ...data.choices, driverPreference: ids.length ? 'favorite' : 'on_demand' },
      favoriteEmployeeIds: ids,
      pending: data.pending.filter((key) => key !== 'driverPreference')
    }));
    clearError('driverBooking.favoriteEmployeeIds');
    clearError('driverBooking.favoriteEmployeeId');
    clearError('driverBooking.driverPreference');
    closeFavouritePicker();
  }

  function requestStaffReview() {
    coverageReviewRef.current = true;
    changeDriver((data) => ({ ...data, coverageReviewRequested: true }));
    setProblem(null);
    runBooking();
  }

  function confirmTripChoice(key) {
    changeDriver((data) => ({ ...data, pending: data.pending.filter((item) => item !== key) }));
    clearError(`driverBooking.${key}`);
  }

  function requireTripOptions(nextDriver, navigation, keys = nextDriver.pending) {
    const details = Object.fromEntries(keys.map((key) => [
      `driverBooking.${key}`,
      key === 'pickupPin' ? t('booking.reviewPickupDetails') : nextDriver.choices[key]
        ? t('booking.optionChanged')
        : t('booking.previousOptionUnavailable')
    ]));
    showProblem({ message: t('booking.checkUpdatedOptions'), details }, navigation);
  }

  function requireVehicle(draft, navigation) {
    const details = {};
    for (const key of Object.keys(VEHICLE_GROUPS)) {
      if (!draft.selections[key] || draft.pending[key]) details[`vehicle.${key}Id`] = t('booking.selectOrConfirmChoice');
    }
    showProblem({ message: t('booking.checkVehicleChoices'), details }, navigation);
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

  function routeFieldErrors(failure, { reviewing, enteringReview, isEntryCheck, startedKey }) {
    if (failure.code === 'pickup_coverage_review_unavailable') {
      showProblem({
        message: t('booking.checkHighlightedFields'),
        details: { pickupAreaText: failure.message }
      });
      return;
    }
    const entriesList = Object.entries(failure.details || {});
    if (failure.status === 400 && entriesList.length > 0) {
      const ownerIndices = entriesList.map(([key]) => steps.findIndex((page) => ownsError(page, key)));
      const allRecognized = ownerIndices.every((idx) => idx >= 0);
      if (!reviewing && !enteringReview) {
        if (allRecognized) {
          const earliest = Math.min(...ownerIndices);
          if (earliest > current) {
            advance();
            return;
          }
          const ownDetails = Object.fromEntries(entriesList.filter(([key]) => ownsError(steps[earliest], key)));
          showProblem(
            { message: earliest === current ? t('booking.checkHighlightedFields') : failure.message, details: ownDetails },
            earliest !== current ? { replace: true } : undefined
          );
          return;
        }
        showProblem(failure);
        return;
      }
      if (enteringReview && !reviewing) {
        if (allRecognized) {
          const earliest = Math.min(...ownerIndices);
          if (earliest < last) {
            const ownDetails = Object.fromEntries(entriesList.filter(([key]) => ownsError(steps[earliest], key)));
            showProblem(
              { message: failure.message || t('booking.checkHighlightedFields'), details: ownDetails },
              earliest !== current ? { replace: true } : undefined
            );
            return;
          }
        }
        if (isEntryCheck) {
          setReviewCheckState({ key: startedKey, status: 'error', message: failure.message, code: failure.code || 'review_check_failed' });
          return;
        }
        showProblem(failure);
        return;
      }
      if (reviewing && allRecognized) {
        const earliest = Math.min(...ownerIndices);
        const ownDetails = Object.fromEntries(entriesList.filter(([key]) => ownsError(steps[earliest], key)));
        showProblem(
          { message: failure.message, details: ownDetails },
          earliest !== current ? { replace: true } : undefined
        );
        return;
      }
    }
    if (isEntryCheck) {
      setReviewCheckState({ key: startedKey, status: 'error', message: failure.message, code: failure.code || 'review_check_failed' });
      return;
    }
    if (enteringReview && !reviewing && !failure.status) {
      setProblem({ step: step.id, message: t('booking.checkFailed'), code: 'booking_check_retry' });
      return;
    }
    showProblem(failure);
  }

  async function executeBookingCheck({ mode, activeToken, activeUser } = {}) {
    const reviewing = mode === 'submit';
    const isEntryCheck = mode === 'review-entry';
    const enteringReview = isEntryCheck || current + 1 === last;
    const startedOn = visit.current;
    const expectedStepId = step.id;
    const inputKeyAtStart = inputOnlyKey;
    const startedKey = reviewCheckKey;
    const tokenForSend = activeToken || (user?.role === 'customer' ? token : null);
    const actionOwner = (activeUser ?? user)?.role === 'customer' ? (activeUser ?? user).id : null;
    const request = booking();
    let latestService = service;
    let nextRider = riderValue;
    let nextDriver = driver ? withRider(driver, nextRider) : driver;
    let nextVehicle = vehicle;
    let nextRate = service.rateAmount;
    let nextQuote = quote;
    let nextCheckout = checkout;

    const stillActive = () => {
      if (!mounted.current || customerIdRef.current !== actionOwner || visit.current !== startedOn) return false;
      if (isEntryCheck) {
        return stepIdRef.current === 'review' && inputOnlyKeyRef.current === inputKeyAtStart;
      }
      return stepIdRef.current === expectedStepId;
    };

    async function refreshService() {
      let latestServices;
      try {
        ({ services: latestServices } = await api('/services'));
      } catch {
        if (stillActive()) {
          if (isEntryCheck) {
            setReviewCheckState({ key: startedKey, status: 'error', message: t('booking.settingsDidNotLoad'), code: 'booking_settings_load_failed' });
          } else {
            setProblem({ step: step.id, message: t('booking.settingsDidNotLoad'), code: 'booking_settings_load_failed' });
          }
        }
        return null;
      }
      if (!stillActive()) return null;
      const latest = latestServices.find(({ id }) => id === service.id);
      if (!latest) throw new Error(t('booking.serviceNoLongerOffered'));
      latestService = latest;
      setServiceUpdates((updates) => ({ ...updates, [service.slug]: latest }));
      return latest;
    }

    try {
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
          if (!stillActive()) return;
          if (checked.driverVehicleOptions) {
            latestService = {
              ...latestService,
              driverVehicleOptions: checked.driverVehicleOptions,
              ...(checked.driverBookingSettings && { driverBookingSettings: checked.driverBookingSettings })
            };
            setServiceUpdates((updates) => ({
              ...updates,
              [service.slug]: {
                ...(updates[service.slug] ?? latestService),
                driverVehicleOptions: checked.driverVehicleOptions,
                ...(checked.driverBookingSettings && { driverBookingSettings: checked.driverBookingSettings })
              }
            }));
          }
          if (checked.pickupCoverage) setPickupCoverage(checked.pickupCoverage);
          const checkedTerms = nextDriver && reviewTerms(checked.quote, selectedCategory(nextDriver), checked.ratePerKmPaise, checked.checkout?.terms);
          if (reviewing && changedTerms(terms, checkedTerms)) {
            // The hourly setup can change without a booking settings revision.
            if (!await refreshService()) return;
            saveReview(nextDriver, checkedTerms, previousReview ?? terms);
            setProblem({ step: 'review', message: t('booking.reviewTermsRetry') });
            return;
          }

          if (enteringReview) {
            let finalDriver = nextDriver;
            if (nextDriver) {
              if (changedTerms(reviewTerms(nextQuote, selectedCategory(nextDriver), undefined, nextCheckout?.terms), checkedTerms) && !await refreshService()) return;
              const prev = previousReview ?? (changedTerms(driver?.reviewed, checkedTerms) ? driver.reviewed : null);
              finalDriver = { ...nextDriver, reviewed: checkedTerms, previousReview: prev };
              saveReview(nextDriver, checkedTerms, prev);
            }
            const verifiedKey = `${actionOwner ?? 'guest'}:${accountPhone ?? ''}:${computeServiceTermsKey(latestService)}:${computeInputOnlyKey(nextVehicle, finalDriver)}`;
            setVerifiedReview({ key: verifiedKey });
            setReviewCheckState({ key: verifiedKey, status: 'ready', message: '', code: null });
          }

          if (!reviewing) {
            if (!isEntryCheck) advance();
            return;
          }

          if (nextDriver) saveReview(nextDriver, checkedTerms);
          if (!tokenForSend && !actionOwner) {
            if (user && user.role !== 'customer') {
              setProblem({
                step: 'review',
                message: user.role === 'employee'
                  ? t('booking.signedInAsDriver')
                  : t('booking.signedInAsAdmin')
              });
            } else {
              loginPurposeRef.current = 'submit';
              setAskLogin(true);
            }
            return;
          }

          const submitPinMode = Boolean(nextDriver && latestService.pickupPinCodeCoverageEnabled);
          if (reviewing && submitPinMode && checked.pickupCoverage && pickupCoverage &&
            (checked.pickupCoverage.postalCode !== pickupCoverage.postalCode ||
              checked.pickupCoverage.status !== pickupCoverage.status ||
              checked.pickupCoverage.areaId !== pickupCoverage.areaId)) {
            setVerifiedReview(null);
            showProblem({ message: t('booking.pickupCoverageChanged'), code: 'pickup_coverage_changed' });
            return;
          }
          const ownerId = actionOwner;
          const reviewed = {
            ...currentRequest,
            quote: checked.quote,
            ...(submitPinMode && checked.pickupCoverage && {
              reviewedPickupCoverage: {
                postalCode: checked.pickupCoverage.postalCode,
                status: checked.pickupCoverage.status,
                areaId: checked.pickupCoverage.areaId
              }
            }),
            ...(!submitPinMode && checked.pickupArea && {
              reviewedPickupArea: { status: checked.pickupArea.status, areaId: checked.pickupArea.areaId }
            }),
            ...(nextDriver && !nextCheckout && { ratePerKmPaise: checked.ratePerKmPaise })
          };
          let result;
          if (nextCheckout || submitPinMode) {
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
          if (!stillActive()) return;
          if (['booking_checkout_changed', 'booking_client_outdated'].includes(failure.code)) {
            const latest = await refreshService();
            if (!latest) return;
            updateEntry((entry) => ({ ...entry, paymentMethod: undefined }));
            showProblem({ message: t('booking.checkoutChanged') });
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
            if (!latest) return;
            if (!latest.driverVehicleOptions) return;
            if ((latest.driverBookingMode === 'structured') !== Boolean(nextDriver)) {
              showProblem({ message: t('booking.reloadCurrentForm'), code: 'booking_client_outdated' });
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
            const latestSteps = buildSteps(latest, areas);
            const whereIdx = latestSteps.findIndex((page) => page.id === 'where');
            const whenIdx = latestSteps.findIndex((page) => page.id === 'when');
            if (Object.keys(nextVehicle.pending).length || Object.keys(VEHICLE_GROUPS).some((key) => !nextVehicle.selections[key])) {
              requireVehicle(nextVehicle, step.id !== 'plan' ? { replace: true } : undefined);
              return;
            }
            const pendingCategory = nextDriver ?? syncLegacyTripCategory(legacyDriver, latest.driverTripArea);
            if (pendingCategory?.pending.includes('tripArea')) {
              requireTripOptions(pendingCategory, step.id !== 'plan' ? { replace: true } : undefined, ['tripArea']);
              return;
            }
            if (nextDriver?.pending.length && (current >= whereIdx || enteringReview)) {
              requireTripOptions(nextDriver, step.id !== 'where' ? { replace: true } : undefined);
              return;
            }
            if (!nextQuote && (current >= whenIdx || enteringReview || reviewing)) {
              showProblem(
                { message: t('booking.lengthLimitsChanged'), details: { bookingQuantity: t('booking.chooseLengthUpdated') } },
                step.id !== 'when' ? { replace: true } : undefined
              );
              return;
            }
            if (reviewing && (changed || nextVehicle.ratePending)) {
              setProblem({ step: 'review', message: t('booking.reviewTermsBeforeSending') });
              return;
            }
            continue;
          }
          if (failure.code === 'pickup_coverage_changed') {
            if (!failure.pickupCoverage && !await refreshService()) return;
            setPickupCoverage(failure.pickupCoverage ?? null);
            setVerifiedReview(null);
            showProblem({ message: failure.message, code: failure.code });
            return;
          }
          if (PIN_LOCATION_FAILURES.has(failure.code)) {
            if (failure.pickupCoverage) setPickupCoverage(failure.pickupCoverage);
            showProblem(
              { message: failure.message, code: failure.code, step: 'where' },
              step.id !== 'where' ? { replace: true } : undefined
            );
            return;
          }
          if (failure.details?.paymentMethod) {
            await refreshService();
            if (stillActive()) showProblem(failure);
          } else if (failure.details?.bookingQuantity && (reviewing || enteringReview || step.asksQuantity)) {
            if (!await refreshService()) return;
            updateEntry((entry) => ({ ...entry, quantity }));
            const whenIdx = steps.findIndex((page) => page.id === 'when');
            showProblem(failure, whenIdx >= 0 && current !== whenIdx ? { replace: true } : undefined);
          } else if (failure.status === 401 || failure.status === 403) {
            signOut();
            loginPurposeRef.current = isEntryCheck || !reviewing ? 'review-entry' : 'submit';
            setAskLogin(true);
            if (isEntryCheck) {
              setReviewCheckState({ key: startedKey, status: 'auth-required', message: t('booking.signInBeforeSent'), code: 'auth_required' });
            }
          } else if (failure.status === 400 && failure.details?.selfPhone && (step.asksRider || reviewing || enteringReview)) {
            const detailsIdx = steps.findIndex((page) => page.asksRider);
            showProblem(failure, detailsIdx >= 0 && current !== detailsIdx ? { replace: true } : undefined);
            refreshVerifiedAccount();
          } else {
            routeFieldErrors(failure, { reviewing, enteringReview, isEntryCheck, startedKey });
          }
          return;
        }
      }
      if (isEntryCheck) {
        setReviewCheckState({ key: startedKey, status: 'error', message: t('booking.settingsChangedAgain'), code: 'review_check_failed' });
      } else {
        showProblem({ message: t('booking.settingsChangedAgain') });
      }
    } catch (failure) {
      if (stillActive()) {
        if (isEntryCheck) {
          setReviewCheckState({ key: startedKey, status: 'error', message: failure.message, code: failure.code || 'review_check_failed' });
        } else {
          showProblem(failure);
        }
      }
    }
  }

  const reviewEntryInFlight = useRef(false);
  async function runReviewEntryCheck(activeToken, activeUser) {
    if (reviewEntryInFlight.current || unavailable || blocker) return;
    reviewEntryInFlight.current = true;
    setProblem(null);
    setAskLogin(false);
    setReviewCheckState({ key: reviewCheckKey, status: 'checking', message: '', code: null });
    try {
      await executeBookingCheck({ mode: 'review-entry', activeToken, activeUser });
    } finally {
      reviewEntryInFlight.current = false;
      if (mounted.current) {
        setReviewCheckState((state) => state.key === reviewCheckKey && state.status === 'checking'
          ? { key: reviewCheckKey, status: 'idle', message: '', code: null }
          : state);
      }
    }
  }

  async function runBooking(activeToken, activeUser) {
    if (inFlight.current) return;
    if (step.id === 'service') {
      activateService(service.slug);
      return;
    }
    if (unavailable || (driverAssist && !options)) return;
    if (needsVehicle) {
      requireVehicle(vehicle, step.id !== 'plan' ? { replace: true } : undefined);
      return;
    }
    if (blocker?.details['driverBooking.tripArea']) {
      showProblem(blocker, step.id !== 'plan' ? { replace: true } : undefined);
      return;
    }
    if (driver && step.id === 'plan') {
      advance();
      return;
    }
    const whereIndex = steps.findIndex((page) => page.id === 'where');
    if (step.id === 'review' && (ratePending || !reviewReady)) return;
    if (step.id === 'review' && checkout && !paymentMethod) {
      showProblem({ message: t('booking.chooseHowToPay'), details: { paymentMethod: t('booking.choosePaymentMethod') } });
      return;
    }
    if (whereIndex >= 0 && current >= whereIndex && driver?.pending.length) {
      requireTripOptions(driver, step.id !== 'where' ? { replace: true } : undefined);
      return;
    }

    const reviewing = step.id === 'review';
    const enteringReview = current + 1 === last;
    if (step.asksRider || reviewing) {
      // The Details rider must be complete before continuing past Details or submitting.
      const riderProblems = validateRider(riderValue, {
        structured: Boolean(driver),
        accountPhone: user?.role === 'customer' ? user.phone : null,
        selfPhone
      });
      if (Object.keys(riderProblems).length) {
        const detailsIdx = steps.findIndex((page) => page.asksRider);
        showProblem(
          { message: t('booking.checkRiderDetails'), details: riderProblems },
          detailsIdx >= 0 && current !== detailsIdx ? { replace: true } : undefined
        );
        return;
      }
      if (riderValue.kind === RIDER_CONTACT && !riderValue.copy) {
        const detailsIdx = steps.findIndex((page) => page.asksRider);
        showProblem(
          {
            message: t('booking.checkRiderDetails'),
            details: driver
              ? { [`${RIDER_CONTACT_PREFIX}name`]: t('booking.chooseContactOrRider') }
              : { 'rider.name': t('booking.chooseContactOrRider') }
          },
          detailsIdx >= 0 && current !== detailsIdx ? { replace: true } : undefined
        );
        return;
      }
    }

    if (enteringReview && !reviewing && reviewReady) {
      advance();
      return;
    }

    inFlight.current = true;
    setSending(true);
    setAskLogin(false);
    setProblem(null);
    try {
      await executeBookingCheck({ mode: reviewing ? 'submit' : 'advance', activeToken, activeUser });
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    runBooking();
  }

  // Automatic recovery and URL normalization when a link, refresh, or settings
  // change lands beyond the earliest incomplete prerequisite or on an unknown step.
  const recoveredKeyRef = useRef(null);
  useEffect(() => {
    if (unavailable) {
      recoveredKeyRef.current = null;
      if (rawStepParam && rawStepParam !== step.id) go(current, { replace: true });
      return;
    }
    if (blocker && wanted > accessibleIndex && earnedIndex > accessibleIndex) {
      const recoveryKey = `${blocker.step.id}:${rawStepParam ?? ''}:${Object.keys(blocker.details).join(',')}`;
      if (recoveredKeyRef.current !== recoveryKey) {
        recoveredKeyRef.current = recoveryKey;
        showProblem(blocker, { replace: true });
      }
    } else {
      recoveredKeyRef.current = null;
    }
    if (rawStepParam && rawStepParam !== step.id) {
      go(current, { replace: true });
    }
  }, [unavailable, blocker, wanted, accessibleIndex, earnedIndex, rawStepParam, step.id, current]);

  // Every entry to Review requires a complete /api/booking/check in this session.
  useEffect(() => {
    if (step.id !== 'review' || unavailable || blocker || reviewReady) return;
    if (reviewCheckState.key === reviewCheckKey && reviewCheckState.status !== 'idle') return;
    runReviewEntryCheck();
  }, [step.id, unavailable, blocker, reviewReady, reviewCheckKey, reviewCheckState.key, reviewCheckState.status]);

  const areaName = pinMode
    ? (pickupCoverage?.label || (driver?.postalProof ? driver.postalCode : undefined) || undefined)
    : driver
      ? (typedPickup?.label || pickupAreaText.trim() || undefined)
      : areas.find((area) => String(area.id) === String(areaId))?.name;
  const choosing = step.id === 'service';
  const showUnavailable = unavailable && !choosing;

  const pickupArea = step.asksArea && (
    driver ? (
      <div className="field" data-invalid={errors.pickupAreaText ? 'true' : 'false'}>
        <label htmlFor="answer-area"><span className="field__label-icon"><Pin size={15} /></span>{t('booking.pickupArea')}</label>
        <div className="field__control-wrap">
          <span className="field__control-icon"><Pin size={16} /></span>
          <input
            id="answer-area"
            type="text"
            className="has-control-icon"
            required
            maxLength={120}
            aria-invalid={errors.pickupAreaText ? 'true' : 'false'}
            aria-describedby={[
              errors.pickupAreaText && 'answer-area-error',
              coveragePending && 'answer-area-coverage'
            ].filter(Boolean).join(' ') || undefined}
            value={pickupAreaText}
            onChange={(event) => changePickupArea(event.target.value)}
          />
        </div>
        {coveragePending && (
          <p className="hint" id="answer-area-coverage">
            {t('booking.pickupCoveragePendingNote')}
          </p>
        )}
        {errors.pickupAreaText && (
          <p className="field__error" id="answer-area-error">
            {errors.pickupAreaText}
          </p>
        )}
      </div>
    ) : (
      <div className="field" data-invalid={errors.areaId ? 'true' : 'false'}>
        <label htmlFor="answer-area"><span className="field__label-icon"><Pin size={15} /></span>{t('booking.yourArea')}</label>
        <div className="field__control-wrap">
          <span className="field__control-icon"><Pin size={16} /></span>
          <select
            id="answer-area"
            className="has-control-icon"
            required
            aria-invalid={errors.areaId ? 'true' : 'false'}
            aria-describedby={errors.areaId ? 'answer-area-error' : undefined}
            value={areaId}
            onChange={(event) => {
              setAreaId(event.target.value);
              clearError('areaId');
            }}
          >
            <option value="">{t('booking.chooseAreaEllipsis')}</option>
            {areas.map((area) => (
              <option key={area.id} value={area.id}>
                {area.name}
              </option>
            ))}
          </select>
        </div>
        {errors.areaId && (
          <p className="field__error" id="answer-area-error">
            {errors.areaId}
          </p>
        )}
      </div>
    )
  );

  const reviewHolding = step.id === 'review' && !showUnavailable && !reviewReady;
  const reviewChecking = reviewHolding && reviewCheckState.status !== 'error' && reviewCheckState.status !== 'auth-required';
  const reviewing = step.id === 'review';
  const hideReviewHeading = reviewing && !checkout;
  const hideServiceNext = choosing && driverAssist;
  const allowFavourite = driver?.settings.driverPreference.choices.some(({ id }) => id === 'favorite');
  const selectedFavouriteIds = driver?.choices.driverPreference === 'favorite' ? favoriteIdsOf(driver) : [];
  const selectedFavouriteNames = favourites.filter(({ employeeId }) => selectedFavouriteIds.includes(employeeId));
  const favouriteError = errors['driverBooking.favoriteEmployeeIds'] || errors['driverBooking.favoriteEmployeeId']
    || errors['driverBooking.driverPreference']
    || (driver?.pending.includes('driverPreference') && t('booking.optionChanged'))
    || (favouritesStatus === 'ready' && selectedFavouriteNames.length < selectedFavouriteIds.length && t('booking.favouriteSelectionChanged'));

  return (
    <>
      <StepBar
        steps={steps}
        current={current}
        reached={accessibleIndex}
        onSelect={(index) => {
          if (inFlight.current) return;
          setProblem(null);
          if (index !== current) go(index);
        }}
      />

      <div className={`book__grid${choosing || reviewing ? ' book__grid--wide' : ''}${reviewing ? ' book__grid--review' : ''}`}>
        <form className="book__panel" onSubmit={handleSubmit} ref={formRef} aria-busy={sending || reviewChecking} noValidate>
          {!reviewing && <p className="book__count">
            Step {current + 1} of {steps.length}
            {!choosing && ` · ${service.name}`}
          </p>}
          <h2 className={hideReviewHeading ? 'visually-hidden' : 'book__heading'} ref={headingRef} tabIndex={-1}>
            {hideReviewHeading ? step.title : step.heading}
          </h2>
          {!hideReviewHeading && step.subheading && <p className="book__subheading">{step.subheading}</p>}

          {showUnavailable && (
            <p className="alert" role="alert">{t('booking.temporarilyUnavailable')}</p>
          )}
          {!showUnavailable && (
            <fieldset className="book__controls" disabled={sending}>
              {choosing && (
                <ServicePicker services={services} selected={service.slug} onChoose={activateService} />
              )}

              {!step.asksTrip && pickupArea}

              {step.asksTripCategory && tripCategoryDraft && (
                <TripCategoryFields choices={(settings?.tripArea ?? service.driverTripArea).choices} category={tripCategory}
                  pending={tripCategoryDraft.pending.includes('tripArea')} showDistanceRate={Boolean(driver && !checkout)}
                  error={errors['driverBooking.tripArea']}
                  onSelect={(value) => changeTripChoice('tripArea', value)}
                  onConfirm={() => confirmTripChoice('tripArea')} />
              )}

              {step.asksTrip && driver && (
                <DriverTripFields
                  driver={driver}
                  pickupPinMode={pinMode}
                  serviceId={service.id}
                  areaId={areaId ? Number(areaId) : undefined}
                  pickupArea={pickupArea}
                  errors={errors}
                  preference={(allowFavourite || favouriteError || selectedFavouriteIds.length > 0) && (
                    <div className="field" data-invalid={Boolean(favouriteError)}>
                      <div className="favourite-dialog__actions favourite-dialog__actions--field">
                        {allowFavourite && (
                          <button ref={pickerButton} type="button" className="btn btn--ghost"
                            aria-haspopup="dialog" aria-describedby={favouriteError ? 'booking-favourite-error' : undefined}
                            onClick={openFavouritePicker}><Star size={15} /> {t('booking.bookFavouriteDriver')}</button>
                        )}
                        {(selectedFavouriteIds.length > 0 || favouriteError) && (
                          <button type="button" className="text-link" onClick={() => confirmFavouriteDrivers([])}>
                            {t('booking.useOnDemand')}
                          </button>
                        )}
                      </div>
                      {selectedFavouriteNames.length > 0 && (
                        <p className="hint">{selectedFavouriteNames.map(({ displayName }) => displayName).join(', ')}</p>
                      )}
                      {favouriteError && <p id="booking-favourite-error" className="field__error" role="alert">{favouriteError}</p>}
                    </div>
                  )}
                  onChoice={changeTripChoice}
                  onTrip={(key, value, path) => {
                    if (key === 'pickupAddress') {
                      coverageReviewRef.current = false;
                      setPickupCoverage(null);
                    }
                    changeDriver((data) => ({
                      ...data, trip: { ...data.trip, [key]: value },
                      ...(key === 'pickupAddress' && {
                        pin: undefined, postalCode: undefined, postalProof: undefined, coverageReviewRequested: undefined
                      }),
                      ...(key === 'destination' && { destinationPin: undefined })
                    }));
                    clearError(`driverBooking.trip.${path}`);
                  }}
                  onPickup={(pickupAddress, pin, detectedAreaNames = [], postalInfo) => {
                    coverageReviewRef.current = false;
                    setPickupCoverage(null);
                    changeDriver((data) => ({
                      ...data, pin, trip: { ...data.trip, pickupAddress },
                      postalCode: pin ? postalInfo?.postalCode ?? null : undefined,
                      postalProof: pin ? postalInfo?.postalProof ?? null : undefined,
                      coverageReviewRequested: undefined,
                      pending: pin ? data.pending.filter((key) => key !== 'pickupPin') : data.pending
                    }));
                    clearError('driverBooking.trip.pickupAddress');
                    clearError('driverBooking.pickupPin');
                    const detectedAreas = detectedAreaNames
                      .map(validatePickupAreaText)
                      .filter(({ ok }) => ok)
                      .map(({ text }) => resolvePickupArea(areas, text));
                    const detectedArea = detectedAreas.find(({ status }) => status === 'matched') ?? detectedAreas[0];
                    if (detectedArea) changePickupArea(detectedArea.label);
                  }}
                  onDestination={(destination, destinationPin) => {
                    changeDriver((data) => ({ ...data, destinationPin, trip: { ...data.trip, destination } }));
                    clearError('driverBooking.trip.destination');
                  }}
                  onConfirm={confirmTripChoice}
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
                  <label htmlFor="booking-quantity"><span className="field__label-icon"><Clock size={15} /></span>Number of {service.rateUnit}s</label>
                  <div className="field__control-wrap">
                    <span className="field__control-icon"><Clock size={16} /></span>
                    <input
                    id="booking-quantity"
                    className="has-control-icon"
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
                  </div>
                  <p id="booking-quantity-hint" className={errors.bookingQuantity ? 'field__error' : 'hint'}>
                    {errors.bookingQuantity || `${service.bookingQuantity.min} ${t('booking.toWord')} ${formatQuantity(service.bookingQuantity.max, service.rateUnit)}.`}
                  </p>
                </div>
              )}

              {step.id === 'review' && !reviewReady && (
                reviewChecking ? (
                  <p className="loading-note" role="status">{t('booking.checking')}</p>
                ) : (
                  <p className="alert" role="alert">
                    {reviewCheckState.message}{' '}
                    <button
                      type="button"
                      className="text-link"
                      onClick={() => {
                        if (reviewCheckState.status === 'auth-required') {
                          loginPurposeRef.current = 'review-entry';
                          setAskLogin(true);
                        } else {
                          runReviewEntryCheck();
                        }
                      }}
                    >
                      {reviewCheckState.status === 'auth-required' ? t('common.signIn') : t('common.retry')}
                    </button>
                  </p>
                )
              )}

              {step.id === 'review' && reviewReady && (
                <Review
                  service={service}
                  steps={steps}
                  areaName={areaName}
                  coveragePending={coveragePending}
                  answers={answers}
                  quote={reviewedQuote}
                  driver={driver}
                  tripCategory={tripCategory}
                  vehicle={vehicle}
                  ratePending={ratePending}
                  onConfirmRate={() => {
                    updateEntry((entry) => ({ ...entry, vehicle: { ...vehicle, reviewedRateAmount: service.rateAmount, ratePending: false } }));
                    setProblem(null);
                  }}
                  distanceRate={terms?.ratePerKmPaise}
                  previousReview={previousReview}
                  rider={riderValue}
                  favourites={favourites}
                  bookerName={user?.role === 'customer' ? user.displayName : undefined}
                  accountPhone={user?.role === 'customer' ? user.phone : null}
                  selfPhone={selfPhone}
                  onEdit={(index) => go(index)}
                >
                  {checkout && (
                    <fieldset className="review__group booking-payment" data-invalid={Boolean(errors.paymentMethod)}
                      aria-describedby={errors.paymentMethod ? 'booking-payment-error' : undefined}>
                      <legend><span className="field__label-icon"><PaymentCard size={15} /></span>{t('booking.paymentMethod')}</legend>
                      <label className="booking-payment__option">
                        <input type="radio" name="paymentMethod" value="online" disabled={!onlineAvailable}
                          checked={paymentMethod === 'online'} onChange={() => {
                            updateEntry((entry) => ({ ...entry, paymentMethod: 'online' }));
                            clearError('paymentMethod');
                          }} />
                        <span className="booking-payment__icon"><PaymentCard size={20} /></span>
                        <span className="booking-payment__copy">
                          <strong>{t('booking.payOnlineNow')}</strong>
                          <small>{onlineAvailable ? t('booking.razorpayTestMode') : t('booking.unavailableForBooking')}</small>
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
                          <strong>{t('booking.payOffline')}</strong>
                          <small>{t('booking.paymentDueAfterTrip')}</small>
                        </span>
                      </label>
                      {errors.paymentMethod && <p id="booking-payment-error" className="field__error">{errors.paymentMethod}</p>}
                    </fieldset>
                  )}
                </Review>
              )}

            </fieldset>
          )}

          {problem?.step === step.id && (
            <p className="alert" role="alert">
              {problem.message}
              {problem.code === 'pickup_staff_review_required' && (
                <> <button type="button" className="text-link" onClick={requestStaffReview}>{t('booking.requestStaffReview')}</button></>
              )}
              {(problem.code === 'booking_settings_load_failed' || problem.code === 'booking_check_retry') && (
                <> <button type="button" className="text-link" onClick={() => runBooking()}>{t('common.retry')}</button></>
              )}
              {problem.code === 'booking_client_outdated' && (
                <> <button type="button" className="text-link" onClick={() => window.location.reload()}>{t('booking.reloadBooking')}</button></>
              )}
            </p>
          )}

          {(current > 0 || !hideServiceNext) && (
            <div className="book__nav">
              {current > 0 && (
                <button type="button" className="btn btn--ghost btn--large" disabled={sending} onClick={goBack}>
                  {t('common.back')}
                </button>
              )}
              {!hideServiceNext && (
                <button
                  type="submit"
                  className="btn btn--large book__next"
                  disabled={sending || showUnavailable || (!choosing && driverAssist && !options) || (step.id === 'review' && (ratePending || !reviewReady))}
                >
                  {step.id === 'review'
                    ? reviewChecking
                      ? t('booking.checking')
                      : sending
                        ? t('booking.sending')
                        : checkout ? t('common.bookNow') : t('common.book')
                    : sending
                      ? t('booking.checking')
                      : step.asksTrip ? t('common.continue') : `${t('booking.nextPrefix')} ${steps[current + 1].title}`}
                  <ArrowRight />
                </button>
              )}
            </div>
          )}
          {(current > 0 || Object.keys(answers).length > 0) && (
            <button type="button" className="text-link book__start-over" disabled={sending} onClick={startOver}>
              {t('booking.startOver')}
            </button>
          )}
          {step.id === 'review' && reviewReady && !showUnavailable && !user && (
            <p className="book__note">{t('booking.signInBeforeSent')}</p>
          )}
          {step.id === 'review' && reviewReady && !showUnavailable && user && user.role !== 'customer' && (
            <p className="book__note">{t('booking.needCustomerAccount')}</p>
          )}
        </form>

        {!choosing && !reviewing && !showUnavailable && <ServiceSummary service={service} quote={quote} distanceRate={terms?.ratePerKmPaise} />}
      </div>

      {pickerOpen && customerId != null && allowFavourite && step.asksTrip && (
        <FavouriteDriverDialog favourites={favourites} status={favouritesStatus} selected={selectedFavouriteIds}
          onRetry={reloadFavourites} onClose={closeFavouritePicker} onConfirm={confirmFavouriteDrivers} />
      )}
      {askLogin && (
        <LoginDialog
          serviceName={service.name}
          mode={loginPurposeRef.current === 'favourites' ? 'favourites' : 'send'}
          onSignedIn={(nextToken, nextUser) => {
            if (loginPurposeRef.current === 'favourites') {
              setAskLogin(false);
              reloadFavourites();
              setPickerOpen(true);
            } else if (loginPurposeRef.current === 'review-entry') {
              if (step.id === 'review') runReviewEntryCheck(nextToken, nextUser);
              else runBooking(nextToken, nextUser);
            } else {
              runBooking(nextToken, nextUser);
            }
          }}
          onClose={() => {
            setAskLogin(false);
            if (loginPurposeRef.current === 'favourites') closeFavouritePicker();
            if (step.id === 'review' && !reviewReady) {
              setReviewCheckState({
                key: reviewCheckKey,
                status: 'auth-required',
                message: t('booking.signInBeforeSent'),
                code: 'auth_required'
              });
            }
          }}
        />
      )}
    </>
  );
}

function BookingBackdrop() {
  const video = useRef(null);
  const [allowed, setAllowed] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const preference = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!preference || navigator.connection?.saveData) return;
    const update = () => {
      setAllowed(!preference.matches);
      if (preference.matches) setPlaying(false);
    };
    update();
    preference.addEventListener('change', update);
    return () => preference.removeEventListener('change', update);
  }, []);

  const showVideo = allowed && !failed;
  return (
    <>
      <div className="book__backdrop" aria-hidden="true">
        {showVideo && (
          <video
            ref={video}
            src="/images/booking-mobility.mp4"
            autoPlay
            muted
            loop
            playsInline
            onPlaying={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onError={() => setFailed(true)}
          />
        )}
      </div>
      {showVideo && (
        <button
          className="btn btn--ghost btn--small book__playback"
          type="button"
          onClick={() => {
            if (video.current.paused) video.current.play().catch(() => {});
            else video.current.pause();
          }}
        >
          {playing ? t('login.pauseAnimation') : t('login.playAnimation')}
        </button>
      )}
    </>
  );
}

export default function BookPage() {
  useLocale();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { user, checking, checkFailed, retrySessionCheck } = useAuth();
  const [pending, setPending] = useState(readPendingBooking);
  const [recoveredFailure, setRecoveredFailure] = useState(null);
  const { services, state, retry } = useServices();
  const bookableServices = services.filter((service) => service.bookable !== false);
  const { areas, state: areaState } = useAreas();
  const loading = state === 'loading' || areaState === 'loading';
  const failed = state === 'error' || areaState === 'error';
  const customer = user?.role === 'customer' ? user : null;
  const [flowKey, setFlowKey] = useState('guest');
  const flowSeq = useRef(0);
  const prevCustomerIdRef = useRef(customer?.id ?? null);
  useEffect(() => {
    const previous = prevCustomerIdRef.current;
    const now = customer?.id ?? null;
    if (previous === now) return;
    prevCustomerIdRef.current = now;
    if (previous == null) return; // first sign-in: keep current answers mounted
    flowSeq.current += 1;
    setFlowKey(now != null ? `cust-${now}` : `guest-${flowSeq.current}`);
  }, [customer?.id]);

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

  // Signed-out visitors explore every step and see pricing; sign-in is asked
  // only at Review -> Send (AUD-008). While checking a cached or cross-tab
  // updated session, keep the form hidden until verification finishes.
  const gated = !pending && (checking || checkFailed);

  return (
    <div className="book">
      <div className="shell">
        <header className="book__head">
          <h1 className="eyebrow">{t('booking.bookAServiceHeading')}</h1>
          {params.get('step') !== 'review' && <BookingBackdrop />}
        </header>

        {gated && checking && <p className="loading-note">{t('booking.checkingAccount')}</p>}

        {gated && !checking && checkFailed && (
          <div className="book__panel">
            <p className="alert" role="alert">{t('booking.accountCheckFailed')}</p>
            <button type="button" className="btn" onClick={retrySessionCheck}>{t('common.retry')}</button>
          </div>
        )}

        {!pending && !gated && loading && !failed && <p className="loading-note">{t('booking.loadingForm')}</p>}

        {!pending && !gated && failed && (
          <p className="alert" role="alert">
            The booking form did not load.{' '}
            <button type="button" className="text-link" onClick={areaState === 'error' ? () => window.location.reload() : retry}>{t('common.retry')}</button>
          </p>
        )}

        {!pending && !gated && !loading && !failed && bookableServices.length === 0 && (
          <p className="loading-note">
            No services are open for booking right now.{' '}
            <Link to="/contact" className="text-link">{t('booking.sendEnquiryLink')}</Link>.
          </p>
        )}

        {pending && <BookingRecovery pending={pending} onBooked={onBooked} onRejected={onRejected} />}
        {!pending && !gated && !loading && !failed && bookableServices.length > 0 && (
          <BookingFlow key={flowKey} services={bookableServices} areas={areas} onPending={onPending} onBooked={onBooked}
            recoveredFailure={recoveredFailure} />
        )}
      </div>
    </div>
  );
}
