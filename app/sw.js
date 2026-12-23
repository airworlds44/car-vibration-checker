// Keeps a copy of the app on the device so it works without internet. Change VERSION whenever any file changes.
const VERSION = 'v3';
const CACHE = `car-vibration-checker-${VERSION}`;
const FILES = [
  './', 'index.html', 'css/style.css', 'manifest.webmanifest',
  'js/app.js', 'js/settings.js', 'js/tyre.js', 'js/dsp.js', 'js/analysis.js', 'js/worker.js', 'js/run-analysis.js',
  'js/recorder.js', 'js/storage.js', 'js/csv.js', 'js/results.js', 'js/demo.js',
  'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('car-vibration-checker-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || !url.href.startsWith(self.registration.scope)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const kept = await cache.match(e.request, { ignoreSearch: true });
    if (kept) return kept;
    try { return await fetch(e.request); } catch (err) {
      if (e.request.mode === 'navigate') return cache.match('index.html');
      throw err;
    }
  })());
});
