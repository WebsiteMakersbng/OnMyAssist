import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Each primary button spot uses a different animation style on purpose:
// galaxy sits on the header, hero and Explore buttons, while the card Book
// buttons press, the contact Send button bursts on click, and the footer
// socials grow into brand circles. The clip style stays defined but its
// why-book button was removed with the rates tile.
const read = (name) => readFileSync(join(process.cwd(), 'src', name), 'utf8');
const styles = read('styles.css');
const home = read('pages/HomePage.jsx');
const services = read('pages/ServicesPage.jsx');
const contact = read('pages/ContactPage.jsx');
const footer = read('components/Footer.jsx');

describe('button animation variety', () => {
  it('defines the clip, press, burst and social-grow styles', () => {
    expect(styles).toContain('.btn.btn--clip');
    expect(styles).toContain('clip-path: polygon(0 0, 100% 0, 100% 55%');
    expect(styles).toContain('.btn__slide-icon');
    expect(styles).toContain('.btn.btn--press');
    expect(styles).toContain('box-shadow: 0 5px 0 #051527');
    expect(styles).toContain('@keyframes burst-ray');
    expect(styles).toContain('@keyframes burst-bounce');
    expect(styles).toContain('.footer__social a.social-link--linkedin:hover');
    expect(styles).toContain('.footer__social a.social-link--instagram:hover');
    expect(styles).toContain('.footer__social a.social-link--youtube:hover');
    expect(styles).toContain('.footer__social a.social-link--x:hover');
  });

  it('places each style on its own button spot', () => {
    expect(home).not.toContain('why-book');
    expect(home).toContain('btn btn--small btn--press');
    expect(services).toContain('btn btn--press catalog-card__book');
    expect(contact).toContain('btn btn--burst');
    expect(contact).toContain('is-burst');
    expect(footer).toContain('social-link--${slug}');
  });

  it('keeps the galaxy style on the main booking buttons', () => {
    expect(services).toContain('<GalaxyButton type="submit">');
    expect(contact).not.toContain('GalaxyButton');
  });
});
