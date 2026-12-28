// Offline cache for the DAMPY web app. Bump CACHE when the app files change.
const CACHE = 'dampy-history-shell-v5';
const APP_FILES = [
  './',
  'index.html',
  'manifest.webmanifest',
  'icon.svg',
  'brand-logo.svg',
  'icon-192.png',
  'icon-512.png',
  'vendor/tailwind.css',
  'vendor/dampy-publishing.css',
  'vendor/dampy-royalty.js',
  'vendor/dampy-select.js',
  'vendor/dampy-research.js',
  'vendor/dampy-bookrun.js',
  'vendor/dampy-weekly.js',
  'vendor/dampy-pictures.js',
  'vendor/dampy-publishing-ui.js',
  'vendor/dampy-legacy-restore.js',
  'vendor/dampy-production-pdf.js',
  'vendor/dampy-print-font.js',
  'vendor/fontkit.umd.min.js',
  'vendor/pdf-lib.min.js',
  'vendor/chart.umd.js',
  'vendor/lucide.min.js'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(APP_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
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
      .then(response => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then(cache => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request, { ignoreSearch: true }).then(hit => hit || caches.match('index.html')))
  );
});
