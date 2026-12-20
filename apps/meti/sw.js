const CACHE = 'wmp-pwa-v4';
const ASSETS = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png'];
const API_BYPASS = ['clashgram.org', 'lrclib.net', 'lyrics.simpmusic.org', 'karalyr.com', 'itunes.apple.com', 'api.deezer.com', 'musicbrainz.org'];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((cache) =>
      cache.addAll(ASSETS.map((p) => new URL(p, self.registration.scope).href))
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  if (API_BYPASS.some((host) => e.request.url.includes(host))) return;
  e.respondWith(
    caches.match(e.request).then((cached) => {
      if (cached) return cached;
      return fetch(e.request).then((resp) => {
        if (resp && resp.status === 200 && resp.type === 'basic') {
          const copy = resp.clone();
          caches.open(CACHE).then((cache) => cache.put(e.request, copy));
        }
        return resp;
      }).catch(() => caches.match(new URL('./index.html', self.registration.scope).href));
    })
  );
});
