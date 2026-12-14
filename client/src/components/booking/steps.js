// Splits a service's admin-defined fields into the pages of the booking flow.

import { bookingQuote } from '../../api.js';
import { t } from '../../i18n.js';
import {
  isBookingPhone,
  isTripDate,
  isTripTime,
  legacyBookingFields,
  normalizeRiderPhone,
  structuredTripFields,
  tripPickupWindow
} from '../../../../shared/driver-trip.mjs';
import { validatePickupAreaText } from '../../../../shared/pickup-area.mjs';
import { normalizePin, selectedCategory } from './driverDraft.js';
import { RIDER_CONTACT, RIDER_SELF, resolveRider, validateRider } from './riderDraft.js';
import { VEHICLE_GROUPS } from './vehicleDraft.js';

const WHERE_WORDS = /address|location|destination|where|apartment|landmark/i;
const RIDER_CONTACT_PREFIX = 'driverBooking.trip.riderContact.';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;
const OLD_STEPS_WITH_WHEN = ['service', 'where', 'when', 'details', 'review'];
const OLD_STEPS_WITHOUT_WHEN = ['service', 'where', 'details', 'review'];
const TRIP_GROUPS = ['timing', 'tripType', 'driverPreference'];
const TRIP_CATEGORY_ERROR = 'driverBooking.tripArea';

function stepFor(field) {
  if (field.type === 'date' || field.type === 'time') return 'when';
  if (field.type === 'location') return 'where';
  if (field.type === 'phone' || field.type === 'email') return 'details';
  return WHERE_WORDS.test(`${field.key} ${field.label}`) ? 'where' : 'details';
}

const PAGES = [
  { id: 'plan', get title() { return t('booking.stepPlan'); }, get heading() { return t('booking.stepPlanTripHeading'); } },
  { id: 'where', get title() { return t('booking.location'); }, get heading() { return t('booking.stepWhereHeading'); }, get subheading() { return t('booking.stepWhereSubheading'); } },
  { id: 'when', get title() { return t('booking.stepSchedule'); }, get heading() { return t('booking.stepWhenHeading'); } },
  { id: 'details', get title() { return t('booking.stepDetails'); }, get heading() { return t('booking.stepDetailsHeading'); } }
];

export function isDriverAssistService(service) {
  if (!service) return false;
  return service.slug === 'driver-assist' ||
    service.driverBookingMode === 'structured' ||
    service.driverBookingMode === 'legacy' ||
    Boolean(service.driverVehicleOptions);
}

// A page with nothing to ask is left out, except Details (the rider choice
// always lives there) and Driver Assist Plan/Location (fixed step order).
export function buildSteps(service, areas = []) {
  const structured = service.driverBookingMode === 'structured';
  const legacy = service.driverBookingMode === 'legacy';
  const driverAssist = isDriverAssistService(service);
  const configuredFields = service.formFields ?? [];
  const fieldsForService = (legacy ? legacyBookingFields(configuredFields) : configuredFields).filter(({ key }) =>
    (!structured || !structuredTripFields.has(key)) && (!driverAssist || key !== 'contact_phone')
  );
  const pages = PAGES.map((page) => {
    const fields = page.id === 'plan' ? [] : fieldsForService.filter((field) => stepFor(field) === page.id);
    const asksVehicle = page.id === 'plan' && (driverAssist || Boolean(service.driverVehicleOptions));
    const asksTripCategory = page.id === 'plan' && (structured || Boolean(service.driverTripArea));
    const asksTrip = page.id === 'where' && structured;
    // Structured Location always asks the typed pickup area (spec
    // 0017), even with an empty catalog; other modes need areas.
    const asksArea = page.id === 'where' && !legacy && (areas.length > 0 || structured);
    const asksRider = page.id === 'details';
    const asksQuantity = page.id === 'when' && Boolean(service.bookingQuantity);
    return {
      ...page,
      title: structured && asksQuantity && !fields.length ? t('booking.stepDuration') : page.title,
      heading: asksQuantity && !fields.length ? t('booking.stepHowLongHeading') : page.heading,
      fields,
      asksArea,
      asksTrip,
      asksTripCategory,
      asksVehicle,
      asksRider,
      asksQuantity,
      // Names under which the server reports problems for this page.
      keys: [
        ...(asksArea ? ['areaId', 'pickupAreaText'] : []),
        ...(asksTripCategory ? [TRIP_CATEGORY_ERROR] : []),
        ...fields.map((field) => field.key),
        ...(asksQuantity ? ['bookingQuantity'] : [])
      ]
    };
  }).filter((page) =>
    (driverAssist && (page.id === 'plan' || page.id === 'where')) ||
    page.asksTrip || page.asksVehicle || page.asksRider || page.keys.length > 0
  );

  return [
    { id: 'service', get title() { return t('booking.service'); }, get heading() { return t('booking.stepServiceHeading'); }, fields: [], keys: [] },
    ...pages,
    { id: 'review', get title() { return t('booking.stepReview'); }, get heading() { return service.checkout ? t('booking.stepReviewBookHeading') : t('booking.stepCheckSendHeading'); }, fields: [], keys: ['paymentMethod'] }
  ];
}

export function ownsError(page, key) {
  if (!page) return false;
  if (page.keys.includes(key)) return true;
  if (page.asksVehicle && key.startsWith('vehicle.')) return true;
  if (page.asksTrip && key.startsWith('driverBooking.') && key !== TRIP_CATEGORY_ERROR && !key.startsWith(RIDER_CONTACT_PREFIX)) return true;
  // contact_phone is the legacy name for the Details self number; a server
  // that still reports it must not block earlier pages as an unknown key.
  if (page.asksRider && (
    key === 'rider' || key === 'selfPhone' || key === 'contact_phone' ||
    key.startsWith('rider.') || key.startsWith(RIDER_CONTACT_PREFIX)
  )) return true;
  return false;
}

export function convertLegacyReached(reached, currentSteps) {
  if (typeof reached !== 'number' || !Number.isInteger(reached) || reached < 0 || reached >= OLD_STEPS_WITH_WHEN.length) {
    return null;
  }
  const currentIds = currentSteps.map(({ id }) => id);
  const candidates = [];
  for (const oldList of [OLD_STEPS_WITH_WHEN, OLD_STEPS_WITHOUT_WHEN]) {
    if (reached >= oldList.length) continue;
    let resolvedIndex = -1;
    for (let i = reached; i >= 0; i -= 1) {
      const idx = currentIds.indexOf(oldList[i]);
      if (idx >= 0) {
        resolvedIndex = idx;
        break;
      }
    }
    if (resolvedIndex < 0) return null;
    candidates.push(resolvedIndex);
  }
  if (!candidates.length) return null;
  return currentIds[Math.min(...candidates)];
}

export function legacyReachedFor(reachedStepId, currentSteps) {
  const hasWhen = currentSteps.some(({ id }) => id === 'when');
  const oldIds = hasWhen ? OLD_STEPS_WITH_WHEN : OLD_STEPS_WITHOUT_WHEN;
  const mapped = reachedStepId === 'plan' ? 'where' : reachedStepId;
  const idx = oldIds.indexOf(mapped);
  if (idx >= 0) return idx;
  if (reachedStepId === 'when' && !hasWhen) return oldIds.indexOf('where');
  return 0;
}

function validateConfiguredFields(fields, answers, errors, now) {
  const source = answers && typeof answers === 'object' ? answers : {};
  let validDate;
  let validTime;
  for (const field of fields) {
    const raw = source[field.key];
    if (field.type === 'location') {
      const empty = raw == null || raw === '' || (raw?.lat === '' && raw?.lng === '');
      if (empty) {
        if (field.required) errors[field.key] = `${field.label} is required`;
        continue;
      }
      const lat = Number(raw?.lat);
      const lng = Number(raw?.lng);
      if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
        errors[field.key] = 'Share your location or enter valid coordinates';
      }
      continue;
    }

    const text = String(raw ?? '').trim();
    if (!text) {
      if (field.required) errors[field.key] = `${field.label} is required`;
      continue;
    }
    const limit = field.type === 'textarea' ? 2000 : 255;
    if (text.length > limit) {
      errors[field.key] = `Keep it under ${limit} characters`;
      continue;
    }
    if (field.type === 'number' && !Number.isFinite(Number(text))) errors[field.key] = 'Enter a number';
    else if (field.type === 'phone' && !isBookingPhone(text)) errors[field.key] = 'Enter a valid phone number';
    else if (field.type === 'email' && !EMAIL_RE.test(text)) errors[field.key] = 'Enter a valid email address';
    else if (field.type === 'date') {
      if (!DATE_RE.test(text) || Number.isNaN(Date.parse(text))) errors[field.key] = 'Pick a date';
      else if (field.key === 'service_date') validDate = text;
    } else if (field.type === 'time') {
      if (!TIME_RE.test(text)) errors[field.key] = 'Pick a time';
      else if (field.key === 'start_time') validTime = text;
    } else if (field.type === 'select' && !field.options?.includes(text)) {
      errors[field.key] = 'Choose one of the options';
    }
  }
  if (validDate) {
    const window = tripPickupWindow(now);
    if (validDate < window.date) errors.service_date = 'Choose a future pickup date.';
    else if (validTime && `${validDate}T${validTime}` <= window.after) errors.start_time = 'Choose a future pickup time.';
  }
}

function validateStructuredLocation(driver, details, now) {
  const pending = driver.pending ?? [];
  for (const key of pending) {
    if (key === 'tripArea') continue;
    details[`driverBooking.${key}`] = key === 'pickupPin'
      ? t('booking.reviewPickupDetails')
      : driver.choices?.[key] ? t('booking.optionChanged') : t('booking.previousOptionUnavailable');
  }
  for (const group of TRIP_GROUPS) {
    const choices = driver.settings?.[group]?.choices ?? [];
    if (!choices.some(({ id }) => id === driver.choices?.[group])) {
      details[`driverBooking.${group}`] ??= t('booking.selectOrConfirmChoice');
    }
  }
  if (driver.choices?.driverPreference === 'favorite'
    && !(driver.favoriteEmployeeIds?.length || driver.favoriteEmployeeId)) {
    details['driverBooking.favoriteEmployeeIds'] = t('booking.chooseSavedDrivers');
    details['driverBooking.favoriteEmployeeId'] = t('booking.chooseSavedDrivers');
  }
  const mapPickup = driver.settings?.mapPickup;
  if (mapPickup?.pinRequired && !normalizePin(driver.pin)) {
    details['driverBooking.pickupPin'] ??= t('booking.pinRequired');
  } else if (mapPickup && !mapPickup.enabled && driver.pin) {
    details['driverBooking.pickupPin'] ??= t('booking.pinPolicyChanged');
  }

  const trip = driver.trip ?? {};
  const pickupAddress = typeof trip.pickupAddress === 'string' ? trip.pickupAddress.trim() : '';
  if (!pickupAddress || pickupAddress.length > 500) {
    details['driverBooking.trip.pickupAddress'] = 'Enter a pickup address of 1 to 500 characters.';
  }
  for (const [key, msg] of [
    ['pickupApartment', 'Enter an apartment / home name and floor of 1 to 255 characters.'],
    ['pickupLandmark', 'Enter a landmark of 1 to 255 characters.']
  ]) {
    const val = trip[key];
    if (val !== undefined && val !== '' && (typeof val !== 'string' || val.trim().length > 255)) {
      details[`driverBooking.trip.${key}`] = msg;
    }
  }
  const destination = typeof trip.destination === 'string' ? trip.destination.trim() : '';
  if (driver.choices?.tripType === 'one_way' && (!destination || destination.length > 500)) {
    details['driverBooking.trip.destination'] = 'Enter a destination of 1 to 500 characters.';
  }
  const rawDistance = trip.approxDistanceKm;
  if (rawDistance !== undefined && rawDistance !== '') {
    const km = typeof rawDistance === 'number'
      ? rawDistance
      : typeof rawDistance === 'string' && rawDistance.trim() !== '' ? Number(rawDistance) : NaN;
    if (!Number.isFinite(km) || km <= 0 || km > 10000) {
      details['driverBooking.trip.approxDistanceKm'] = 'Enter an approximate distance above 0 and up to 10,000 km, or leave it blank.';
    }
  }

  const window = tripPickupWindow(now);
  let pickupLocal;
  if (driver.choices?.timing === 'schedule') {
    const s = trip.schedule;
    const validDate = isTripDate(s?.date);
    const validTime = isTripTime(s?.time);
    if (!validDate) details['driverBooking.trip.schedule.date'] = 'Pick a valid date.';
    if (!validTime) details['driverBooking.trip.schedule.time'] = 'Enter a valid time.';
    if (validDate && validTime) {
      pickupLocal = `${s.date}T${s.time}`;
      if (pickupLocal <= window.after || pickupLocal > window.through) {
        details['driverBooking.trip.schedule.time'] = 'Choose a future pickup time within one calendar month.';
      }
    }
  }

  const ret = trip.return;
  const empty = (v) => v === undefined || v === '';
  if (driver.choices?.tripType === 'round_trip' && ret !== undefined && (!empty(ret?.date) || !empty(ret?.time))) {
    const validDate = isTripDate(ret?.date);
    const validTime = isTripTime(ret?.time);
    if (!validDate) details['driverBooking.trip.return.date'] = 'Pick a valid date.';
    if (!validTime) details['driverBooking.trip.return.time'] = 'Enter a valid time.';
    if (validDate && validTime && `${ret.date}T${ret.time}` <= (pickupLocal ?? window.after)) {
      details['driverBooking.trip.return.time'] = 'Choose a return time after pickup.';
    }
  }
}

// Finds the earliest incomplete or pending prerequisite page before Review.
export function firstBlockingStep(steps, {
  service,
  areas = [],
  areaId = '',
  pickupAreaText = '',
  pickupPinMode = false,
  answers = {},
  quantity,
  vehicle,
  driver,
  tripCategoryDraft = driver,
  rider,
  accountPhone,
  selfPhone = '',
  now = new Date()
} = {}) {
  for (let i = 1; i < steps.length - 1; i += 1) {
    const page = steps[i];
    const details = {};
    const categoryPending = page.asksTripCategory && tripCategoryDraft?.pending?.includes('tripArea');
    if (page.asksTripCategory && tripCategoryDraft) {
      const selected = selectedCategory(tripCategoryDraft);
      if (categoryPending) {
        details[TRIP_CATEGORY_ERROR] = t(selected ? 'booking.optionChanged' : 'booking.previousOptionUnavailable');
      } else if (!selected) {
        details[TRIP_CATEGORY_ERROR] = t('booking.selectOrConfirmChoice');
      }
    }

    if (page.asksVehicle && service?.driverVehicleOptions) {
      for (const key of Object.keys(VEHICLE_GROUPS)) {
        if (!vehicle?.selections?.[key]?.id || vehicle?.pending?.[key]) {
          details[`vehicle.${key}Id`] = t('booking.selectOrConfirmChoice');
        }
      }
      if (Object.keys(details).some((key) => key.startsWith('vehicle.')) && !details[TRIP_CATEGORY_ERROR]) {
        return { index: i, step: page, message: t('booking.checkVehicleChoices'), details };
      }
    }

    if (page.asksArea && page.asksTrip) {
      // Structured Location: valid typed text passes here; an exact
      // catalog match is server-checked, unmatched text goes to
      // coverage review instead of blocking (spec 0017). PIN mode
      // (spec 0019) never gates on the typed label.
      if (!pickupPinMode) {
        const typed = validatePickupAreaText(pickupAreaText);
        if (!typed.ok) details.pickupAreaText = typed.error;
      }
    } else if (page.asksArea && areas.length > 0 && !areas.some(({ id }) => String(id) === String(areaId))) {
      details.areaId = t('booking.chooseAreaEllipsis');
    }

    if (page.asksTrip && driver) {
      validateStructuredLocation(driver, details, now);
    }

    if (page.fields.length > 0) {
      validateConfiguredFields(page.fields, answers, details, now);
    }

    if (page.asksQuantity && service && !bookingQuote(service, quantity)) {
      details.bookingQuantity = t('booking.chooseLengthCurrent');
    }

    let riderErrorCount = 0;
    if (page.asksRider) {
      const riderErrors = validateRider(rider, {
        structured: Boolean(driver),
        accountPhone,
        selfPhone
      });
      riderErrorCount = Object.keys(riderErrors).length;
      Object.assign(details, riderErrors);
      if (rider?.kind === RIDER_CONTACT && !rider.copy) {
        const key = driver ? `${RIDER_CONTACT_PREFIX}name` : 'rider.name';
        details[key] ??= t('booking.chooseContactOrRider');
        riderErrorCount += 1;
      }
    }

    if (Object.keys(details).length) {
      const message = categoryPending || (page.asksTrip && driver?.pending?.some((key) => key !== 'tripArea'))
        ? t('booking.checkUpdatedOptions')
        : page.asksQuantity && details.bookingQuantity
          ? t('booking.checkBookingLength')
          : page.asksRider && riderErrorCount > 0
            ? t('booking.checkRiderDetails')
            : t('booking.checkHighlightedFields');
      return { index: i, step: page, message, details };
    }
  }
  return null;
}

// The unfinished booking is kept for this browser tab, so a refresh does not lose it.
const DRAFT_KEY = 'oma.booking';

export function readDraft() {
  try {
    return JSON.parse(window.sessionStorage.getItem(DRAFT_KEY)) || {};
  } catch {
    return {};
  }
}

// A draft belongs to the account that started it: a draft with another owner is
// ignored. An older draft without an owner keeps its trip and vehicle answers but
// asks for the rider again. An older owned self draft moves its old contact_phone
// into selfPhone only when the account still needs a number.
export function restoreDraftFor(draft, ownerId, { services, areas = [], accountPhone } = {}) {
  if (!draft || typeof draft !== 'object') return {};
  // A signed-out exploration draft (AUD-008) carries the 'guest' sentinel: it
  // restores for a guest and is adopted by the customer who next signs in,
  // keeping trip and rider answers. Customer-owned drafts never restore here.
  const guestDraft = draft.ownerId === 'guest';
  if (!guestDraft && draft.ownerId != null && Number(draft.ownerId) !== Number(ownerId)) return {};
  if (!draft.slug) return {};
  const answers = { ...(draft.answers ?? {}) };
  const oldPhone = answers.contact_phone;
  delete answers.contact_phone;
  const service = services?.find((entry) => entry.slug === draft.slug) || services?.[0];
  const steps = service ? buildSteps(service, areas) : null;
  let reachedStep;
  let reached = 0;
  if (steps) {
    if (draft.flowVersion === 2) {
      if (typeof draft.reachedStep === 'string' && steps.some(({ id }) => id === draft.reachedStep)) {
        reachedStep = draft.reachedStep;
        reached = legacyReachedFor(reachedStep, steps);
      }
    } else if (draft.flowVersion == null) {
      const converted = convertLegacyReached(draft.reached, steps);
      if (converted) {
        reachedStep = converted;
        reached = legacyReachedFor(converted, steps);
      }
    } else {
      // Unknown future flow version: retain input and restart at the first booking page.
      reachedStep = steps[1]?.id ?? steps[0]?.id;
      reached = reachedStep ? legacyReachedFor(reachedStep, steps) : 0;
    }
  } else {
    if (draft.flowVersion === 2 && typeof draft.reachedStep === 'string') reachedStep = draft.reachedStep;
    if (typeof draft.reached === 'number' && Number.isInteger(draft.reached) && draft.reached >= 0) reached = draft.reached;
  }

  if (draft.ownerId == null && !guestDraft) {
    const driver = draft.driver?.trip
      ? { ...draft.driver, trip: { ...draft.driver.trip } }
      : draft.driver;
    if (driver?.trip) delete driver.trip.riderContact;
    return {
      ...draft,
      ownerId,
      answers,
      driver,
      rider: undefined,
      selfPhone: undefined,
      flowVersion: 2,
      reachedStep,
      reached
    };
  }
  const restoredRider = resolveRider(draft.rider, service);
  const needsAccountPhone = !normalizeRiderPhone(accountPhone);
  let selfPhone = typeof draft.selfPhone === 'string' ? draft.selfPhone : '';
  if (!selfPhone && typeof oldPhone === 'string' && restoredRider.kind === RIDER_SELF && needsAccountPhone) {
    selfPhone = oldPhone;
  }
  return {
    ...draft,
    answers,
    ...(selfPhone && { selfPhone }),
    flowVersion: 2,
    reachedStep,
    reached
  };
}

export function readDraftFor(ownerId, options) {
  return restoreDraftFor(readDraft(), ownerId, options);
}

export function saveDraft(draft) {
  try {
    window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    return true;
  } catch {
    // Storage can be blocked; the booking still works without it.
    return false;
  }
}

export function clearDraft() {
  try {
    window.sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    // Nothing to clear.
  }
}
