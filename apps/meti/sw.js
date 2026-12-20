const CACHE = 'wmp-pwa-v1.6.0';
const FONT_CACHE = 'wmp-pwa-fonts-v1';
const CORE_ASSETS = ['./', './index.html', './manifest.json'];
const OPTIONAL_ASSETS = ['./icon-192.png', './icon-512.png'];
const API_BYPASS = ['api.github.com', 'clashgram.org', 'lrclib.net', 'api-lyrics.simpmusic.org', 'lyrics.simpmusic.org', 'karalyr.com', 'itunes.apple.com', 'api.deezer.com', 'musicbrainz.org'];
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com', 'api.fontshare.com'];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const scope = self.registration.scope;
    const allUrls = [...CORE_ASSETS, ...OPTIONAL_ASSETS].map((p) => new URL(p, scope).href);
    // Cache each asset individually so one missing icon never aborts offline installation
    await Promise.allSettled(
      allUrls.map(async (url) => {
        try {
          const resp = await fetch(url, { cache: 'reload' });
          if (resp && resp.ok) {
            await cache.put(url, resp.clone());
            // Mirror index.html under root scope URL as well
            if (url.endsWith('/index.html')) {
              await cache.put(new URL('./', scope).href, resp.clone());
            }
          }
        } catch (_) {}
      })
    );
  })());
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

async function fetchWithTimeout(req, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(req, { signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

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

  // Stale-while-revalidate for Google Fonts & Fontshare assets (CORS + opaque)
  if (FONT_HOSTS.some((host) => url.hostname.includes(host))) {
    e.respondWith(
      caches.open(FONT_CACHE).then((cache) =>
        cache.match(e.request).then((cached) => {
          const net = fetch(e.request).then((resp) => {
            if (resp && (resp.status === 200 || resp.type === 'opaque')) {
              cache.put(e.request, resp.clone());
            }
            return resp;
          }).catch(() => cached || new Response('', { status: 200, headers: { 'Content-Type': 'text/css' } }));
          return cached || net;
        })
      )
    );
    return;
  }

  // HTML navigations: 2s network-first with instant offline cache fallback across ./ and ./index.html
  const scope = self.registration.scope;
  const rootUrl = new URL('./', scope).href;
  const indexUrl = new URL('./index.html', scope).href;
  const isHtmlNav =
    e.request.mode === 'navigate' ||
    (e.request.headers.get('accept') || '').includes('text/html') ||
    url.href.split('?')[0] === rootUrl ||
    url.href.split('?')[0] === indexUrl;

  if (isHtmlNav && url.origin === self.location.origin) {
    e.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const resp = await fetchWithTimeout(e.request, 2000);
        if (resp && resp.ok) {
          cache.put(indexUrl, resp.clone());
          cache.put(rootUrl, resp.clone());
          return resp;
        }
      } catch (_) {}
      const cached =
        (await cache.match(e.request, { ignoreSearch: true })) ||
        (await cache.match(indexUrl, { ignoreSearch: true })) ||
        (await cache.match(rootUrl, { ignoreSearch: true }));
      if (cached) return cached;
      return fetch(e.request);
    })());
    return;
  }

  // Same-origin static assets (manifest, icons): cache-first with background refresh
  if (url.origin === self.location.origin) {
    e.respondWith(
      caches.open(CACHE).then((cache) =>
        cache.match(e.request, { ignoreSearch: true }).then((cached) => {
          const net = fetch(e.request).then((resp) => {
            if (resp && resp.ok) cache.put(e.request, resp.clone());
            return resp;
          }).catch(() => cached);
          return cached || net;
        })
      )
    );
  }
});
