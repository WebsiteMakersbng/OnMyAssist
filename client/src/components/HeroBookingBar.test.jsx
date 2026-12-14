import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const mocks = vi.hoisted(() => ({
  areasResult: { areas: [{ id: 7, name: 'Kondapur' }], state: 'ready' }
}));

vi.mock('../useAreas.js', () => ({ useAreas: () => mocks.areasResult }));

import HeroBookingBar from './HeroBookingBar.jsx';

// Spec 0018: Home hero bar defaults to Driver Assist, redirects to
// booking for the chosen service, and carries ?area=<id> only on an
// exact supported area match.
const services = [
  { slug: 'home-help', name: 'Home Help' },
  { slug: 'driver-assist', name: 'Driver Assist' },
  { slug: 'paused', name: 'Paused', bookable: false }
];

function LocationSpy({ onChange }) {
  const location = useLocation();
  onChange(`${location.pathname}${location.search}`);
  return null;
}

function renderBar(props = {}) {
  const seen = { url: '' };
  render(
    <MemoryRouter initialEntries={['/']}>
      <LocationSpy onChange={(url) => { seen.url = url; }} />
      <Routes>
        <Route path="/" element={<HeroBookingBar services={services} state="ready" {...props} />} />
        <Route path="/book" element={<div>Booking</div>} />
      </Routes>
    </MemoryRouter>
  );
  return seen;
}

function submit() {
  fireEvent.submit(screen.getByRole('button', { name: /book now/i }).closest('form'));
}

afterEach(() => {
  cleanup();
  mocks.areasResult = { areas: [{ id: 7, name: 'Kondapur' }], state: 'ready' };
});

describe('HeroBookingBar (spec 0018)', () => {
  it('defaults to Driver Assist and lists bookable services only', () => {
    renderBar();
    expect(screen.getByLabelText('Service').value).toBe('driver-assist');
    const options = [...screen.getByLabelText('Service').options].map((option) => option.value);
    expect(options).toEqual(['home-help', 'driver-assist']);
  });

  // AC-1: the three parts sit in order, so tab order is service,
  // location, then Book Now.
  it('shows service, location and Book Now in that order', () => {
    renderBar();
    const service = screen.getByLabelText('Service');
    const location = screen.getByLabelText('Location');
    const button = screen.getByRole('button', { name: /book now/i });
    expect(service.compareDocumentPosition(location) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(location.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  // AC-4: with no Driver Assist in the list, the first bookable
  // service is selected by default.
  it('falls back to the first bookable service when Driver Assist is absent', () => {
    renderBar({
      services: [
        { slug: 'home-help', name: 'Home Help' },
        { slug: 'airport-transfer', name: 'Airport Transfer' }
      ]
    });
    expect(screen.getByLabelText('Service').value).toBe('home-help');
  });

  it('redirects to booking for the chosen service on submit', async () => {
    const seen = renderBar();
    fireEvent.change(screen.getByLabelText('Service'), { target: { value: 'home-help' } });
    submit();
    await waitFor(() => expect(seen.url).toBe('/book?service=home-help'));
  });

  it('carries the area param when the typed location exactly matches an area', async () => {
    const seen = renderBar();
    fireEvent.change(screen.getByLabelText('Location'), { target: { value: '  kondapur ' } });
    submit();
    await waitFor(() => expect(seen.url).toBe('/book?service=driver-assist&area=7'));
  });

  it('drops an unmatched location and still redirects', async () => {
    const seen = renderBar();
    fireEvent.change(screen.getByLabelText('Location'), { target: { value: 'Nowhereville' } });
    submit();
    await waitFor(() => expect(seen.url).toBe('/book?service=driver-assist'));
  });

  // AC-3: several areas matching the typed text carry no area param;
  // booking asks for the pickup again on its Location step.
  it('carries no area param when several areas match the typed location', async () => {
    mocks.areasResult = {
      areas: [{ id: 7, name: 'Kondapur' }, { id: 9, name: 'KONDAPUR' }],
      state: 'ready'
    };
    const seen = renderBar();
    fireEvent.change(screen.getByLabelText('Location'), { target: { value: 'kondapur' } });
    submit();
    await waitFor(() => expect(seen.url).toBe('/book?service=driver-assist'));
  });

  // AC-3: when the area list fails to load it comes back empty, and
  // the redirect still happens with no area param.
  it('carries no area param and still redirects when areas fail to load', async () => {
    mocks.areasResult = { areas: [], state: 'error' };
    const seen = renderBar();
    fireEvent.change(screen.getByLabelText('Location'), { target: { value: 'Kondapur' } });
    submit();
    await waitFor(() => expect(seen.url).toBe('/book?service=driver-assist'));
  });

  it('carries no area param for an empty location', async () => {
    const seen = renderBar();
    submit();
    await waitFor(() => expect(seen.url).toBe('/book?service=driver-assist'));
  });

  // While the list is still loading the select shows the default
  // service instead of sitting blank behind a placeholder.
  it('shows Driver Assist (never a placeholder) while services load', () => {
    renderBar({ services: [], state: 'loading' });
    const select = screen.getByLabelText('Service');
    expect(select.value).toBe('driver-assist');
    expect(select.selectedOptions[0].text).toBe('Driver Assist');
    expect([...select.options].map((option) => option.text)).not.toContain('Select');
    expect(screen.getByRole('button', { name: /book now/i }).disabled).toBe(true);
  });

  it('disables Book Now while services load or none are bookable', () => {
    renderBar({ services: [], state: 'loading' });
    expect(screen.getByRole('button', { name: /book now/i }).disabled).toBe(true);
    cleanup();
    renderBar({ services: [{ slug: 'paused', name: 'Paused', bookable: false }], state: 'ready' });
    expect(screen.getByRole('button', { name: /book now/i }).disabled).toBe(true);
  });

  // AC-4: a failed services load disables Book Now even when a
  // bookable service name was already known.
  it('disables Book Now when services fail to load', () => {
    renderBar({ services, state: 'error' });
    expect(screen.getByRole('button', { name: /book now/i }).disabled).toBe(true);
  });
});
