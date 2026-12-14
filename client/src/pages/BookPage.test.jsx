import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider } from '../auth/AuthContext.jsx';
import { setLocale } from '../i18n.js';
import BookPage from './BookPage.jsx';

const VEHICLE_OPTIONS = {
  revision: 1,
  carTypes: [{ id: 'hatchback', label: 'Hatchback', imageUrl: null }],
  transmissions: [{ id: 'manual', label: 'Manual', imageUrl: null }]
};

const STRUCTURED_SETTINGS = {
  revision: 1,
  timing: { defaultId: 'pickup_now', choices: [{ id: 'pickup_now', label: 'Pickup now' }, { id: 'schedule', label: 'Schedule' }] },
  tripType: { defaultId: 'one_way', choices: [{ id: 'one_way', label: 'One way' }, { id: 'round_trip', label: 'Round trip' }] },
  rider: { defaultId: 'for_me', choices: [{ id: 'for_me', label: 'For me' }, { id: 'add_contact', label: 'Add a contact' }] },
  tripArea: {
    defaultId: 'in_city',
    choices: [{ id: 'in_city', label: 'In City', description: 'City rides', ratePerKmPaise: 1400 }]
  },
  driverPreference: { defaultId: 'on_demand', choices: [{ id: 'on_demand', label: 'On demand driver' }] },
  mapPickup: { enabled: false, pinRequired: false }
};

const FAVOURITE_PICKER_SETTINGS = {
  ...STRUCTURED_SETTINGS,
  driverPreference: {
    defaultId: 'on_demand',
    choices: [
      { id: 'on_demand', label: 'On demand driver' },
      { id: 'favorite', label: 'Select your favorite driver' }
    ]
  }
};

function makeService(mode = 'structured', overrides = {}) {
  return {
    id: 1,
    slug: 'driver-assist',
    name: 'Driver Assist',
    category: 'Driving',
    tagline: 'Vetted driver for your own car',
    description: 'Professional driver for your car.',
    rateAmount: 349,
    rateUnit: 'hour',
    durationMinutes: 120,
    bookingQuantity: { minutesPerUnit: 60, min: 2, max: 12 },
    paymentTiming: 'after_trip',
    imageUrl: '/images/service-driver.jpg',
    includes: [],
    formFields: mode === 'legacy'
      ? [
          { key: 'pickup_address', label: 'Pickup / street address', type: 'text', required: true },
          { key: 'destination', label: 'Destination', type: 'text', required: false },
          { key: 'service_date', label: 'Date', type: 'date', required: true },
          { key: 'start_time', label: 'Start time', type: 'time', required: true }
        ]
      : [],
    bookable: true,
    driverBookingMode: mode,
    ...(mode !== 'unavailable' && { driverVehicleOptions: VEHICLE_OPTIONS }),
    ...(mode === 'structured' && { driverBookingSettings: STRUCTURED_SETTINGS, pickupCoverageReviewEnabled: true }),
    ...overrides
  };
}

function LocationSpy({ onChange }) {
  const location = useLocation();
  onChange(`${location.pathname}${location.search}`);
  return null;
}

function mockFetch({ service, areas = [{ id: 1, name: 'Banjara Hills' }], favourites = [], pickupResults = [], nearbyAddress = null, nearbyAreas = [], onBookingCheck, onSubmit, onFavourites } = {}) {
  const calls = [];
  const fn = vi.fn(async (url, init = {}) => {
    const path = String(url);
    calls.push({ path, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
    const jsonResponse = (data, status = 200) => new Response(JSON.stringify(data), {
      status, headers: { 'Content-Type': 'application/json' }
    });
    if (path === '/api/auth/login') return jsonResponse({
      token: 'test-token',
      user: { id: 7, role: 'customer', displayName: 'Asha', phone: '+91 98765 43210' }
    });
    if (path === '/api/auth/me') return jsonResponse({ user: { id: 7, role: 'customer', displayName: 'Asha', phone: '+91 98765 43210' } });
    if (path === '/api/services') return jsonResponse({ services: [service] });
    if (path === '/api/areas') return jsonResponse({ areas });
    if (path === '/api/customer/booking-favourites') {
      if (onFavourites) return onFavourites(jsonResponse);
      return jsonResponse({ favourites });
    }
    if (path === '/api/booking/pickup/search') return jsonResponse({ results: pickupResults });
    if (path === '/api/booking/pickup/reverse') return jsonResponse({ address: nearbyAddress, areaNames: nearbyAreas });
    if (path === '/api/trip-contacts') return jsonResponse({ contacts: [] });
    if (path === '/api/booking/check') {
      if (onBookingCheck) return onBookingCheck(JSON.parse(init.body), jsonResponse);
      const checkBody = init.body ? JSON.parse(init.body) : {};
      const wantedArea = String(checkBody.pickupAreaText ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
      const matchedArea = areas.find((area) => area.name.trim().toLowerCase() === wantedArea);
      return jsonResponse({
        ok: true,
        quote: { rateUnit: 'hour', rateAmount: 349, quantity: 2, priceAmount: 698, durationMinutes: 120 },
        ratePerKmPaise: 1400,
        driverVehicleOptions: service.driverVehicleOptions,
        ...(checkBody.pickupAreaText ? {
          pickupArea: {
            status: matchedArea ? 'matched' : 'pending',
            areaId: matchedArea ? matchedArea.id : null,
            label: String(checkBody.pickupAreaText).trim()
          }
        } : {})
      });
    }
    if (path === '/api/customer/requests') {
      if (onSubmit) return onSubmit(JSON.parse(init.body), jsonResponse);
      return jsonResponse({ request: { id: 99, status: 'new' } }, 201);
    }
    return jsonResponse({}, 404);
  });
  vi.stubGlobal('fetch', fn);
  return calls;
}

function renderBook(initialEntry = '/book', onLocation = () => {}) {
  return render(
    <StrictMode>
      <AuthProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <LocationSpy onChange={onLocation} />
          <Routes>
            <Route path="/book" element={<BookPage />} />
            <Route path="/dashboard/customer/current" element={<div>Customer Dashboard</div>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </StrictMode>
  );
}

async function completePlanToLocation() {
  await screen.findByRole('heading', { level: 2, name: 'Plan your trip' });
  fireEvent.click(screen.getByRole('button', { name: /Car type/i }));
  fireEvent.click(screen.getByRole('option', { name: 'Hatchback' }));
  fireEvent.click(screen.getByRole('button', { name: /Transmission/i }));
  fireEvent.click(screen.getByRole('option', { name: 'Manual' }));
  fireEvent.click(screen.getByRole('radio', { name: 'In City' }));
  fireEvent.click(screen.getByRole('button', { name: /Next: Location/i }));
  await waitFor(() => {
    expect(screen.getByRole('heading', { level: 2, name: 'Where should we come?' })).toBeTruthy();
  });
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.setItem('oma.auth', JSON.stringify({
    user: { id: 7, role: 'customer', displayName: 'Asha', phone: '+91 98765 43210' }
  }));
  setLocale('en');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.sessionStorage.clear();
  window.localStorage.clear();
  setLocale('en');
});

describe('BookPage spec 0013 step order', () => {
  it('offers playback controls and removes motion when reduced motion is enabled', async () => {
    const preference = Object.assign(new EventTarget(), { matches: false });
    vi.stubGlobal('matchMedia', () => preference);
    mockFetch({ service: makeService() });

    const { container } = renderBook();
    const video = container.querySelector('.book__backdrop video');
    expect(video).toBeInstanceOf(HTMLVideoElement);
    expect(video.muted && video.loop && video.playsInline).toBe(true);
    const pause = vi.spyOn(video, 'pause').mockImplementation(() => {});
    vi.spyOn(video, 'paused', 'get').mockReturnValue(false);

    fireEvent.playing(video);
    fireEvent.click(screen.getByRole('button', { name: 'Pause animation' }));
    expect(pause).toHaveBeenCalledOnce();

    preference.matches = true;
    fireEvent(preference, new Event('change'));
    await waitFor(() => expect(container.querySelector('.book__backdrop video')).toBeNull());
  });

  it('AC-1: activates already-selected sole card immediately without Next button or booking API calls, and Back returns to Service', async () => {
    const calls = mockFetch({ service: makeService('structured') });
    let currentUrl = '';
    renderBook('/book?service=driver-assist&step=service', (loc) => { currentUrl = loc; });

    const card = await screen.findByRole('button', { name: /Driver Assist/i });
    expect(card.getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByRole('button', { name: /^Next$/i })).toBeNull();

    const checkCallsBefore = calls.filter((c) => c.path === '/api/booking/check' || c.path === '/api/customer/requests').length;
    expect(checkCallsBefore).toBe(0);

    fireEvent.click(card);
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Plan your trip' })).toBeTruthy();
    });
    expect(currentUrl).toContain('step=plan');
    expect(calls.filter((c) => c.path === '/api/booking/check' || c.path === '/api/customer/requests')).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Which service do you need?' })).toBeTruthy();
    });

    const cardAgain = screen.getByRole('button', { name: /Driver Assist/i });
    fireEvent.click(cardAgain);
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Plan your trip' })).toBeTruthy();
    });
  });

  it('requires a trip category and both vehicle choices on Plan, and carries an admin-added category into Review', async () => {
    const custom = {
      id: 'custom_airport', label: 'Airport transfer', description: 'Rides to the airport',
      ratePerKmPaise: 2000, imageUrl: '/api/services/1/trip-category-images/airport'
    };
    const settings = {
      ...STRUCTURED_SETTINGS,
      tripArea: { ...STRUCTURED_SETTINGS.tripArea, choices: [...STRUCTURED_SETTINGS.tripArea.choices, custom] }
    };
    const calls = mockFetch({ service: makeService('structured', { driverBookingSettings: settings }) });
    renderBook('/book?service=driver-assist');

    await screen.findByRole('heading', { level: 2, name: 'Plan your trip' });
    // Neither vehicle choice is preselected: both start on the placeholder.
    expect(screen.getAllByText('Select an option')).toHaveLength(2);
    expect(screen.queryByLabelText(/Pickup area/i)).toBeNull();
    const [city, airport] = screen.getAllByRole('radio');
    expect(city.checked).toBe(false);
    expect(airport.checked).toBe(false);

    // Continuing without selecting single-choice lists must block on Plan.
    fireEvent.click(screen.getByRole('button', { name: /Next: Location/i }));
    expect(await screen.findByText(/Check your vehicle choices/i)).toBeTruthy();
    expect(calls.filter((c) => c.path === '/api/booking/check')).toHaveLength(0);

    // Pick Car type and Transmission.
    fireEvent.click(screen.getByRole('button', { name: /Car type/i }));
    fireEvent.click(screen.getByRole('option', { name: 'Hatchback' }));
    expect(screen.getAllByText('Select an option')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /Transmission/i }));
    fireEvent.click(screen.getByRole('option', { name: 'Manual' }));

    fireEvent.click(screen.getByRole('button', { name: /Next: Location/i }));
    expect(airport.getAttribute('aria-invalid')).toBe('true');
    expect(calls.filter((c) => c.path === '/api/booking/check')).toHaveLength(0);
    fireEvent.click(city);
    fireEvent.click(airport);
    expect(city.checked).toBe(false);
    expect(airport.checked).toBe(true);
    expect(airport.closest('label').querySelector('img').getAttribute('src')).toBe(custom.imageUrl);
    expect(screen.getByText(custom.description)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Next: Location/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Where should we come?' })).toBeTruthy();
    });
    expect(screen.queryByRole('radio', { name: custom.label })).toBeNull();

    fireEvent.change(screen.getByLabelText(/Pickup area/i), { target: { value: 'Banjara Hills' } });
    expect(screen.queryByText(/Staff will confirm coverage/i)).toBeNull();

    // Spec 0017 AC-2: unmatched typed text shows the staff coverage note.
    fireEvent.change(screen.getByLabelText(/Pickup area/i), { target: { value: 'New Colony XYZ' } });
    expect(await screen.findByText(/Staff will confirm coverage/i)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Pickup area/i), { target: { value: 'Banjara Hills' } });
    expect(screen.queryByText(/Staff will confirm coverage/i)).toBeNull();
    fireEvent.change(screen.getByLabelText(/Pickup \/ street address/i), { target: { value: '12 Jubilee Hills' } });
    fireEvent.change(screen.getByLabelText(/Destination/i), { target: { value: 'Airport' } });
    fireEvent.click(screen.getByRole('button', { name: /Continue/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'How long do you need it?' })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: /Next: Details/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'A few more details' })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: /Next: Review/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Review' })).toBeTruthy();
    });

    // Entering Review must not send a duplicate check or submission.
    const reviewChecks = calls.filter((c) => c.path === '/api/booking/check');
    expect(reviewChecks).toHaveLength(3); // Location, Duration, Details -> Review
    expect(reviewChecks.every((call) => call.body.driverBooking.choices.tripArea === custom.id)).toBe(true);
    const planReview = screen.getByRole('heading', { name: 'Plan your trip', level: 3 }).closest('section');
    expect(within(planReview).getByText(custom.label)).toBeTruthy();
    expect(calls.filter((c) => c.path === '/api/customer/requests')).toHaveLength(0);

    // Edit Plan your trip opens Plan; Edit Location opens Location.
    fireEvent.click(screen.getByRole('button', { name: /Edit plan your trip/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Plan your trip' })).toBeTruthy();
    });
  });

  it('AC-4/AC-5: old draft at Location missing vehicles stops at Plan, preserves earned progress, and unlocks Location once complete', async () => {
    window.sessionStorage.setItem('oma.booking', JSON.stringify({
      slug: 'driver-assist',
      ownerId: 7,
      reached: 1,
      areaId: '1',
      answers: { pickup_address: '12 Jubilee Hills' }
    }));
    mockFetch({ service: makeService('legacy') });
    let currentUrl = '';
    renderBook('/book?service=driver-assist&step=where', (loc) => { currentUrl = loc; });

    await screen.findByRole('heading', { level: 2, name: 'Plan your trip' });
    await waitFor(() => {
      expect(currentUrl).toContain('step=plan');
    });
    expect(screen.getByText(/Check your vehicle choices/i)).toBeTruthy();

    // Stored draft converts to flowVersion 2 and preserves earned where.
    const savedBefore = JSON.parse(window.sessionStorage.getItem('oma.booking'));
    expect(savedBefore.flowVersion).toBe(2);
    expect(savedBefore.reachedStep).toBe('where');
    expect(savedBefore.reached).toBe(1);

    // Select both vehicles -> Location step becomes enabled in StepBar.
    fireEvent.click(screen.getByRole('button', { name: /Car type/i }));
    fireEvent.click(screen.getByRole('option', { name: 'Hatchback' }));
    fireEvent.click(screen.getByRole('button', { name: /Transmission/i }));
    fireEvent.click(screen.getByRole('option', { name: 'Manual' }));

    const stepNav = screen.getByRole('navigation', { name: /Booking progress/i });
    const locationStepBtn = within(stepNav).getByRole('button', { name: /Location/i });
    expect(locationStepBtn.disabled).toBe(false);
    fireEvent.click(locationStepBtn);
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Where should we come?' })).toBeTruthy();
    });
  });

  it('AC-5: direct link to step=review runs a complete check, holds Review on failure with retry, and routes field errors to earliest owner', async () => {
    const completeDraft = {
      slug: 'driver-assist',
      ownerId: 7,
      flowVersion: 2,
      reachedStep: 'review',
      areaId: '1',
      quantity: 2,
      vehicle: {
        revision: 1,
        selections: { carType: { id: 'hatchback', label: 'Hatchback' }, transmission: { id: 'manual', label: 'Manual' } },
        pending: {},
        reviewedRateAmount: 349,
        ratePending: false
      },
      driver: {
        settings: STRUCTURED_SETTINGS,
        choices: { timing: 'pickup_now', tripType: 'one_way', rider: 'for_me', tripArea: 'in_city', driverPreference: 'on_demand' },
        trip: { pickupAddress: '12 Jubilee Hills', destination: 'Airport' },
        pending: []
      },
      rider: { kind: 'self', contactId: null, copy: null, detached: false }
    };
    window.sessionStorage.setItem('oma.booking', JSON.stringify(completeDraft));

    let attempt = 0;
    const calls = mockFetch({
      service: makeService('structured'),
      onBookingCheck: (_body, jsonResponse) => {
        attempt += 1;
        if (attempt === 1) return Promise.reject(new TypeError('Failed to fetch'));
        if (attempt === 2) {
          return jsonResponse({
            error: 'Check the highlighted fields.',
            details: { 'vehicle.carTypeId': 'Select an available choice.', 'driverBooking.trip.destination': 'Enter a destination.' }
          }, 400);
        }
        return jsonResponse({
          ok: true,
          quote: { rateUnit: 'hour', rateAmount: 349, quantity: 2, priceAmount: 698, durationMinutes: 120 },
          ratePerKmPaise: 1400,
          driverVehicleOptions: VEHICLE_OPTIONS
        });
      }
    });

    renderBook('/book?service=driver-assist&step=review');

    // Network failure holds Review and offers Retry while preserving the draft.
    await screen.findByText(/Failed to fetch/i);
    expect(screen.queryByText(/Book now/i)).toBeNull();
    expect(JSON.parse(window.sessionStorage.getItem('oma.booking')).reachedStep).toBe('review');

    // Retry returns simultaneous Plan + Location errors -> routes to earliest owner (Plan).
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Plan your trip' })).toBeTruthy();
    });
    expect(calls.filter((c) => c.path === '/api/customer/requests')).toHaveLength(0);
  });

  it('AC-6: unavailable service via card and step=where keeps stored draft bytes untouched, and presets save before URL cleanup', async () => {
    const existing = { slug: 'driver-assist', ownerId: 7, flowVersion: 2, reachedStep: 'where', areaId: '1', answers: { notes: 'keep' } };
    const beforeBytes = JSON.stringify(existing);
    window.sessionStorage.setItem('oma.booking', beforeBytes);

    mockFetch({ service: makeService('unavailable') });
    renderBook('/book?service=driver-assist&step=where');

    await screen.findByText(/Driver Assist booking is temporarily unavailable/i);
    expect(window.sessionStorage.getItem('oma.booking')).toBe(beforeBytes);

    cleanup();
    window.sessionStorage.clear();
    mockFetch({ service: makeService('structured') });
    let lastUrl = '';
    renderBook('/book?service=driver-assist&area=1&date=2026-12-20', (loc) => { lastUrl = loc; });

    await screen.findByRole('heading', { level: 2, name: 'Plan your trip' });
    await waitFor(() => {
      expect(lastUrl).not.toContain('area=');
      expect(lastUrl).not.toContain('date=');
    });
    const saved = JSON.parse(window.sessionStorage.getItem('oma.booking'));
    expect(saved.areaId).toBe('1');
    expect(saved.driver?.trip?.schedule?.date).toBe('2026-12-20');
  });

  it('supports Plan title across all locales (en, te, hi)', async () => {
    for (const [locale, expectedTitle] of [
      ['en', 'Plan your trip'],
      ['te', 'మీ ప్రయాణాన్ని ప్లాన్ చేయండి'],
      ['hi', 'अपनी यात्रा योजना बनाएँ']
    ]) {
      setLocale(locale);
      mockFetch({ service: makeService('structured') });
      renderBook('/book?service=driver-assist');
      await screen.findByRole('heading', { level: 2, name: expectedTitle });
      cleanup();
    }
  });

  it('keeps valid area/date presets in URL when storage is blocked without overwriting later edits, and resolves unknown step safely', async () => {
    const origSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, val) {
      if (key === 'oma.booking') throw new Error('blocked');
      return origSetItem.call(this, key, val);
    });
    mockFetch({
      service: makeService('structured'),
      areas: [{ id: 1, name: 'Banjara Hills' }, { id: 2, name: 'Jubilee Hills' }]
    });
    let currentUrl = '';
    renderBook('/book?service=driver-assist&step=bogus&area=1&date=bad-date', (loc) => { currentUrl = loc; });

    await screen.findByRole('heading', { level: 2, name: 'Plan your trip' });
    await waitFor(() => {
      expect(currentUrl).toContain('step=plan');
      expect(currentUrl).toContain('area=1');
      expect(currentUrl).not.toContain('date=');
    });

    fireEvent.click(screen.getByRole('button', { name: /Car type/i }));
    fireEvent.click(screen.getByRole('option', { name: 'Hatchback' }));
    fireEvent.click(screen.getByRole('button', { name: /Transmission/i }));
    fireEvent.click(screen.getByRole('option', { name: 'Manual' }));
    fireEvent.click(screen.getByRole('radio', { name: 'In City' }));
    fireEvent.click(screen.getByRole('button', { name: /Next: Location/i }));

    await screen.findByRole('heading', { level: 2, name: 'Where should we come?' });
    const areaInput = screen.getByLabelText(/Pickup area/i);
    expect(areaInput.value).toBe('Banjara Hills');
    fireEvent.change(areaInput, { target: { value: 'Jubilee Hills' } });
    expect(areaInput.value).toBe('Jubilee Hills');
  });

  it('invalidates Review check on edit and ignores stale in-flight Review check if route changes', async () => {
    const completeDraft = {
      slug: 'driver-assist',
      ownerId: 7,
      flowVersion: 2,
      reachedStep: 'review',
      areaId: '1',
      quantity: 2,
      vehicle: {
        revision: 1,
        selections: { carType: { id: 'hatchback', label: 'Hatchback' }, transmission: { id: 'manual', label: 'Manual' } },
        pending: {},
        reviewedRateAmount: 349,
        ratePending: false
      },
      driver: {
        settings: STRUCTURED_SETTINGS,
        choices: { timing: 'pickup_now', tripType: 'one_way', rider: 'for_me', tripArea: 'in_city', driverPreference: 'on_demand' },
        trip: { pickupAddress: '12 Jubilee Hills', destination: 'Airport' },
        pending: []
      },
      rider: { kind: 'self', contactId: null, copy: null, detached: false }
    };
    window.sessionStorage.setItem('oma.booking', JSON.stringify(completeDraft));

    let resolveLateCheck;
    let checkCount = 0;
    mockFetch({
      service: makeService('structured'),
      onBookingCheck: (_body, jsonResponse) => {
        checkCount += 1;
        if (checkCount === 1) {
          return new Promise((resolve) => {
            resolveLateCheck = () => resolve(jsonResponse({
              error: 'Check the highlighted fields.',
              details: { 'driverBooking.trip.destination': 'Late error should be ignored' }
            }, 400));
          });
        }
        return jsonResponse({
          ok: true,
          quote: { rateUnit: 'hour', rateAmount: 349, quantity: 2, priceAmount: 698, durationMinutes: 120 },
          ratePerKmPaise: 1400,
          driverVehicleOptions: VEHICLE_OPTIONS
        });
      }
    });

    renderBook('/book?service=driver-assist&step=review');
    await screen.findByRole('status');

    // Leave Review while the first check is in flight.
    fireEvent.click(screen.getByRole('button', { name: /Location/i }));
    await screen.findByRole('heading', { level: 2, name: 'Where should we come?' });

    resolveLateCheck();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText(/Late error should be ignored/i)).toBeNull();

    // Reenter without editing. A discarded response must release the check.
    fireEvent.click(screen.getByRole('button', { name: /Review/i }));
    await screen.findByRole('heading', { level: 2, name: 'Review' });
    expect(checkCount).toBe(2);

    // An edit invalidates that successful result too.
    fireEvent.click(screen.getByRole('button', { name: 'Edit location' }));
    await screen.findByRole('heading', { level: 2, name: 'Where should we come?' });
    fireEvent.change(screen.getByLabelText(/Destination/i), { target: { value: 'Secunderabad' } });
    fireEvent.click(screen.getByRole('button', { name: /Review/i }));

    await screen.findByRole('heading', { level: 2, name: 'Review' });
    expect(checkCount).toBe(3);
    expect(screen.getByText('Secunderabad')).toBeTruthy();
  });

  it('AC-5 guest legacy: Plan advances on future-only 400 carrying legacy contact_phone, through Location and Schedule to Details', async () => {
    window.localStorage.removeItem('oma.auth');
    const fields = [
      { key: 'contact_phone', label: 'Contact phone', type: 'phone', required: true },
      { key: 'pickup_location', label: 'Pickup location', type: 'text', required: true },
      { key: 'pickup_address', label: 'Pickup / street address', type: 'text', required: true },
      { key: 'pickup_apartment', label: 'Apartment / home name and floor', type: 'text', required: false },
      { key: 'service_date', label: 'Date', type: 'date', required: true },
      { key: 'start_time', label: 'Start time', type: 'time', required: true }
    ];
    // Runtime public-check shape for a guest before rider details exist (probe P2).
    const calls = mockFetch({
      service: makeService('legacy', { formFields: fields, driverTripArea: STRUCTURED_SETTINGS.tripArea }),
      onBookingCheck: (body, jsonResponse) => {
        const details = { contact_phone: 'Contact phone is required' };
        if (!body.answers?.pickup_location) details.pickup_location = 'Pickup location is required';
        if (!body.answers?.service_date) details.service_date = 'Date is required';
        if (!body.answers?.start_time) details.start_time = 'Start time is required';
        return jsonResponse({ error: 'Check the highlighted fields.', details }, 400);
      }
    });
    renderBook('/book?service=driver-assist');

    await screen.findByRole('heading', { level: 2, name: 'Plan your trip' });
    fireEvent.click(screen.getByRole('button', { name: /Car type/i }));
    fireEvent.click(screen.getByRole('option', { name: 'Hatchback' }));
    fireEvent.click(screen.getByRole('button', { name: /Transmission/i }));
    fireEvent.click(screen.getByRole('option', { name: 'Manual' }));
    fireEvent.click(screen.getByRole('radio', { name: 'In City' }));
    fireEvent.click(screen.getByRole('button', { name: /Next: Location/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Where should we come?' })).toBeTruthy();
    });
    expect(screen.queryByLabelText(/Your area/i)).toBeNull();
    expect(screen.queryByLabelText(/Pickup \/ street address/i)).toBeNull();
    expect(screen.queryByLabelText(/Apartment \/ home name and floor/i)).toBeNull();
    expect(calls.find(({ path }) => path === '/api/booking/check').body.tripCategoryId).toBe('in_city');
    fireEvent.change(screen.getByLabelText(/Pickup location/i), { target: { value: 'Gate 2' } });
    fireEvent.click(screen.getByRole('button', { name: /Next: Schedule/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'When do you need it?' })).toBeTruthy();
    });
    fireEvent.change(screen.getByLabelText(/^Date$/i), { target: { value: '2030-01-15' } });
    fireEvent.change(screen.getByLabelText(/Start time/i), { target: { value: '19:30' } });
    fireEvent.click(screen.getByRole('button', { name: /Next: Details/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'A few more details' })).toBeTruthy();
    });
    expect(calls.filter((c) => c.path === '/api/customer/requests')).toHaveLength(0);
  });

  it('opens Location without a server check and validates a saved pickup there', async () => {
    window.sessionStorage.setItem('oma.booking', JSON.stringify({
      slug: 'driver-assist', ownerId: 7, pickupAreaText: 'New Colony XYZ'
    }));
    const message = 'Pickup coverage review is unavailable. Enter a supported area or try again later.';
    const calls = mockFetch({
      service: makeService('structured', { pickupCoverageReviewEnabled: false }),
      onBookingCheck: (body, jsonResponse) => {
        if (body.pickupAreaText === 'New Colony XYZ') {
          return jsonResponse({ error: message, code: 'pickup_coverage_review_unavailable' }, 503);
        }
        return jsonResponse({ ok: true });
      }
    });
    renderBook('/book?service=driver-assist');

    await completePlanToLocation();
    expect(calls.filter(({ path }) => path === '/api/booking/check')).toHaveLength(0);
    const pickupArea = screen.getByLabelText(/Pickup area/i);
    expect(pickupArea.value).toBe('New Colony XYZ');
    expect(screen.queryByText(/Staff will confirm coverage/i)).toBeNull();
    expect(screen.queryByText(message)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Continue/i }));
    await screen.findByText(message);
    expect(pickupArea.getAttribute('aria-invalid')).toBe('true');

    fireEvent.change(pickupArea, { target: { value: 'Banjara Hills' } });
    fireEvent.change(screen.getByLabelText(/Pickup \/ street address/i), { target: { value: '12 Jubilee Hills' } });
    fireEvent.change(screen.getByLabelText(/Destination/i), { target: { value: 'Airport' } });
    fireEvent.click(screen.getByRole('button', { name: /Continue/i }));
    await screen.findByRole('heading', { level: 2, name: 'How long do you need it?' });
    expect(calls.filter(({ path }) => path === '/api/booking/check').at(-1).body.pickupAreaText).toBe('Banjara Hills');
  });

  it('AC-5 guest structured: Location and Duration advance on a future-only 400 carrying contact_phone', async () => {
    window.localStorage.removeItem('oma.auth');
    // Runtime public-check shape for a guest structured booking (probe P2).
    const calls = mockFetch({
      service: makeService('structured'),
      onBookingCheck: (body, jsonResponse) => {
        const trip = body.driverBooking?.trip ?? {};
        const details = { contact_phone: 'Enter a valid booking phone number with at least seven digits.' };
        if (!trip.pickupAddress) details['driverBooking.trip.pickupAddress'] = 'Enter a pickup address of 1 to 500 characters.';
        if (!trip.destination) details['driverBooking.trip.destination'] = 'Enter a destination of 1 to 500 characters.';
        if (!body.pickupAreaText) details.pickupAreaText = 'Enter your pickup area.';
        return jsonResponse({ error: 'Check the highlighted fields.', details }, 400);
      }
    });
    renderBook('/book?service=driver-assist');

    await screen.findByRole('heading', { level: 2, name: 'Plan your trip' });
    fireEvent.click(screen.getByRole('button', { name: /Car type/i }));
    fireEvent.click(screen.getByRole('option', { name: 'Hatchback' }));
    fireEvent.click(screen.getByRole('button', { name: /Transmission/i }));
    fireEvent.click(screen.getByRole('option', { name: 'Manual' }));
    fireEvent.click(screen.getByRole('radio', { name: 'In City' }));
    fireEvent.click(screen.getByRole('button', { name: /Next: Location/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Where should we come?' })).toBeTruthy();
    });
    fireEvent.change(screen.getByLabelText(/Pickup area/i), { target: { value: 'Banjara Hills' } });
    fireEvent.change(screen.getByLabelText(/Pickup \/ street address/i), { target: { value: '12 Jubilee Hills' } });
    fireEvent.change(screen.getByLabelText(/Destination/i), { target: { value: 'Airport' } });
    fireEvent.click(screen.getByRole('button', { name: /Continue/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'How long do you need it?' })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: /Next: Details/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'A few more details' })).toBeTruthy();
    });
    expect(calls.filter((c) => c.path === '/api/customer/requests')).toHaveLength(0);
  });

  it('AC-5 guest self: typed Details phone gets sign-in prompt (401), signed-in check reaches Review, and Send submits with no contact_phone answer', async () => {
    window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    window.localStorage.removeItem('oma.auth');
    let guestPhoneRejected = false;
    let authenticated = false;
    const calls = mockFetch({
      service: makeService('structured'),
      onBookingCheck: (body, jsonResponse) => {
        // Public route rule: a guest selfPhone needs a customer session.
        if (body.selfPhone && !guestPhoneRejected) {
          guestPhoneRejected = true;
          return jsonResponse({ error: 'Sign in again.' }, 401);
        }
        if (body.selfPhone && guestPhoneRejected) authenticated = true;
        const trip = body.driverBooking?.trip ?? {};
        const details = {};
        if (!trip.pickupAddress) details['driverBooking.trip.pickupAddress'] = 'Enter a pickup address of 1 to 500 characters.';
        if (!trip.destination) details['driverBooking.trip.destination'] = 'Enter a destination of 1 to 500 characters.';
        if (!body.areaId && body.pickupAreaText !== 'Banjara Hills') details.pickupAreaText = 'Enter your pickup area.';
        if (!authenticated && !trip.riderContact?.phone && !body.selfPhone) {
          details.contact_phone = 'Enter a valid booking phone number with at least seven digits.';
        }
        if (Object.keys(details).length) {
          return jsonResponse({ error: 'Check the highlighted fields.', details }, 400);
        }
        // Let the sign-in state flush first, as a real network round trip does.
        return new Promise((resolve) => setTimeout(() => resolve(jsonResponse({
          ok: true,
          quote: { rateUnit: 'hour', rateAmount: 349, quantity: 2, priceAmount: 698, durationMinutes: 120 },
          ratePerKmPaise: 1400,
          driverVehicleOptions: VEHICLE_OPTIONS,
          pickupArea: { status: 'matched', areaId: 1, label: 'Banjara Hills' }
        })), 10));
      }
    });
    renderBook('/book?service=driver-assist');

    await screen.findByRole('heading', { level: 2, name: 'Plan your trip' });
    fireEvent.click(screen.getByRole('button', { name: /Car type/i }));
    fireEvent.click(screen.getByRole('option', { name: 'Hatchback' }));
    fireEvent.click(screen.getByRole('button', { name: /Transmission/i }));
    fireEvent.click(screen.getByRole('option', { name: 'Manual' }));
    fireEvent.click(screen.getByRole('radio', { name: 'In City' }));
    fireEvent.click(screen.getByRole('button', { name: /Next: Location/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Where should we come?' })).toBeTruthy();
    });
    fireEvent.change(screen.getByLabelText(/Pickup area/i), { target: { value: 'Banjara Hills' } });
    fireEvent.change(screen.getByLabelText(/Pickup \/ street address/i), { target: { value: '12 Jubilee Hills' } });
    fireEvent.change(screen.getByLabelText(/Destination/i), { target: { value: 'Airport' } });
    fireEvent.click(screen.getByRole('button', { name: /Continue/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'How long do you need it?' })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: /Next: Details/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'A few more details' })).toBeTruthy();
    });

    fireEvent.change(screen.getByLabelText(/Your mobile number/i), { target: { value: '9876543210' } });
    fireEvent.click(screen.getByRole('button', { name: /Next: Review/i }));

    const identifier = await screen.findByLabelText(/Mobile, email, or username/i);
    fireEvent.change(identifier, { target: { value: 'customer' } });
    fireEvent.change(screen.getByLabelText(/Password/i), { target: { value: 'customer123' } });
    fireEvent.submit(identifier.closest('form'));

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Review' })).toBeTruthy();
    });
    expect(calls.filter((c) => c.path === '/api/customer/requests')).toHaveLength(0);

    fireEvent.click(await screen.findByRole('button', { name: 'Book' }));
    await screen.findByText('Customer Dashboard');
    const submits = calls.filter((c) => c.path === '/api/customer/requests');
    expect(submits).toHaveLength(1);
    expect(Object.hasOwn(submits[0].body.answers, 'contact_phone')).toBe(false);
    expect(submits[0].body.selfPhone).toBeUndefined();
    // Spec 0017 AC-2/AC-3: the checked typed pickup rides along on submit.
    expect(submits[0].body.pickupAreaText).toBe('Banjara Hills');
    expect(submits[0].body.reviewedPickupArea).toEqual({ status: 'matched', areaId: 1 });
  });

  it('AC-5: an unknown field error key blocks Location and shows the server message', async () => {
    mockFetch({
      service: makeService('structured'),
      onBookingCheck: (_body, jsonResponse) => jsonResponse({
        error: 'Check the highlighted fields.',
        details: { bogusField: 'Mystery problem' }
      }, 400)
    });
    renderBook('/book?service=driver-assist');

    await completePlanToLocation();
    fireEvent.click(screen.getByRole('button', { name: /Continue/i }));

    expect(await screen.findByText(/Check the highlighted fields\./i)).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Where should we come?' })).toBeTruthy();
  });

  it('AC-5: network failure on Continue into Review keeps the draft on Details with a labeled Retry that reaches Review', async () => {
    let failNextCheck = false;
    const calls = mockFetch({
      service: makeService('structured'),
      onBookingCheck: (_body, jsonResponse) => {
        if (failNextCheck) {
          failNextCheck = false;
          return Promise.reject(new TypeError('Failed to fetch'));
        }
        return jsonResponse({
          ok: true,
          quote: { rateUnit: 'hour', rateAmount: 349, quantity: 2, priceAmount: 698, durationMinutes: 120 },
          ratePerKmPaise: 1400,
          driverVehicleOptions: VEHICLE_OPTIONS
        });
      }
    });
    renderBook('/book?service=driver-assist');

    await screen.findByRole('heading', { level: 2, name: 'Plan your trip' });
    fireEvent.click(screen.getByRole('button', { name: /Car type/i }));
    fireEvent.click(screen.getByRole('option', { name: 'Hatchback' }));
    fireEvent.click(screen.getByRole('button', { name: /Transmission/i }));
    fireEvent.click(screen.getByRole('option', { name: 'Manual' }));
    fireEvent.click(screen.getByRole('radio', { name: 'In City' }));
    fireEvent.click(screen.getByRole('button', { name: /Next: Location/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Where should we come?' })).toBeTruthy();
    });
    fireEvent.change(screen.getByLabelText(/Pickup area/i), { target: { value: 'Banjara Hills' } });
    fireEvent.change(screen.getByLabelText(/Pickup \/ street address/i), { target: { value: '12 Jubilee Hills' } });
    fireEvent.change(screen.getByLabelText(/Destination/i), { target: { value: 'Airport' } });
    fireEvent.click(screen.getByRole('button', { name: /Continue/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'How long do you need it?' })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: /Next: Details/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'A few more details' })).toBeTruthy();
    });

    failNextCheck = true;
    fireEvent.click(screen.getByRole('button', { name: /Next: Review/i }));

    const alertBox = await screen.findByText(/could not check your booking/i);
    expect(screen.getByRole('heading', { level: 2, name: 'A few more details' })).toBeTruthy();
    expect(screen.queryByText(/Failed to fetch/i)).toBeNull();
    expect(JSON.parse(window.sessionStorage.getItem('oma.booking')).slug).toBe('driver-assist');
    expect(calls.filter((c) => c.path === '/api/customer/requests')).toHaveLength(0);

    fireEvent.click(within(alertBox.closest('p')).getByRole('button', { name: 'Retry' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Review' })).toBeTruthy();
    });
    expect(calls.filter((c) => c.path === '/api/customer/requests')).toHaveLength(0);
  });

  it('commits GPS area only when confirming pickup and keeps the area editable', async () => {
    window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    window.HTMLDialogElement.prototype.close = function () { this.open = false; };
    const settings = { ...STRUCTURED_SETTINGS, mapPickup: { enabled: true, pinRequired: false } };
    const place = { label: 'Charminar', address: 'Charminar, Hyderabad', lat: 17.36156, lng: 78.47468, areaNames: ['Charminar'] };
    const nearbyAddress = 'Road No. 12, Banjara Hills, Hyderabad';
    const latitude = 17.3833;
    const longitude = 78.4011;
    vi.stubGlobal('isSecureContext', true);
    vi.stubGlobal('navigator', {
      ...navigator,
      geolocation: { getCurrentPosition: (success) => success({ coords: { latitude, longitude } }) }
    });
    const calls = mockFetch({
      service: makeService('structured', { driverBookingSettings: settings }),
      pickupResults: [place], nearbyAddress, nearbyAreas: ['Nagarjuna Hills', 'banjara hills']
    });
    renderBook('/book?service=driver-assist');
    await screen.findByRole('heading', { level: 2, name: 'Plan your trip' });
    fireEvent.click(screen.getByRole('button', { name: /Car type/i }));
    fireEvent.click(screen.getByRole('option', { name: 'Hatchback' }));
    fireEvent.click(screen.getByRole('button', { name: /Transmission/i }));
    fireEvent.click(screen.getByRole('option', { name: 'Manual' }));
    fireEvent.click(screen.getByRole('radio', { name: 'In City' }));
    fireEvent.click(screen.getByRole('button', { name: /Next: Location/i }));

    fireEvent.click(await screen.findByRole('button', { name: 'Pickup location' }));
    const pickup = within(screen.getByRole('dialog', { name: 'Pickup location' }));
    fireEvent.click(pickup.getByRole('button', { name: 'Use my current location' }));
    fireEvent.click(await pickup.findByRole('button', { name: 'Use suggested address' }));
    fireEvent.click(pickup.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    const pickupArea = screen.getByLabelText(/Pickup area/i);
    expect(pickupArea.value).toBe('');
    expect(screen.queryByRole('textbox', { name: 'Pickup / street address' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Destination location' }));
    const destination = within(screen.getByRole('dialog', { name: 'Destination location' }));
    fireEvent.change(destination.getByRole('combobox'), { target: { value: 'Charminar' } });
    fireEvent.click(await destination.findByRole('option', { name: /Charminar/ }));
    fireEvent.click(destination.getByRole('button', { name: 'Confirm destination' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(place.address)).toBeTruthy();
    const draft = JSON.parse(window.sessionStorage.getItem('oma.booking'));
    expect(draft.driver.trip.destination).toBe(place.address);
    expect(draft.driver.destinationPin).toEqual({ lat: place.lat, lng: place.lng });
    expect(draft.driver.pin).toBeUndefined();

    fireEvent.click(screen.getByRole('button', { name: 'Destination location' }));
    const reopenedDestination = within(screen.getByRole('dialog', { name: 'Destination location' }));
    fireEvent.click(reopenedDestination.getByRole('button', { name: 'Use my current location' }));
    await waitFor(() => {
      expect(reopenedDestination.getByRole('textbox', { name: 'Destination address' }).value).toBe(nearbyAddress);
    });
    fireEvent.click(reopenedDestination.getByRole('button', { name: 'Confirm destination' }));
    expect(screen.getByText(nearbyAddress)).toBeTruthy();
    const updated = JSON.parse(window.sessionStorage.getItem('oma.booking')).driver;
    expect(updated.destinationPin).toEqual({ lat: latitude, lng: longitude });
    expect(updated.pin).toBeUndefined();
    expect(pickupArea.value).toBe('');

    fireEvent.change(screen.getByRole('combobox', { name: 'Trip type' }), { target: { value: 'round_trip' } });
    expect(screen.queryByRole('button', { name: 'Destination location' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Destination', exact: true })).toBeNull();
    expect(screen.queryByText(nearbyAddress)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Pickup location' }));
    const roundPickup = within(screen.getByRole('dialog', { name: 'Pickup location' }));
    fireEvent.click(roundPickup.getByRole('button', { name: 'Use my current location' }));
    await waitFor(() => {
      expect(roundPickup.getByRole('textbox', { name: 'Pickup address to confirm' }).value).toBe(nearbyAddress);
    });
    fireEvent.click(roundPickup.getByRole('button', { name: 'Confirm pickup' }));
    expect(pickupArea.value).toBe('Banjara Hills');

    fireEvent.change(pickupArea, { target: { value: 'Custom pickup area' } });
    expect(pickupArea.value).toBe('Custom pickup area');
    fireEvent.click(screen.getByRole('button', { name: 'Pickup location' }));
    const reopenedPickup = within(screen.getByRole('dialog', { name: 'Pickup location' }));
    fireEvent.change(reopenedPickup.getByRole('combobox'), { target: { value: 'Charminar' } });
    fireEvent.click(await reopenedPickup.findByRole('option', { name: /Charminar/ }));
    fireEvent.click(reopenedPickup.getByRole('button', { name: 'Confirm pickup' }));
    expect(pickupArea.value).toBe('Charminar');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Next: Details' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Next: Review' }));
    await screen.findByRole('heading', { level: 2, name: 'Review' });
    const roundChecks = calls.filter(({ path, body }) =>
      path === '/api/booking/check' && body.driverBooking?.choices.tripType === 'round_trip');
    expect(roundChecks.length).toBeGreaterThan(0);
    expect(roundChecks.every(({ body }) => !('destination' in body.driverBooking.trip))).toBe(true);
    expect(screen.queryByText(nearbyAddress)).toBeNull();
  });

  it('fills the pickup area from search and replaces the address and area when you choose another result', async () => {
    window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    window.HTMLDialogElement.prototype.close = function () { this.open = false; };
    const settings = { ...STRUCTURED_SETTINGS, mapPickup: { enabled: true, pinRequired: false } };
    const first = { label: 'First gate', address: 'First gate, Banjara Hills', lat: 17.41, lng: 78.44, areaNames: ['Banjara Hills'] };
    const second = { label: 'Second gate', address: 'Second gate, Jubilee Hills', lat: 17.43, lng: 78.41 };
    const calls = mockFetch({
      service: makeService('structured', { driverBookingSettings: settings }), pickupResults: [first, second],
      nearbyAddress: 'Another street in Jubilee Hills', nearbyAreas: ['Jubilee Hills']
    });
    renderBook('/book?service=driver-assist');
    await completePlanToLocation();

    for (const [place, area] of [[first, 'Banjara Hills'], [second, 'Jubilee Hills']]) {
      fireEvent.click(screen.getByRole('button', { name: 'Pickup location' }));
      const picker = within(screen.getByRole('dialog', { name: 'Pickup location' }));
      fireEvent.change(picker.getByRole('combobox'), { target: { value: place.label } });
      fireEvent.click(await picker.findByRole('option', { name: new RegExp(place.label) }));
      const confirm = picker.getByRole('button', { name: 'Confirm pickup' });
      await waitFor(() => expect(confirm.disabled).toBe(false));
      fireEvent.click(confirm);
      expect(screen.getByLabelText(/Pickup area/i).value).toBe(area);
      expect(screen.getByText(place.address)).toBeTruthy();
    }
    expect(calls.filter(({ path }) => path === '/api/booking/pickup/reverse').map(({ body }) => body)).toEqual([
      { serviceId: 1, lat: second.lat, lng: second.lng }
    ]);
  });

  it('offers explicit staff review for a confirmed manual address with no PIN code', async () => {
    window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    window.HTMLDialogElement.prototype.close = function () { this.open = false; };
    const address = '12 Palm Grove';
    const pickupCoverage = { postalCode: null, status: 'pending', areaId: null, label: address };
    const calls = mockFetch({
      service: makeService('structured', {
        pickupPinCodeCoverageEnabled: true,
        driverBookingSettings: { ...STRUCTURED_SETTINGS, mapPickup: { enabled: true, pinRequired: false } }
      }),
      onBookingCheck: (body, jsonResponse) => body.requestPickupCoverageReview
        ? jsonResponse({ ok: true, pickupCoverage })
        : jsonResponse({
          error: 'We could not verify a PIN code for this pickup.', code: 'pickup_staff_review_required', pickupCoverage
        }, 422)
    });
    renderBook('/book?service=driver-assist');
    await completePlanToLocation();

    fireEvent.change(screen.getByRole('combobox', { name: 'Trip type' }), { target: { value: 'round_trip' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pickup location' }));
    const picker = within(screen.getByRole('dialog', { name: 'Pickup location' }));
    fireEvent.change(picker.getByRole('textbox', { name: 'Pickup address to confirm' }), { target: { value: address } });
    fireEvent.click(picker.getByRole('button', { name: 'Confirm pickup' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Request staff review' }));
    await screen.findByRole('heading', { name: 'How long do you need it?' });

    const checks = calls.filter(({ path }) => path === '/api/booking/check');
    expect(checks.map(({ body }) => body.requestPickupCoverageReview)).toEqual([false, true]);
    expect(checks[1].body.driverBooking.trip.pickupAddress).toBe(address);
    expect(checks[1].body.driverBooking.pickupPin).toBeUndefined();
  });

  it('confirms several favorite drivers, discards canceled changes, and restores confirmed picks', async () => {
    window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    window.HTMLDialogElement.prototype.close = function () { this.open = false; };
    const settings = {
      ...STRUCTURED_SETTINGS,
      driverPreference: {
        defaultId: 'on_demand',
        choices: [
          { id: 'on_demand', label: 'On demand driver' },
          { id: 'favorite', label: 'Select your favorite driver' }
        ]
      }
    };
    mockFetch({
      service: makeService('structured', { driverBookingSettings: settings }),
      favourites: [
        { employeeId: 11, displayName: 'Ravi Kumar', averageRating: 4.8, ratingCount: 3, tripsCompleted: 128 },
        { employeeId: 12, displayName: 'Meena Das' }
      ]
    });
    const view = renderBook('/book?service=driver-assist');

    // Complete Plan and land on Location, where the trip choices live.
    await screen.findByRole('heading', { level: 2, name: 'Plan your trip' });
    fireEvent.click(screen.getByRole('button', { name: /Car type/i }));
    fireEvent.click(screen.getByRole('option', { name: 'Hatchback' }));
    fireEvent.click(screen.getByRole('button', { name: /Transmission/i }));
    fireEvent.click(screen.getByRole('option', { name: 'Manual' }));
    fireEvent.click(screen.getByRole('radio', { name: 'In City' }));
    fireEvent.click(screen.getByRole('button', { name: /Next: Location/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Where should we come?' })).toBeTruthy();
    });

    const openPicker = () => fireEvent.click(screen.getByRole('button', { name: 'Book your favorite driver' }));
    expect(screen.queryByLabelText(/Ravi Kumar/)).toBeNull();
    openPicker();
    expect(await screen.findByText(/4\.8 rating/)).toBeTruthy();
    expect(screen.getByText('Top Rated')).toBeTruthy();
    expect(screen.getByText('Favourite drivers (2)')).toBeTruthy();
    expect(screen.getByText(/128 trips completed/)).toBeTruthy();
    expect(screen.getByText('(3)')).toBeTruthy();
    expect(screen.queryByText('RK')).toBeNull();
    expect(document.querySelector('.favourite-driver-option__avatar svg')).toBeTruthy();
    fireEvent.click(await screen.findByRole('checkbox', { name: /Ravi Kumar/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Meena Das' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm', exact: true }));
    expect(screen.getByText('Ravi Kumar, Meena Das')).toBeTruthy();

    openPicker();
    const ravi = await screen.findByRole('checkbox', { name: /Ravi Kumar/ });
    expect(ravi.checked).toBe(true);
    fireEvent.click(ravi);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('Ravi Kumar, Meena Das')).toBeTruthy();

    openPicker();
    fireEvent.click(await screen.findByRole('checkbox', { name: /Ravi Kumar/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm', exact: true }));

    view.unmount();
    renderBook('/book?service=driver-assist&step=where');
    await screen.findByRole('heading', { level: 2, name: 'Where should we come?' });
    expect(await screen.findByText('Meena Das')).toBeTruthy();
    expect(screen.queryByText('Ravi Kumar')).toBeNull();

    // Going back to Plan and forward again keeps it as well.
    fireEvent.click(screen.getByRole('button', { name: /^Back$/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Plan your trip' })).toBeTruthy();
    });
    const stepNav = screen.getByRole('navigation', { name: /Booking progress/i });
    fireEvent.click(within(stepNav).getByRole('button', { name: /Location/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Where should we come?' })).toBeTruthy();
      expect(screen.getByText('Meena Das')).toBeTruthy();
      expect(screen.queryByText('Ravi Kumar')).toBeNull();
    });
  });

  it('Picker-3: recovers the picker list after a failed load when Retry is used and keeps trip details', async () => {
    window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    window.HTMLDialogElement.prototype.close = function () { this.open = false; };
    // Loads fail until the test flips the switch at Retry time. The page
    // loads on mount and reloads on open, so counting attempts would
    // depend on how StrictMode replays effects.
    let failLoads = true;
    mockFetch({
      service: makeService('structured', { driverBookingSettings: FAVOURITE_PICKER_SETTINGS }),
      onFavourites: (jsonResponse) => {
        if (failLoads) return jsonResponse({ error: 'Temporarily unavailable' }, 500);
        return jsonResponse({
          favourites: [
            { employeeId: 11, displayName: 'Ravi Kumar', averageRating: 4.8, ratingCount: 3, tripsCompleted: 128 }
          ]
        });
      }
    });
    renderBook('/book?service=driver-assist');
    await completePlanToLocation();
    fireEvent.change(screen.getByLabelText(/Pickup \/ street address/i), { target: { value: '12 Jubilee Hills' } });

    fireEvent.click(screen.getByRole('button', { name: 'Book your favorite driver' }));
    expect(await screen.findByText(/could not load your favorite drivers/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();

    failLoads = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: /Ravi Kumar/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm', exact: true }));

    expect(screen.getByText('Ravi Kumar')).toBeTruthy();
    expect(screen.getByLabelText(/Pickup \/ street address/i).value).toBe('12 Jubilee Hills');
  });

  it('Picker-3: an empty picker list explains itself and Cancel keeps booking details for on demand', async () => {
    window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    window.HTMLDialogElement.prototype.close = function () { this.open = false; };
    mockFetch({
      service: makeService('structured', { driverBookingSettings: FAVOURITE_PICKER_SETTINGS }),
      favourites: []
    });
    renderBook('/book?service=driver-assist');
    await completePlanToLocation();
    fireEvent.change(screen.getByLabelText(/Pickup \/ street address/i), { target: { value: '12 Jubilee Hills' } });

    fireEvent.click(screen.getByRole('button', { name: 'Book your favorite driver' }));
    expect(await screen.findByText(/No favorite drivers yet/i)).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Book your favorite driver' })).toBeNull();
    });
    expect(screen.getByLabelText(/Pickup \/ street address/i).value).toBe('12 Jubilee Hills');
    expect(screen.queryByText('Ravi Kumar')).toBeNull();
  });
});
