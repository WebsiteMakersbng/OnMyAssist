import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Public pages (dashboards excluded) alternate white and very light warm
// ivory section by section, stay light in dark mode, and have no dark
// section or card backgrounds — except the hero sections, the footer, and
// the homepage photo promo cards, which stay dark navy by design.
const read = (name) => readFileSync(join(process.cwd(), 'src', name), 'utf8');
const styles = read('styles.css');
const publicPages = read('pages/public-pages.css');
const login = read('pages/login.css');
const home = read('pages/HomePage.jsx');

function ruleBody(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  return match ? match[1] : '';
}

describe('public page section colours', () => {
  it('defines the warm ivory section colour and pins public pages light', () => {
    expect(styles).toContain('--section-warm: #faf6ee');
    expect(ruleBody(styles, '.public-main')).toContain('--bg: #ffffff');
    expect(ruleBody(styles, '.public-main')).toContain('--text-muted: #4c607a');
  });

  it('alternates white and warm ivory bands on the homepage', () => {
    expect(ruleBody(styles, '.band')).toContain('background: #ffffff');
    expect(ruleBody(styles, '.band--soft')).toContain('background: var(--section-warm)');
  });

  it('has no dark card backgrounds outside the hero and promo cards', () => {
    expect(ruleBody(styles, '.offer')).toContain('background: #ffffff');
    expect(ruleBody(styles, '.promo')).toContain('background: var(--ink)');
    expect(ruleBody(styles, '.feature--photo')).not.toContain('var(--deep)');
    expect(ruleBody(styles, '.feature--photo > div')).not.toContain('rgba(10, 34, 71, 0.92)');
    expect(ruleBody(publicPages, '.catalog-trust')).toContain('background: #ffffff');
    expect(ruleBody(publicPages, '.catalog-process')).toContain('background: var(--accent-wash)');
    expect(ruleBody(publicPages, '.catalog-browse-band')).toContain('background: #ffffff');
    expect(ruleBody(publicPages, '.catalog-top')).toContain('background: var(--accent-wash)');
    expect(ruleBody(login, '.login-card__aside')).toContain('background: var(--accent-wash)');
    expect(ruleBody(login, '.login-card__aside')).not.toContain('background: radial-gradient');
  });

  it('matches the reference hero treatment', () => {
    expect(styles).not.toContain('.hero__title-accent');
    expect(home).toContain('stroke="#d9a441"');
    expect(ruleBody(styles, '.hero__wave')).toContain('position: absolute');
    expect(ruleBody(styles, '.booking__service')).toContain('#f6d488');
    expect(ruleBody(styles, '.facts__grid li:nth-child(2)::before')).toContain('background: #dfe8fc');
    expect(ruleBody(styles, '.facts__grid li:nth-child(3)::before')).toContain('background: #f0dcfa');
    expect(ruleBody(styles, '.facts__grid li::after')).toContain('width: 18px');
  });

  it('places the service card in the Why bento instead of the office tile', () => {
    expect(ruleBody(styles, '.offer-grid')).toContain('repeat(auto-fill');
    expect(ruleBody(styles, '.offer-grid')).not.toContain('repeat(auto-fit');
    expect(ruleBody(publicPages, '.catalog-grid')).toContain('repeat(auto-fill');
    expect(ruleBody(publicPages, '.catalog-grid')).not.toContain('repeat(auto-fit');
    expect(styles).toContain('.service-tile__foot');
    expect(home).toContain('service-tile');
    expect(home).not.toContain('home.officeYouCanReach');
    expect(home).not.toContain('services-in-why');
    expect(home).not.toContain('rates-tile');
    expect(styles).toContain('.feature--photo.service-tile > img');
  });

  it('alternates white and sky blue bands down the homepage', () => {
    expect(ruleBody(styles, '.band')).toContain('background: #ffffff');
    expect(ruleBody(styles, '.facts')).toContain('background: var(--accent-wash)');
    expect(home).toContain('tst-track');
    expect(ruleBody(styles, '.tst-set')).not.toContain('height: 100%');
    expect(ruleBody(styles, '.tst-set')).toContain('display: flex');
    expect(styles).not.toContain('@keyframes tst-scroll');
    expect(home).toContain('className="band" id="testimonials"');
    expect(home).toContain('className="band band--sky" id="vetting"');
    expect(home).toContain('className="band">\n        <div className="shell promos">');
    expect(ruleBody(styles, '.band--sky')).toContain('background: var(--accent-wash)');
  });

  it('styles text-link buttons without native button chrome', () => {
    expect(ruleBody(styles, 'button.text-link')).toContain('background: transparent');
    expect(ruleBody(styles, 'button.text-link')).toContain('border-bottom: 1px solid');
    expect(login).toContain('.login-card__actions');
  });

  it('keeps the hero and footer dark', () => {
    expect(ruleBody(styles, '.hero')).toContain('background: var(--ink)');
    expect(ruleBody(styles, '.footer')).toContain('background: var(--ink)');
    expect(ruleBody(publicPages, '.contact-page-hero')).toContain('background: var(--ink)');
  });
});
