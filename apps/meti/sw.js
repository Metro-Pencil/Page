const CACHE = 'wmp-pwa-v1.4.1';
const FONT_CACHE = 'wmp-pwa-fonts-v1';
const ASSETS = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png'];
const API_BYPASS = ['api.github.com', 'clashgram.org', 'lrclib.net', 'api-lyrics.simpmusic.org', 'lyrics.simpmusic.org', 'karalyr.com', 'itunes.apple.com', 'api.deezer.com', 'musicbrainz.org'];
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com', 'api.fontshare.com'];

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
      Promise.all(keys.filter((k) => k !== CACHE && k !== FONT_CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  // Never cache GitHub API calls, version.json, or lyrics/metadata APIs
  if (
    url.pathname.endsWith('/version.json') ||
    url.pathname === 'version.json' ||
    API_BYPASS.some((host) => url.hostname.includes(host))
  ) {
    return;
  }

  // Stale-while-revalidate for custom Google Fonts & Fontshare assets (CORS + opaque)
  if (FONT_HOSTS.some((host) => url.hostname.includes(host))) {
    e.respondWith(
      caches.open(FONT_CACHE).then((cache) =>
        cache.match(e.request).then((cached) => {
          const networkFetch = fetch(e.request).then((resp) => {
            if (resp && (resp.status === 200 || resp.type === 'opaque')) {
              cache.put(e.request, resp.clone());
            }
            return resp;
          }).catch(() => cached);
          return cached || networkFetch;
        })
      )
    );
    return;
  }

  const isHtmlNav = e.request.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('/index.html');
  if (isHtmlNav) {
    // Network-first for HTML with ignoreSearch offline fallback
    e.respondWith(
      fetch(e.request).then((resp) => {
        if (resp && resp.status === 200) {
          const copy = resp.clone();
          caches.open(CACHE).then((cache) => cache.put(new URL('./index.html', self.registration.scope).href, copy));
        }
        return resp;
      }).catch(() =>
        caches.match(e.request, { ignoreSearch: true })
          .then((c) => c || caches.match(new URL('./index.html', self.registration.scope).href, { ignoreSearch: true }))
      )
    );
    return;
  }

  e.respondWith(
    caches.match(e.request).then((cached) => {
      const networkFetch = fetch(e.request).then((resp) => {
        if (resp && resp.status === 200 && resp.type === 'basic') {
          const copy = resp.clone();
          caches.open(CACHE).then((cache) => cache.put(e.request, copy));
        }
        return resp;
      }).catch(() => cached);
      return cached || networkFetch;
    })
  );
});
