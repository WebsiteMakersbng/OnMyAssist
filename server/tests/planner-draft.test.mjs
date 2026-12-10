// Durable regression coverage for the Driver Assist planner page composition and
// the tab draft rider contact (spec 0006). Runs against the client's pure modules
// with the built in test runner, like vehicle-draft.test.mjs.

import assert from 'node:assert/strict';
import { it } from 'node:test';
import { buildSteps, clearDraft, readDraft, restoreDraftFor, saveDraft } from '../../client/src/components/booking/steps.js';
import { syncDriverDraft, tripPayload } from '../../client/src/components/booking/driverDraft.js';
import { RIDER_CONTACT as RIDER_KIND_CONTACT, RIDER_SELF, validateRider } from '../../client/src/components/booking/riderDraft.js';
import { structuredTripFields } from '../../shared/driver-trip.mjs';
import { validateDriverTrip } from '../src/driver-trip.js';

const vehicleOptions = {
  revision: 1,
  carTypes: [{ id: 'hatchback', label: 'Hatchback', imageUrl: null }],
  transmissions: [{ id: 'manual', label: 'Manual', imageUrl: null }]
};

const formFields = [
  { key: 'contact_phone', label: 'Contact phone', type: 'phone', required: true },
  { key: 'service_date', label: 'Date', type: 'date', required: true },
  { key: 'start_time', label: 'Start time', type: 'time', required: true },
  { key: 'pickup_location', label: 'Pickup location', type: 'location', required: true },
  { key: 'pickup_address', label: 'Pickup / street address', type: 'text', required: true },
  { key: 'pickup_apartment', label: 'Apartment / home name and floor', type: 'text', required: false },
  { key: 'pickup_landmark', label: 'Landmark', type: 'text', required: false },
  { key: 'destination', label: 'Destination', type: 'text', required: false },
  { key: 'transmission', label: 'Your car', type: 'select', required: true, options: ['Manual', 'Automatic'] }
];

const structuredService = () => ({
  slug: 'driver-assist',
  driverBookingMode: 'structured',
  driverVehicleOptions: vehicleOptions,
  formFields
});

const areas = [{ id: 1, name: 'Test Area' }];

it('AC-1: structured mode turns the Location step into Plan your trip and drops the legacy trip fields', () => {
  const steps = buildSteps(structuredService(), areas);
  assert.deepEqual(steps.map(({ id }) => id), ['service', 'where', 'details', 'review']);

  const where = steps[1];
  assert.equal(where.title, 'Location', 'the progress and Review edit labels stay Location');
  assert.equal(where.heading, 'Plan your trip');
  assert.equal(where.asksTrip, true);
  assert.equal(where.asksVehicle, true);
  assert.equal(where.asksArea, true);
  assert.deepEqual(where.fields, [], 'the planner owns the pickup and destination input');
  assert.deepEqual(where.keys, ['areaId']);

  const details = steps[2];
  assert.deepEqual(details.fields.map(({ key, label }) => ({ key, label })), [
    { key: 'transmission', label: 'Your car' }
  ]);
});

it('AC-1: a booking length keeps the Duration page between the planner and details', () => {
  const steps = buildSteps({ ...structuredService(), bookingQuantity: { min: 2, max: 12 } }, areas);
  assert.deepEqual(steps.map(({ id }) => id), ['service', 'where', 'when', 'details', 'review']);
  const duration = steps[2];
  assert.equal(duration.title, 'Duration');
  assert.equal(duration.heading, 'How long do you need it?');
  assert.equal(duration.asksQuantity, true);
  assert.deepEqual(duration.keys, ['bookingQuantity']);
});

it('AC-1: legacy mode keeps the original steps, fields, and headings', () => {
  const steps = buildSteps({ ...structuredService(), driverBookingMode: 'legacy' }, areas);
  assert.deepEqual(steps.map(({ id }) => id), ['service', 'where', 'when', 'details', 'review']);

  const where = steps[1];
  assert.equal(where.heading, 'Where should we come?');
  assert.equal(where.asksTrip, false);
  assert.equal(where.asksVehicle, true);
  assert.deepEqual(where.fields.map(({ key }) => key), [
    'pickup_location', 'pickup_address', 'pickup_apartment', 'pickup_landmark', 'destination'
  ]);
  assert.deepEqual(where.fields.map(({ key, label, type, required }) => ({ key, label, type, required })), [
    { key: 'pickup_location', label: 'Pickup location', type: 'location', required: true },
    { key: 'pickup_address', label: 'Pickup / street address', type: 'text', required: true },
    { key: 'pickup_apartment', label: 'Apartment / home name and floor', type: 'text', required: false },
    { key: 'pickup_landmark', label: 'Landmark', type: 'text', required: false },
    { key: 'destination', label: 'Destination', type: 'text', required: false }
  ], 'the apartment and landmark fields belong to Location, not Details');

  const when = steps[2];
  assert.equal(when.title, 'Schedule');
  assert.deepEqual(when.fields.map(({ key }) => key), ['service_date', 'start_time']);

  const details = steps[3];
  assert.deepEqual(details.fields.map(({ key, label }) => ({ key, label })), [
    { key: 'transmission', label: 'Your car' }
  ]);
});

it('spec 0008: Details stays present when contact_phone was the only configured Details field', () => {
  const onlyPhone = { ...structuredService(), driverBookingMode: 'legacy', formFields: [formFields[0]] };
  const steps = buildSteps(onlyPhone, areas);
  const details = steps.find(({ id }) => id === 'details');
  assert.ok(details);
  assert.equal(details.asksRider, true);
  assert.deepEqual(details.fields, []);
});

it('spec 0008: unsent draft restoration migrates owned self contact_phone only when needed and strips it everywhere', () => {
  const service = structuredService();
  const base = {
    slug: 'driver-assist',
    ownerId: 7,
    rider: { kind: RIDER_SELF, contactId: null, copy: null, detached: false },
    answers: { contact_phone: ' 98765 43210 ', notes: 'Gate 2' }
  };

  const migrated = restoreDraftFor(base, 7, { services: [service], accountPhone: '123' });
  assert.equal(migrated.selfPhone, ' 98765 43210 ');
  assert.equal(Object.hasOwn(migrated.answers, 'contact_phone'), false);
  assert.equal(migrated.answers.notes, 'Gate 2');

  const withValidAccount = restoreDraftFor(base, 7, { services: [service], accountPhone: '+91 90000 00001' });
  assert.equal(withValidAccount.selfPhone, undefined);
  assert.equal(Object.hasOwn(withValidAccount.answers, 'contact_phone'), false);

  const contactDraft = restoreDraftFor({
    ...base,
    rider: { kind: RIDER_KIND_CONTACT, contactId: null, copy: RIDER_CONTACT, detached: false }
  }, 7, { services: [service], accountPhone: null });
  assert.equal(contactDraft.selfPhone, undefined);
  assert.equal(Object.hasOwn(contactDraft.answers, 'contact_phone'), false);

  const unowned = restoreDraftFor({
    slug: 'driver-assist',
    rider: { kind: RIDER_SELF },
    answers: { contact_phone: '9876543210', notes: 'Keep me' },
    driver: { trip: { pickupAddress: 'A', riderContact: { name: 'X', phone: '9876543210', city: 'Hyd' } } }
  }, 7, { services: [service], accountPhone: null });
  assert.equal(unowned.ownerId, 7);
  assert.equal(unowned.rider, undefined);
  assert.equal(unowned.selfPhone, undefined);
  assert.equal(unowned.driver.trip.riderContact, undefined);
  assert.equal(Object.hasOwn(unowned.answers, 'contact_phone'), false);
  assert.equal(unowned.answers.notes, 'Keep me');

  assert.deepEqual(restoreDraftFor(base, 8, { services: [service], accountPhone: null }), {});
});

it('spec 0008: validateRider enforces selfPhone only when account mobile is missing or invalid', () => {
  const self = { kind: RIDER_SELF, contactId: null, copy: null, detached: false };
  assert.deepEqual(validateRider(self, { accountPhone: '+91 90000 00001', selfPhone: '' }), {});
  assert.ok(validateRider(self, { accountPhone: '123', selfPhone: '123' }).selfPhone);
  assert.deepEqual(validateRider(self, { accountPhone: null, selfPhone: ' 98765 43210 ' }), {});
});

const SETTINGS = {
  revision: 1,
  timing: {
    defaultId: 'pickup_now',
    choices: [{ id: 'pickup_now', label: 'Pickup now' }, { id: 'schedule', label: 'Schedule' }]
  },
  tripType: {
    defaultId: 'round_trip',
    choices: [{ id: 'round_trip', label: 'Round trip' }, { id: 'one_way', label: 'One way' }]
  },
  rider: {
    defaultId: 'for_me',
    choices: [{ id: 'for_me', label: 'For me' }, { id: 'add_contact', label: 'Add a contact' }]
  },
  tripArea: {
    defaultId: 'in_city',
    choices: [
      { id: 'in_city', label: 'In City', description: 'City rides', ratePerKmPaise: 100 },
      { id: 'mini_outstation', label: 'Mini Outstation', description: 'Short outstation', ratePerKmPaise: 200 },
      { id: 'outstation', label: 'Outstation', description: 'Long outstation', ratePerKmPaise: 300 }
    ]
  },
  driverPreference: {
    defaultId: 'on_demand',
    choices: [{ id: 'on_demand', label: 'On demand driver' }, { id: 'favorite', label: 'Select your favorite driver' }]
  },
  mapPickup: { enabled: true, pinRequired: false }
};

const RIDER_CONTACT = { name: 'Ravi Kumar', phone: '98765 43210', city: 'Hyderabad' };

// A draft saved on the planner after filling the other rider's details.
const filledDraft = (settings) => {
  const base = syncDriverDraft(undefined, {}, settings, undefined);
  return {
    ...base,
    settings,
    choices: { ...base.choices, rider: 'add_contact' },
    trip: {
      ...base.trip,
      pickupAddress: 'Fixture Pickup',
      destination: 'Fixture Destination',
      riderContact: RIDER_CONTACT
    }
  };
};

it('AC-5/AC-6: the draft keeps the hidden rider contact with its city through settings refreshes', () => {
  const revised = {
    ...SETTINGS,
    revision: 2,
    timing: {
      ...SETTINGS.timing,
      choices: SETTINGS.timing.choices.map((choice) =>
        choice.id === 'pickup_now' ? { ...choice, label: 'Leave now' } : choice)
    }
  };
  const refreshed = syncDriverDraft(filledDraft(SETTINGS), {}, revised, undefined);
  assert.equal(refreshed.settings, revised);
  assert.deepEqual(refreshed.pending, ['timing'], 'only the renamed group asks for confirmation');
  assert.deepEqual(refreshed.trip.riderContact, RIDER_CONTACT);
});

it('AC-5: switching the rider to For me and back preserves the saved contact and city', () => {
  const revised = { ...SETTINGS, revision: 2 };
  const refreshed = syncDriverDraft(filledDraft(SETTINGS), {}, revised, undefined);

  const forMe = syncDriverDraft(
    { ...refreshed, choices: { ...refreshed.choices, rider: 'for_me' } }, {}, revised, undefined
  );
  assert.deepEqual(forMe.pending, []);
  assert.deepEqual(forMe.trip.riderContact, RIDER_CONTACT, 'the hidden rider entry survives the switch');

  const back = syncDriverDraft(
    { ...forMe, choices: { ...forMe.choices, rider: 'add_contact' } }, {}, revised, undefined
  );
  assert.deepEqual(back.trip.riderContact, RIDER_CONTACT);
});

it('AC-5: the booking payload carries the city only for Another contact', () => {
  const revised = { ...SETTINGS, revision: 2 };
  const refreshed = syncDriverDraft(filledDraft(SETTINGS), {}, revised, undefined);

  const sent = tripPayload(refreshed);
  assert.equal(sent.revision, 2);
  assert.deepEqual(sent.trip.riderContact, RIDER_CONTACT);

  const forMe = syncDriverDraft(
    { ...refreshed, choices: { ...refreshed.choices, rider: 'for_me' } }, {}, revised, undefined
  );
  const forMeSent = tripPayload(forMe);
  assert.equal('riderContact' in forMeSent.trip, false, 'For me must not send a rider contact');
  assert.deepEqual(forMeSent.trip.pickupAddress, 'Fixture Pickup');
});

it('pickup split: structured mode owns pickup_apartment and pickup_landmark like pickup_address', () => {
  assert.equal(structuredTripFields.has('pickup_address'), true);
  assert.equal(structuredTripFields.has('pickup_apartment'), true);
  assert.equal(structuredTripFields.has('pickup_landmark'), true);
  const steps = buildSteps(structuredService(), areas);
  const where = steps.find(({ id }) => id === 'where');
  assert.deepEqual(where.fields, [], 'the planner owns the split pickup fields');
});

it('pickup split: the draft seeds apartment and landmark from legacy answers, keeps them, and sends them', () => {
  const seeded = syncDriverDraft(undefined, {
    pickup_address: '  12 Road No 36  ',
    pickup_apartment: '  Flat 4B, Sri Sai Enclave, floor 2  ',
    pickup_landmark: '  Near KBR Park  '
  }, SETTINGS, undefined);
  assert.equal(seeded.trip.pickupAddress, '12 Road No 36');
  assert.equal(seeded.trip.pickupApartment, 'Flat 4B, Sri Sai Enclave, floor 2');
  assert.equal(seeded.trip.pickupLandmark, 'Near KBR Park');

  const refreshed = syncDriverDraft(seeded, {}, { ...SETTINGS, revision: 2 }, undefined);
  assert.equal(refreshed.trip.pickupApartment, 'Flat 4B, Sri Sai Enclave, floor 2');
  assert.equal(refreshed.trip.pickupLandmark, 'Near KBR Park');

  const sent = tripPayload(refreshed);
  assert.equal(sent.trip.pickupApartment, 'Flat 4B, Sri Sai Enclave, floor 2');
  assert.equal(sent.trip.pickupLandmark, 'Near KBR Park');

  const emptySent = tripPayload(syncDriverDraft(undefined, {}, SETTINGS, undefined));
  assert.equal(emptySent.trip.pickupApartment, undefined);
  assert.equal(emptySent.trip.pickupLandmark, undefined);
});

it('pickup split: validateDriverTrip trims optional apartment and landmark and omits empty ones', () => {
  const choices = {
    timing: { id: 'pickup_now' },
    tripType: { id: 'one_way' },
    rider: { id: 'for_me' }
  };
  const run = (extra) => {
    const errors = {};
    const trip = validateDriverTrip(
      { pickupAddress: 'Fixture Pickup', destination: 'Fixture Destination', ...extra },
      choices, null, undefined, errors
    );
    return { trip, errors };
  };

  const saved = run({ pickupApartment: '  Flat 4B  ', pickupLandmark: '  Near KBR Park  ' });
  assert.deepEqual(saved.errors, {});
  assert.equal(saved.trip.pickupApartment, 'Flat 4B');
  assert.equal(saved.trip.pickupLandmark, 'Near KBR Park');

  for (const extra of [{}, { pickupApartment: '', pickupLandmark: '' }, { pickupApartment: '   ', pickupLandmark: '  ' }]) {
    const { trip, errors } = run(extra);
    assert.deepEqual(errors, {});
    assert.equal(Object.hasOwn(trip, 'pickupApartment'), false);
    assert.equal(Object.hasOwn(trip, 'pickupLandmark'), false);
  }
});

it('pickup split: validateDriverTrip rejects non-string or over-long apartment and landmark values', () => {
  const choices = {
    timing: { id: 'pickup_now' },
    tripType: { id: 'one_way' },
    rider: { id: 'for_me' }
  };
  const run = (extra) => {
    const errors = {};
    const trip = validateDriverTrip(
      { pickupAddress: 'Fixture Pickup', destination: 'Fixture Destination', ...extra },
      choices, null, undefined, errors
    );
    return { trip, errors };
  };

  const badApartment = run({ pickupApartment: 42 });
  assert.equal(
    badApartment.errors['driverBooking.trip.pickupApartment'],
    'Enter an apartment / home name and floor of 1 to 255 characters.'
  );
  assert.equal(Object.hasOwn(badApartment.trip, 'pickupApartment'), false);

  const longLandmark = run({ pickupLandmark: 'x'.repeat(256) });
  assert.equal(
    longLandmark.errors['driverBooking.trip.pickupLandmark'],
    'Enter a landmark of 1 to 255 characters.'
  );
  assert.equal(Object.hasOwn(longLandmark.trip, 'pickupLandmark'), false);

  const atLimit = run({ pickupApartment: 'a'.repeat(255), pickupLandmark: 'b'.repeat(255) });
  assert.deepEqual(atLimit.errors, {});
  assert.equal(atLimit.trip.pickupApartment.length, 255);
  assert.equal(atLimit.trip.pickupLandmark.length, 255);
});

// Feature 14 removed the Discard draft choice from the booking page but kept
// the shared draft helpers: save and restore still work mid booking, and the
// helper that clears the draft after a successful booking still works. The
// page branch itself is covered by the runtime verify; these pin the helpers.
function fakeSessionStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)); },
    removeItem: (key) => { store.delete(key); }
  };
}

function withDraftStorage(storage, run) {
  const previous = globalThis.window;
  globalThis.window = { sessionStorage: storage };
  try {
    return run();
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
}

const SAVED_DRAFT = {
  slug: 'driver-assist',
  ownerId: 7,
  answers: { pickup_address: 'Fixture Pickup', service_date: '2026-12-20' },
  reached: 2
};

it('feature 14: a saved draft reads back unchanged through session storage', () => {
  withDraftStorage(fakeSessionStorage(), () => {
    saveDraft(SAVED_DRAFT);
    assert.deepEqual(readDraft(), SAVED_DRAFT);
  });
});

it('feature 14: clearing the draft leaves nothing for the next visit to restore', () => {
  withDraftStorage(fakeSessionStorage(), () => {
    saveDraft(SAVED_DRAFT);
    clearDraft();
    assert.deepEqual(readDraft(), {});
  });
});

it('feature 14: readDraft returns an empty draft when storage is empty or corrupt', () => {
  withDraftStorage(fakeSessionStorage(), () => {
    assert.deepEqual(readDraft(), {});
  });
  withDraftStorage(fakeSessionStorage({ 'oma.booking': 'not json{' }), () => {
    assert.deepEqual(readDraft(), {});
  });
});

it('feature 14: draft helpers tolerate blocked storage without throwing', () => {
  const blocked = {
    getItem: () => { throw new Error('storage blocked'); },
    setItem: () => { throw new Error('storage blocked'); },
    removeItem: () => { throw new Error('storage blocked'); }
  };
  withDraftStorage(blocked, () => {
    assert.doesNotThrow(() => saveDraft(SAVED_DRAFT));
    assert.doesNotThrow(() => clearDraft());
    assert.deepEqual(readDraft(), {});
  });
});
