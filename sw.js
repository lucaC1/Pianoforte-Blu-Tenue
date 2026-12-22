'use strict';

const CACHE_NAME = 'pbt-v038';
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './mascot.png',
  './icon-512.png',
  './apple-touch-icon.png',
  './css/theme.css?v=0.3.8',
  './css/app.css?v=0.3.8',
  './js/music.js?v=0.3.8',
  './js/song-mindflayer.js?v=0.3.8',
  './js/demos.js?v=0.3.8',
  './js/midi-parser.js?v=0.3.8',
  './js/idb-store.js?v=0.3.8',
  './js/audio-transcriber.js?v=0.3.8',
  './js/storage.js?v=0.3.8',
  './js/audio.js?v=0.3.8',
  './js/mic-detector.js?v=0.3.8',
  './js/renderer.js?v=0.3.8',
  './js/engine.js?v=0.3.8',
  './js/app.js?v=0.3.8'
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
        if (res && res.status === 200) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
        }
        return res;
      })
      .catch(() => caches.match(req).then((cached) => cached || caches.match('./index.html')))
  );
});
