import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import Wordmark from './Wordmark.jsx';

afterEach(cleanup);

describe('Wordmark', () => {
  it('renders the brand logo as a link to the home page', () => {
    const { container } = render(
      <MemoryRouter>
        <Wordmark />
      </MemoryRouter>
    );
    const link = container.querySelector('a.wordmark');
    expect(link).toBeTruthy();
    expect(link.getAttribute('href')).toBe('/');
    expect(link.querySelector('.wordmark__symbol')).toBeTruthy();
    expect(link.textContent).toContain('ONMYASSIST');
  });
});
