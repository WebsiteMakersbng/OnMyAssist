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

  // Mobile Why choose us: heading centered, About button hidden.
  // Testimonials tagline (eyebrow) is gold at every width.
  it('centers the Why choose us heading and hides its button on mobile, with a golden testimonials tagline', () => {
    expect(styles).toContain('.facts__head {\n    justify-content: center;\n    text-align: center;');
    expect(styles).toContain('.facts__head .galaxy-button {\n    display: none;');
    expect(home).toContain('home.aboutCta');
    expect(ruleBody(styles, '.tst-head .eyebrow')).toContain('color: var(--amber-text)');
    expect(styles).toContain('.check-grid {\n    display: none;');
    expect(styles).toContain('.faq__heading {\n    text-align: center;');
  });

  it('keeps the hero and footer dark', () => {
    expect(ruleBody(styles, '.hero')).toContain('background: var(--ink)');
    expect(ruleBody(styles, '.footer')).toContain('background: var(--ink)');
    expect(ruleBody(publicPages, '.contact-page-hero')).toContain('background: var(--ink)');
  });

  it('keeps homepage FAQ cards white with navy text and a light-gold hover', () => {
    expect(ruleBody(styles, '.faq__item')).toContain('background: var(--bg)');
    expect(ruleBody(styles, '.faq__heading')).toContain('color: var(--ink)');
    expect(ruleBody(styles, '.faq__heading')).not.toContain('var(--amber-text)');
    expect(ruleBody(styles, '.faq__item summary')).toContain('color: var(--ink)');
    expect(ruleBody(styles, '.faq__item p')).toContain('color: rgb(10 34 71 / 80%)');
    expect(styles).toContain('background: linear-gradient(180deg, #fbf3da, #f3dfa9)');
    expect(ruleBody(styles, '.faq__item')).not.toContain('linear-gradient(180deg, #f6d488, #e9bc5c)');
  });

  it('shows no draft word on policy links and swaps the footer vetting link for Services', () => {
    const footer = read('components/Footer.jsx');
    const policyLinks = read('components/PolicyLinks.jsx');
    expect(footer).not.toContain("' draft'");
    expect(policyLinks).not.toContain("' draft'");
    expect(footer).not.toContain('howVettingWorks');
    expect(footer).toContain('<Link to="/services">{t(\'common.services\')}</Link>');
  });

  it('has no footer Sign in column at any width', () => {
    const footer = read('components/Footer.jsx');
    expect(footer).not.toContain('footer__signin');
    expect(footer).not.toContain("t('mkt.customers')");
    expect(footer).not.toContain('/login?role=');
    expect(styles).not.toContain('footer__signin');
  });

  it('stacks Reach the office above the form and hides Ready to book on mobile contact', () => {
    const mobile = publicPages.slice(publicPages.indexOf('@media (max-width: 45rem)'));
    expect(mobile).not.toBe(publicPages);
    expect(ruleBody(mobile, '.contact-options')).toContain('order: -1;');
    expect(ruleBody(mobile, '.contact-panel--booking')).toContain('display: none;');
  });

  it('keeps mobile Services card buttons hug their label instead of stretching full width', () => {
    const mobile = publicPages.slice(publicPages.indexOf('@media (max-width: 40rem)'));
    expect(mobile).not.toBe(publicPages);
    expect(
      ruleBody(mobile, '.catalog-card__body .btn.catalog-card__book,\n  .catalog-card .galaxy-button'),
    ).toContain('justify-self: start;');
    expect(ruleBody(mobile, '.catalog-card__book--spark')).toContain('width: auto;');
  });
});
