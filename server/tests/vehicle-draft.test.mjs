import assert from 'node:assert/strict';
import { it } from 'node:test';
import { syncVehicleDraft, vehiclePayload } from '../../client/src/components/booking/vehicleDraft.js';

it('preserves independent vehicle picks and pending review over repeated refreshes', () => {
  const hatchback = { id: 'hatchback', label: 'Hatchback', imageUrl: null };
  const manual = { id: 'manual', label: 'Manual', imageUrl: null };
  const options = { revision: 1, carTypes: [hatchback], transmissions: [manual] };
  const initial = syncVehicleDraft(undefined, options, 349);
  assert.deepEqual(initial.selections, {});
  const picked = { ...initial, selections: { carType: hatchback, transmission: manual } };
  const imageOnly = { ...options, carTypes: [{ ...hatchback, imageUrl: '/changed.webp' }] };
  assert.deepEqual(syncVehicleDraft(picked, imageOnly, 349).pending, {});
  const renamed = syncVehicleDraft(picked, {
    ...imageOnly, revision: 2, carTypes: [{ ...hatchback, label: 'City car' }]
  }, 399);
  assert.equal(renamed.selections.carType.label, 'City car');
  assert.equal(renamed.pending.carType, 'renamed');
  assert.equal(renamed.ratePending, true);
  const reverted = syncVehicleDraft(JSON.parse(JSON.stringify(renamed)), { ...options, revision: 3 }, 349);
  assert.equal(reverted.pending.carType, 'renamed');
  assert.equal(reverted.ratePending, true);
  const hidden = syncVehicleDraft(reverted, {
    ...options, revision: 4, carTypes: [{ id: 'sedan', label: 'Sedan' }]
  }, 429);
  assert.equal(hidden.pending.carType, 'unavailable');
  assert.equal(hidden.selections.carType, undefined);
  assert.deepEqual(vehiclePayload(hidden, 429), {
    revision: 4, carTypeId: '', transmissionId: 'manual', reviewedRateAmount: 429
  });
});

it('starts an initial draft with every group unselected and tracks the shown rate', () => {
  const options = {
    revision: 1,
    carTypes: [
      { id: 'hatchback', label: 'Hatchback', imageUrl: null },
      { id: 'sedan', label: 'Sedan', imageUrl: null }
    ],
    transmissions: [
      { id: 'manual', label: 'Manual', imageUrl: null },
      { id: 'automatic', label: 'Automatic', imageUrl: null }
    ]
  };
  const draft = syncVehicleDraft(undefined, options, 349);
  assert.deepEqual(draft.selections, {});
  assert.deepEqual(draft.pending, {});
  assert.equal(draft.reviewedRateAmount, 349);
  assert.equal(draft.ratePending, false);

  // Refreshing at the same terms repeats the same draft without any review.
  assert.equal(syncVehicleDraft(draft, options, 349), draft);

  // The payload sends the current rate so the server can detect staleness.
  assert.deepEqual(vehiclePayload(draft, 399), {
    revision: 1, carTypeId: '', transmissionId: '', reviewedRateAmount: 399
  });
});

it('flags a renamed transmission on its own and keeps the car type pick', () => {
  const hatchback = { id: 'hatchback', label: 'Hatchback', imageUrl: null };
  const saved = {
    revision: 1,
    selections: { carType: hatchback, transmission: { id: 'manual', label: 'Manual' } },
    pending: {},
    reviewedRateAmount: 349,
    ratePending: false
  };
  const renamed = syncVehicleDraft(saved, {
    revision: 2,
    carTypes: [hatchback],
    transmissions: [{ id: 'manual', label: 'Stick shift', imageUrl: null }]
  }, 349);
  assert.deepEqual(renamed.selections.carType, { id: 'hatchback', label: 'Hatchback' });
  assert.deepEqual(renamed.selections.transmission, { id: 'manual', label: 'Stick shift' });
  assert.equal(renamed.pending.transmission, 'renamed');
  assert.equal(renamed.pending.carType, undefined);
  assert.equal(renamed.ratePending, false);
});

it('clears both groups and requires both replacements when every choice changes', () => {
  const saved = {
    revision: 2,
    selections: {
      carType: { id: 'hatchback', label: 'Hatchback' },
      transmission: { id: 'manual', label: 'Manual' }
    },
    pending: {},
    reviewedRateAmount: 349,
    ratePending: false
  };
  const replaced = syncVehicleDraft(saved, {
    revision: 3,
    carTypes: [{ id: 'sedan', label: 'Sedan', imageUrl: null }],
    transmissions: [{ id: 'automatic', label: 'Automatic', imageUrl: null }]
  }, 399);
  assert.deepEqual(replaced.pending, { carType: 'unavailable', transmission: 'unavailable' });
  assert.deepEqual(replaced.selections, {});
  assert.equal(replaced.ratePending, true);
  assert.deepEqual(vehiclePayload(replaced, 399), {
    revision: 3, carTypeId: '', transmissionId: '', reviewedRateAmount: 399
  });
});

it('adds newly published choices without raising any pending review', () => {
  const hatchback = { id: 'hatchback', label: 'Hatchback', imageUrl: null };
  const picked = {
    revision: 1,
    selections: { carType: hatchback, transmission: { id: 'manual', label: 'Manual' } },
    pending: {},
    reviewedRateAmount: 349,
    ratePending: false
  };
  const added = syncVehicleDraft(picked, {
    revision: 2,
    carTypes: [hatchback, { id: 'sedan', label: 'Sedan', imageUrl: null }],
    transmissions: [
      { id: 'manual', label: 'Manual', imageUrl: null },
      { id: 'automatic', label: 'Automatic', imageUrl: null }
    ]
  }, 349);
  assert.deepEqual(added.selections, {
    carType: { id: 'hatchback', label: 'Hatchback' },
    transmission: { id: 'manual', label: 'Manual' }
  });
  assert.deepEqual(added.pending, {});
  assert.equal(added.ratePending, false);
  assert.deepEqual(vehiclePayload(added, 349), {
    revision: 2, carTypeId: 'hatchback', transmissionId: 'manual', reviewedRateAmount: 349
  });
});
