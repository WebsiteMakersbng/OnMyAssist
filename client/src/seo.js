// Route metadata for public pages. The static shell carries the homepage
// tags in index.html; dashboards and sign-in are functional surfaces, so
// they are kept out of the sitemap and marked noindex at runtime.

export const PUBLIC_ROUTES = [
  { path: '/', description: 'Book a vetted driver for your own car in Hyderabad. OnMyAssist interviews drivers and checks their documents before their first booking.' },
  { path: '/services', description: 'Book Driver Assist in Hyderabad. Join the waitlist for Protection and Home Help.' },
  { path: '/about', description: 'How OnMyAssist vets drivers before their first booking in Hyderabad.' },
  { path: '/contact', description: 'Contact OnMyAssist for Driver Assist booking and service enquiries in Hyderabad.' },
  { path: '/book', description: 'Book a vetted driver for your own car in Hyderabad with OnMyAssist.' }
];

const DESCRIPTIONS = new Map(PUBLIC_ROUTES.map((route) => [route.path, route.description]));

export function siteOrigin(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && url.href === `${url.origin}/`) return url.origin;
  } catch { /* no valid absolute URL */ }
  return null;
}

export function sitemapXml(origin) {
  const urls = PUBLIC_ROUTES.map(({ path }) => `  <url><loc>${origin}${path}</loc></url>`);
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls, '</urlset>', ''].join('\n');
}

export function robotsTxt(origin) {
  return origin ? `User-agent: *\nDisallow: /api/\n\nSitemap: ${origin}/sitemap.xml\n` : 'User-agent: *\nDisallow: /\n';
}

// Dashboards and sign-in must never be indexed, even if linked externally.
export function isIndexablePath(pathname) {
  return DESCRIPTIONS.has(pathname);
}

export function seoForPath(pathname) {
  return {
    path: pathname,
    description: DESCRIPTIONS.get(pathname) || null,
    indexable: isIndexablePath(pathname)
  };
}

function upsertMeta(selector, attributes) {
  let el = document.head.querySelector(selector);
  if (!el) {
    el = document.createElement(selector.startsWith('link') ? 'link' : 'meta');
    document.head.appendChild(el);
  }
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
  return el;
}

// Point canonical/robots/social tags at the current route. Title text
// stays with App.jsx (it is localized there).
export function applyRouteMeta(pathname) {
  const { description, indexable } = seoForPath(pathname);
  const origin = siteOrigin(import.meta.env.VITE_PUBLIC_SITE_URL);
  const url = `${origin || window.location.origin}${pathname}`;

  upsertMeta('link[rel="canonical"]', { rel: 'canonical', href: url });
  upsertMeta('meta[name="robots"]', {
    name: 'robots',
    content: origin && indexable ? 'index, follow' : 'noindex, nofollow'
  });
  if (description) {
    upsertMeta('meta[name="description"]', { name: 'description', content: description });
    upsertMeta('meta[property="og:description"]', { property: 'og:description', content: description });
    upsertMeta('meta[property="og:url"]', { property: 'og:url', content: url });
    upsertMeta('meta[property="og:title"]', { property: 'og:title', content: document.title });
  }
}
