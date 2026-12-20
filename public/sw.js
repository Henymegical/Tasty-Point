const CACHE_NAME = 'our-macs-shell-v13';
const APP_SHELL = ['/', '/index.html', '/mzs-logo.png?v=13', '/manifest.webmanifest'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).then(response => {
      const copy = response.clone();
      caches.open(CACHE_NAME).then(cache => cache.put('/index.html', copy));
      return response;
    }).catch(() => caches.match('/index.html').then(response => response || caches.match('/'))));
    return;
  }
  event.respondWith(caches.match(request).then(cached => cached || fetch(request).then(response => {
    if (response.ok) {
      const copy = response.clone();
      caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
    }
    return response;
  })));
});


self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = event.notification.data?.url || '/';
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async clients => {
    const existing = clients.find(client => new URL(client.url).origin === self.location.origin);
    if (existing) {
      await existing.focus();
      if ('navigate' in existing) await existing.navigate(target);
      return;
    }
    if (self.clients.openWindow) await self.clients.openWindow(target);
  }));
});


self.addEventListener('push', event => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; }
  catch { payload = { body: event.data?.text?.() || '' }; }
  if (payload.clear && payload.tag && self.registration.getNotifications) {
    event.waitUntil(self.registration.getNotifications({ tag: payload.tag }).then(notifications => {
      notifications.forEach(notification => notification.close());
    }));
    return;
  }
  const title = payload.title || 'Новое сообщение · МЗС';
  const options = {
    body: payload.body || 'Открой МЗС, чтобы посмотреть сообщение.',
    icon: '/mzs-logo.png?v=13',
    badge: '/mzs-logo.png?v=13',
    tag: payload.tag || 'mzs-web-push',
    timestamp: Number(payload.timestamp) || Date.now(),
    data: {
      url: payload.url || '/',
      conversationId: payload.conversationId || '',
      conversationName: payload.conversationName || ''
    },
    renotify: true
  };
  event.waitUntil(self.registration.showNotification(title, options));
});
