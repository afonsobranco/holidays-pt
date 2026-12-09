/* Holidays & Long Weekends service worker. Scoped to its own folder (registered as ./sw.js, so /holidays-pt/ on the live site).
   Network first with a short timeout, falling back to the cache, so it works offline and picks up new versions when online.
   Also keeps a copy of the shared sync module (/sync/v1/), best effort: if the hub copy can't be fetched, the app still
   installs and works, just without sync. Bump VERSION when the shell changes. */
const VERSION = 'v1';
const CACHE = 'holidays-pt-' + VERSION;
const SHELL = ['./', './index.html', './core.js', './municipal.js', './gcal.js', './app.js', './manifest.webmanifest',
  './icons/favicon.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png', './icons/apple-touch-icon.png'];
const SYNC = ['/sync/v1/tuna-sync.js', '/sync/v1/config.js'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(SHELL).then(() => Promise.all(SYNC.map((u) => c.add(u).catch(() => {})))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('holidays-pt-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

function fromNetwork(req, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    fetch(req).then((res) => { clearTimeout(timer); resolve(res); }, (err) => { clearTimeout(timer); reject(err); });
  });
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return; // Google APIs and sign-in go straight to the network
  const inScope = url.pathname.startsWith(new URL(self.registration.scope).pathname);
  const isSync = url.pathname.startsWith('/sync/v1/') && !url.pathname.endsWith('.html');
  if (!inScope && !isSync) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fromNetwork(req, 3500);
      if (res.ok) cache.put(req, res.clone());
      return res;
    } catch (err) {
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      if (req.mode === 'navigate') return (await cache.match('./index.html')) || (await cache.match('./'));
      return Response.error();
    }
  })());
});
