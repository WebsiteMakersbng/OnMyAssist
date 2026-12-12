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

  it('scopes light-theme text tokens onto the bright bar', () => {
    expect(header).toContain('--text-muted: #4c607a');
    expect(header).toContain('--bg-soft: #f4f7fb');
  });

  it('has no glow shadow or translucent background fade', () => {
    expect(ruleBody(".header[data-scrolled='true']")).not.toContain('box-shadow');
    expect(header).not.toContain('transition: background-color');
  });
});
