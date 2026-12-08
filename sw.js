/* MADAC · service worker: guarda la cáscara para abrir sin señal. */
var CACHE = 'madac-cascara-v2';
var ARCHIVOS = ['./', 'index.html', 'madac.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(ARCHIVOS); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  // Red primero (para recibir mejoras de la cáscara); si no hay señal, lo guardado.
  e.respondWith(fetch(e.request).then(function (r) {
    if (r && r.ok) { var copia = r.clone(); caches.open(CACHE).then(function (c) { c.put(e.request, copia); }); }
    return r;
  }).catch(function () {
    // primero la copia exacta (con su ?v=); solo si no hay, cualquier copia del mismo archivo
    return caches.match(e.request).then(function (r) { return r || caches.match(e.request, { ignoreSearch: true }); })
      .then(function (r) { return r || caches.match('index.html'); });
  }));
});
