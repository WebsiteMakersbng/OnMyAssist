import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Each primary button spot uses a different animation style on purpose:
// galaxy sits on the header, hero and Explore buttons, the Services card
// Book buttons use the light wash treatment, the contact Send button bursts
// on click, and the footer socials grow into brand circles. The clip style
// stays defined but its why-book button was removed with the rates tile.
const read = (name) => readFileSync(join(process.cwd(), 'src', name), 'utf8');
const styles = read('styles.css');
const home = read('pages/HomePage.jsx');
const services = read('pages/ServicesPage.jsx');
const serviceSearch = read('components/ServiceSearch.jsx');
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
    expect(services).toContain('btn catalog-card__book');
    expect(services).not.toContain('btn--press');
    expect(contact).toContain('btn btn--burst');
    expect(contact).toContain('is-burst');
    expect(footer).toContain('social-link--${slug}');
  });

  // Spec 0018 AC-5: the Home floating results panel is gone; Services
  // keeps its in place results styles.
  it('retires the Home hero floating results styles and keeps Services results', () => {
    expect(styles).not.toContain('.service-search__results--hero');
    expect(styles).not.toContain('.hero .service-search__empty');
    expect(styles).toContain('.service-search__results {');
    expect(home).not.toContain('ServiceSearch');
    expect(home).toContain('HeroBookingBar');
  });

  // Spec 0018 AC-6, mobile single row: wide screens keep one flex
  // row; at the narrow breakpoint Service (wider share, so "Driver
  // Assist" stays fully visible), Location and a compact square
  // icon-only search button share one non-wrapping row. The Book
  // now text + arrow hide on mobile; aria-label keeps its name.
  // Both hero controls show a visible focus outline.
  it('puts Service, Location and an icon-only search button in one row on narrow screens with visible focus', () => {
    expect(styles).toContain('.booking__bar {\n  display: flex;');
    const narrowStart = styles.indexOf('.hero .hero-booking-bar__bar {\n    flex-direction: row');
    expect(narrowStart).toBeGreaterThan(-1);
    const narrow = styles.slice(narrowStart, narrowStart + 2400);
    expect(narrow).toContain('.hero .hero-booking-bar__bar');
    expect(narrow).toContain('flex-direction: row');
    expect(narrow).toContain('flex-wrap: nowrap');
    expect(narrow).not.toContain('flex-wrap: wrap');
    expect(narrow).not.toContain('flex: 1 1 100%');
    expect(narrow).toContain('.hero .hero-booking-bar__field');
    expect(narrow).toContain('width: auto');
    expect(narrow).toContain('flex: 1.4 1 0');
    expect(narrow).toContain('.hero .hero-booking-bar__divider');
    expect(narrow).toContain('.hero-submit-text');
    expect(narrow).toContain('display: none');
    expect(narrow).toContain('.hero-submit-icon');
    expect(narrow).toContain('width: 52px');
    expect(narrow).toContain('min-height: 44px');
    expect(styles).toContain('.hero-booking-bar__field select:focus-visible,');
    expect(styles).toContain('.hero-booking-bar__field input:focus-visible');
    expect(styles).toContain('outline: 2px solid var(--accent)');
  });

  // Booking card redesign: white card with deep shadow and large
  // radius above the hero checks, gold button reusing the header
  // gradient, sentence-case hero labels, and room below the checks.
  it('puts the hero booking card above the checks with a gold button', () => {
    expect(styles).toContain('.hero-booking-bar {\n  position: relative;');
    expect(styles).not.toContain('transform: translateY(76px);');
    expect(styles).not.toContain('transform: translateY(56px);');
    expect(styles).toContain('border-radius: 20px;');
    expect(styles).toContain('0 24px 48px rgb(5 19 41 / 22%)');
    expect(styles).toContain('background: linear-gradient(180deg, #f6d488, #e9bc5c);');
    expect(styles).toContain('min-height: 52px;');
    expect(styles).toContain('.hero .hero-booking-bar__bar .galaxy__btn:focus-visible');
    expect(styles).toContain('outline: 3px solid var(--ink);');
    expect(styles).toContain('.hero .hero-booking-bar__bar .booking__label');
    expect(styles).toContain('text-transform: none;');
    expect(styles).toContain('font-size: 1rem;');
    expect(styles).not.toContain('#main:has(> .hero) .hero + .band');
    expect(styles).toContain('.hero__checks {\n  display: flex;');
    expect(styles).toContain('clamp(40px, 8svh, 80px)) 72px;');
    expect(styles).toContain('padding-bottom: 60px;');
  });

  it('keeps the galaxy style on the main booking buttons', () => {
    // The Services hero search is gone; Driver Assist's Book service button
    // carries the spark treatment, while waitlist cards keep plain buttons.
    expect(services).not.toContain('<ServiceSearch');
    expect(services).toContain('<GalaxyButton');
    expect(services).toContain('btn catalog-card__book');
    expect(serviceSearch).toContain('<GalaxyButton type="submit" disabled={!target}>');
    expect(contact).not.toContain('GalaxyButton');
  });
});
