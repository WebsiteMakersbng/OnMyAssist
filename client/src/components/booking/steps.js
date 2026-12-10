// Splits a service's admin-defined fields into the pages of the booking flow.

import { normalizeRiderPhone, structuredTripFields } from '../../../../shared/driver-trip.mjs';
import { RIDER_SELF, resolveRider } from './riderDraft.js';

const WHERE_WORDS = /address|location|destination|where|apartment|landmark/i;

function stepFor(field) {
  if (field.type === 'date' || field.type === 'time') return 'when';
  if (field.type === 'location') return 'where';
  if (field.type === 'phone' || field.type === 'email') return 'details';
  return WHERE_WORDS.test(`${field.key} ${field.label}`) ? 'where' : 'details';
}

const PAGES = [
  { id: 'where', title: 'Location', heading: 'Where should we come?' },
  { id: 'when', title: 'Schedule', heading: 'When do you need it?' },
  { id: 'details', title: 'Details', heading: 'A few more details' }
];

// A page with nothing to ask is left out, except Details: the rider choice always
// lives there.
export function buildSteps(service, areas) {
  const structured = service.driverBookingMode === 'structured';
  const driverAssist = service.slug === 'driver-assist' || structured || service.driverBookingMode === 'legacy';
  const fieldsForService = service.formFields.filter(({ key }) =>
    (!structured || !structuredTripFields.has(key)) && (!driverAssist || key !== 'contact_phone')
  );
  const pages = PAGES.map((page) => {
    const fields = fieldsForService.filter((field) => stepFor(field) === page.id);
    const asksVehicle = page.id === 'where' && Boolean(service.driverVehicleOptions);
    const asksTrip = page.id === 'where' && structured;
    const asksArea = page.id === 'where' && areas.length > 0;
    const asksRider = page.id === 'details';
    const asksQuantity = page.id === 'when' && Boolean(service.bookingQuantity);
    return {
      ...page,
      title: structured && asksQuantity && !fields.length ? 'Duration' : page.title,
      heading: asksTrip ? 'Plan your trip' : asksQuantity && !fields.length ? 'How long do you need it?' : page.heading,
      fields,
      asksArea,
      asksTrip,
      asksVehicle,
      asksRider,
      asksQuantity,
      // Names under which the server reports problems for this page.
      keys: [
        ...(asksArea ? ['areaId'] : []),
        ...fields.map((field) => field.key),
        ...(asksQuantity ? ['bookingQuantity'] : [])
      ]
    };
  }).filter((page) => page.asksTrip || page.asksVehicle || page.asksRider || page.keys.length > 0);

  return [
    { id: 'service', title: 'Service', heading: 'Which service do you need?', fields: [], keys: [] },
    ...pages,
    { id: 'review', title: 'Review', heading: service.checkout ? 'Review and book' : 'Check and send', fields: [], keys: ['paymentMethod'] }
  ];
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
export function restoreDraftFor(draft, ownerId, { services, accountPhone } = {}) {
  if (!draft || typeof draft !== 'object') return {};
  if (draft.ownerId != null && Number(draft.ownerId) !== Number(ownerId)) return {};
  if (!draft.slug) return {};
  const answers = { ...(draft.answers ?? {}) };
  const oldPhone = answers.contact_phone;
  delete answers.contact_phone;
  if (draft.ownerId == null) {
    const driver = draft.driver?.trip
      ? { ...draft.driver, trip: { ...draft.driver.trip } }
      : draft.driver;
    if (driver?.trip) delete driver.trip.riderContact;
    return { ...draft, ownerId, answers, driver, rider: undefined, selfPhone: undefined };
  }
  const service = services?.find((entry) => entry.slug === draft.slug) || services?.[0];
  const restoredRider = resolveRider(draft.rider, service);
  const needsAccountPhone = !normalizeRiderPhone(accountPhone);
  let selfPhone = typeof draft.selfPhone === 'string' ? draft.selfPhone : '';
  if (!selfPhone && typeof oldPhone === 'string' && restoredRider.kind === RIDER_SELF && needsAccountPhone) {
    selfPhone = oldPhone;
  }
  return { ...draft, answers, ...(selfPhone && { selfPhone }) };
}

export function readDraftFor(ownerId, options) {
  return restoreDraftFor(readDraft(), ownerId, options);
}

export function saveDraft(draft) {
  try {
    window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Storage can be blocked; the booking still works without it.
  }
}

export function clearDraft() {
  try {
    window.sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    // Nothing to clear.
  }
}
