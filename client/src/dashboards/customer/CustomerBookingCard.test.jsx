import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import CustomerBookingCard from './CustomerBookingCard.jsx';
import { api } from '../../api.js';
import { setLocale, t } from '../../i18n.js';

vi.mock('../../api.js', async (importOriginal) => ({
  ...(await importOriginal()),
  api: vi.fn(async () => ({ favourites: [] }))
}));

// AUD-051/AUD-072: the server gates driver phone, trip OTP, and live
// location to the active trip window; the card mirrors those gates so a
// stale payload can never show a completed trip's phone or location.
const payment = { results: {}, busy: null, act: vi.fn() };

function makeRequest(overrides = {}) {
  return {
    id: 1,
    reference: 'REQ-00001',
    serviceName: 'Driver Assist',
    status: 'accepted',
    createdAt: new Date(Date.now() - 60_000).toISOString(),
    priceAmount: 698,
    durationMinutes: 120,
    area: null,
    paymentMethod: null,
    paymentStatus: null,
    employee: { id: 7, displayName: 'Sam Driver', phone: '+919000000000' },
    driverLocation: { lat: 17.38, lng: 78.48, sharedAt: new Date().toISOString() },
    tripOtp: '482916',
    timeline: null,
    answers: [],
    driverBookingSnapshot: null,
    quote: null,
    myRating: null,
    ...overrides
  };
}

function renderCard(request) {
  return render(
    <MemoryRouter>
      <ul>
        <CustomerBookingCard request={request} payment={payment} token="test-token" onChanged={() => {}} />
      </ul>
    </MemoryRouter>
  );
}

// The card shows only the essentials; details open in the details sheet.
function openDetails() {
  fireEvent.click(screen.getByRole('button', { name: t('card.viewDetails') }));
}

afterEach(() => {
  cleanup();
  setLocale('en');
});

describe('CustomerBookingCard trip-state privacy (AUD-051/AUD-072)', () => {
  it('shows the driver phone and OTP while the trip is accepted', () => {
    renderCard(makeRequest());
    openDetails();
    const call = screen.getAllByRole('link').find((link) => link.getAttribute('href') === 'tel:+919000000000');
    expect(call).toBeTruthy();
    expect(screen.getByText('482916')).toBeTruthy();
  });

  it('hides phone, OTP, and location after completion even if a stale payload carries them', () => {
    renderCard(makeRequest({ status: 'completed' }));
    openDetails();
    const hrefs = screen.getAllByRole('link').map((link) => link.getAttribute('href'));
    expect(hrefs).not.toContain('tel:+919000000000');
    expect(screen.queryByText('482916')).toBeNull();
    expect(screen.queryByText(new RegExp(t('card.viewDriverLocation')))).toBeNull();
  });

  it('marks a stale driver location out of date and a fresh one current', () => {
    const stale = makeRequest({
      driverLocation: {
        lat: 17.38, lng: 78.48,
        sharedAt: new Date(Date.now() - 30 * 60_000).toISOString()
      }
    });
    const { unmount } = renderCard(stale);
    openDetails();
    expect(screen.getByText(new RegExp(t('card.driverLocationStale')))).toBeTruthy();
    unmount();

    renderCard(makeRequest());
    openDetails();
    expect(screen.queryByText(new RegExp(t('card.driverLocationStale')))).toBeNull();
    expect(screen.getByText(new RegExp(t('card.viewDriverLocation')))).toBeTruthy();
  });
});

it('lets a customer rate the driver on a completed trip', async () => {
  renderCard(makeRequest({ status: 'completed' }));
  openDetails();
  fireEvent.click(screen.getByRole('button', { name: t('card.rateThisTrip') }));
  fireEvent.click(screen.getByRole('radio', { name: '5 stars' }));
  fireEvent.click(screen.getByRole('button', { name: t('card.submitRating') }));
  await screen.findByText(t('card.ratingThanks'));
  const post = vi.mocked(api).mock.calls.find(([, options]) => options?.method === 'POST');
  expect(post?.[0]).toBe('/customer/requests/1/rating');
  expect(JSON.parse(post[1].body).stars).toBe(5);
  expect(screen.queryByRole('button', { name: t('card.saveFavourite') })).toBeNull();
});
