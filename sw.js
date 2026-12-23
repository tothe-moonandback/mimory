/* Offline support: the app shell and everything it has loaded once keeps working without a network. */
const CACHE = 'mimory-v1';
// Module scripts send an Origin header, so honouring Vary would miss files cached at install.
const MATCH = { ignoreVary: true };
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      const response = await fetch('./', { cache: 'reload' });
      const html = await response.clone().text();
      await cache.put('./', response);
      // Precache the hashed bundles the page refers to, so the first offline launch works.
      const assets = [...html.matchAll(/(?:src|href)="(\.\/[^"]+)"/g)].map((m) => m[1]);
      await Promise.allSettled(assets.map((url) => cache.add(url)));
      const bundles = assets.filter((url) => url.endsWith('.js'));
      const nested = new Set();
      for (const url of bundles) {
        const source = await (await cache.match(url, MATCH))?.text();
        for (const m of (source || '').matchAll(/["'`](?:\.\/|assets\/)?([\w.-]+-[\w-]{8}\.(?:js|css|mjs))["'`]/g)) {
          nested.add('./assets/' + m[1]);
        }
      }
      await Promise.allSettled([...nested].map((url) => cache.add(url)));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((n) => n.startsWith('mimory-') && n !== CACHE).map((n) => caches.delete(n)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const sameOrigin = url.origin === self.location.origin;
  if (!sameOrigin && !FONT_HOSTS.includes(url.hostname)) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        try {
          const fresh = await fetch(request);
          if (fresh.ok) await cache.put('./', fresh.clone());
          return fresh;
        } catch {
          return (await cache.match('./', MATCH)) || Response.error();
        }
      })(),
    );
    return;
  }

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(request, MATCH);
      if (hit) return hit;
      const response = await fetch(request);
      if (response.ok || response.type === 'opaque') await cache.put(request, response.clone());
      return response;
    })(),
  );
});
