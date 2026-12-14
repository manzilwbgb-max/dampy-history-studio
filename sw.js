// Offline cache for the DAMPY web app. Bump CACHE when the app files change.
const CACHE = 'dampy-history-shell-v3';
const APP_FILES = [
  './',
  'index.html',
  'manifest.webmanifest',
  'icon.svg',
  'brand-logo.svg',
  'icon-192.png',
  'icon-512.png',
  'vendor/tailwind.css',
  'vendor/chart.umd.js',
  'vendor/lucide.min.js',
  'vendor/pdf-lib.min.js',
  'vendor/fontkit.umd.min.js',
  'vendor/dampy-print-font.js',
  'vendor/dampy-production-pdf.js'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(APP_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('dampy-history-shell-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Same-origin files: use the network when online, the cache when offline.
// Requests to other sites (book catalogues, Amazon) are left to the browser.
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  event.respondWith(
    fetch(event.request)
      .then(async response => {
        if (response.ok) {
          const copy = response.clone();
          const cache = await caches.open(CACHE);
          await cache.put(event.request, copy).catch(() => {});
        }
        return response;
      })
      .catch(async () => {
        const cache = await caches.open(CACHE);
        const hit = await cache.match(event.request, { ignoreSearch: true });
        if (hit) return hit;
        const isAppEntry = event.request.mode === 'navigate' &&
          ['', 'index.html'].some(path => url.pathname === new URL(path, self.registration.scope).pathname);
        if (isAppEntry) return (await cache.match('index.html')) || Response.error();
        return Response.error();
      })
  );
});
