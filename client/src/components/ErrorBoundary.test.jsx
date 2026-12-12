import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import ErrorBoundary from './ErrorBoundary.jsx';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function Boom() {
  throw new Error('render exploded');
}

describe('ErrorBoundary', () => {
  it('shows a recovery fallback instead of a white screen', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<ErrorBoundary><Boom /></ErrorBoundary>);
    expect(screen.getByRole('alert').textContent).toContain('Something went wrong');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go to the home page' }).getAttribute('href')).toBe('/');
  });

  it('recovers on Try again once the child stops throwing', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let fail = true;
    function Flaky() {
      if (fail) throw new Error('first render only');
      return <p>recovered</p>;
    }
    render(
      <MemoryRouter>
        <ErrorBoundary>
          <Flaky />
        </ErrorBoundary>
      </MemoryRouter>
    );
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByText('recovered')).toBeTruthy();
  });

  it('recovers when resetKey changes (navigation)', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { rerender } = render(
      <MemoryRouter>
        <ErrorBoundary resetKey="/book">
          <Boom />
        </ErrorBoundary>
      </MemoryRouter>
    );
    expect(screen.getByRole('alert')).toBeTruthy();
    rerender(
      <MemoryRouter>
        <ErrorBoundary resetKey="/services">
          <p>services page</p>
        </ErrorBoundary>
      </MemoryRouter>
    );
    expect(screen.getByText('services page')).toBeTruthy();
  });

  it('offers a reload, not a retry, for stale-shell chunk failures', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    function StaleChunk() {
      throw new Error('Failed to fetch dynamically imported module: /assets/Page-abc.js');
    }
    render(
      <MemoryRouter>
        <ErrorBoundary>
          <StaleChunk />
        </ErrorBoundary>
      </MemoryRouter>
    );
    expect(screen.getByRole('alert').textContent).toContain('could not finish loading');
    expect(screen.getByRole('button', { name: 'Reload the page' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
});
