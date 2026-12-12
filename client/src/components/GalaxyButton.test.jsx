import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import GalaxyButton from './GalaxyButton.jsx';

const styles = readFileSync(join(process.cwd(), 'src', 'styles.css'), 'utf8');

afterEach(cleanup);

describe('GalaxyButton', () => {
  it('renders a link with the galaxy layers and star ring', () => {
    const { container } = render(
      <MemoryRouter>
        <GalaxyButton to="/book">Book now</GalaxyButton>
      </MemoryRouter>
    );
    const link = screen.getByRole('link', { name: 'Book now' });
    expect(link.getAttribute('href')).toBe('/book');
    expect(container.querySelector('.galaxy-button')).toBeTruthy();
    expect(container.querySelector('.spark')).toBeTruthy();
    expect(container.querySelector('.backdrop')).toBeTruthy();
    expect(container.querySelector('.bodydrop')).toBeTruthy();
    expect(container.querySelectorAll('.star--static')).toHaveLength(4);
    expect(container.querySelectorAll('.galaxy__ring .star')).toHaveLength(16);
  });

  it('renders a real submit button and honours the disabled state', () => {
    render(<GalaxyButton type="submit" disabled>Send</GalaxyButton>);
    const button = screen.getByRole('button', { name: 'Send' });
    expect(button.getAttribute('type')).toBe('submit');
    expect(button.disabled).toBe(true);
  });

  it('keeps the galaxy styles and reduced-motion guard in the stylesheet', () => {
    expect(styles).toContain('.galaxy-button .bodydrop');
    expect(styles).toContain('@keyframes galaxy-spin');
    expect(styles).toContain('@keyframes galaxy-twinkle');
    expect(styles).toContain('@media (prefers-reduced-motion: reduce)');
  });
});
