const CACHE_NAME = 'pwa-page-de8182f8';
const ASSETS = [
  "./",
  "./LyricFlow Studio — 1_1 Lyric Video Maker (2).html",
  "./LyricFlow Studio — 1_1 Lyric Video Maker (3).html",
  "./LyricFlow Studio — 1_1 Lyric Video Maker (4).html",
  "./LyricFlow Studio — 1_1 Lyric Video Maker.html",
  "./pwa-icon-192.png",
  "./pwa-icon-512.png",
  "./manifest.webmanifest"
];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE_NAME).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('pwa-page-') && k !== CACHE_NAME).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).then((r) => { if (r && r.ok) { const c = r.clone(); caches.open(CACHE_NAME).then((ca) => ca.put(e.request, c)); } return r; }).catch(() => caches.match(e.request).then((m) => m || caches.match('./LyricFlow Studio — 1_1 Lyric Video Maker (2).html'))));
    return;
  }
  e.respondWith(caches.match(e.request).then((m) => m || fetch(e.request).then((r) => { if (r && r.ok) { const c = r.clone(); caches.open(CACHE_NAME).then((ca) => ca.put(e.request, c)); } return r; })));
});
