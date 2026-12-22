(function (global) {
  'use strict';

  const PBT = global.PianoBluTenue = global.PianoBluTenue || {};
  const M = PBT.music;

  const PC_KEY_MAP = {
    a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14, p: 15
  };

  class PlayEngine {
    constructor(renderer, audio, callbacks = {}) {
      this.renderer = renderer;
      this.audio = audio;
      this.cb = callbacks;

      this.song = null;
      this.duration = 0;
      this.mode = 'wait';
      this.speed = 1;
      this.handFilter = 'both';
      this.countInEnabled = false;

      this.isPlaying = false;
      this.songTime = 0;
      this.anchorSongTime = 0;
      this.anchorClockTime = 0;
      this.rafId = null;

      this.steps = []; // grouped Wait steps for active practice hand
      this.stepIndex = 0;
      this.waitingMidis = new Set();
      this.matchedInCurrentStep = new Set();
      this.pressedMidis = new Set();
      this.activePointers = new Map(); // pointerId -> midi
      this.activePcKeys = new Map(); // key -> midi
      this.pcOctaveBase = 60; // C4 (Do4)

      this.playedGuideIdx = new Set();
      this.scoredNoteIds = new Set();
      this.correctCount = 0;
      this.wrongCount = 0;
      this.combo = 0;
      this.maxCombo = 0;
      this.lastBeatIndex = -1;
      this.lastLyricText = '';
      this.lastReportedSec = -1;
      this.karaokeOffsetMs = 0;
      this.wasWaitingKaraoke = false;
      this.countInTimer = null;
      this.wakeLock = null;
      this.midiAccess = null;
      this.midiConnected = false;
      this.mic = PBT.MicDetector ? new PBT.MicDetector({
        onNoteOn: (midi, vel) => this.handleUserNoteOn(midi, vel, 'mic'),
        onNoteOff: (midi) => this.handleUserNoteOff(midi, 'mic'),
        onLevel: (lvl) => { if (this.cb.onMicLevel) this.cb.onMicLevel(lvl); },
        onStateChange: (active, calibrating) => { if (this.cb.onMicState) this.cb.onMicState(active, calibrating); },
        onHeard: (midi) => { if (this.cb.onMicHeard) this.cb.onMicHeard(midi); },
        onLiveKey: (midi) => { if (this.renderer) this.renderer.spawnHitEffect(midi, '#C084FC'); }
      }) : null;

      this.bindInputs();
      this.startLoop();
    }

    bindInputs() {
      const canvas = this.renderer.canvas;

      this.onPointerDown = (e) => {
        this.audio.unlock();
        const rect = canvas.getBoundingClientRect();
        const midi = this.renderer.getMidiAtPoint(e.clientX - rect.left, e.clientY - rect.top);
        if (midi === null) {
          if (this.cb.onCanvasTap) this.cb.onCanvasTap();
          return;
        }
        e.preventDefault();
        try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
        this.activePointers.set(e.pointerId, midi);
        this.handleUserNoteOn(midi, 0.85, 'touch');
      };

      this.onPointerMove = (e) => {
        if (!this.activePointers.has(e.pointerId)) return;
        const rect = canvas.getBoundingClientRect();
        const midi = this.renderer.getMidiAtPoint(e.clientX - rect.left, e.clientY - rect.top);
        const prev = this.activePointers.get(e.pointerId);
        if (midi !== prev) {
          if (prev !== undefined) this.handleUserNoteOff(prev, 'touch');
          if (midi !== null) {
            this.activePointers.set(e.pointerId, midi);
            this.handleUserNoteOn(midi, 0.82, 'touch');
          } else {
            this.activePointers.delete(e.pointerId);
          }
        }
      };

      const endPointer = (e) => {
        const midi = this.activePointers.get(e.pointerId);
        if (midi !== undefined) {
          this.activePointers.delete(e.pointerId);
          this.handleUserNoteOff(midi, 'touch');
        }
      };
      this.onPointerUp = endPointer;
      this.onPointerCancel = endPointer;

      this.onKeyDown = (e) => {
        if (!this.active) return;
        const tag = (e.target && e.target.tagName) || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        if (e.repeat) return;
        const key = e.key.toLowerCase();
        if (key === ' ') {
          e.preventDefault();
          this.togglePlay();
          return;
        }
        if (key === 'z') {
          this.pcOctaveBase = Math.max(36, this.pcOctaveBase - 12);
          if (this.cb.onStatus) this.cb.onStatus(`Tastiera PC: base ${M.midiToName(this.pcOctaveBase, 'it', true)}`, 'good');
          return;
        }
        if (key === 'x') {
          this.pcOctaveBase = Math.min(84, this.pcOctaveBase + 12);
          if (this.cb.onStatus) this.cb.onStatus(`Tastiera PC: base ${M.midiToName(this.pcOctaveBase, 'it', true)}`, 'good');
          return;
        }
        if (Object.prototype.hasOwnProperty.call(PC_KEY_MAP, key)) {
          this.audio.unlock();
          const midi = this.pcOctaveBase + PC_KEY_MAP[key];
          this.activePcKeys.set(key, midi);
          this.handleUserNoteOn(midi, 0.85, 'keyboard');
        }
      };

      this.onKeyUp = (e) => {
        const key = e.key.toLowerCase();
        const midi = this.activePcKeys.get(key);
        if (midi !== undefined) {
          this.activePcKeys.delete(key);
          this.handleUserNoteOff(midi, 'keyboard');
        }
      };

      this.onResize = () => {
        this.renderer.resize();
      };

      this.onVisibility = () => {
        if (document.visibilityState === 'visible' && this.active && this.isPlaying) {
          this.requestWakeLock();
        }
      };

      canvas.addEventListener('pointerdown', this.onPointerDown);
      canvas.addEventListener('pointermove', this.onPointerMove);
      canvas.addEventListener('pointerup', this.onPointerUp);
      canvas.addEventListener('pointercancel', this.onPointerCancel);
      global.addEventListener('keydown', this.onKeyDown);
      global.addEventListener('keyup', this.onKeyUp);
      global.addEventListener('resize', this.onResize);
      document.addEventListener('visibilitychange', this.onVisibility);
    }

    setActive(flag) {
      this.active = !!flag;
      if (this.active) {
        this.renderer.resize();
        this.requestWakeLock();
      } else {
        this.pause();
        this.stopMic();
        this.audio.stopAll();
        this.releaseWakeLock();
      }
    }

    async loadSong(song) {
      this.song = song;
      this.duration = M.getSongDuration(song);
      this.karaokeOffsetMs = (song && song.karaokeAudio && Number(song.karaokeAudio.offsetMs)) || 0;
      this.audio.clearKaraoke();
      this.renderer.updateRange(song);
      this.rebuildSteps();
      this.resetPlaybackState();
      if (this.cb.onTime) this.cb.onTime(0, this.duration);
      this.updateLyric(0);

      let hasKaraoke = false;
      if (song && song.karaokeAudio) {
        if (song.karaokeAudio.blobKey && PBT.idbStore) {
          const blob = await PBT.idbStore.getAudio(song.karaokeAudio.blobKey);
          if (blob && this.song === song) {
            hasKaraoke = this.audio.loadKaraokeBlob(blob);
          }
        } else if (song.karaokeAudio.url && this.song === song) {
          hasKaraoke = this.audio.loadKaraokeUrl(song.karaokeAudio.url);
        }
      }
      if (this.cb.onKaraokeState) this.cb.onKaraokeState(hasKaraoke, this.karaokeOffsetMs);
    }

    setKaraokeOffset(ms) {
      this.karaokeOffsetMs = Math.max(-1000, Math.min(1000, Number(ms) || 0));
      if (this.isPlaying && this.waitingMidis.size === 0) {
        this.audio.syncKaraokeTime(this.songTime, this.speed, this.karaokeOffsetMs);
      }
    }

    setOptions(opts) {
      const handChanged = opts.handFilter !== undefined && opts.handFilter !== this.handFilter;
      if (opts.handFilter !== undefined) this.handFilter = opts.handFilter;
      if (opts.countIn !== undefined) this.countInEnabled = !!opts.countIn;
      if (opts.preferMic !== undefined) this.preferMic = !!opts.preferMic;
      this.renderer.setOptions(opts);
      if (opts.rangePreset !== undefined && this.song) {
        this.renderer.updateRange(this.song);
      }
      if (handChanged && this.song) {
        this.rebuildSteps();
        this.syncStepIndexToTime(this.songTime);
      }
    }

    setMode(mode) {
      this.mode = mode === 'flow' ? 'flow' : 'wait';
      if (this.mode === 'flow') {
        this.waitingMidis.clear();
        if (this.cb.onStatus) this.cb.onStatus('', '');
      }
      this.reanchorClock();
    }

    setSpeed(rate) {
      const clamped = Math.max(0.25, Math.min(1.5, Number(rate) || 1));
      this.speed = clamped;
      this.reanchorClock();
      if (this.isPlaying && this.waitingMidis.size === 0) {
        this.audio.syncKaraokeTime(this.songTime, this.speed, this.karaokeOffsetMs);
      }
    }

    rebuildSteps() {
      this.steps = [];
      if (!this.song || !this.song.notes) return;
      const relevant = this.song.notes
        .filter((n) => this.handFilter === 'both' || n.hand === this.handFilter)
        .sort((a, b) => a.time - b.time || a.midi - b.midi);

      for (const n of relevant) {
        const last = this.steps[this.steps.length - 1];
        if (last && Math.abs(n.time - last.time) <= 0.045) {
          last.notes.push(n);
          last.midis.add(n.midi);
        } else {
          this.steps.push({ time: n.time, notes: [n], midis: new Set([n.midi]) });
        }
      }
    }

    resetPlaybackState() {
      this.cancelCountIn();
      this.isPlaying = false;
      this.songTime = 0;
      this.stepIndex = 0;
      this.waitingMidis.clear();
      this.matchedInCurrentStep.clear();
      this.playedGuideIdx.clear();
      this.scoredNoteIds.clear();
      this.correctCount = 0;
      this.wrongCount = 0;
      this.combo = 0;
      this.maxCombo = 0;
      this.lastBeatIndex = -1;
      this.lastLyricText = '';
      this.wasWaitingKaraoke = false;
      this.audio.pauseKaraokeSmooth();
      this.audio.stopAll();
      if (this.cb.onPlayState) this.cb.onPlayState(false);
      if (this.cb.onStatus) this.cb.onStatus('', '');
    }

    syncStepIndexToTime(sec) {
      this.stepIndex = 0;
      while (this.stepIndex < this.steps.length && this.steps[this.stepIndex].time < sec - 0.03) {
        this.stepIndex++;
      }
      this.waitingMidis.clear();
      this.matchedInCurrentStep.clear();
      this.playedGuideIdx.clear();
      if (this.song && this.song.notes) {
        for (let i = 0; i < this.song.notes.length; i++) {
          if (this.song.notes[i].time < sec - 0.02) {
            this.playedGuideIdx.add(i);
          }
        }
      }
      this.lastBeatIndex = -1;
    }

    reanchorClock() {
      this.anchorSongTime = this.songTime;
      this.anchorClockTime = this.audio.getCurrentTime();
    }

    cancelCountIn() {
      if (this.countInTimer) {
        clearTimeout(this.countInTimer);
        this.countInTimer = null;
      }
      if (this.cb.onCountIn) this.cb.onCountIn(null);
    }

    play() {
      if (!this.song) return;
      this.audio.unlock();
      if (this.songTime >= this.duration - 0.05 && this.duration > 0) {
        this.resetPlaybackState();
      }
      if (this.preferMic && this.mode === 'wait' && !this.isMicActive()) {
        this.startMic();
      }
      this.requestWakeLock();

      if (this.countInEnabled && this.songTime < 0.05 && !this.isPlaying) {
        this.runCountIn(() => this.startPlayingNow());
        return;
      }
      this.startPlayingNow();
    }

    runCountIn(onDone) {
      this.cancelCountIn();
      let left = 3;
      const tick = () => {
        if (left <= 0) {
          if (this.cb.onCountIn) this.cb.onCountIn(null);
          onDone();
          return;
        }
        if (this.cb.onCountIn) this.cb.onCountIn(left);
        this.audio.playMetronomeClick(left === 1, Math.max(0.45, this.audio.metroVol));
        left--;
        this.countInTimer = setTimeout(tick, Math.round((60 / (this.song.bpm || 100)) * 1000 / this.speed));
      };
      tick();
    }

    startPlayingNow() {
      this.isPlaying = true;
      this.reanchorClock();
      if (this.waitingMidis.size === 0) {
        this.audio.playKaraokeAt(this.songTime, this.speed, this.karaokeOffsetMs);
      }
      if (this.cb.onPlayState) this.cb.onPlayState(true);
    }

    pause() {
      this.cancelCountIn();
      this.isPlaying = false;
      this.audio.pauseKaraokeSmooth();
      this.audio.stopAll();
      if (this.cb.onPlayState) this.cb.onPlayState(false);
    }

    togglePlay() {
      if (this.isPlaying || this.countInTimer) this.pause();
      else this.play();
    }

    restart() {
      this.resetPlaybackState();
      if (this.cb.onTime) this.cb.onTime(0, this.duration);
      this.updateLyric(0);
    }

    seek(sec) {
      const clamped = Math.max(0, Math.min(this.duration, Number(sec) || 0));
      this.songTime = clamped;
      this.syncStepIndexToTime(clamped);
      this.reanchorClock();
      if (this.isPlaying && this.waitingMidis.size === 0) {
        this.audio.playKaraokeAt(this.songTime, this.speed, this.karaokeOffsetMs);
      }
      if (this.cb.onTime) this.cb.onTime(this.songTime, this.duration);
      this.updateLyric(this.songTime);
    }

    handleUserNoteOn(midi, velocity = 0.85, source = 'touch') {
      this.pressedMidis.add(midi);
      // Avoid audio feedback loop: when listening via mic the real piano already sounds!
      if (source !== 'mic') {
        this.audio.noteOn(midi, velocity, 'user');
      }

      if (!this.song) return;

      if (this.mode === 'wait' && this.stepIndex < this.steps.length) {
        const step = this.steps[this.stepIndex];
        const diff = step.time - this.songTime;
        const canAccept = this.waitingMidis.size > 0 || diff <= 0.22;

        if (canAccept) {
          if (step.midis.has(midi)) {
            this.matchedInCurrentStep.add(midi);
            this.waitingMidis.delete(midi);
            this.renderer.spawnHitEffect(midi, source === 'mic' ? '#E9D5FF' : '#7DD3FC');
            if (!this.scoredNoteIds.has(`${this.stepIndex}_${midi}`)) {
              this.scoredNoteIds.add(`${this.stepIndex}_${midi}`);
              this.correctCount++;
              this.combo++;
              if (this.combo > this.maxCombo) this.maxCombo = this.combo;
            }
            if (this.cb.onStatus) this.cb.onStatus(`Giusto! ${M.midiToName(midi, 'it', true)}`, 'good');

            // Advance immediately once all notes in the chord/step are matched
            if (this.matchedInCurrentStep.size >= step.midis.size) {
              this.stepIndex++;
              this.matchedInCurrentStep.clear();
              this.waitingMidis.clear();
              if (this.isPlaying) {
                this.reanchorClock();
                this.audio.playKaraokeAt(this.songTime, this.speed, this.karaokeOffsetMs);
              }
            } else if (this.waitingMidis.size > 0) {
              this.announceWaiting();
            }
          } else if (source !== 'mic') {
            // Only flash red errors on deterministic touch/MIDI/PC input (avoids noisy harmonic false alarms on acoustic mic)
            this.wrongCount++;
            this.combo = 0;
            this.renderer.triggerErrorFlash(midi);
            if (this.cb.onStatus) {
              this.cb.onStatus(`Premuto ${M.midiToName(midi, 'it', true)} — serve ${this.formatWaitingNames(step.midis)}`, 'err');
            }
          }
        }
        return;
      }

      if (this.mode === 'flow') {
        // Check closest un-scored note within +-220ms
        let matched = null;
        let bestDist = 0.22;
        for (const n of this.song.notes) {
          if (this.handFilter !== 'both' && n.hand !== this.handFilter) continue;
          if (n.midi !== midi || this.scoredNoteIds.has(n.id)) continue;
          const dist = Math.abs(n.time - this.songTime);
          if (dist < bestDist) {
            bestDist = dist;
            matched = n;
          }
        }
        if (matched) {
          this.scoredNoteIds.add(matched.id);
          this.correctCount++;
          this.combo++;
          if (this.combo > this.maxCombo) this.maxCombo = this.combo;
          this.renderer.spawnHitEffect(midi, bestDist <= 0.09 ? '#34D399' : '#7DD3FC');
          if (this.cb.onStatus) {
            const label = bestDist <= 0.09 ? 'Perfetto!' : 'Bene!';
            this.cb.onStatus(`${label}  Combo ×${this.combo}`, 'good');
          }
        } else if (source !== 'mic') {
          this.wrongCount++;
          this.combo = 0;
          this.renderer.triggerErrorFlash(midi);
        }
      }
      void source;
    }

    handleUserNoteOff(midi, source = 'touch') {
      this.pressedMidis.delete(midi);
      if (source !== 'mic') {
        this.audio.noteOff(midi);
      }
    }

    formatWaitingNames(midiSet) {
      return [...midiSet].sort((a, b) => a - b).map((m) => M.midiToName(m, 'it', true)).join(' + ');
    }

    announceWaiting() {
      if (this.waitingMidis.size > 0 && this.cb.onStatus) {
        this.cb.onStatus(`In attesa: ${this.formatWaitingNames(this.waitingMidis)}`, 'wait');
      }
    }

    updateLyric(sec) {
      const lyrics = this.song && this.song.lyrics;
      if (!lyrics || !lyrics.length) {
        if (this.lastLyricText !== '' && this.cb.onLyric) {
          this.lastLyricText = '';
          this.cb.onLyric('');
        }
        return;
      }
      let current = '';
      for (let i = 0; i < lyrics.length; i++) {
        if (lyrics[i].time <= sec + 0.15) current = lyrics[i].text;
        else break;
      }
      if (current !== this.lastLyricText && this.cb.onLyric) {
        this.lastLyricText = current;
        this.cb.onLyric(current);
      }
    }

    tick() {
      if (this.song && this.isPlaying) {
        const now = this.audio.getCurrentTime();
        const isWaiting = this.mode === 'wait' && this.waitingMidis.size > 0;

        if (!isWaiting) {
          const nextTime = this.anchorSongTime + Math.max(0, now - this.anchorClockTime) * this.speed;

          // WAIT MODE freeze check
          if (this.mode === 'wait' && this.stepIndex < this.steps.length) {
            const step = this.steps[this.stepIndex];
            if (nextTime >= step.time) {
              // Check which notes in the step still need to be pressed
              for (const m of step.midis) {
                if (!this.matchedInCurrentStep.has(m)) {
                  this.waitingMidis.add(m);
                }
              }
              if (this.waitingMidis.size > 0) {
                this.songTime = step.time;
                this.anchorSongTime = step.time;
                this.anchorClockTime = now;
                this.audio.pauseKaraokeSmooth();
                this.wasWaitingKaraoke = true;
                this.announceWaiting();
              } else {
                this.stepIndex++;
                this.matchedInCurrentStep.clear();
                this.songTime = nextTime;
              }
            } else {
              this.songTime = nextTime;
            }
          } else {
            this.songTime = nextTime;
          }
          if (this.wasWaitingKaraoke && this.waitingMidis.size === 0) {
            this.wasWaitingKaraoke = false;
            this.audio.playKaraokeAt(this.songTime, this.speed, this.karaokeOffsetMs);
          } else {
            this.audio.syncKaraokeTime(this.songTime, this.speed, this.karaokeOffsetMs);
          }
        } else {
          this.audio.pauseKaraokeSmooth();
          this.wasWaitingKaraoke = true;
        }

        // Play guide piano notes (in Wait mode, skip the paused practice-hand step)
        if (this.song.notes) {
          for (let i = 0; i < this.song.notes.length; i++) {
            if (this.playedGuideIdx.has(i)) continue;
            const n = this.song.notes[i];
            if (n.time > this.songTime + 0.01) break;
            this.playedGuideIdx.add(i);
            const isPracticeHand = this.handFilter === 'both' || n.hand === this.handFilter;
            if (this.mode === 'wait' && isPracticeHand) {
              // Don't spoil the waiting note while waiting
              continue;
            }
            this.audio.playNote(n.midi, n.duration / this.speed, n.velocity, 'guide');
          }
        }

        // Metronome clicks
        if (this.audio.metroVol > 0.01 && this.song.bpm && !isWaiting) {
          const beatSec = 60 / this.song.bpm;
          const beatIdx = Math.floor(this.songTime / beatSec);
          if (beatIdx > this.lastBeatIndex && beatIdx >= 0) {
            this.lastBeatIndex = beatIdx;
            const beatsPerBar = (this.song.timeSignature && this.song.timeSignature.numerator) || 4;
            this.audio.playMetronomeClick(beatIdx % beatsPerBar === 0);
          }
        }

        // Update UI time ~20Hz
        if (Math.abs(this.songTime - this.lastReportedSec) >= 0.05) {
          this.lastReportedSec = this.songTime;
          if (this.cb.onTime) this.cb.onTime(this.songTime, this.duration);
          this.updateLyric(this.songTime);
        }

        // Song completed
        if (this.duration > 0 && this.songTime >= this.duration + 0.35 && this.waitingMidis.size === 0) {
          this.pause();
          const totalPracticeNotes = this.song.notes
            ? this.song.notes.filter((n) => this.handFilter === 'both' || n.hand === this.handFilter).length
            : 0;
          const attempts = this.correctCount + this.wrongCount;
          const accuracy = attempts > 0
            ? Math.round((this.correctCount / attempts) * 100)
            : 100;
          if (this.cb.onComplete) {
            this.cb.onComplete({
              correct: this.correctCount,
              total: totalPracticeNotes,
              wrong: this.wrongCount,
              accuracy,
              maxCombo: this.maxCombo,
              mode: this.mode
            });
          }
        }
      }

      if (this.mic) {
        this.mic.setExpectedMidis(this.mode === 'wait' && this.waitingMidis.size > 0 ? this.waitingMidis : null);
      }

      if (this.active) {
        this.renderer.render({
          song: this.song,
          songTime: this.songTime,
          pressedMidis: this.pressedMidis,
          waitingMidis: this.waitingMidis,
          lookAheadSec: this.song && this.song.bpm ? Math.max(2.0, Math.min(3.6, 300 / this.song.bpm)) : 2.6
        });
      }
    }

    startLoop() {
      const loop = () => {
        this.tick();
        this.rafId = requestAnimationFrame(loop);
      };
      this.rafId = requestAnimationFrame(loop);
    }

    isMidiSupported() {
      return typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function';
    }

    isMidiConnected() {
      return this.midiConnected;
    }

    async connectMidi() {
      if (!this.isMidiSupported()) {
        return { ok: false, message: 'Web MIDI non supportato su questo browser (su iPhone/iPad usa microfono in Fase 2 o touch).' };
      }
      try {
        this.midiAccess = await navigator.requestMIDIAccess();
        const bindAll = () => {
          let count = 0;
          for (const input of this.midiAccess.inputs.values()) {
            count++;
            input.onmidimessage = (msg) => {
              if (!msg.data || msg.data.length < 2) return;
              const status = msg.data[0] & 0xf0;
              const midi = msg.data[1];
              const vel = msg.data.length > 2 ? msg.data[2] : 0;
              if (status === 0x90 && vel > 0) {
                this.handleUserNoteOn(midi, vel / 127, 'midi');
              } else if (status === 0x80 || (status === 0x90 && vel === 0)) {
                this.handleUserNoteOff(midi, 'midi');
              }
            };
          }
          this.midiConnected = count > 0;
          if (this.cb.onMidiChange) this.cb.onMidiChange(count);
        };
        bindAll();
        this.midiAccess.onstatechange = bindAll;
        return {
          ok: true,
          message: this.midiConnected ? 'Tastiera MIDI collegata!' : 'Nessuna tastiera MIDI trovata: collega via USB o Bluetooth.'
        };
      } catch (err) {
        return { ok: false, message: `Accesso MIDI negato: ${err.message}` };
      }
    }

    async requestWakeLock() {
      if (!('wakeLock' in navigator) || !navigator.wakeLock) return;
      try {
        if (!this.wakeLock) {
          this.wakeLock = await navigator.wakeLock.request('screen');
          this.wakeLock.addEventListener('release', () => { this.wakeLock = null; });
        }
      } catch (_) {}
    }

    releaseWakeLock() {
      if (this.wakeLock) {
        this.wakeLock.release().catch(() => {});
        this.wakeLock = null;
      }
    }

    isMicActive() {
      return !!(this.mic && this.mic.isActive());
    }

    setMicOptions(opts) {
      if (this.mic) this.mic.setOptions(opts);
    }

    async startMic() {
      if (!this.mic) {
        return { ok: false, message: 'Modulo microfono non disponibile.' };
      }
      return this.mic.start();
    }

    stopMic() {
      if (this.mic) this.mic.stop();
    }

    async toggleMic() {
      if (this.isMicActive()) {
        this.stopMic();
        return { ok: true, active: false, message: 'Microfono disattivato.' };
      }
      const res = await this.startMic();
      return { ...res, active: !!res.ok };
    }

    getState() {
      return {
        isPlaying: this.isPlaying,
        songTime: this.songTime,
        duration: this.duration,
        mode: this.mode,
        speed: this.speed,
        micActive: this.isMicActive(),
        waitingMidis: [...this.waitingMidis]
      };
    }

    destroy() {
      if (this.rafId) cancelAnimationFrame(this.rafId);
      this.stopMic();
      this.releaseWakeLock();
      this.audio.stopAll();
    }
  }

  PBT.PlayEngine = PlayEngine;
})(window);
