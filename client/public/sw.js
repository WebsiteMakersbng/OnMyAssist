/* OnMyAssist service worker (AUD-075): app-shell caching plus Web Push
   display for driver offer alerts. Hand-written, no build step.

   Update safety: hashed /assets/ files are immutable and cache-first;
   everything else same-origin is network-first with a cache fallback, so
   a deploy is picked up on the next load instead of serving a stale
   shell forever. Let updates activate after existing tabs close to
   avoid interrupting bookings or other work in progress. */
const CACHE_PREFIX = 'onmyassist-shell-';
const CACHE = `${CACHE_PREFIX}v3`;
const SHELL_URL = '/';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.add(SHELL_URL))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE).map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || request.headers.has('range')) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const pathname = url.pathname.toLowerCase();
  if (pathname === '/api' || pathname.startsWith('/api/')) return;

  // Navigations: network-first, falling back to the cached shell so the
  // SPA still boots offline. Only successful responses are cached.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok && response.headers.get('content-type')?.includes('text/html')) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(SHELL_URL, copy));
          }
          return response;
        })
        .catch(() => caches.match(SHELL_URL))
    );
    return;
  }

  // Hashed build assets: immutable names, safe to serve cache-first.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(request).then((cached) => cached || fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      }))
    );
    return;
  }

  // Other static files (script/style/image/font, manifest, theme-init):
  // network-first so edits deploy immediately, cache as offline fallback.
  if (['script', 'style', 'image', 'font'].includes(request.destination) || url.pathname === '/manifest.webmanifest') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match(request))
    );
  }
});

self.addEventListener('push', (event) => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch { payload = {}; }
  const title = payload.title || 'OnMyAssist';
  const options = {
    body: payload.body || 'You have a new job offer.',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    data: { url: payload.url || '/dashboard/employee/offers' }
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const raw = (event.notification.data && event.notification.data.url) || '/dashboard/employee';
  let target = '/dashboard/employee';
  try {
    const parsed = new URL(raw, self.location.origin);
    if (parsed.origin === self.location.origin) target = `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch { /* keep the driver dashboard default */ }
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (new URL(client.url).origin === self.location.origin && 'focus' in client) {
          client.navigate(target);
          return client.focus();
        }
      }
      return self.clients.openWindow(target);
    })
  );
});
