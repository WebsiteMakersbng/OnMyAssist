import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// On mobile the dashboard menu is a slide-in drawer from the left edge,
// not a panel expanding downward from the top bar. Desktop keeps the
// sidebar column, so every drawer rule must live inside the 52rem block.
const css = readFileSync(join(process.cwd(), 'src', 'dashboards', 'admin.css'), 'utf8');
const mobileStart = css.indexOf('@media (max-width: 52rem)');
const mobileEnd = css.indexOf('@media (max-width: 40rem)', mobileStart);
const mobile = css.slice(mobileStart, mobileEnd);

function ruleBody(source, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = source.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  return match ? match[1] : '';
}

describe('mobile dashboard menu drawer', () => {
  const drawer = ruleBody(mobile, '.dashboard-menu-content');
  const closed = ruleBody(mobile, ".dashboard-menu-content[data-open='false']");

  it('is a fixed left drawer above the sticky sidebar', () => {
    expect(drawer).toContain('position: fixed');
    expect(drawer).toContain('inset: 0 auto 0 0');
    expect(drawer).toContain('width: min(84vw, 320px)');
    expect(drawer).toContain('height: 100dvh');
    expect(drawer).toContain('z-index: 60');
    expect(ruleBody(mobile, '.admin-sidebar')).toContain('z-index: 50');
  });

  it('slides in from the left instead of expanding downward', () => {
    expect(closed).toContain('transform: translateX(-102%)');
    expect(closed).toContain('visibility: hidden');
    expect(closed).not.toContain('display: none');
    expect(drawer).toContain('transform: translateX(0)');
    expect(drawer).toContain('visibility: visible');
    expect(drawer).toContain('transition: transform 0.25s ease');
    expect(closed).not.toContain('grid-column');
  });

  it('uses the dark sidebar surface so light nav text stays readable', () => {
    expect(drawer).toContain('background-color: #0c1f3d');
    expect(drawer).toContain('linear-gradient(180deg, #122a4f 0%, #0a1a33 72%)');
    expect(drawer).not.toContain('background: var(--bg)');
    expect(drawer).toContain('border-right: 1px solid rgba(255, 255, 255, 0.14)');
  });

  it('disables the slide under reduced motion', () => {
    const reducedStart = mobile.indexOf('@media (prefers-reduced-motion: reduce)');
    expect(reducedStart).toBeGreaterThan(-1);
    expect(mobile.slice(reducedStart)).toContain('transition: none');
  });

  it('keeps the desktop sidebar column untouched', () => {
    const desktop = ruleBody(css.slice(0, mobileStart), '.dashboard-menu-content');
    expect(desktop).toContain('display: flex');
    expect(desktop).toContain('flex-direction: column');
    expect(desktop).not.toContain('position: fixed');
  });
});
