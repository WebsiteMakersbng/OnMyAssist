import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import Review from './Review.jsx';
import { syncDriverDraft } from './driverDraft.js';
import { firstBlockingStep } from './steps.js';
import { setLocale, t } from '../../i18n.js';

// Spec 0019 client pins: the verified code and receipt ride the
// driver draft only while their point survives, Location never
// gates on the typed label in PIN mode, and Review shows the code.
const choice = (id, label) => ({ id, label, visible: true });
const settings = {
  timing: { defaultId: 'pickup_now', choices: [choice('pickup_now', 'Pickup now'), choice('schedule', 'Schedule')] },
  tripType: { defaultId: 'one_way', choices: [choice('one_way', 'One way'), choice('round_trip', 'Round trip')] },
  rider: { defaultId: 'for_me', choices: [choice('for_me', 'For me'), choice('add_contact', 'Add a contact')] },
  tripArea: {
    defaultId: 'in_city',
    choices: [{ ...choice('in_city', 'In City'), description: 'Within Hyderabad', ratePerKmPaise: 1200 }]
  },
  driverPreference: {
    defaultId: 'on_demand',
    choices: [choice('on_demand', 'On demand driver'), choice('favorite', 'Select favorite')]
  },
  mapPickup: { enabled: true, pinRequired: false },
  revision: 1
};
const choices = {
  timing: 'pickup_now', tripType: 'one_way', rider: 'for_me',
  tripArea: 'in_city', driverPreference: 'on_demand'
};

afterEach(() => {
  cleanup();
  setLocale('en');
});

describe('PIN draft handling (spec 0019)', () => {
  it('keeps the code, receipt, and review choice with a surviving point', () => {
    const saved = {
      settings, choices,
      trip: { pickupAddress: '12 Palm Grove', destination: 'Airport Road 1' },
      pin: { lat: 17.385, lng: 78.4867 },
      postalCode: '500010', postalProof: 'receipt', coverageReviewRequested: true
    };
    const synced = syncDriverDraft(saved, {}, settings);
    expect(synced.pin).toEqual({ lat: 17.385, lng: 78.4867 });
    expect(synced.postalCode).toBe('500010');
    expect(synced.postalProof).toBe('receipt');
    expect(synced.coverageReviewRequested).toBe(true);
  });

  it('discards the code, receipt, and review choice when the point is gone', () => {
    const saved = {
      settings, choices,
      trip: { pickupAddress: '12 Palm Grove', destination: 'Airport Road 1' },
      postalCode: '500010', postalProof: 'receipt', coverageReviewRequested: true
    };
    const synced = syncDriverDraft(saved, {}, settings);
    expect(synced.pin).toBeUndefined();
    expect(synced.postalCode).toBeUndefined();
    expect(synced.postalProof).toBeUndefined();
    expect(synced.coverageReviewRequested).toBeUndefined();
  });

  it('does not gate Location on the typed label in PIN mode', () => {
    const steps = [
      { id: 'service', fields: [], keys: [] },
      { id: 'where', fields: [], keys: ['pickupAreaText'], asksArea: true, asksTrip: true },
      { id: 'review', fields: [], keys: [] }
    ];
    const driver = {
      settings, choices, pending: [],
      trip: { pickupAddress: '12 Palm Grove', destination: 'Airport Road 1' }
    };
    const base = { service: {}, areas: [], areaId: '', pickupAreaText: '', answers: {}, driver };
    expect(firstBlockingStep(steps, base)?.details.pickupAreaText).toBeTruthy();
    expect(firstBlockingStep(steps, { ...base, pickupPinMode: true })).toBeNull();
  });

  it('shows the verified PIN code on Review only with its receipt', () => {
    const driver = {
      settings,
      choices: {
        timing: { id: 'pickup_now', label: 'Pickup now' },
        tripType: { id: 'one_way', label: 'One way' },
        tripArea: { id: 'in_city', label: 'In City' },
        driverPreference: { id: 'on_demand', label: 'On demand driver' }
      },
      trip: { pickupAddress: '12 Palm Grove', destination: 'Airport Road 1' },
      pin: { lat: 17.385, lng: 78.4867 },
      postalCode: '500010', postalProof: 'receipt'
    };
    const view = render(
      <Review
        service={{ name: 'Driver Assist', bookingQuantity: null, durationMinutes: 120, rateAmount: 349 }}
        steps={[{ id: 'where', title: 'Location', fields: [], asksTrip: true, asksArea: true }]} areaName="DP Area" answers={{}}
        quote={{ priceAmount: 698, quantity: 2, rateUnit: 'hour', rateAmount: 349 }}
        driver={driver} vehicle={{ selections: {} }} ratePending={false} onConfirmRate={() => {}}
        distanceRate={null} previousReview={null} rider={null} onEdit={() => {}}
      />
    );
    expect(screen.getByText(t('booking.pickupPostalCode'))).toBeTruthy();
    expect(screen.getByText('500010')).toBeTruthy();
    view.unmount();

    render(
      <Review
        service={{ name: 'Driver Assist', bookingQuantity: null, durationMinutes: 120, rateAmount: 349 }}
        steps={[{ id: 'where', title: 'Location', fields: [], asksTrip: true, asksArea: true }]} areaName="" answers={{}}
        quote={{ priceAmount: 698, quantity: 2, rateUnit: 'hour', rateAmount: 349 }}
        driver={{ ...driver, postalProof: null }} vehicle={{ selections: {} }} ratePending={false}
        onConfirmRate={() => {}} distanceRate={null} previousReview={null} rider={null} onEdit={() => {}}
      />
    );
    expect(screen.queryByText('500010')).toBeNull();
  });
});
