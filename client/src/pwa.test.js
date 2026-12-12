import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PUBLIC_ROUTES, robotsTxt, sitemapXml } from './seo.js';

// import.meta.url is the jsdom origin under vitest, so resolve from the
// client workspace directory (the vitest cwd) instead.
const publicFile = (name) => readFileSync(join(process.cwd(), 'public', name));
const textFile = (name) => publicFile(name).toString('utf8');

function pngSize(buffer) {
  // PNG IHDR: width/height are big-endian uint32 at bytes 16..24.
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

describe('driver PWA manifest', () => {
  const manifest = JSON.parse(textFile('manifest.webmanifest'));

  it('is a driver-scoped standalone app', () => {
    expect(manifest.start_url).toBe('/dashboard/employee');
    expect(manifest.display).toBe('standalone');
  });

  it('declares square 192/512 icons plus a maskable icon, all present on disk', () => {
    const purposes = new Set();
    for (const icon of manifest.icons) {
      const [width, height] = icon.sizes.split('x').map(Number);
      expect(width).toBe(height);
      expect(pngSize(publicFile(icon.src.slice(1)))).toEqual({ width, height });
      purposes.add(icon.purpose);
    }
    expect(purposes).toContain('maskable');
    expect(manifest.icons.some((icon) => icon.sizes === '192x192' && icon.purpose === 'any')).toBe(true);
    expect(manifest.icons.some((icon) => icon.sizes === '512x512' && icon.purpose === 'any')).toBe(true);
    expect(manifest.icons.some((icon) => icon.sizes === '240x107')).toBe(false);
  });

  it('ships a square apple touch icon', () => {
    const { width, height } = pngSize(publicFile('apple-touch-icon.png'));
    expect(width).toBe(180);
    expect(height).toBe(180);
  });

  it('points the service worker push icons at files that exist', () => {
    const sw = textFile('sw.js');
    for (const match of sw.matchAll(/['"](\/icons\/[^'"]+)['"]/g)) {
      expect(() => publicFile(match[1].slice(1))).not.toThrow();
    }
    expect(sw).toContain("pathname === '/api' || pathname.startsWith('/api/')");
  });
});

describe('public sitemap and robots', () => {
  const origin = 'https://onmyassist.example';

  it('lists exactly the public routes on the site origin', () => {
    const sitemap = sitemapXml(origin);
    const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(locs).toEqual(PUBLIC_ROUTES.map(({ path }) => `${origin}${path}`));
  });

  it('advertises a configured sitemap and blocks crawling on unconfigured builds', () => {
    expect(robotsTxt(origin)).toContain(`Sitemap: ${origin}/sitemap.xml`);
    expect(robotsTxt(null)).toBe('User-agent: *\nDisallow: /\n');
  });
});
