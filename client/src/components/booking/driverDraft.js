import { isTripDate, isTripTime, tripPickupWindow } from '../../../../shared/driver-trip.mjs';
import { DRIVER_BOOKING_GROUP_LABELS } from '../../driverBooking.js';

export function normalizePin(pin) {
  const coordinate = (value, bound) => (
    (typeof value === 'number' || (typeof value === 'string' && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()))) &&
    Number.isFinite(Number(value)) && Math.abs(Number(value)) <= bound
  );
  if (coordinate(pin?.lat, 90) && coordinate(pin?.lng, 180)) {
    return { lat: Number(pin.lat), lng: Number(pin.lng) };
  }
}

function syncCategoryChoice(id, current, previous, pending) {
  const next = current.choices.find((choice) => choice.id === id);
  const last = previous?.choices.find((choice) => choice.id === id);
  if (id && (!next || (last && next.label !== last.label))) pending.add('tripArea');
  return next?.id ?? '';
}

export function favoriteIdsOf(driver) {
  const raw = driver?.favoriteEmployeeIds
    ?? (driver?.favoriteEmployeeId != null ? [driver.favoriteEmployeeId] : []);
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))];
}

export function syncDriverDraft(saved, answers, settings, homeDate) {
  const { settings: previous, legacyTripArea, pending = [], ...data } = saved || {};
  const favoriteEmployeeIds = favoriteIdsOf(data);
  const choices = { ...data.choices };
  const trip = { ...data.trip };
  const waiting = new Set(pending);
  let pin = data.pin;
  waiting.delete('rider');

  for (const group of Object.keys(DRIVER_BOOKING_GROUP_LABELS)) {
    if (group === 'tripArea') {
      choices.tripArea = syncCategoryChoice(choices.tripArea, settings.tripArea, legacyTripArea ?? previous?.tripArea, waiting);
      continue;
    }
    const options = settings[group].choices;
    if (!previous) {
      choices[group] = group === 'driverPreference' ? 'on_demand' : settings[group].defaultId;
      continue;
    }
    // Details owns the rider choice; a settings refresh must not reset it.
    if (group === 'rider') continue;
    if (group === 'driverPreference' && choices[group] === 'favorite' && !favoriteEmployeeIds.length) waiting.add(group);
    const id = choices[group];
    const option = options.find((choice) => choice.id === id);
    if (!option) {
      choices[group] = '';
      waiting.add(group);
    } else if (option.label !== previous[group].choices.find((choice) => choice.id === id)?.label) {
      waiting.add(group);
    }
  }

  if (!previous) {
    const oldAddress = typeof answers.pickup_address === 'string' ? answers.pickup_address.trim() : '';
    const oldApartment = typeof answers.pickup_apartment === 'string' ? answers.pickup_apartment.trim() : '';
    const oldLandmark = typeof answers.pickup_landmark === 'string' ? answers.pickup_landmark.trim() : '';
    const newAddress = trip.pickupAddress?.trim();
    if (!newAddress && oldAddress) trip.pickupAddress = oldAddress;
    const currentApartment = typeof trip.pickupApartment === 'string' ? trip.pickupApartment.trim() : '';
    if (!currentApartment && oldApartment) trip.pickupApartment = oldApartment;
    const currentLandmark = typeof trip.pickupLandmark === 'string' ? trip.pickupLandmark.trim() : '';
    if (!currentLandmark && oldLandmark) trip.pickupLandmark = oldLandmark;
    if (!trip.destination?.trim() && typeof answers.destination === 'string') trip.destination = answers.destination.trim();
    if (!pin && settings.mapPickup.enabled && (!newAddress || newAddress === oldAddress)) {
      pin = normalizePin(answers.pickup_location);
    }
  }
  const policy = settings.mapPickup;
  const address = typeof trip.pickupAddress === 'string' ? trip.pickupAddress.trim() : '';
  const restoredPin = address && address.length <= 500 ? normalizePin(pin) : undefined;
  if (restoredPin) trip.pickupAddress = address;
  if ((previous?.mapPickup.enabled && !policy.enabled && restoredPin) ||
      (policy.pinRequired && !restoredPin && (pin != null || (previous && !previous.mapPickup.pinRequired)))) {
    waiting.add('pickupPin');
  }
  pin = policy.enabled ? restoredPin : undefined;

  if (settings.timing.choices.some(({ id }) => id === 'schedule') &&
      !trip.schedule?.date && !trip.schedule?.time) {
    const { date, lastDate, after, through } = tripPickupWindow();
    const dateFits = (value) => isTripDate(value) && value >= date && value <= lastDate;
    const fromHome = dateFits(homeDate);
    if (fromHome || (!previous && dateFits(answers.service_date))) {
      const chosenDate = fromHome ? homeDate : answers.service_date;
      const time = answers.start_time;
      const local = `${chosenDate}T${time}`;
      trip.schedule = { date: chosenDate, time: !fromHome && isTripTime(time) && local > after && local <= through ? time : '' };
      choices.timing = 'schedule';
    }
  }
  const { favoriteEmployeeId: _legacyFavorite, favoriteEmployeeIds: _rawFavoriteIds, ...rest } = data;
  // A new point needs a new review choice. An unchanged manual pickup
  // can keep its explicit choice even though it has never had a point.
  if (!pin) {
    if (data.pin || rest.postalProof || !address || policy.pinRequired) delete rest.coverageReviewRequested;
    delete rest.postalCode;
    delete rest.postalProof;
  }
  return {
    ...rest, settings, choices, trip, pin, pending: [...waiting],
    ...(favoriteEmployeeIds.length ? { favoriteEmployeeIds } : {})
  };
}

export function tripPayload(driver) {
  const { settings, choices, trip, pin } = driver;
  const favoriteEmployeeIds = favoriteIdsOf(driver);
  const position = settings.mapPickup.enabled ? normalizePin(pin) : undefined;
  return {
    revision: settings.revision,
    choices,
    ...(choices.driverPreference === 'favorite' && favoriteEmployeeIds.length
      ? { favoriteEmployeeIds } : {}),
    pickupPin: position,
    trip: {
      pickupAddress: trip.pickupAddress,
      ...(typeof trip.pickupApartment === 'string' && trip.pickupApartment
        ? { pickupApartment: trip.pickupApartment } : {}),
      ...(typeof trip.pickupLandmark === 'string' && trip.pickupLandmark
        ? { pickupLandmark: trip.pickupLandmark } : {}),
      ...(choices.tripType === 'one_way' && { destination: trip.destination }),
      ...(trip.approxDistanceKm !== undefined && trip.approxDistanceKm !== '' && Number(trip.approxDistanceKm) > 0
        ? { approxDistanceKm: Number(trip.approxDistanceKm) } : {}),
      ...(choices.timing === 'schedule' && { schedule: trip.schedule }),
      ...(choices.tripType === 'round_trip' && { return: trip.return }),
      ...(choices.rider === 'add_contact' && { riderContact: trip.riderContact })
    }
  };
}

// The rider chosen on Details is the only source of the rider copy. A saved
// contact ID is never sent; only the copied name, phone, and city travel.
export function riderPayload(driver) {
  const { choices, trip } = driver;
  return choices.rider === 'add_contact' && trip.riderContact ? trip.riderContact : undefined;
}

export function selectedCategory(driver) {
  const area = driver?.legacyTripArea ?? driver?.settings?.tripArea;
  return area?.choices.find(({ id }) => id === driver.choices?.tripArea);
}

export function syncLegacyTripCategory(saved, tripArea) {
  if (!tripArea) return null;
  if (saved?.legacyTripArea === tripArea) return saved;
  const pending = new Set(saved?.pending);
  const id = syncCategoryChoice(saved?.choices?.tripArea, tripArea, saved?.legacyTripArea ?? saved?.settings?.tripArea, pending);
  return { ...saved, legacyTripArea: tripArea, choices: { ...saved?.choices, tripArea: id }, pending: [...pending] };
}

export function reviewTerms(quote, category, ratePerKmPaise = category?.ratePerKmPaise, checkoutTerms) {
  return { quote, ratePerKmPaise, description: category?.description, ...(checkoutTerms && { checkoutTerms }) };
}

export function changedTerms(before, after) {
  if (!before || !after) return false;
  return before.checkoutTerms !== after.checkoutTerms || before.ratePerKmPaise !== after.ratePerKmPaise || before.description !== after.description ||
    Boolean(before.quote) !== Boolean(after.quote) ||
    Object.entries(before.quote ?? {}).some(([key, value]) => value !== after.quote?.[key]);
}
