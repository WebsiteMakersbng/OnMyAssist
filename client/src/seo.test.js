import { afterEach, describe, expect, it, vi } from 'vitest';
import { PUBLIC_ROUTES, applyRouteMeta, isIndexablePath, seoForPath } from './seo.js';

describe('seo route metadata', () => {
  afterEach(() => vi.unstubAllEnvs());
  it('lists only public marketing routes as indexable', () => {
    expect(PUBLIC_ROUTES.map((route) => route.path)).toEqual(['/', '/services', '/about', '/contact', '/book']);
    expect(isIndexablePath('/')).toBe(true);
    expect(isIndexablePath('/book')).toBe(true);
    expect(isIndexablePath('/login')).toBe(false);
    expect(isIndexablePath('/dashboard/employee')).toBe(false);
    expect(isIndexablePath('/dashboard/admin/payouts')).toBe(false);
  });

  it('gives public routes a description and private routes none', () => {
    expect(seoForPath('/about').description).toContain('vets');
    expect(seoForPath('/dashboard/customer').description).toBeNull();
    expect(seoForPath('/dashboard/customer').indexable).toBe(false);
  });

  it('points the canonical at the configured public origin and path', () => {
    vi.stubEnv('VITE_PUBLIC_SITE_URL', 'https://onmyassist.example');
    applyRouteMeta('/services');
    const canonical = document.head.querySelector('link[rel="canonical"]');
    expect(canonical.getAttribute('href')).toBe('https://onmyassist.example/services');
    expect(document.head.querySelector('meta[name="robots"]').getAttribute('content')).toBe('index, follow');
  });

  it('marks dashboards noindex at runtime', () => {
    vi.stubEnv('VITE_PUBLIC_SITE_URL', '');
    applyRouteMeta('/dashboard/employee/offers');
    expect(document.head.querySelector('meta[name="robots"]').getAttribute('content')).toBe('noindex, nofollow');
    expect(document.head.querySelector('link[rel="canonical"]').getAttribute('href'))
      .toBe(`${window.location.origin}/dashboard/employee/offers`);
  });

  it('marks marketing pages noindex when a public origin has not been configured', () => {
    vi.stubEnv('VITE_PUBLIC_SITE_URL', '');
    applyRouteMeta('/');
    expect(document.head.querySelector('meta[name="robots"]').getAttribute('content')).toBe('noindex, nofollow');
  });
});
