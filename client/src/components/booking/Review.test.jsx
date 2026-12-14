import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Review from './Review.jsx';
import { setLocale, t } from '../../i18n.js';

// AUD-027: an offline (non-checkout) booking settles its distance charge
// on the actual distance, so the review must say the estimated total is
// an estimate — in the active locale — and must still say distance is
// billed on actuals when no approximate distance was entered.
const quote = { priceAmount: 698, quantity: 2, rateUnit: 'hour', rateAmount: 349 };

function renderReview({ checkout = false, approxDistanceKm = 10, locale = 'en' } = {}) {
  setLocale(locale);
  const service = {
    name: 'Driver Assist', checkout: checkout ? { methods: ['online'] } : null,
    bookingQuantity: null, durationMinutes: 120, rateAmount: 349, paymentTiming: 'Pay after the trip'
  };
  const driver = {
    trip: approxDistanceKm ? { approxDistanceKm } : {},
    choices: {},
    settings: { tripArea: { choices: [] } }
  };
  return render(
    <Review
      service={service} steps={[]} areaName="" answers={{}} quote={quote}
      driver={driver} vehicle={{}} ratePending={false} onConfirmRate={() => {}}
      distanceRate={1400} previousReview={null} bookerName="" accountPhone=""
      selfPhone="" rider={null} onEdit={() => {}}
    />
  );
}

afterEach(() => {
  cleanup();
  setLocale('en');
});

it('shows filled details and keeps Edit linked to the original booking step', () => {
  const onEdit = vi.fn();
  render(
    <Review
      service={{ name: 'Driver Assist', bookingQuantity: { min: 2 }, paymentTiming: 'Pay at booking' }}
      steps={[
        { id: 'service', title: 'Service', fields: [] },
        { id: 'plan', title: 'Plan your trip', fields: [] },
        { id: 'where', title: 'Location', fields: [
          { key: 'pickup', label: 'Pickup location', type: 'location' },
          { key: 'landmark', label: 'Landmark', type: 'text' }
        ] }
      ]}
      answers={{ pickup: { lat: 0, lng: 76 } }}
      quote={quote}
      onEdit={onEdit}
    />
  );
  expect(screen.getByRole('heading', { name: 'Driver Assist' })).toBeTruthy();
  expect(screen.getByText('0, 76')).toBeTruthy();
  expect(screen.queryByText('Landmark')).toBeNull();
  expect(screen.queryByText('Not given')).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Plan your trip' })).toBeNull();
  expect(screen.getAllByText('₹698')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Edit location' }));
  expect(onEdit).toHaveBeenCalledWith(2);
});

describe('Review offline distance estimate (AUD-027)', () => {
  it('labels the estimated total an estimate and localizes the billed-on-actuals note', () => {
    const { container } = renderReview({ locale: 'te' });
    expect(container.textContent).toContain(t('review.estimatedTotal'));
    expect(container.textContent).toContain(t('review.estimateOnly'));
    expect(container.textContent).toContain(t('review.distanceBilledOnActual'));
    expect(container.textContent).not.toContain('Distance is billed on actual distance travelled');
    expect(screen.getByText(new RegExp(t('review.forAbout')))).toBeTruthy();
  });

  it('shows billed-on-actuals wording without an estimated total when no distance was entered', () => {
    const { container } = renderReview({ approxDistanceKm: null });
    expect(container.textContent).toContain(t('review.distanceBilledOnActual'));
    expect(container.textContent).not.toContain(t('review.estimatedTotal'));
  });

  it('shows no distance estimate wording for checkout bookings', () => {
    const { container } = renderReview({ checkout: true });
    expect(container.textContent).toContain(t('review.bookingTotal'));
    expect(container.textContent).not.toContain(t('review.distanceBilledOnActual'));
    expect(container.textContent).not.toContain(t('review.estimatedTotal'));
  });
});

// Spec 0016 AC-2: the review step names every favourite driver the
// customer picked before the booking is sent.
function renderFavouriteReview({ preference = 'favorite', ids = [11, 12], favourites = [], coveragePending = false } = {}) {
  setLocale('en');
  const group = (id, label) => ({ choices: [{ id, label }] });
  const driver = {
    trip: { pickupAddress: '12 Palm Grove', destination: 'Airport Road 1' },
    choices: { timing: 'pickup_now', tripType: 'one_way', driverPreference: preference },
    favoriteEmployeeIds: ids,
    settings: {
      timing: group('pickup_now', 'Pickup now'),
      tripType: group('one_way', 'One way'),
      driverPreference: {
        choices: [
          { id: 'on_demand', label: 'On demand driver' },
          { id: 'favorite', label: 'Select your favorite driver' }
        ]
      },
      tripArea: group('in_city', 'In City')
    }
  };
  const steps = [{ id: 'where', title: 'Location', asksTrip: true, fields: [] }];
  return render(
    <Review
      service={{ name: 'Driver Assist', checkout: null, bookingQuantity: null, durationMinutes: 120, rateAmount: 349, paymentTiming: 'Pay after the trip' }}
      steps={steps} areaName="" coveragePending={coveragePending} answers={{}} quote={quote}
      driver={driver} vehicle={{}} ratePending={false} onConfirmRate={() => {}}
      distanceRate={null} previousReview={null} bookerName="" accountPhone=""
      selfPhone="" rider={null} favourites={favourites} onEdit={() => {}}
    />
  );
}

describe('Review favourite drivers (spec 0016)', () => {
  it('AC-2: lists the names of every selected favourite driver', () => {
    renderFavouriteReview({
      favourites: [
        { employeeId: 11, displayName: 'Ravi Kumar' },
        { employeeId: 12, displayName: 'Meena Das' }
      ]
    });
    expect(screen.getByText('Ravi Kumar, Meena Das')).toBeTruthy();
  });

  it('AC-2: falls back to the driver id when a saved name is no longer listed', () => {
    renderFavouriteReview({ ids: [11, 99], favourites: [{ employeeId: 11, displayName: 'Ravi Kumar' }] });
    expect(screen.getByText('Ravi Kumar, #99')).toBeTruthy();
  });

  it('AC-2: shows no favourite drivers row for an on demand booking', () => {
    const { container } = renderFavouriteReview({ preference: 'on_demand' });
    expect(container.textContent).not.toContain('Ravi Kumar');
    expect(screen.getByText('On demand driver')).toBeTruthy();
  });
});

// Spec 0017 AC-2/AC-3: a pending typed pickup is explained on Review,
// and a favourite choice is told it will enter general dispatch.
describe('Review pickup coverage pending (spec 0017)', () => {
  it('AC-2/AC-3: shows the staff note and the general dispatch note for a favourite choice', () => {
    renderFavouriteReview({ coveragePending: true });
    expect(screen.getByText(t('booking.pickupCoveragePendingNote'))).toBeTruthy();
    expect(screen.getByText(t('booking.pickupCoverageGeneralDispatch'))).toBeTruthy();
  });

  it('AC-2: shows the staff note alone for an on demand choice', () => {
    renderFavouriteReview({ coveragePending: true, preference: 'on_demand' });
    expect(screen.getByText(t('booking.pickupCoveragePendingNote'))).toBeTruthy();
    expect(screen.queryByText(t('booking.pickupCoverageGeneralDispatch'))).toBeNull();
  });

  it('AC-2: shows neither coverage note when the pickup matched', () => {
    renderFavouriteReview({ coveragePending: false });
    expect(screen.queryByText(t('booking.pickupCoveragePendingNote'))).toBeNull();
    expect(screen.queryByText(t('booking.pickupCoverageGeneralDispatch'))).toBeNull();
  });
});
