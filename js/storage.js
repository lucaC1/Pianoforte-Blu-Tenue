(function (global) {
  'use strict';

  const PBT = global.PianoBluTenue = global.PianoBluTenue || {};

  const SONGS_KEY = 'pbt_songs_v1';
  const PREFS_KEY = 'pbt_prefs_v2';
  const STATS_KEY = 'pbt_stats_v1';

  const DEFAULT_PREFS = {
    mode: 'wait',
    speed: 1,
    guideVolume: 0.75,
    userVolume: 0.9,
    metroVolume: 0,
    karaokeVolume: 0.30,
    handFilter: 'both',
    rangePreset: 'auto',
    labelStyle: 'it',
    colorMode: 'pietschmann-blue',
    countIn: false,
    micSensitivity: 1.0,
    micEchoCancel: false,
    preferMic: false,
    bridgeUrl: ''
  };

  function readJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function writeJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (_) {
      return false;
    }
  }

  function getUserSongs() {
    const list = readJson(SONGS_KEY, []);
    return Array.isArray(list) ? list : [];
  }

  function getAllSongs() {
    return [...(PBT.demos || []), ...getUserSongs()];
  }

  function getSongById(id) {
    return getAllSongs().find((s) => s.id === id) || null;
  }

  function saveSong(song) {
    const list = getUserSongs();
    const copy = JSON.parse(JSON.stringify(song));
    if (!copy.id || String(copy.id).startsWith('demo-')) {
      copy.id = `song_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    }
    if (!copy.schemaVersion) copy.schemaVersion = '1.0';
    if (!copy.range && PBT.music) copy.range = PBT.music.computeSongRange(copy.notes);
    copy.updatedAt = new Date().toISOString();

    const idx = list.findIndex((s) => s.id === copy.id);
    if (idx >= 0) list[idx] = copy;
    else list.unshift(copy);
    writeJson(SONGS_KEY, list);
    return copy;
  }

  function deleteSong(id) {
    const list = getUserSongs();
    const target = list.find((s) => s.id === id);
    if (target && target.karaokeAudio && target.karaokeAudio.blobKey && PBT.idbStore) {
      PBT.idbStore.deleteAudio(target.karaokeAudio.blobKey).catch(() => {});
    }
    writeJson(SONGS_KEY, list.filter((s) => s.id !== id));
  }

  function getPrefs() {
    return { ...DEFAULT_PREFS, ...readJson(PREFS_KEY, {}) };
  }

  function savePrefs(patch) {
    const next = { ...getPrefs(), ...patch };
    writeJson(PREFS_KEY, next);
    return next;
  }

  function getStats(songId) {
    const all = readJson(STATS_KEY, {});
    return all[songId] || null;
  }

  function saveStats(songId, stats) {
    const all = readJson(STATS_KEY, {});
    const prev = all[songId];
    all[songId] = {
      bestAccuracy: Math.max(prev ? prev.bestAccuracy : 0, stats.accuracy || 0),
      bestCombo: Math.max(prev ? prev.bestCombo : 0, stats.maxCombo || 0),
      plays: (prev ? prev.plays : 0) + 1,
      lastPlayed: new Date().toISOString()
    };
    writeJson(STATS_KEY, all);
    return all[songId];
  }

  function exportSongJson(song) {
    const json = JSON.stringify(song, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const safeName = (song.title || 'brano')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '') || 'brano';
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeName}.piano.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function importSongJson(text) {
    const data = JSON.parse(text);
    if (!data || !Array.isArray(data.notes) || data.notes.length === 0) {
      throw new Error('File JSON non valido: mancano le note del brano.');
    }
    const clean = {
      schemaVersion: '1.0',
      id: `imp_${Date.now()}`,
      title: String(data.title || 'Brano Importato'),
      artist: String(data.artist || 'Backup JSON'),
      sourceType: data.sourceType === 'midi' ? 'midi' : 'manual',
      bpm: Math.max(40, Math.min(240, Number(data.bpm) || 110)),
      timeSignature: data.timeSignature || { numerator: 4, denominator: 4 },
      notes: data.notes,
      lyrics: Array.isArray(data.lyrics) ? data.lyrics : [],
      karaokeAudio: null
    };
    clean.range = PBT.music ? PBT.music.computeSongRange(clean.notes) : { minMidi: 48, maxMidi: 76 };
    return clean;
  }

  PBT.storage = {
    DEFAULT_PREFS,
    getUserSongs,
    getAllSongs,
    getSongById,
    saveSong,
    deleteSong,
    getPrefs,
    savePrefs,
    getStats,
    saveStats,
    exportSongJson,
    importSongJson
  };
})(window);
