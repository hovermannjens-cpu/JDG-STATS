const CACHE_NAME = 'jdg-pwa-shell-v14';
const SHELL_ASSETS = [
  './',
  './index.html',
  './style.css?v=11',
  './stats-engine.js?v=12',
  './app.js?v=14',
  './manifest.webmanifest?v=8',
  './icons/app-icon-192.png?v=8',
  './icons/app-icon-512.png?v=8',
  './icons/app-icon-180.png?v=8',
  './icons/app-icon-maskable-512.png?v=8',
  './icons/jdg-logo.png?v=7'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET') return;

  // Daten, Fotos & Firebase-Live-Stream immer frisch aus dem Netz holen
  if (
    url.pathname.includes('/data/') ||
    url.pathname.includes('/photos/') ||
    url.hostname.includes('firebasedatabase.app') ||
    url.hostname.includes('firebaseio.com')
  ) {
    event.respondWith(
      fetch(event.request, { cache: 'no-store' }).catch(() => caches.match(event.request))
    );
    return;
  }

  // App Shell: Network-first mit Offline-Fallback
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res && res.ok && url.origin === self.location.origin) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow('./');
    })
  );
});
