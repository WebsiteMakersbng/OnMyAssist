import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The sticky header must stay a solid bright bar while scrolling, in both
// themes: no translucent fade, no blurred shadow glow over passing content,
// and no dark-theme tokens leaking light text onto the bright background.
const css = readFileSync(join(process.cwd(), 'src', 'styles.css'), 'utf8');

function ruleBody(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  return match ? match[1] : '';
}

describe('sticky header while scrolling', () => {
  const header = ruleBody('.header');

  it('is solid bright white, not the theme background', () => {
    expect(header).toContain('--bg: #ffffff');
    expect(header).toContain('background: var(--bg)');
    expect(header).not.toContain('backdrop-filter');
  });

  it('gives the mobile Menu button an explicit pinned text color', () => {
    expect(ruleBody('.nav-toggle')).toContain('color: var(--text)');
  });

  it('scopes light-theme text tokens onto the bright bar', () => {
    expect(header).toContain('--text-muted: #4c607a');
    expect(header).toContain('--bg-soft: #f4f7fb');
  });

  it('has no glow shadow or translucent background fade', () => {
    expect(ruleBody(".header[data-scrolled='true']")).not.toContain('box-shadow');
    expect(header).not.toContain('transition: background-color');
  });
});

describe('mobile menu buttons and Close toggle', () => {
  it('fills the open Close toggle with dark ink and white text', () => {
    const expanded = ruleBody(".nav-toggle[aria-expanded='true']");
    expect(expanded).toContain('background: var(--ink)');
    expect(expanded).toContain('color: #fff');
  });

  it('puts Sign in and Book now side by side at equal, slimmer width', () => {
    const openStart = css.indexOf(".nav[data-open='true'] {");
    const open = css.slice(openStart, openStart + 2200);
    expect(open).toContain('display: grid');
    expect(open).toContain('grid-template-columns: repeat(2, minmax(0, 1fr))');
    expect(open).toContain('grid-column: 1 / -1');
    expect(open).toContain(".nav[data-open='true'] > .nav__cta");
    expect(open).toContain('min-height: 40px');
    expect(open).toContain('font-weight: 600');
    expect(open).toContain(".nav[data-open='true'] .galaxy-button .nav__cta");
  });
});
