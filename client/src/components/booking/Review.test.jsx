import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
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
