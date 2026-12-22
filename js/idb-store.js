(function (global) {
  'use strict';

  const PBT = global.PianoBluTenue = global.PianoBluTenue || {};

  const DB_NAME = 'pbt_audio_db';
  const DB_VERSION = 1;
  const STORE_NAME = 'audioBlobs';

  const memoryFallback = new Map();
  let dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    if (typeof indexedDB === 'undefined') {
      return Promise.resolve(null);
    }
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
    return dbPromise;
  }

  async function putAudio(key, blob) {
    if (!key || !blob) return false;
    memoryFallback.set(key, blob);
    const db = await openDb();
    if (!db) return true;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(blob, key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (_) {
        resolve(false);
      }
    });
  }

  async function getAudio(key) {
    if (!key) return null;
    if (memoryFallback.has(key)) return memoryFallback.get(key);
    const db = await openDb();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
  }

  async function deleteAudio(key) {
    if (!key) return false;
    memoryFallback.delete(key);
    const db = await openDb();
    if (!db) return true;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (_) {
        resolve(false);
      }
    });
  }

  async function getTotalBytes() {
    const db = await openDb();
    if (!db) {
      let memSum = 0;
      for (const blob of memoryFallback.values()) {
        if (blob && Number.isFinite(blob.size)) memSum += blob.size;
      }
      return memSum;
    }
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => {
          const items = req.result || [];
          let sum = 0;
          for (const blob of items) {
            if (blob && Number.isFinite(blob.size)) sum += blob.size;
          }
          resolve(sum);
        };
        req.onerror = () => resolve(0);
      } catch (_) {
        resolve(0);
      }
    });
  }

  PBT.idbStore = {
    putAudio,
    getAudio,
    deleteAudio,
    getTotalBytes
  };
})(window);
