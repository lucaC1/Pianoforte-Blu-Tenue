'use strict';

const CACHE_NAME = 'pbt-v030';
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './mascot.png',
  './icon-512.png',
  './apple-touch-icon.png',
  './css/theme.css',
  './css/app.css',
  './js/music.js',
  './js/demos.js',
  './js/midi-parser.js',
  './js/idb-store.js',
  './js/audio-transcriber.js',
  './js/storage.js',
  './js/audio.js',
  './js/mic-detector.js',
  './js/renderer.js',
  './js/engine.js',
  './js/app.js'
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

  // Network-first strategy with offline cache fallback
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
