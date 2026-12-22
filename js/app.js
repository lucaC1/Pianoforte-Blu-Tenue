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
    const badgeClass = isDemo ? 'badge-demo' : (song.sourceType === 'midi' ? 'badge-midi' : 'badge-manual');
    const badgeText = isDemo ? (song.level || 'Demo') : (song.sourceType === 'midi' ? 'MIDI' : 'Manuale');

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
    $('opt-countin').checked = !!prefs.countIn;
    $('mic-sens').value = prefs.micSensitivity;
    $('mic-sens-val').textContent = `${Math.round(prefs.micSensitivity * 100)}%`;
    $('opt-mic-echo').checked = !!prefs.micEchoCancel;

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
      onComplete(stats) {
        if (currentSong) S.saveStats(currentSong.id, stats);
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

  /* ==================== WIRING EVENTI ==================== */
  function bindEvents() {
    // Home buttons
    $('btn-open-add').addEventListener('click', () => openModal('modal-add'));
    $('btn-empty-add').addEventListener('click', () => openModal('modal-add'));

    // Modal closes
    document.querySelectorAll('[data-close-modal]').forEach((el) => {
      el.addEventListener('click', () => closeModal(el.dataset.closeModal));
    });

    // Add modal actions
    $('add-manual').addEventListener('click', () => {
      closeModal('modal-add');
      openEditorForSong(null);
    });
    $('add-midi').addEventListener('click', () => $('file-midi-input').click());
    $('add-json').addEventListener('click', () => $('file-json-input').click());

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
