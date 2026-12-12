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
    ...(mode === 'structured' && { driverBookingSettings: STRUCTURED_SETTINGS }),
    ...overrides
  };
}

function LocationSpy({ onChange }) {
  const location = useLocation();
  onChange(`${location.pathname}${location.search}`);
  return null;
}

function mockFetch({ service, areas = [{ id: 1, name: 'Banjara Hills' }], onBookingCheck, onSubmit } = {}) {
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
    if (path === '/api/customer/favourites') return jsonResponse({ favourites: [] });
    if (path === '/api/trip-contacts') return jsonResponse({ contacts: [] });
    if (path === '/api/booking/check') {
      if (onBookingCheck) return onBookingCheck(JSON.parse(init.body), jsonResponse);
      return jsonResponse({
        ok: true,
        quote: { rateUnit: 'hour', rateAmount: 349, quantity: 2, priceAmount: 698, durationMinutes: 120 },
        ratePerKmPaise: 1400,
        driverVehicleOptions: service.driverVehicleOptions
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

    fireEvent.change(screen.getByLabelText(/Pickup area/i), { target: { value: '1' } });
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
      expect(screen.getByRole('heading', { level: 2, name: 'Check and send' })).toBeTruthy();
    });

    // Exactly one /booking/check for Details -> Review; entering Review must not send a duplicate check or submission.
    const reviewChecks = calls.filter((c) => c.path === '/api/booking/check');
    expect(reviewChecks).toHaveLength(4); // Plan, Location, Duration, Details->Review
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
    const areaSelect = screen.getByLabelText(/Pickup area/i);
    expect(areaSelect.value).toBe('1');
    fireEvent.change(areaSelect, { target: { value: '2' } });
    expect(areaSelect.value).toBe('2');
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
    await screen.findByRole('heading', { level: 2, name: 'Check and send' });
    expect(checkCount).toBe(2);

    // An edit invalidates that successful result too.
    fireEvent.click(screen.getByRole('button', { name: 'Edit location' }));
    await screen.findByRole('heading', { level: 2, name: 'Where should we come?' });
    fireEvent.change(screen.getByLabelText(/Destination/i), { target: { value: 'Secunderabad' } });
    fireEvent.click(screen.getByRole('button', { name: /Review/i }));

    await screen.findByRole('heading', { level: 2, name: 'Check and send' });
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

  it('AC-5 guest structured: Plan advances on future-only 400 carrying contact_phone, through Location and Duration to Details', async () => {
    window.localStorage.removeItem('oma.auth');
    // Runtime public-check shape for a guest structured booking (probe P2).
    const calls = mockFetch({
      service: makeService('structured'),
      onBookingCheck: (body, jsonResponse) => {
        const trip = body.driverBooking?.trip ?? {};
        const details = { contact_phone: 'Enter a valid booking phone number with at least seven digits.' };
        if (!trip.pickupAddress) details['driverBooking.trip.pickupAddress'] = 'Enter a pickup address of 1 to 500 characters.';
        if (!trip.destination) details['driverBooking.trip.destination'] = 'Enter a destination of 1 to 500 characters.';
        if (!body.areaId) details.areaId = 'Choose your area';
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
    fireEvent.change(screen.getByLabelText(/Pickup area/i), { target: { value: '1' } });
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
        if (!body.areaId) details.areaId = 'Choose your area';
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
          driverVehicleOptions: VEHICLE_OPTIONS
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
    fireEvent.change(screen.getByLabelText(/Pickup area/i), { target: { value: '1' } });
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
      expect(screen.getByRole('heading', { level: 2, name: 'Check and send' })).toBeTruthy();
    });
    expect(calls.filter((c) => c.path === '/api/customer/requests')).toHaveLength(0);

    fireEvent.click(await screen.findByRole('button', { name: /Send request/i }));
    await screen.findByText('Customer Dashboard');
    const submits = calls.filter((c) => c.path === '/api/customer/requests');
    expect(submits).toHaveLength(1);
    expect(Object.hasOwn(submits[0].body.answers, 'contact_phone')).toBe(false);
    expect(submits[0].body.selfPhone).toBeUndefined();
  });

  it('AC-5: an unknown field error key still blocks Plan and shows the server message', async () => {
    mockFetch({
      service: makeService('structured'),
      onBookingCheck: (_body, jsonResponse) => jsonResponse({
        error: 'Check the highlighted fields.',
        details: { bogusField: 'Mystery problem' }
      }, 400)
    });
    renderBook('/book?service=driver-assist');

    await screen.findByRole('heading', { level: 2, name: 'Plan your trip' });
    fireEvent.click(screen.getByRole('button', { name: /Car type/i }));
    fireEvent.click(screen.getByRole('option', { name: 'Hatchback' }));
    fireEvent.click(screen.getByRole('button', { name: /Transmission/i }));
    fireEvent.click(screen.getByRole('option', { name: 'Manual' }));
    fireEvent.click(screen.getByRole('radio', { name: 'In City' }));
    fireEvent.click(screen.getByRole('button', { name: /Next: Location/i }));

    expect(await screen.findByText(/Check the highlighted fields\./i)).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Plan your trip' })).toBeTruthy();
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
    fireEvent.change(screen.getByLabelText(/Pickup area/i), { target: { value: '1' } });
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
      expect(screen.getByRole('heading', { level: 2, name: 'Check and send' })).toBeTruthy();
    });
    expect(calls.filter((c) => c.path === '/api/customer/requests')).toHaveLength(0);
  });
});
