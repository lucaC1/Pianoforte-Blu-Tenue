(function (global) {
  'use strict';

  const PBT = global.PianoBluTenue = global.PianoBluTenue || {};
  const M = PBT.music;
  const S = PBT.storage;

  const $ = (id) => document.getElementById(id);

  let audio = null;
  let renderer = null;
  let engine = null;
  let prefs = S.getPrefs();
  let currentSong = null;
  let editingSongId = null;
  let editorHand = 'right';
  let editorDuration = 1;
  let previewTimers = [];
  let pendingMidiSong = null;
  let hideBarTimer = null;
  let rotateDismissed = false;
  let micCtaDismissed = false;
  let toastTimer = null;

  // Audio / Suno / YouTube import state
  let trMode = 'both';
  let trDensity = 'balanced';
  let pendingAudioBlob = null;
  let pendingAudioMime = 'audio/mpeg';
  let pendingAudioSong = null;
  let pendingAudioTitleHint = 'Canzone Importata';
  let audioPreviewTimer = null;
  let audioPreviewEl = null;
  let mediaRecorder = null;
  let recChunks = [];
  let recStream = null;
  let recCtx = null;
  let recRafId = null;
  let recStartMs = 0;
  let recTimerId = null;
  let lastQuoteIdx = -1;
  let lastVoiceVol = (prefs.karaokeVolume !== undefined && prefs.karaokeVolume > 0) ? prefs.karaokeVolume : 0.30;

  const MINDFLAYER_QUOTES = [
    'Impeccabile come uno smoking in blu tenue: ogni nota era tagliata su misura per i tuoi tasti.',
    'La vera eleganza non è correre, ma saper aspettare il battito giusto con il papillon dritto.',
    'Dita sicure, postura regale: anche un accordo ribelle si inchina a un buon taglio sartoriale.',
    'Le pause sono il silenzio della seta; le note sono il punto luce che fa brillare tutto l’abito.',
    'Che esecuzione raffinata: il blu tenue non passa mai di moda, e nemmeno la tua costanza.',
    'Un errore è solo un’imbastitura: si rifinisce il bordo e si esce in passerella ancora più forti.',
    'Ottima armonia! Saper alternare mano destra e sinistra è come abbinare rever lucidi e camicia bianca.',
    'Non cercare la perfezione al primo giro: anche i capolavori di alta moda nascono da prove pazienti.',
    'Brillante come un fazzoletto da taschino piegato a regola d’arte: continua così, virtuoso!',
    'Ogni battuta suonata oggi è una cucitura in più sul tuo stile personale al pianoforte.',
    'Equilibrio, carattere e un pizzico di audacia: il miglior accessorio resta sempre un tocco deciso.',
    'Stile senza tempo sui tasti bianchi e neri: ripeti il brano e rendilo una collezione esclusiva.'
  ];

  function pickMindFlayerQuote() {
    let idx = Math.floor(Math.random() * MINDFLAYER_QUOTES.length);
    if (MINDFLAYER_QUOTES.length > 1 && idx === lastQuoteIdx) {
      idx = (idx + 1) % MINDFLAYER_QUOTES.length;
    }
    lastQuoteIdx = idx;
    return MINDFLAYER_QUOTES[idx];
  }

  async function updateStorageUsage() {
    const el = $('storage-usage');
    if (!el || !PBT.idbStore || typeof PBT.idbStore.getTotalBytes !== 'function') return;
    try {
      const bytes = await PBT.idbStore.getTotalBytes();
      const mb = bytes / (1024 * 1024);
      el.textContent = bytes > 0
        ? `Archivio audio locale: ${mb < 0.1 ? '< 0.1' : mb.toFixed(1)} MB`
        : 'Archivio audio locale: 0 MB';
    } catch (_) {}
  }

  function showToast(msg, ms = 2600) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
  }

  function showView(viewId) {
    stopPreview();
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
    const target = $(viewId);
    if (target) target.classList.add('active');
    if (engine) engine.setActive(viewId === 'view-play');
    if (viewId === 'view-play') {
      updateRotateHint();
      resetTopbarFadeTimer();
    }
  }

  function openModal(id) {
    const el = $(id);
    if (el) el.classList.remove('hidden');
  }

  function closeModal(id) {
    const el = $(id);
    if (el) el.classList.add('hidden');
  }

  /* ==================== HOME / LIBRERIA ==================== */
  function createSongCard(song, isDemo) {
    const card = document.createElement('article');
    card.className = 'song-card';
    const dur = M.formatTime(M.getSongDuration(song));
    const stats = S.getStats(song.id);
    const hasLyrics = song.lyrics && song.lyrics.length > 0;
    const hasKaraoke = !!(song.karaokeAudio && (song.karaokeAudio.blobKey || song.karaokeAudio.url));
    const badgeClass = isDemo ? 'badge-demo' : (song.sourceType === 'midi' ? 'badge-midi' : (song.sourceType === 'audio' ? 'badge-audio' : 'badge-manual'));
    const badgeText = isDemo ? (song.level || 'Demo') : (song.sourceType === 'midi' ? 'MIDI' : (song.sourceType === 'audio' ? 'Audio' : 'Manuale'));

    card.innerHTML = `
      <div class="song-card-top">
        <div>
          <h3 class="song-title"></h3>
          <p class="song-artist"></p>
        </div>
        <span class="badge ${badgeClass}">${badgeText}</span>
      </div>
      <div class="song-meta">
        <span>${song.notes.length} note</span>
        <span>${song.bpm} BPM</span>
        <span>${dur}</span>
        ${hasKaraoke ? '<span class="badge badge-karaoke">Karaoke</span>' : ''}
        ${hasLyrics ? '<span class="badge badge-karaoke">Testo</span>' : ''}
      </div>
      ${stats ? `<div class="song-stat">Migliore: ${stats.bestAccuracy}% &bull; Combo ×${stats.bestCombo}</div>` : ''}
      <div class="song-actions">
        <button class="btn btn-primary btn-sm btn-play-card" type="button">▶ Suona</button>
        ${!isDemo ? '<button class="btn btn-ghost btn-sm btn-edit-card" type="button" title="Modifica">✎</button>' : ''}
        <button class="btn btn-ghost btn-sm btn-export-card" type="button" title="Esporta JSON">⤓</button>
        ${!isDemo ? '<button class="btn btn-danger-ghost btn-sm btn-del-card" type="button" title="Elimina">🗑</button>' : ''}
      </div>
    `;
    card.querySelector('.song-title').textContent = song.title;
    card.querySelector('.song-artist').textContent = song.artist || 'Senza autore';
    card.querySelector('.btn-play-card').addEventListener('click', () => openSongInPlay(song));
    card.querySelector('.btn-export-card').addEventListener('click', () => {
      S.exportSongJson(song);
      showToast('File .piano.json esportato!');
    });
    if (!isDemo) {
      card.querySelector('.btn-edit-card').addEventListener('click', () => openEditorForSong(song));
      card.querySelector('.btn-del-card').addEventListener('click', () => {
        S.deleteSong(song.id);
        renderLibrary();
        showToast('Brano eliminato.');
      });
    }
    return card;
  }

  function renderLibrary() {
    const demoGrid = $('demo-grid');
    const userGrid = $('user-grid');
    const userEmpty = $('user-empty');
    const userCount = $('user-count');

    demoGrid.innerHTML = '';
    for (const d of (PBT.demos || [])) {
      demoGrid.appendChild(createSongCard(d, true));
    }

    const userSongs = S.getUserSongs();
    userGrid.innerHTML = '';
    userCount.textContent = `${userSongs.length} ${userSongs.length === 1 ? 'salvato' : 'salvati'}`;
    if (userSongs.length === 0) {
      userEmpty.classList.remove('hidden');
    } else {
      userEmpty.classList.add('hidden');
      for (const s of userSongs) {
        userGrid.appendChild(createSongCard(s, false));
      }
    }
    updateStorageUsage();
  }

  /* ==================== EDITOR MANUALE ==================== */
  function buildMiniKeyboard() {
    const kb = $('mini-keyboard');
    kb.innerHTML = '';
    const min = 48; // C3
    const max = 84; // C6
    const whites = [];
    for (let m = min; m <= max; m++) {
      if (!M.isBlackKey(m)) whites.push(m);
    }
    const whitePct = 100 / whites.length;

    whites.forEach((midi) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mini-key-white' + (midi === 60 ? ' is-c4' : '');
      const pc = midi % 12;
      if (pc === 0 || midi === 60) {
        btn.textContent = M.midiToName(midi, 'it', true);
      } else {
        btn.textContent = M.midiToName(midi, 'it', false);
      }
      btn.title = M.midiToName(midi, 'it', true);
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        audio.unlock();
        audio.playNote(midi, 0.45, 0.85, 'user');
        insertEditorToken(M.midiToName(midi, 'it', true));
        btn.classList.add('pressed');
        setTimeout(() => btn.classList.remove('pressed'), 160);
      });
      kb.appendChild(btn);
    });

    let wi = 0;
    for (let m = min; m <= max; m++) {
      if (!M.isBlackKey(m)) {
        wi++;
        continue;
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mini-key-black';
      const wPct = whitePct * 0.62;
      btn.style.width = `${wPct}%`;
      btn.style.left = `${wi * whitePct - wPct / 2}%`;
      btn.title = M.midiToName(m, 'it', true);
      btn.setAttribute('aria-label', M.midiToName(m, 'it', true));
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        audio.unlock();
        audio.playNote(m, 0.45, 0.85, 'user');
        insertEditorToken(M.midiToName(m, 'it', true));
        btn.classList.add('pressed');
        setTimeout(() => btn.classList.remove('pressed'), 160);
      });
      kb.appendChild(btn);
    }
  }

  function insertEditorToken(noteName) {
    const target = $(editorHand === 'left' ? 'ed-lh' : 'ed-rh');
    const durSuffix = editorDuration === 1 ? '' : `(${editorDuration})`;
    const token = noteName === '|' ? '|' : `${noteName}${durSuffix}`;
    const cur = target.value;
    const sep = cur && !/\s$/.test(cur) ? ' ' : '';
    target.value = `${cur}${sep}${token}`;
    updateEditorStats();
  }

  function updateEditorStats() {
    const bpm = Number($('ed-bpm').value) || 108;
    const rh = M.parseManualText($('ed-rh').value, bpm, 'right');
    const lh = M.parseManualText($('ed-lh').value, bpm, 'left');
    $('ed-rh-stats').textContent = rh.notes.length ? `(${rh.notes.length} note)` : '';
    $('ed-lh-stats').textContent = lh.notes.length ? `(${lh.notes.length} note)` : '';

    const errs = [...rh.errors, ...lh.errors];
    const errBox = $('ed-errors');
    if (errs.length > 0) {
      errBox.textContent = errs.slice(0, 4).join(' • ');
      errBox.classList.remove('hidden');
    } else {
      errBox.classList.add('hidden');
    }
  }

  function openEditorForSong(song) {
    stopPreview();
    if (song) {
      editingSongId = song.id;
      $('editor-title-heading').textContent = 'Modifica Brano';
      $('ed-title').value = song.title || '';
      $('ed-artist').value = song.artist || '';
      $('ed-bpm').value = song.bpm || 108;
      const ts = song.timeSignature || { numerator: 4, denominator: 4 };
      $('ed-timesig').value = `${ts.numerator}/${ts.denominator}`;
      const rhNotes = song.notes.filter((n) => n.hand !== 'left');
      const lhNotes = song.notes.filter((n) => n.hand === 'left');
      $('ed-rh').value = M.notesToManualText(rhNotes, song.bpm);
      $('ed-lh').value = M.notesToManualText(lhNotes, song.bpm);
      $('ed-lyrics').value = (song.lyrics || []).map((l) => `${l.time}: ${l.text}`).join('\n');
    } else {
      editingSongId = null;
      $('editor-title-heading').textContent = 'Nuovo Brano';
      $('ed-title').value = '';
      $('ed-artist').value = '';
      $('ed-bpm').value = 108;
      $('ed-timesig').value = '4/4';
      $('ed-rh').value = '';
      $('ed-lh').value = '';
      $('ed-lyrics').value = '';
    }
    updateEditorStats();
    showView('view-editor');
  }

  function buildSongFromEditor() {
    const title = $('ed-title').value.trim() || 'Nuovo Brano';
    const artist = $('ed-artist').value.trim() || 'Personale';
    const bpm = Math.max(40, Math.min(220, Number($('ed-bpm').value) || 108));
    const [numStr, denStr] = ($('ed-timesig').value || '4/4').split('/');
    const rh = M.parseManualText($('ed-rh').value, bpm, 'right');
    const lh = M.parseManualText($('ed-lh').value, bpm, 'left');
    const allErrors = [...rh.errors, ...lh.errors];
    const notes = [...rh.notes, ...lh.notes].sort((a, b) => a.time - b.time || a.midi - b.midi);

    if (notes.length === 0) {
      updateEditorStats();
      showToast('Inserisci almeno una nota prima di salvare.');
      return null;
    }
    if (allErrors.length > 0) {
      updateEditorStats();
      showToast('Alcuni simboli non sono riconosciuti: controlla il riquadro rosso.');
    }

    return {
      schemaVersion: '1.0',
      id: editingSongId || `manual_${Date.now()}`,
      title,
      artist,
      sourceType: 'manual',
      bpm,
      timeSignature: { numerator: parseInt(numStr, 10) || 4, denominator: parseInt(denStr, 10) || 4 },
      range: M.computeSongRange(notes),
      tracks: [
        { id: 'rh', name: 'Mano Destra', hand: 'right', color: '#7DD3FC' },
        { id: 'lh', name: 'Mano Sinistra', hand: 'left', color: '#34D399' }
      ],
      notes,
      lyrics: M.parseLyricsText($('ed-lyrics').value),
      karaokeAudio: null
    };
  }

  function stopPreview() {
    for (const id of previewTimers) clearTimeout(id);
    previewTimers = [];
    if (audio) audio.stopAll();
    const btn = $('btn-ed-preview');
    if (btn) btn.textContent = '▶ Ascolta Anteprima';
  }

  function toggleEditorPreview() {
    if (previewTimers.length > 0) {
      stopPreview();
      return;
    }
    const song = buildSongFromEditor();
    if (!song) return;
    audio.unlock();
    $('btn-ed-preview').textContent = '⏹ Stop Anteprima';
    let maxEnd = 0;
    for (const n of song.notes) {
      const id = setTimeout(() => {
        audio.playNote(n.midi, n.duration, n.velocity, 'guide');
      }, Math.round(n.time * 1000));
      previewTimers.push(id);
      if (n.time + n.duration > maxEnd) maxEnd = n.time + n.duration;
    }
    previewTimers.push(setTimeout(stopPreview, Math.round(maxEnd * 1000) + 300));
  }

  /* ==================== PALCO PLAY ==================== */
  function openSongInPlay(song) {
    currentSong = song;
    $('play-song-title').textContent = song.title;
    $('play-seek').value = 0;
    $('play-seek').max = Math.max(1, M.getSongDuration(song));
    $('play-time-now').textContent = '0:00';
    $('play-time-total').textContent = M.formatTime(M.getSongDuration(song));
    $('play-lyrics').classList.add('hidden');
    $('play-lyrics').textContent = '';
    $('play-status-pill').classList.add('hidden');
    $('play-drawer').classList.add('hidden');

    applyPrefsToUiAndEngine();
    engine.loadSong(song);
    showView('view-play');
    updateMicCta();
  }

  function updateMicCta() {
    const pill = $('mic-cta-pill');
    if (!pill) return;
    const inPlay = $('view-play').classList.contains('active');
    const hasLiveInput = engine && (engine.isMicActive() || engine.isMidiConnected());
    pill.classList.toggle('hidden', !inPlay || hasLiveInput || micCtaDismissed);
  }

  function applyPrefsToUiAndEngine() {
    if (prefs.colorMode === 'hand' || prefs.colorMode === 'fire-blue') {
      prefs = S.savePrefs({ colorMode: 'pietschmann-blue' });
    }
    engine.setMode(prefs.mode);
    engine.setSpeed(prefs.speed);
    engine.setOptions({
      handFilter: prefs.handFilter,
      rangePreset: prefs.rangePreset,
      labelStyle: prefs.labelStyle,
      colorMode: prefs.colorMode,
      countIn: prefs.countIn,
      preferMic: prefs.preferMic
    });
    engine.setMicOptions({
      sensitivity: prefs.micSensitivity,
      echoCancel: prefs.micEchoCancel
    });
    audio.setGuideVolume(prefs.guideVolume);
    audio.setUserVolume(prefs.userVolume);
    audio.setMetronomeVolume(prefs.metroVolume);
    audio.setKaraokeVolume(prefs.karaokeVolume !== undefined ? prefs.karaokeVolume : 0.30);

    document.querySelectorAll('.mode-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === prefs.mode);
    });
    $('play-speed').value = String(prefs.speed);
    $('vol-guide').value = prefs.guideVolume;
    $('vol-guide-val').textContent = `${Math.round(prefs.guideVolume * 100)}%`;
    $('vol-user').value = prefs.userVolume;
    $('vol-user-val').textContent = `${Math.round(prefs.userVolume * 100)}%`;
    $('vol-metro').value = prefs.metroVolume;
    $('vol-metro-val').textContent = `${Math.round(prefs.metroVolume * 100)}%`;
    const kVol = prefs.karaokeVolume !== undefined ? prefs.karaokeVolume : 0.30;
    if (kVol > 0) lastVoiceVol = kVol;
    $('vol-karaoke').value = kVol;
    $('vol-karaoke-val').textContent = `${Math.round(kVol * 100)}%`;
    updateVoiceButton();
    $('opt-countin').checked = !!prefs.countIn;
    $('mic-sens').value = prefs.micSensitivity;
    $('mic-sens-val').textContent = `${Math.round(prefs.micSensitivity * 100)}%`;
    $('opt-mic-echo').checked = !!prefs.micEchoCancel;
    $('bridge-url-input').value = prefs.bridgeUrl || '';

    markOptGroup('opt-hand', prefs.handFilter);
    markOptGroup('opt-range', prefs.rangePreset);
    markOptGroup('opt-labels', prefs.labelStyle);
    markOptGroup('opt-colors', prefs.colorMode);
  }

  function isFullscreenActive() {
    return !!(document.fullscreenElement || document.webkitFullscreenElement);
  }

  function updateFullscreenButton() {
    const active = isFullscreenActive();
    const btn = $('btn-fullscreen');
    if (btn) {
      btn.textContent = active ? '⤡' : '⛶';
      btn.title = active ? 'Esci da schermo intero' : 'Schermo intero';
    }
  }

  async function toggleFullscreen() {
    const docEl = document.documentElement;
    if (isFullscreenActive()) {
      const exitFn = document.exitFullscreen || document.webkitExitFullscreen;
      if (exitFn) {
        try { await exitFn.call(document); } catch (_) {}
      }
      updateFullscreenButton();
      return;
    }

    const reqFn = docEl.requestFullscreen || docEl.webkitRequestFullscreen;
    if (reqFn) {
      try {
        await reqFn.call(docEl);
        if (screen.orientation && screen.orientation.lock) {
          screen.orientation.lock('landscape').catch(() => {});
        }
        updateFullscreenButton();
        return;
      } catch (_) {}
    }

    // Fallback for iPhone Safari (no Fullscreen API): hide controls for clean cinema view
    $('play-drawer').classList.add('hidden');
    $('play-topbar').classList.add('faded');
    $('play-reveal-handle').classList.remove('hidden');
    showToast('Vista pulita attiva! Su iPhone aggiungi alla Home per il vero schermo intero.', 3200);
  }

  function updateVoiceButton() {
    const btn = $('btn-voice-toggle');
    const icon = $('voice-icon');
    if (!btn || !icon) return;
    const kVol = prefs.karaokeVolume !== undefined ? prefs.karaokeVolume : 0.30;
    const on = kVol > 0.001;
    icon.textContent = on ? '🔊' : '🔇';
    btn.classList.toggle('active', on);
    btn.classList.toggle('is-muted', !on);
    btn.title = on ? `Voce / base attiva (${Math.round(kVol * 100)}%) — clicca per togliere` : 'Voce / base spenta — clicca per riattivare';
  }

  function updateInputBadge(micActive, calibrating) {
    const badge = $('play-input-badge');
    const micBtn = $('btn-mic-toggle');
    const drawerMic = $('btn-drawer-mic');
    if (micActive) {
      badge.textContent = calibrating ? 'CAL...' : 'MIC';
      badge.classList.remove('is-midi');
      badge.classList.add('is-mic');
      micBtn.classList.add('active');
      micBtn.classList.toggle('calibrating', !!calibrating);
      drawerMic.textContent = '⏹ Disattiva Microfono';
      drawerMic.classList.add('btn-mic-active');
    } else if (engine && engine.isMidiConnected()) {
      badge.textContent = 'MIDI';
      badge.classList.remove('is-mic');
      badge.classList.add('is-midi');
      micBtn.classList.remove('active', 'calibrating');
      drawerMic.textContent = '🎤 Attiva Microfono';
      drawerMic.classList.remove('btn-mic-active');
    } else {
      badge.textContent = 'TOUCH';
      badge.classList.remove('is-midi', 'is-mic');
      micBtn.classList.remove('active', 'calibrating');
      drawerMic.textContent = '🎤 Attiva Microfono';
      drawerMic.classList.remove('btn-mic-active');
    }
    updateMicCta();
  }

  function markOptGroup(containerId, val) {
    const box = $(containerId);
    if (!box) return;
    box.querySelectorAll('.opt-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.val === val);
    });
  }

  function showTopbar() {
    $('play-topbar').classList.remove('faded');
    $('play-reveal-handle').classList.add('hidden');
    resetTopbarFadeTimer();
  }

  function resetTopbarFadeTimer() {
    clearTimeout(hideBarTimer);
    if (!engine || !engine.isPlaying) return;
    hideBarTimer = setTimeout(() => {
      if (engine.isPlaying && $('play-drawer').classList.contains('hidden')) {
        $('play-topbar').classList.add('faded');
        $('play-reveal-handle').classList.remove('hidden');
      }
    }, 3600);
  }

  function updateRotateHint() {
    const hint = $('rotate-hint');
    if (!hint) return;
    const isPortraitNarrow = window.innerHeight > window.innerWidth && window.innerWidth < 600;
    const inPlay = $('view-play').classList.contains('active');
    hint.classList.toggle('hidden', !inPlay || !isPortraitNarrow || rotateDismissed);
  }

  function initPlayController() {
    audio = new PBT.AudioEngine();
    renderer = new PBT.PianoRenderer($('piano-canvas'));
    engine = new PBT.PlayEngine(renderer, audio, {
      onTime(sec, total) {
        $('play-time-now').textContent = M.formatTime(sec);
        $('play-time-total').textContent = M.formatTime(total);
        if (document.activeElement !== $('play-seek')) {
          $('play-seek').value = sec;
        }
      },
      onPlayState(playing) {
        $('btn-play-toggle').textContent = playing ? '⏸' : '▶';
        if (playing) resetTopbarFadeTimer();
        else showTopbar();
      },
      onStatus(text, kind) {
        const pill = $('play-status-pill');
        if (!text) {
          pill.classList.add('hidden');
          return;
        }
        pill.textContent = text;
        pill.className = 'play-status-pill' + (kind === 'good' ? ' is-good' : kind === 'err' ? ' is-err' : '');
      },
      onLyric(text) {
        const el = $('play-lyrics');
        if (!text) {
          el.classList.add('hidden');
        } else {
          el.textContent = `♪ ${text} ♪`;
          el.classList.remove('hidden');
        }
      },
      onCountIn(val) {
        const ov = $('countin-overlay');
        if (val === null) ov.classList.add('hidden');
        else {
          ov.textContent = String(val);
          ov.classList.remove('hidden');
        }
      },
      onCanvasTap() {
        showTopbar();
      },
      onMidiChange(count) {
        const txt = $('midi-status-text');
        updateInputBadge(engine.isMicActive(), false);
        if (count > 0) {
          txt.textContent = `${count} tastiera/e MIDI collegata/e.`;
          showToast('Tastiera MIDI collegata!');
        } else {
          txt.textContent = 'Nessuna tastiera MIDI rilevata.';
        }
      },
      onMicState(active, calibrating) {
        updateInputBadge(active, calibrating);
        if (active && !calibrating) {
          showToast('Microfono pronto! Suona il pianoforte reale.', 2400);
        }
      },
      onMicLevel(lvl) {
        const fill = $('mic-meter-fill');
        if (fill) fill.style.width = `${Math.round(lvl * 100)}%`;
      },
      onMicHeard(midi) {
        // Always show live confirmation when microphone hears a real piano note (even paused!)
        if (engine.mode === 'wait' && engine.isPlaying && engine.waitingMidis.size > 0) return;
        const pill = $('play-status-pill');
        if (pill) {
          pill.textContent = `🎤 Sento: ${M.midiToName(midi, 'it', true)}`;
          pill.className = 'play-status-pill is-good';
        }
      },
      onKaraokeState(hasKaraoke, offsetMs) {
        $('row-vol-karaoke').classList.toggle('hidden', !hasKaraoke);
        $('row-karaoke-offset').classList.toggle('hidden', !hasKaraoke);
        $('karaoke-hint').classList.toggle('hidden', !hasKaraoke);
        $('btn-voice-toggle').classList.toggle('hidden', !hasKaraoke);
        $('karaoke-offset').value = String(offsetMs || 0);
        $('karaoke-offset-val').textContent = `${offsetMs || 0}ms`;
        updateVoiceButton();
      },
      onComplete(stats) {
        if (currentSong) S.saveStats(currentSong.id, stats);
        const quoteEl = $('sum-quote');
        if (quoteEl) quoteEl.textContent = `“${pickMindFlayerQuote()}”`;
        $('sum-accuracy').textContent = `${stats.accuracy}%`;
        $('sum-notes').textContent = `${stats.correct}/${stats.total}`;
        $('sum-combo').textContent = String(stats.maxCombo);
        $('sum-mode-note').textContent = stats.mode === 'wait'
          ? 'Modalità WAIT completata! Prova a passare a FLOW o aumentare la velocità.'
          : 'Modalità FLOW completata! Ottimo senso del ritmo.';
        openModal('modal-summary');
      }
    });

    if (engine.isMidiSupported()) {
      $('btn-connect-midi').classList.remove('hidden');
    }
  }

  /* ==================== AUDIO / SUNO / YOUTUBE IMPORT ==================== */
  function setImportTab(tabName) {
    document.querySelectorAll('.import-tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.importTab === tabName);
    });
    ['link', 'file', 'record'].forEach((t) => {
      $(`tab-pane-${t}`).classList.toggle('hidden', t !== tabName);
    });
    if (tabName !== 'record') stopRecordingIfActive(false);
  }

  function openAudioImportModal(defaultTab = 'link') {
    stopAudioPreview();
    $('audio-progress-wrap').classList.add('hidden');
    $('audio-result-box').classList.add('hidden');
    $('link-feedback-box').classList.add('hidden');
    $('bridge-url-input').value = prefs.bridgeUrl || '';
    pendingAudioSong = null;
    pendingAudioBlob = null;
    setImportTab(defaultTab);
    closeModal('modal-add');
    openModal('modal-audio-import');
  }

  function stopAudioPreview() {
    if (audioPreviewTimer) {
      clearTimeout(audioPreviewTimer);
      audioPreviewTimer = null;
    }
    if (audioPreviewEl) {
      try { audioPreviewEl.pause(); audioPreviewEl.src = ''; } catch (_) {}
      audioPreviewEl = null;
    }
    if (audio) audio.stopAll();
    const btn = $('btn-audio-preview');
    if (btn) btn.textContent = '▶ Ascolta';
  }

  function base64ToBlob(base64, mimeType) {
    const clean = base64.includes(',') ? base64.split(',')[1] : base64;
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mimeType || 'audio/mpeg' });
  }

  function setProgress(pct, text) {
    $('audio-progress-wrap').classList.remove('hidden');
    $('audio-progress-fill').style.width = `${Math.max(0, Math.min(100, pct))}%`;
    $('audio-progress-text').textContent = text;
  }

  async function runTranscriptionOnBlob(blob, titleHint, sourceArtist, precomputedNotes = null, precomputedBpm = null, precomputedKey = null) {
    pendingAudioBlob = blob;
    pendingAudioMime = blob.type || 'audio/mpeg';
    pendingAudioTitleHint = titleHint || 'Canzone Importata';
    stopAudioPreview();
    $('audio-result-box').classList.add('hidden');
    $('link-feedback-box').classList.add('hidden');

    try {
      let res = null;
      let usedAi = false;
      let detectedKey = precomputedKey || '';

      if (precomputedNotes && precomputedNotes.length > 0) {
        usedAi = true;
        setProgress(100, 'Note estratte con AI dal server ponte!');
        res = {
          notes: precomputedNotes,
          bpm: precomputedBpm || 112,
          duration: M.getSongDuration({ notes: precomputedNotes }),
          range: M.computeSongRange(precomputedNotes),
          timeSignature: { numerator: 4, denominator: 4 }
        };
      } else {
        // Try local AI bridge (Spotify Basic Pitch ONNX + PyAV) before client-side FFT fallback
        try {
          let aiBridgeUrl = '';
          const configuredBridge = ($('bridge-url-input').value.trim() || prefs.bridgeUrl || '').replace(/\/+$/, '');
          const foundBridge = await probeLocalBridge();
          if (foundBridge && Array.isArray(foundBridge.supports) && foundBridge.supports.includes('basic-pitch-ai')) {
            aiBridgeUrl = foundBridge.url;
          } else if (configuredBridge) {
            const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
            const timer = ctrl ? setTimeout(() => ctrl.abort(), 1400) : null;
            try {
              const hr = await fetch(`${configuredBridge}/api/health`, ctrl ? { signal: ctrl.signal } : undefined);
              if (hr.ok) {
                const hd = await hr.json().catch(() => ({}));
                if (hd && hd.ok && Array.isArray(hd.supports) && hd.supports.includes('basic-pitch-ai')) {
                  aiBridgeUrl = configuredBridge;
                }
              }
            } catch (_) {}
            finally { if (timer) clearTimeout(timer); }
          }

          if (aiBridgeUrl) {
            const mime = (blob.type || '').toLowerCase();
            let ext = '.mp3';
            if (mime.includes('mp4') || mime.includes('m4a')) ext = '.m4a';
            else if (mime.includes('wav')) ext = '.wav';
            else if (mime.includes('ogg') || mime.includes('opus')) ext = '.ogg';
            else if (mime.includes('webm')) ext = '.webm';
            else if (mime.includes('flac')) ext = '.flac';
            else if (mime.includes('aac')) ext = '.aac';

            setProgress(18, 'Analisi con AI Spotify Basic Pitch (può richiedere 5–15s)...');
            const aiResp = await fetch(
              `${aiBridgeUrl}/api/transcribe-file?mode=${encodeURIComponent(trMode)}&density=${encodeURIComponent(trDensity)}&ext=${encodeURIComponent(ext)}`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/octet-stream' },
                body: blob
              }
            );
            if (aiResp.ok) {
              const aiData = await aiResp.json().catch(() => null);
              if (aiData && aiData.ok && Array.isArray(aiData.notes) && aiData.notes.length >= 4) {
                usedAi = true;
                detectedKey = aiData.key || '';
                setProgress(100, 'Note estratte con AI Spotify Basic Pitch!');
                res = {
                  notes: aiData.notes,
                  bpm: aiData.bpm || 112,
                  duration: M.getSongDuration({ notes: aiData.notes }),
                  range: M.computeSongRange(aiData.notes),
                  timeSignature: { numerator: 4, denominator: 4 }
                };
              }
            }
          }
        } catch (_) {
          // Silently fall back to client-side FFT transcriber
        }

        if (!res) {
          setProgress(4, 'Avvio analisi musicale...');
          res = await PBT.audioTranscriber.transcribeBlob(
            blob,
            { mode: trMode, density: trDensity },
            (pct, label) => setProgress(pct, label)
          );
        }
      }

      if (!res.notes || res.notes.length === 0) {
        $('audio-progress-wrap').classList.add('hidden');
        showToast('Nessuna nota chiara trovata: prova "Dettagliata" o un brano più definito.', 3600);
        return;
      }

      const id = `audio_${Date.now()}`;
      pendingAudioSong = {
        schemaVersion: '1.0',
        id,
        title: titleHint || 'Canzone Importata',
        artist: sourceArtist || 'Audio + Karaoke',
        sourceType: 'audio',
        bpm: res.bpm,
        timeSignature: res.timeSignature,
        range: res.range,
        tracks: [
          { id: 'rh', name: 'Melodia (Destra)', hand: 'right', color: '#38BDF8' },
          { id: 'lh', name: 'Basso (Sinistra)', hand: 'left', color: '#9333EA' }
        ],
        notes: res.notes,
        lyrics: [],
        karaokeAudio: {
          blobKey: `karaoke_${id}`,
          mimeType: pendingAudioMime,
          offsetMs: 0,
          defaultVolume: 0.30
        }
      };

      $('audio-res-title').value = pendingAudioSong.title;
      $('audio-res-info').innerHTML = `
        <strong>Note estratte:</strong> ${res.notes.length} &bull;
        <strong>BPM stimato:</strong> ${res.bpm} &bull;
        <strong>Durata:</strong> ${M.formatTime(res.duration)}${detectedKey ? ` &bull; <strong>Tonalità:</strong> ${detectedKey}` : ''}<br>
        <strong>Estensione:</strong> ${M.midiToName(res.range.minMidi)} → ${M.midiToName(res.range.maxMidi)} &bull;
        ${usedAi ? '<span class="badge badge-karaoke">AI Basic Pitch</span> ' : ''}
        <span class="badge badge-karaoke">Base Karaoke inclusa</span>
      `;
      $('audio-result-box').classList.remove('hidden');
      showToast(`Trovate ${res.notes.length} note!`, 2400);
    } catch (err) {
      $('audio-progress-wrap').classList.add('hidden');
      showToast(`Errore analisi audio: ${err.message}`, 4000);
    }
  }

  function showLinkFallback(html, isWarn = true) {
    const box = $('link-feedback-box');
    box.className = 'link-feedback-box' + (isWarn ? ' is-warn' : '');
    box.innerHTML = html;
    box.classList.remove('hidden');
  }

  async function probeLocalBridge() {
    const candidates = [];
    if (location.protocol === 'http:' || location.protocol === 'https:') {
      candidates.push(location.origin);
    }
    if (!candidates.includes('http://127.0.0.1:8000')) {
      candidates.push('http://127.0.0.1:8000');
    }
    for (const candidate of candidates) {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), 1400) : null;
      try {
        const resp = await fetch(`${candidate}/api/health`, ctrl ? { signal: ctrl.signal } : undefined);
        if (resp.ok) {
          const ct = resp.headers.get('content-type') || '';
          if (ct.includes('application/json')) {
            const data = await resp.json().catch(() => ({}));
            if (data && data.ok) return { url: candidate, supports: data.supports || ['suno', 'youtube'] };
          }
        }
      } catch (_) {}
      finally {
        if (timer) clearTimeout(timer);
      }
    }
    return null;
  }

  async function handleAnalyzeLink() {
    const raw = $('audio-link-input').value.trim();
    const parsed = PBT.audioTranscriber.parseMediaUrl(raw);
    let bridge = ($('bridge-url-input').value.trim() || prefs.bridgeUrl || '').replace(/\/+$/, '');
    if (bridge !== prefs.bridgeUrl && bridge) {
      prefs = S.savePrefs({ bridgeUrl: bridge });
    }

    if (parsed.platform === 'unknown') {
      showLinkFallback('Incolla un link valido di <strong>Suno</strong> (<code>suno.com/song/...</code>), <strong>YouTube</strong> (<code>youtu.be/...</code> o <code>youtube.com/watch?v=...</code>) oppure un link diretto <code>.mp3</code>.');
      return;
    }

    $('link-feedback-box').classList.add('hidden');

    // Auto-detect same-origin or local Python bridge (and self-heal stale/wrong saved URLs!)
    const tryAutoDetect = async () => {
      const found = await probeLocalBridge();
      if (found) {
        bridge = found.url;
        $('bridge-url-input').value = bridge;
        prefs = S.savePrefs({ bridgeUrl: bridge });
        $('bridge-status').textContent = `Rilevato automaticamente! (${found.supports.join(', ')})`;
        return true;
      }
      return false;
    };

    if (!bridge) {
      await tryAutoDetect();
    }

    // 1. If a bridge server is configured/detected, use it first for Suno & YouTube
    if (bridge) {
      const callBridge = async (baseUrl) => {
        setProgress(12, `Download & analisi AI da ${parsed.platform === 'youtube' ? 'YouTube' : 'Suno'}...`);
        const convertResp = await fetch(`${baseUrl}/api/convert`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: parsed.cleanUrl, mode: trMode, density: trDensity })
        });
        if (parsed.platform === 'suno' && (convertResp.status === 404 || convertResp.status === 405)) {
          // Transparent fallback for Cloudflare Worker (supports GET /api/suno only)
          return fetch(`${baseUrl}/api/suno?url=${encodeURIComponent(parsed.cleanUrl)}`);
        }
        return convertResp;
      };

      try {
        let resp;
        try {
          resp = await callBridge(bridge);
        } catch (firstErr) {
          // If saved URL was invalid (e.g. a pasted YouTube link), self-heal via auto-detect
          const oldBridge = bridge;
          const recovered = await tryAutoDetect();
          if (recovered && bridge !== oldBridge) {
            resp = await callBridge(bridge);
          } else {
            throw firstErr;
          }
        }

        if (resp.ok) {
          const ct = resp.headers.get('content-type') || '';
          if (ct.includes('application/json')) {
            const data = await resp.json();
            if (data.audioBase64) {
              const blob = base64ToBlob(data.audioBase64, data.mimeType || 'audio/mpeg');
              await runTranscriptionOnBlob(
                blob,
                data.title || (parsed.platform === 'youtube' ? 'Canzone YouTube' : 'Canzone Suno'),
                parsed.platform === 'youtube' ? 'Da YouTube' : 'Da Suno',
                data.notes || null,
                data.bpm || null,
                data.key || null
              );
              return;
            }
          } else {
            const title = decodeURIComponent(resp.headers.get('x-song-title') || '') || 'Canzone Suno';
            const blob = await resp.blob();
            await runTranscriptionOnBlob(blob, title, 'Da Suno');
            return;
          }
        }

        // Surface real bridge error clearly instead of hiding it behind the "no bridge" hint
        let errDetail = `HTTP ${resp.status}`;
        try {
          const errJson = await resp.json();
          if (errJson && (errJson.detail || errJson.error)) {
            errDetail = String(errJson.detail || errJson.error);
          }
        } catch (_) {}
        $('audio-progress-wrap').classList.add('hidden');
        if (parsed.platform === 'suno') {
          showLinkFallback(`
            <div><strong>${errDetail}</strong></div>
            <div class="link-feedback-actions">
              <a class="btn btn-primary btn-sm" href="${parsed.cleanUrl}" target="_blank" rel="noopener">1. Apri su Suno (⋮ → Download Audio)</a>
              <button class="btn btn-secondary btn-sm" type="button" id="fb-go-file">2. Carica l’MP3 (con AI)</button>
              <button class="btn btn-ghost btn-sm" type="button" id="fb-go-rec">🎙 Registra</button>
            </div>
          `);
        } else {
          showLinkFallback(`
            <div><strong>Il server ponte ha risposto con un errore:</strong> ${errDetail}</div>
            <div class="link-feedback-actions">
              <button class="btn btn-primary btn-sm" type="button" id="fb-go-rec">🎙 Registra mentre la ascolti</button>
              <button class="btn btn-secondary btn-sm" type="button" id="fb-go-file">🎵 Ho già l’MP3</button>
            </div>
            <small style="color:var(--text-muted)">Controlla la finestra nera di <code>AVVIA_PONTE.bat</code> oppure riprova con un altro link.</small>
          `);
        }
        const gf = $('fb-go-file');
        const gr = $('fb-go-rec');
        if (gf) gf.addEventListener('click', () => setImportTab('file'));
        if (gr) gr.addEventListener('click', () => setImportTab('record'));
        return;
      } catch (netErr) {
        $('audio-progress-wrap').classList.add('hidden');
        showLinkFallback(`
          <div><strong>Impossibile contattare il server ponte</strong> (<code>${bridge}</code>).</div>
          <div class="link-feedback-actions">
            <button class="btn btn-primary btn-sm" type="button" id="fb-go-rec">🎙 Registra mentre la ascolti</button>
            <button class="btn btn-secondary btn-sm" type="button" id="fb-go-file">🎵 Ho già l’MP3</button>
          </div>
          <small style="color:var(--text-muted)">Assicurati che <code>AVVIA_PONTE.bat</code> sia aperto (dettaglio: ${String(netErr && netErr.message ? netErr.message : 'connessione bloccata')}).</small>
        `);
        const gf = $('fb-go-file');
        const gr = $('fb-go-rec');
        if (gf) gf.addEventListener('click', () => setImportTab('file'));
        if (gr) gr.addEventListener('click', () => setImportTab('record'));
        return;
      }
    }

    // 2. Direct MP3 attempt for Suno UUID / direct audio URLs
    if (parsed.directMp3Url) {
      try {
        setProgress(10, 'Tentativo scaricamento diretto...');
        const resp = await fetch(parsed.directMp3Url);
        if (resp.ok) {
          const blob = await resp.blob();
          const title = parsed.platform === 'suno' ? `Suno ${parsed.id.slice(0, 6)}` : 'Brano Audio';
          await runTranscriptionOnBlob(blob, title, parsed.platform === 'suno' ? 'Da Suno' : 'Da URL');
          return;
        }
      } catch (_) {
        // Expected when browser blocks CORS from cdn1.suno.ai
      }
      $('audio-progress-wrap').classList.add('hidden');
    }

    // 3. Honest, super-practical one-click fallback UI
    if (parsed.platform === 'suno') {
      const dlHtml = parsed.directMp3Url
        ? `<a class="btn btn-primary btn-sm" href="${parsed.directMp3Url}" target="_blank" rel="noopener">1. Apri MP3 diretto</a>`
        : `<a class="btn btn-primary btn-sm" href="${parsed.cleanUrl}" target="_blank" rel="noopener">1. Apri su Suno (⋮ → Download Audio)</a>`;
      showLinkFallback(`
        <div><strong>Link Suno riconosciuto!</strong> Il browser blocca il download automatico diretto senza server ponte.</div>
        <div class="link-feedback-actions">
          ${dlHtml}
          <button class="btn btn-secondary btn-sm" type="button" id="fb-go-file">2. Carica l’MP3 scaricato</button>
          <button class="btn btn-ghost btn-sm" type="button" id="fb-go-rec">Oppure Registra live</button>
        </div>
        <small style="color:var(--text-muted)">Vuoi i link Suno automatici in 1 click? Attiva il Worker gratuito in <code>backend-bridge/cloudflare-worker/</code> e incolla l’URL qui sotto.</small>
      `);
      const goFile = $('fb-go-file');
      const goRec = $('fb-go-rec');
      if (goFile) goFile.addEventListener('click', () => setImportTab('file'));
      if (goRec) goRec.addEventListener('click', () => setImportTab('record'));
      return;
    }

    if (parsed.platform === 'youtube') {
      showLinkFallback(`
        <div><strong>Link YouTube riconosciuto!</strong> YouTube non permette ai browser di estrarre l’MP3 direttamente senza server ponte. Hai 2 strade velocissime:</div>
        <div class="link-feedback-actions">
          <button class="btn btn-primary btn-sm" type="button" id="fb-go-rec">🎙 Registra mentre la ascolti</button>
          <button class="btn btn-secondary btn-sm" type="button" id="fb-go-file">🎵 Ho già l’MP3</button>
        </div>
        <small style="color:var(--text-muted)">Per convertire i link YouTube automaticamente (con AI <code>basic-pitch</code>), avvia il ponte pronto in <code>backend-bridge/python-backend/</code> e inserisci l’URL qui sotto.</small>
      `);
      const goFile = $('fb-go-file');
      const goRec = $('fb-go-rec');
      if (goFile) goFile.addEventListener('click', () => setImportTab('file'));
      if (goRec) goRec.addEventListener('click', () => setImportTab('record'));
      return;
    }

    showLinkFallback('Il link diretto è bloccato dalle policy CORS del sito. Scarica il file audio sul dispositivo e caricalo nella scheda <strong>File Audio</strong>.');
  }

  async function testBridgeUrl() {
    const url = $('bridge-url-input').value.trim().replace(/\/+$/, '');
    const status = $('bridge-status');
    if (!url) {
      prefs = S.savePrefs({ bridgeUrl: '' });
      status.textContent = 'Server ponte rimosso.';
      return;
    }
    status.textContent = 'Verifica in corso...';
    try {
      const resp = await fetch(`${url}/api/health`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      prefs = S.savePrefs({ bridgeUrl: url });
      status.textContent = `Connesso! (${(data.supports || ['audio']).join(', ')})`;
      showToast('Server ponte collegato!');
    } catch (err) {
      status.textContent = `Non raggiungibile: ${err.message}`;
    }
  }

  function stopRecordingIfActive(processResult = true) {
    if (recRafId) { cancelAnimationFrame(recRafId); recRafId = null; }
    if (recTimerId) { clearInterval(recTimerId); recTimerId = null; }
    $('rec-dot').classList.add('hidden');
    $('btn-rec-toggle').textContent = '⏺ Inizia Registrazione';
    $('btn-rec-toggle').classList.remove('btn-rec-active');
    $('rec-meter-fill').style.width = '0%';

    const recorder = mediaRecorder;
    mediaRecorder = null;
    if (recorder && recorder.state !== 'inactive') {
      recorder._shouldProcess = processResult;
      try { recorder.stop(); } catch (_) {}
    } else if (recStream) {
      recStream.getTracks().forEach((t) => t.stop());
      recStream = null;
    }
    if (recCtx) {
      try { recCtx.close(); } catch (_) {}
      recCtx = null;
    }
  }

  async function toggleRecording() {
    if (mediaRecorder && mediaRecorder.state === 'recording') {
      stopRecordingIfActive(true);
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
      showToast('Registrazione audio non supportata su questo browser (richiede HTTPS).', 3500);
      return;
    }
    try {
      recStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
      });
      recChunks = [];
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : (MediaRecorder.isTypeSupported('audio/mp4') ? 'audio/mp4' : '');
      const recRef = mimeType ? new MediaRecorder(recStream, { mimeType }) : new MediaRecorder(recStream);
      mediaRecorder = recRef;
      recRef._shouldProcess = true;
      recRef.ondataavailable = (e) => { if (e.data && e.data.size > 0) recChunks.push(e.data); };
      recRef.onstop = async () => {
        const shouldProcess = recRef._shouldProcess !== false;
        if (recStream) { recStream.getTracks().forEach((t) => t.stop()); recStream = null; }
        if (shouldProcess && recChunks.length > 0) {
          const blob = new Blob(recChunks, { type: mimeType || 'audio/webm' });
          await runTranscriptionOnBlob(blob, 'Registrazione Piano', 'Registrata dal microfono');
        }
      };
      recRef.start();
      recStartMs = Date.now();
      $('rec-dot').classList.remove('hidden');
      $('btn-rec-toggle').textContent = '⏹ Ferma & Converti';
      $('btn-rec-toggle').classList.add('btn-rec-active');
      recTimerId = setInterval(() => {
        $('rec-timer').textContent = M.formatTime((Date.now() - recStartMs) / 1000);
      }, 250);

      // Live meter during recording
      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      recCtx = new AudioCtx();
      const src = recCtx.createMediaStreamSource(recStream);
      const analyser = recCtx.createAnalyser();
      analyser.fftSize = 1024;
      src.connect(analyser);
      const data = new Float32Array(analyser.fftSize);
      const meterLoop = () => {
        if (!mediaRecorder || mediaRecorder.state !== 'recording') return;
        analyser.getFloatTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
        const rms = Math.sqrt(sum / data.length);
        $('rec-meter-fill').style.width = `${Math.min(100, Math.round(rms * 420))}%`;
        recRafId = requestAnimationFrame(meterLoop);
      };
      meterLoop();
    } catch (err) {
      showToast(`Microfono non disponibile: ${err.message}`, 3500);
    }
  }

  /* ==================== WIRING EVENTI ==================== */
  function bindEvents() {
    // Home buttons
    $('btn-open-add').addEventListener('click', () => openModal('modal-add'));
    $('btn-empty-add').addEventListener('click', () => openModal('modal-add'));

    // WhatsApp-style profile zoom on Mind Flayer mascot
    document.querySelectorAll('.mascot-frame, .summary-mascot-img').forEach((el) => {
      el.addEventListener('click', () => openModal('modal-avatar'));
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const avModal = $('modal-avatar');
        if (avModal && !avModal.classList.contains('hidden')) closeModal('modal-avatar');
      }
    });

    // Modal closes
    document.querySelectorAll('[data-close-modal]').forEach((el) => {
      el.addEventListener('click', () => {
        if (el.dataset.closeModal === 'modal-audio-import') {
          stopAudioPreview();
          stopRecordingIfActive(false);
        }
        closeModal(el.dataset.closeModal);
      });
    });

    // Add modal actions
    $('add-link').addEventListener('click', () => openAudioImportModal('link'));
    $('add-audio').addEventListener('click', () => openAudioImportModal('file'));
    $('add-manual').addEventListener('click', () => {
      closeModal('modal-add');
      openEditorForSong(null);
    });
    $('add-midi').addEventListener('click', () => $('file-midi-input').click());
    $('add-json').addEventListener('click', () => $('file-json-input').click());

    // Audio / Link import modal events
    document.querySelectorAll('.import-tab').forEach((btn) => {
      btn.addEventListener('click', () => setImportTab(btn.dataset.importTab));
    });
    $('btn-parse-link').addEventListener('click', handleAnalyzeLink);
    $('btn-bridge-test').addEventListener('click', testBridgeUrl);
    $('btn-pick-audio-file').addEventListener('click', () => $('audio-file-input').click());
    $('audio-file-input').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      const cleanTitle = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
      await runTranscriptionOnBlob(file, cleanTitle || 'Canzone Audio', 'File Audio');
    });
    $('btn-rec-toggle').addEventListener('click', toggleRecording);

    document.querySelectorAll('[data-tr-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        trMode = btn.dataset.trMode;
        document.querySelectorAll('[data-tr-mode]').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });
    document.querySelectorAll('[data-tr-density]').forEach((btn) => {
      btn.addEventListener('click', () => {
        trDensity = btn.dataset.trDensity;
        document.querySelectorAll('[data-tr-density]').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    $('btn-audio-recalc').addEventListener('click', async () => {
      if (!pendingAudioBlob) return;
      const title = $('audio-res-title').value.trim() || pendingAudioTitleHint;
      await runTranscriptionOnBlob(pendingAudioBlob, title, pendingAudioSong ? pendingAudioSong.artist : 'Audio + Karaoke');
    });
    $('btn-audio-preview').addEventListener('click', () => {
      if (!pendingAudioSong) return;
      if (audioPreviewEl || audioPreviewTimer) {
        stopAudioPreview();
        return;
      }
      audio.unlock();
      $('btn-audio-preview').textContent = '⏹ Stop';
      if (pendingAudioBlob) {
        audioPreviewEl = new Audio(URL.createObjectURL(pendingAudioBlob));
        audioPreviewEl.volume = 0.25;
        audioPreviewEl.play().catch(() => {});
      }
      const previewEnd = Math.min(10, M.getSongDuration(pendingAudioSong));
      const ids = [];
      for (const n of pendingAudioSong.notes) {
        if (n.time > previewEnd) break;
        ids.push(setTimeout(() => audio.playNote(n.midi, n.duration, n.velocity, 'guide'), Math.round(n.time * 1000)));
      }
      audioPreviewTimer = setTimeout(() => {
        ids.forEach(clearTimeout);
        stopAudioPreview();
      }, Math.round(previewEnd * 1000) + 400);
    });
    const finalizeAudioSave = async (openInEditor) => {
      if (!pendingAudioSong) return;
      stopAudioPreview();
      pendingAudioSong.title = $('audio-res-title').value.trim() || pendingAudioSong.title;
      if (pendingAudioBlob && pendingAudioSong.karaokeAudio && PBT.idbStore) {
        await PBT.idbStore.putAudio(pendingAudioSong.karaokeAudio.blobKey, pendingAudioBlob);
      }
      const saved = S.saveSong(pendingAudioSong);
      pendingAudioSong = null;
      pendingAudioBlob = null;
      closeModal('modal-audio-import');
      renderLibrary();
      if (openInEditor) openEditorForSong(saved);
      else openSongInPlay(saved);
    };
    $('btn-audio-edit').addEventListener('click', () => finalizeAudioSave(true));
    $('btn-audio-save-play').addEventListener('click', () => finalizeAudioSave(false));

    $('file-midi-input').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const buf = await file.arrayBuffer();
        pendingMidiSong = PBT.midiParser.parseMidi(buf, file.name);
        $('midi-prev-title').value = pendingMidiSong.title;
        $('midi-prev-info').innerHTML = `
          <strong>Note trovate:</strong> ${pendingMidiSong.notes.length}<br>
          <strong>BPM iniziale:</strong> ${pendingMidiSong.bpm}<br>
          <strong>Durata:</strong> ${M.formatTime(M.getSongDuration(pendingMidiSong))}<br>
          <strong>Estensione:</strong> ${M.midiToName(pendingMidiSong.range.minMidi)} → ${M.midiToName(pendingMidiSong.range.maxMidi)}
          ${pendingMidiSong.lyrics.length ? `<br><strong>Testo karaoke:</strong> ${pendingMidiSong.lyrics.length} righe` : ''}
        `;
        closeModal('modal-add');
        openModal('modal-midi-preview');
      } catch (err) {
        showToast(`Errore MIDI: ${err.message}`, 3600);
      }
    });

    $('btn-midi-confirm').addEventListener('click', () => {
      if (!pendingMidiSong) return;
      pendingMidiSong.title = $('midi-prev-title').value.trim() || pendingMidiSong.title;
      const saved = S.saveSong(pendingMidiSong);
      pendingMidiSong = null;
      closeModal('modal-midi-preview');
      renderLibrary();
      openSongInPlay(saved);
    });

    $('file-json-input').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const txt = await file.text();
        const song = S.importSongJson(txt);
        const saved = S.saveSong(song);
        closeModal('modal-add');
        renderLibrary();
        showToast(`Importato "${saved.title}"!`);
      } catch (err) {
        showToast(`Errore JSON: ${err.message}`, 3500);
      }
    });

    // Editor events
    $('btn-editor-back').addEventListener('click', () => {
      renderLibrary();
      showView('view-home');
    });
    document.querySelectorAll('[data-ed-hand]').forEach((btn) => {
      btn.addEventListener('click', () => {
        editorHand = btn.dataset.edHand;
        document.querySelectorAll('[data-ed-hand]').forEach((b) => b.classList.toggle('active', b === btn));
        $('ed-hand-label').textContent = editorHand === 'left' ? 'Mano Sinistra' : 'Mano Destra';
      });
    });
    document.querySelectorAll('[data-dur]').forEach((btn) => {
      btn.addEventListener('click', () => {
        editorDuration = parseFloat(btn.dataset.dur) || 1;
        document.querySelectorAll('[data-dur]').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });
    $('btn-insert-rest').addEventListener('click', () => insertEditorToken('P'));
    $('btn-insert-bar').addEventListener('click', () => insertEditorToken('|'));
    $('ed-rh').addEventListener('input', updateEditorStats);
    $('ed-lh').addEventListener('input', updateEditorStats);
    $('ed-bpm').addEventListener('input', updateEditorStats);
    $('btn-ed-preview').addEventListener('click', toggleEditorPreview);
    $('btn-ed-clear').addEventListener('click', () => {
      stopPreview();
      $('ed-rh').value = '';
      $('ed-lh').value = '';
      $('ed-lyrics').value = '';
      updateEditorStats();
    });
    const saveOnly = () => {
      const song = buildSongFromEditor();
      if (!song) return null;
      const saved = S.saveSong(song);
      editingSongId = saved.id;
      renderLibrary();
      showToast(`Salvato "${saved.title}"!`);
      return saved;
    };
    $('btn-ed-save').addEventListener('click', saveOnly);
    const saveAndPlay = () => {
      const saved = saveOnly();
      if (saved) openSongInPlay(saved);
    };
    $('btn-editor-save-play').addEventListener('click', saveAndPlay);
    $('btn-ed-save-play-bottom').addEventListener('click', saveAndPlay);

    // Play topbar events
    $('btn-play-back').addEventListener('click', () => {
      renderLibrary();
      showView('view-home');
    });
    $('btn-play-toggle').addEventListener('click', () => {
      engine.togglePlay();
      resetTopbarFadeTimer();
    });
    $('btn-play-restart').addEventListener('click', () => {
      engine.restart();
      showTopbar();
    });
    $('play-seek').addEventListener('input', (e) => {
      engine.seek(parseFloat(e.target.value));
      resetTopbarFadeTimer();
    });
    $('play-reveal-handle').addEventListener('click', showTopbar);
    $('btn-dismiss-rotate').addEventListener('click', () => {
      rotateDismissed = true;
      updateRotateHint();
    });
    window.addEventListener('resize', updateRotateHint);

    document.querySelectorAll('.mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        prefs = S.savePrefs({ mode: btn.dataset.mode });
        applyPrefsToUiAndEngine();
        resetTopbarFadeTimer();
      });
    });

    $('play-speed').addEventListener('change', (e) => {
      prefs = S.savePrefs({ speed: parseFloat(e.target.value) || 1 });
      engine.setSpeed(prefs.speed);
      resetTopbarFadeTimer();
    });

    // Drawer toggle & mixer sliders
    $('btn-drawer-toggle').addEventListener('click', () => {
      $('play-drawer').classList.toggle('hidden');
      showTopbar();
    });
    $('btn-drawer-close').addEventListener('click', () => {
      $('play-drawer').classList.add('hidden');
      resetTopbarFadeTimer();
    });

    const wireVol = (id, outId, prefKey, setter) => {
      $(id).addEventListener('input', (e) => {
        const val = parseFloat(e.target.value) || 0;
        $(outId).textContent = `${Math.round(val * 100)}%`;
        prefs = S.savePrefs({ [prefKey]: val });
        setter(val);
      });
    };
    wireVol('vol-guide', 'vol-guide-val', 'guideVolume', (v) => audio.setGuideVolume(v));
    wireVol('vol-user', 'vol-user-val', 'userVolume', (v) => audio.setUserVolume(v));
    wireVol('vol-metro', 'vol-metro-val', 'metroVolume', (v) => audio.setMetronomeVolume(v));
    wireVol('vol-karaoke', 'vol-karaoke-val', 'karaokeVolume', (v) => {
      if (v > 0.001) lastVoiceVol = v;
      audio.setKaraokeVolume(v);
      updateVoiceButton();
    });
    $('btn-voice-toggle').addEventListener('click', () => {
      const cur = prefs.karaokeVolume !== undefined ? prefs.karaokeVolume : 0.30;
      const next = cur > 0.001 ? 0 : (lastVoiceVol > 0.001 ? lastVoiceVol : 0.30);
      prefs = S.savePrefs({ karaokeVolume: next });
      audio.setKaraokeVolume(next);
      $('vol-karaoke').value = next;
      $('vol-karaoke-val').textContent = `${Math.round(next * 100)}%`;
      updateVoiceButton();
      resetTopbarFadeTimer();
    });
    $('karaoke-offset').addEventListener('input', (e) => {
      const ms = parseInt(e.target.value, 10) || 0;
      $('karaoke-offset-val').textContent = `${ms}ms`;
      engine.setKaraokeOffset(ms);
      if (currentSong && currentSong.karaokeAudio) {
        currentSong.karaokeAudio.offsetMs = ms;
        if (!String(currentSong.id).startsWith('demo-')) S.saveSong(currentSong);
      }
    });

    const wireOptGroup = (id, prefKey) => {
      $(id).querySelectorAll('.opt-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const val = btn.dataset.val;
          prefs = S.savePrefs({ [prefKey]: val });
          markOptGroup(id, val);
          engine.setOptions({ [prefKey]: val });
        });
      });
    };
    wireOptGroup('opt-hand', 'handFilter');
    wireOptGroup('opt-range', 'rangePreset');
    wireOptGroup('opt-labels', 'labelStyle');
    wireOptGroup('opt-colors', 'colorMode');

    $('opt-countin').addEventListener('change', (e) => {
      prefs = S.savePrefs({ countIn: e.target.checked });
      engine.setOptions({ countIn: e.target.checked });
    });

    const handleMicClick = async () => {
      audio.unlock();
      const res = await engine.toggleMic();
      if (res.ok) {
        prefs = S.savePrefs({ preferMic: !!res.active });
        engine.setOptions({ preferMic: !!res.active });
      }
      updateMicCta();
      showToast(res.message, res.ok ? 2400 : 3800);
      resetTopbarFadeTimer();
    };
    $('btn-mic-toggle').addEventListener('click', handleMicClick);
    $('btn-drawer-mic').addEventListener('click', handleMicClick);
    $('btn-mic-cta').addEventListener('click', handleMicClick);
    $('btn-mic-cta-close').addEventListener('click', () => {
      micCtaDismissed = true;
      updateMicCta();
    });
    $('btn-fullscreen').addEventListener('click', toggleFullscreen);
    $('btn-drawer-fullscreen').addEventListener('click', toggleFullscreen);
    document.addEventListener('fullscreenchange', updateFullscreenButton);
    document.addEventListener('webkitfullscreenchange', updateFullscreenButton);

    $('mic-sens').addEventListener('input', (e) => {
      const val = parseFloat(e.target.value) || 1;
      $('mic-sens-val').textContent = `${Math.round(val * 100)}%`;
      prefs = S.savePrefs({ micSensitivity: val });
      engine.setMicOptions({ sensitivity: val });
    });
    $('opt-mic-echo').addEventListener('change', (e) => {
      prefs = S.savePrefs({ micEchoCancel: e.target.checked });
      engine.setMicOptions({ echoCancel: e.target.checked });
      if (engine.isMicActive()) {
        showToast('Riattiva il microfono per applicare la riduzione eco.', 2800);
      }
    });

    $('btn-connect-midi').addEventListener('click', async () => {
      const res = await engine.connectMidi();
      showToast(res.message, 3200);
    });

    // Summary modal
    $('btn-sum-home').addEventListener('click', () => {
      closeModal('modal-summary');
      renderLibrary();
      showView('view-home');
    });
    $('btn-sum-replay').addEventListener('click', () => {
      closeModal('modal-summary');
      engine.restart();
      engine.play();
    });
    $('btn-sum-slower').addEventListener('click', () => {
      closeModal('modal-summary');
      const slower = Math.max(0.5, +(prefs.speed - 0.15).toFixed(2));
      prefs = S.savePrefs({ speed: slower });
      applyPrefsToUiAndEngine();
      engine.restart();
      engine.play();
      showToast(`Velocità impostata a ${Math.round(slower * 100)}%`);
    });
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (location.protocol !== 'https:' && location.protocol !== 'http:') return;
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  function init() {
    initPlayController();
    buildMiniKeyboard();
    bindEvents();
    renderLibrary();
    registerServiceWorker();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window);
