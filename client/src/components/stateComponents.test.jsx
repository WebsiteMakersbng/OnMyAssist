import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import EmptyState from './EmptyState.jsx';
import LoadingState from './LoadingState.jsx';

// AUD-053: the two shared dashboard state primitives.
afterEach(cleanup);

describe('LoadingState', () => {
  it('announces its label through role=status', () => {
    render(<LoadingState label="Loading requests…" />);
    expect(screen.getByRole('status').textContent).toContain('Loading requests…');
  });
});

describe('EmptyState', () => {
  it('renders title, guidance and fires the action', () => {
    const onAction = vi.fn();
    render(
      <EmptyState
        title="No booking requests yet"
        guidance="New requests will appear here as customers book."
        actionLabel="Clear filters"
        onAction={onAction}
      />
    );
    expect(screen.getByText('No booking requests yet')).toBeTruthy();
    expect(screen.getByText('New requests will appear here as customers book.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('renders a link action when actionTo is given', () => {
    render(
      <MemoryRouter>
        <EmptyState title="Nothing here" actionLabel="Book a service" actionTo="/book" />
      </MemoryRouter>
    );
    const link = screen.getByRole('link', { name: 'Book a service' });
    expect(link.getAttribute('href')).toBe('/book');
  });
});
