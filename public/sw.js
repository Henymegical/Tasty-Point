const CACHE_NAME = 'our-macs-shell-v25';
const MAP_CACHE_NAME = 'our-macs-map-tiles-v1';
const IMAGE_CACHE_NAME = 'our-macs-place-images-v1';
const MAX_MAP_CACHE_ITEMS = 480;
const MAX_IMAGE_CACHE_ITEMS = 60;
const APP_SHELL = ['/', '/index.html', '/mzs-logo.png?v=2', '/icon.png?v=19', '/text.png?v=1', '/manifest.webmanifest'];

async function putWithLimit(cacheName, request, response, maxItems) {
  const cache = await caches.open(cacheName);
  await cache.put(request, response);
  const keys = await cache.keys();
  if (keys.length > maxItems) {
    await Promise.all(keys.slice(0, keys.length - maxItems).map(key => cache.delete(key)));
  }
}

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys
        .filter(key => key.startsWith('our-macs-shell-') && key !== CACHE_NAME)
        .map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', event => {
  if (event.data?.type !== 'CACHE_APP_ASSETS' || !Array.isArray(event.data.urls)) return;
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const safeUrls = event.data.urls.filter(value => {
      try {
        const url = new URL(value, self.location.origin);
        return url.origin === self.location.origin && url.pathname.startsWith('/assets/');
      } catch {
        return false;
      }
    });
    await Promise.all(safeUrls.map(async value => {
      const request = new Request(value, { credentials: 'same-origin' });
      try {
        const response = await fetch(request);
        if (response.ok) await cache.put(request, response);
      } catch {
        // Keep the last successfully cached app bundle.
      }
    }));
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // Cache only the OpenFreeMap resources that MapLibre needs for the map.
  // Previously viewed regions remain available without downloading the world.
  if (url.hostname === 'tiles.openfreemap.org') {
    event.respondWith((async () => {
      const cache = await caches.open(MAP_CACHE_NAME);
      const cached = await cache.match(request);
      const update = fetch(request).then(async response => {
        if (response && (response.ok || response.type === 'opaque')) {
          await putWithLimit(MAP_CACHE_NAME, request, response.clone(), MAX_MAP_CACHE_ITEMS);
        }
        return response;
      }).catch(() => cached || new Response('', { status: 504, statusText: 'Offline map tile unavailable' }));
      if (cached) {
        event.waitUntil(update.then(() => undefined));
        return cached;
      }
      return update;
    })());
    return;
  }

  // Signed storage URLs are cached only when they are actual image requests.
  // API/auth calls are deliberately never cached.
  if (url.hostname.endsWith('.supabase.co')
    && url.pathname.includes('/storage/v1/object/')
    && request.destination === 'image') {
    event.respondWith((async () => {
      const cache = await caches.open(IMAGE_CACHE_NAME);
      const cached = await cache.match(request);
      const update = fetch(request).then(async response => {
        if (response?.ok || response?.type === 'opaque') {
          await putWithLimit(IMAGE_CACHE_NAME, request, response.clone(), MAX_IMAGE_CACHE_ITEMS);
        }
        return response;
      }).catch(() => cached || new Response('', { status: 504, statusText: 'Offline image unavailable' }));
      if (cached) {
        event.waitUntil(update.then(() => undefined));
        return cached;
      }
      return update;
    })());
    return;
  }

  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/sw.js') return;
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

  const tag = payload.tag || 'mzs-web-push';
  const incomingVersion = Date.parse(payload.latestMessageAt || '') ||
    Number(payload.timestamp) || Date.now();

  event.waitUntil((async () => {
    const existing = self.registration.getNotifications
      ? await self.registration.getNotifications({ tag })
      : [];
    const newestExisting = existing.reduce((latest, notification) => Math.max(
      latest,
      Date.parse(notification.data?.latestMessageAt || '') ||
        Number(notification.timestamp) || 0
    ), 0);

    // Web Push can arrive out of order. Never let an older snapshot or a
    // stale "clear" event overwrite/close a newer conversation notification.
    if (newestExisting > incomingVersion) return;

    if (payload.clear) {
      existing.forEach(notification => notification.close());
      return;
    }

    const title = payload.title || 'Новое сообщение · МЗС';
    const options = {
      body: payload.body || 'Открой МЗС, чтобы посмотреть сообщение.',
      icon: '/mzs-logo.png?v=2',
      badge: '/mzs-logo.png?v=2',
      tag,
      timestamp: incomingVersion,
      data: {
        url: payload.url || '/',
        conversationId: payload.conversationId || '',
        conversationName: payload.conversationName || '',
        latestMessageAt: payload.latestMessageAt || new Date(incomingVersion).toISOString()
      },
      renotify: true
    };
    await self.registration.showNotification(title, options);
  })());
});
