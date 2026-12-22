/* 오프라인 캐시 — tools/build_mobile.py 가 CACHE·FILES 를 자동으로 채웁니다. */
const CACHE = 'cso-2e7db07590';
const FILES = ['./', 'app.css', 'app.js', 'data.js', 'icon.svg', 'index.html', 'laws.js', 'manifest.webmanifest', 'manual/css/app.css', 'manual/icons/icon-192.png', 'manual/icons/icon-512.png', 'manual/icons/icon.svg', 'manual/index.html', 'manual/js/app.js', 'manual/js/data.js', 'manual/manifest.webmanifest'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
/* 캐시 우선(오프라인), 없으면 네트워크 */
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request).catch(() => caches.match('index.html'))));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(cs => cs.length ? cs[0].focus() : self.clients.openWindow('./#sched')));
});
