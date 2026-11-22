// Exoskeleton service worker. Same-origin only; no external fetches.
// Addresses are relative to this file, so the app works at a site's root
// (exo-skeleton.org) and under a path (haroldyoung.net/exoskeleton/) alike.
const VERSION = 'exo-v1';
const SHELL = `${VERSION}-shell`;
const ASSETS = `${VERSION}-assets`;
const HOME = new URL('./', self.location).href;
const ASSETS_PATH = new URL('assets/', self.location).pathname;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL)
      .then((c) => c.addAll([HOME, 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png']))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    // Network-first, fall back to cached shell.
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(SHELL).then((c) => c.put(HOME, copy));
          return res;
        })
        .catch(() => caches.match(HOME))
    );
    return;
  }

  if (url.pathname.startsWith(ASSETS_PATH)) {
    // Stale-while-revalidate (hashed filenames).
    event.respondWith(
      caches.open(ASSETS).then(async (cache) => {
        const hit = await cache.match(req);
        const net = fetch(req)
          .then((res) => { if (res.ok) cache.put(req, res.clone()); return res; })
          .catch(() => hit);
        return hit || net;
      })
    );
  }
});
