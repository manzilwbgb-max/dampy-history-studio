// Offline cache for the DAMPY web app. Bump CACHE when the app files change.
const CACHE = 'dampy-history-shell-v12-easy-pro-marketing-v3';
const APP_FILES = [
  './',
  'index.html',
  'manifest.webmanifest',
  'icon.svg',
  'brand-logo.svg',
  'icon-192.png',
  'icon-512.png',
  'icon-maskable-512.png',
  'vendor/tailwind.css',
  'vendor/dampy-publishing.css',
  'vendor/dampy-fonts.css',
  'vendor/dampy-v3.css',
  'vendor/fonts/cinzel-latin-wght-normal.woff2',
  'vendor/fonts/plus-jakarta-sans-latin-wght-normal.woff2',
  'vendor/fonts/noto-sans-bengali-bengali-wght-normal.woff2',
  'vendor/dampy-royalty.js',
  'vendor/dampy-select.js',
  'vendor/dampy-revenue-v3.js',
  'vendor/dampy-research.js',
  'vendor/dampy-bookrun.js',
  'vendor/dampy-weekly.js',
  'vendor/dampy-pictures.js',
  'vendor/dampy-wrap-backup.js',
  'vendor/dampy-result.js',
  'vendor/dampy-hybrid.js',
  'vendor/dampy-publishing-ui.js',
  'vendor/dampy-marketing.js',
  'vendor/dampy-guide.js',
  'vendor/dampy-v3-ui.js',
  'vendor/dampy-legacy-restore.js',
  'vendor/dampy-production-pdf.js',
  'vendor/dampy-print-font.js',
  'vendor/fontkit.umd.min.js',
  'vendor/pdf-lib.min.js',
  'vendor/chart.umd.js',
  'vendor/lucide.min.js'
];

// Only the static shell belongs in Cache Storage. API responses, user data and
// other applications sharing this origin must not be touched by this worker.
const SHELL_BASE = new URL('./', self.location.href);
const SHELL_KEYS = new Set(APP_FILES.map(file => new URL(file, SHELL_BASE).href));
const ROOT_KEY = new URL('./', SHELL_BASE).href;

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

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== SHELL_BASE.origin) return;
  // The installable start URL has a fixed tracking query; normalize only
  // that exact root navigation. Never ignore arbitrary search parameters.
  const isStart = request.mode === 'navigate' &&
    url.href === ROOT_KEY + '?source=pwa';
  const key = isStart ? ROOT_KEY : url.href;
  if (!SHELL_KEYS.has(key)) return;

  // The installed shell is a single version. A new deployment updates it
  // through installation of the next worker, not by mixing old/new scripts.
  // If a cached asset was evicted, fetch precisely that asset; do not cache
  // an arbitrary response or return HTML in place of a missing script.
  event.respondWith(caches.open(CACHE).then(async cache => {
    const hit = await cache.match(key);
    if (hit) return hit;
    return fetch(request);
  }));
});
