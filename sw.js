'use strict';

const CACHE_NAME = 'pbt-v032';
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './mascot.png',
  './icon-512.png',
  './apple-touch-icon.png',
  './css/theme.css?v=0.3.2',
  './css/app.css?v=0.3.2',
  './js/music.js?v=0.3.2',
  './js/demos.js?v=0.3.2',
  './js/midi-parser.js?v=0.3.2',
  './js/idb-store.js?v=0.3.2',
  './js/audio-transcriber.js?v=0.3.2',
  './js/storage.js?v=0.3.2',
  './js/audio.js?v=0.3.2',
  './js/mic-detector.js?v=0.3.2',
  './js/renderer.js?v=0.3.2',
  './js/engine.js?v=0.3.2',
  './js/app.js?v=0.3.2'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
        }
        return res;
      })
      .catch(() => caches.match(req).then((cached) => cached || caches.match('./index.html')))
  );
});
