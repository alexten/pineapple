// A complete release is installed together. Bump VERSION with any game change.
const VERSION = '1.2.0';
const PREFIX = 'pineapple:' + self.registration.scope + ':';
const CACHE = PREFIX + VERSION;
const assets = [
  'index.html', 'style.css', 'app.js', 'engine.js', 'stats.js', 'worker.js', 'manifest.webmanifest',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'
].map(path => new URL(path, self.registration.scope).href);

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(assets.map(url => new Request(url, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (event.data !== 'offline-check') return;
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const keys = (await cache.keys()).map(req => req.url);
    event.source.postMessage({ offlineReady: assets.every(url => keys.includes(url)) });
  })());
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  url.search = url.hash = '';
  const key = url.href === self.registration.scope ? assets[0] : url.href;
  if (!assets.includes(key)) return;
  event.respondWith((async () => {
    const response = await caches.match(key, { cacheName: CACHE });
    if (response) return response;
    const fresh = await fetch(event.request);
    if (fresh.ok) {
      const cache = await caches.open(CACHE);
      await cache.put(key, fresh.clone()).catch(() => {});
    }
    return fresh;
  })());
});
