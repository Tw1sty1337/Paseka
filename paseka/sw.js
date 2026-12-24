/* Пасека PWA — обновлённый безопасный кэш */
var CACHE = 'paseka-pwa-pro-v64';
var ASSETS = [
  './',
  './index.html',
  './pro/identity-v1.js',
  './pro/storage-v1.js',
  './pro/sync-v1.js',
  './pro/yandex-sync-v1.js',
  './pro/calendar-v1.js',
  './pro/nature-v1.js',
  './manifest-v22.webmanifest',
  './paseka-apple-touch-icon-v22.png',
  './apple-touch-icon.png',
  './apple-touch-icon-180x180.png',
  './paseka-icon-192-v22.png',
  './paseka-icon-512-v22.png'
];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) {
      return c.addAll(ASSETS);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      /* Удаляем только старые кэши самой «Пасеки», не затрагивая другие приложения. */
      return Promise.all(keys.filter(function (k) {
        return k.indexOf('paseka-pwa-') === 0 && k !== CACHE;
      }).map(function (k) {
        return caches.delete(k);
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;

  var url;
  try { url = new URL(e.request.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;

  /* Для HTML сначала проверяем сеть — так опубликованные обновления не застревают в старом кэше. */
  var isPage = e.request.mode === 'navigate' ||
    url.pathname.endsWith('/index.html') ||
    url.pathname.endsWith('/');

  if (isPage) {
    e.respondWith(
      fetch(e.request).then(function (res) {
        if (res && res.status === 200) {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
        }
        return res;
      }).catch(function () {
        return caches.match(e.request).then(function (cached) {
          return cached || caches.match('./index.html');
        });
      })
    );
    return;
  }

  /* Остальные файлы по-прежнему доступны офлайн из кэша. */
  e.respondWith(
    caches.match(e.request).then(function (cached) {
      if (cached) return cached;
      return fetch(e.request).then(function (res) {
        if (res && res.status === 200) {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
        }
        return res;
      }).catch(function () {
        return caches.match('./index.html');
      });
    })
  );
});
