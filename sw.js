// SaPper+ service worker: offline app shell for the static site.
// Bump VERSION (and the ?v= query in index.html when needed) on every release:
// install fetches the fresh shell bypassing HTTP cache and activate deletes old caches.
'use strict';

const VERSION = '20261229c';
const CACHE = 'sapper-plus-' + VERSION;
const PRECACHE = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './js/core.js',
  './js/storage.js',
  './js/firebase-config.js',
  './js/cloud.js',
  './js/solver.js',
  './js/audio.js',
  './js/snow.js',
  './js/panels.js',
  './js/cloud-ui.js',
  './js/a11y.js',
  './js/pwa.js',
  './js/game.js',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-32.png'
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(PRECACHE.map(url => new Request(url, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys.filter(key => key.startsWith('sapper-plus-') && key !== CACHE).map(key => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Music is streamed directly (Range requests, tens of MB) and is never cached.
  if (/\/Music\//i.test(url.pathname)) return;

  // Navigations: network first so a fresh deploy is picked up, cached shell as offline fallback.
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(req);
        if (fresh && fresh.ok) {
          const cache = await caches.open(CACHE);
          cache.put('./index.html', fresh.clone());
        }
        return fresh;
      } catch (_) {
        const cache = await caches.open(CACHE);
        return (await cache.match('./index.html')) || Response.error();
      }
    })());
    return;
  }

  // Static assets: cache first (ignore ?v= cache-busting query), network fallback.
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(req, { ignoreSearch: true });
    if (cached) return cached;
    try {
      const fresh = await fetch(req);
      if (fresh && fresh.ok && fresh.type === 'basic') cache.put(req, fresh.clone());
      return fresh;
    } catch (err) {
      throw err;
    }
  })());
});
