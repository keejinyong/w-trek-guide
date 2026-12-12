// W Trek Guide service worker.
//
// Precaches the complete app shell AND vault.enc.json atomically on install so
// launching in Airplane Mode inside Torres del Paine works with no network.
//
// IMPORTANT: City Flow, Live Weather, and W Trek Guide share one GitHub Pages
// origin (keejinyong.github.io), so they share Cache Storage. Only ever delete
// caches matching this app's own prefix (`w-trek-guide-shell-`).
const CACHE_PREFIX = 'w-trek-guide-shell-';
const CACHE_NAME = `${CACHE_PREFIX}v2`;
const SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './topo.svg',
  './vendor/fonts/bricolage-grotesque.woff2',
  './src/crypto.js',
  './src/trail.js',
  './src/weather-viz.js',
  './src/map-viz.js',
  './src/data.js',
  './src/app.js',
  './vault.enc.json',
  './manifest.webmanifest',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
];
const NETWORK_FIRST = ['vault.enc.json'];
const NETWORK_TIMEOUT_MS = 5000;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      cache.addAll(SHELL_ASSETS.map((path) => new Request(path, { cache: 'reload' })))
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

function scopeUrl(path) {
  return new URL(path, self.registration.scope).href;
}

function cacheKey(req) {
  return req.mode === 'navigate' ? scopeUrl('./index.html') : req.url;
}

async function fromCache(req) {
  const cache = await caches.open(CACHE_NAME);
  return (await cache.match(cacheKey(req))) || (await cache.match(req, { ignoreSearch: true }));
}

async function fetchAndStore(req, timeoutMs) {
  let signal;
  let timer = 0;
  if (timeoutMs > 0) {
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      signal = AbortSignal.timeout(timeoutMs);
    } else {
      const ctrl = new AbortController();
      timer = setTimeout(() => ctrl.abort(), timeoutMs);
      signal = ctrl.signal;
    }
  }
  try {
    const resp = await fetch(req.url, { cache: 'no-cache', credentials: 'omit', signal });
    if (resp && resp.ok && resp.type === 'basic') {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(cacheKey(req), resp.clone());
    }
    return resp;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (NETWORK_FIRST.some((name) => url.pathname.endsWith(`/${name}`))) {
    event.respondWith(
      fetchAndStore(req, NETWORK_TIMEOUT_MS).catch(async () => {
        const cached = await fromCache(req);
        if (cached) return cached;
        throw new Error('offline');
      })
    );
    return;
  }

  event.respondWith(fromCache(req).then((cached) => cached || fetchAndStore(req, 0)));
});
