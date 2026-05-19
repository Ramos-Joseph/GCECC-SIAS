const CACHE_NAME = 'gcecc-sias-v1';
const STATIC_ASSETS = [
  '/',
  '/loginPage/loginPage.html',
  '/loadingPage/loadingPage.html',
  '/manifest.json',
  '/loadingPage/pwa-icon-192.svg',
  '/loadingPage/pwa-icon-512.svg',
  '/offline.html'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => {
        console.log('[SW] Populating Core App Shell Cache...');
        return cache.addAll(STATIC_ASSETS);
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            console.log('[SW] Flushing Outdated Static Cache:', key);
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  // Let dynamic API calls go through to the network
  if (event.request.method !== 'GET' || event.request.url.includes('/api/')) return;

  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      if (cachedResponse) return cachedResponse;

      return fetch(event.request).then((networkResponse) => {
        // Only cache successful, basic responses
        if (!networkResponse || networkResponse.status !== 200 || networkResponse.type !== 'basic') {
          return networkResponse;
        }
        const clone = networkResponse.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        return networkResponse;
      }).catch(() => {
        // If the request wants HTML, serve the offline fallback
        const acceptHeader = event.request.headers.get('accept') || '';
        if (acceptHeader.includes('text/html')) {
          return caches.match('/offline.html');
        }
        // Otherwise try to resolve from cache, or finally the offline image icon
        return caches.match(event.request).then((r) => r || caches.match('/loadingPage/pwa-icon-192.svg'));
      });
    })
  );
});
