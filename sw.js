// NOIR service worker. Only the listed app files are ever cached.
const PREFIX = 'noir-app-';
const CACHE = PREFIX + 'v7';
const SHELL = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './src/core/backupValidator.js',
  './src/core/idGenerator.js',
  './src/core/schema.js',
  './src/data/indexedDBAdapter.js',
  './src/data/legacyMigration.js',
  './src/data/libraryRepository.js',
  './src/services/movieMetadata.js',
  './src/ui/add.js',
  './src/ui/components.js',
  './src/ui/dom.js',
  './src/ui/film.js',
  './src/ui/insights.js',
  './src/ui/main.js',
  './src/ui/starter.js',
  './src/ui/store.js',
  './src/ui/views.js',
];

self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  await cache.addAll(SHELL.map(url => new Request(url, { cache: 'reload' })));
  await self.skipWaiting();
})()));

self.addEventListener('activate', event => event.waitUntil((async () => {
  const names = await caches.keys();
  await Promise.all(names.filter(n => n.startsWith(PREFIX) && n !== CACHE).map(n => caches.delete(n)));
  await self.clients.claim();
})()));

// Network first (so updates arrive and files never mix versions), cache when offline.
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  url.hash = '';
  const listed = SHELL.some(path => new URL(path, self.registration.scope).href === url.href);
  if (!listed) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const response = await fetch(url.href, { cache: 'no-cache', signal: AbortSignal.timeout(4000) });
      if (response.ok) { await cache.put(url.href, response.clone()); return response; }
      return (await cache.match(url.href)) || response;
    } catch {
      return (await cache.match(url.href)) || Response.error();
    }
  })());
});
