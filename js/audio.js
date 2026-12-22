(function (global) {
  'use strict';

  const PBT = global.PianoBluTenue = global.PianoBluTenue || {};
  const M = PBT.music;

  class AudioEngine {
    constructor() {
      this.ctx = null;
      this.master = null;
      this.guideGain = null;
      this.userGain = null;
      this.metroGain = null;
      this.karaokeGain = null;
      this.karaokeEl = null;
      this.karaokeSrcNode = null;
      this.karaokeUrl = null;
      this.karaokeIsObjectUrl = false;
      this.karaokeLoaded = false;
      this.karaokePauseTimer = null;
      this.activeVoices = new Map(); // midi -> { stop() }
      this.guideVol = 0.75;
      this.userVol = 0.9;
      this.metroVol = 0;
      this.karaokeVol = 0.30;
    }

    ensureContext() {
      if (this.ctx) return this.ctx;
      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();

      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.value = -16;
      compressor.knee.value = 18;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.16;

      this.master = this.ctx.createGain();
      this.master.gain.value = 0.92;

      this.guideGain = this.ctx.createGain();
      this.guideGain.gain.value = this.guideVol;

      this.userGain = this.ctx.createGain();
      this.userGain.gain.value = this.userVol;

      this.metroGain = this.ctx.createGain();
      this.metroGain.gain.value = 1.0;

      this.karaokeGain = this.ctx.createGain();
      this.karaokeGain.gain.value = this.karaokeVol;

      this.guideGain.connect(compressor);
      this.userGain.connect(compressor);
      this.metroGain.connect(compressor);
      this.karaokeGain.connect(this.master);
      compressor.connect(this.master);
      this.master.connect(this.ctx.destination);

      return this.ctx;
    }

    unlock() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      // iOS silent buffer unlock safeguard
      try {
        const buffer = ctx.createBuffer(1, 1, 22050);
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.connect(ctx.destination);
        src.start(0);
      } catch (_) {}
    }

    getCurrentTime() {
      if (this.ctx && this.ctx.state === 'running') {
        return this.ctx.currentTime;
      }
      return performance.now() / 1000;
    }

    hasRunningClock() {
      return !!(this.ctx && this.ctx.state === 'running');
    }

    setGuideVolume(v) {
      this.guideVol = Math.max(0, Math.min(1, Number(v) || 0));
      if (this.guideGain && this.ctx) {
        this.guideGain.gain.setTargetAtTime(this.guideVol, this.ctx.currentTime, 0.015);
      }
    }

    setUserVolume(v) {
      this.userVol = Math.max(0, Math.min(1, Number(v) || 0));
      if (this.userGain && this.ctx) {
        this.userGain.gain.setTargetAtTime(this.userVol, this.ctx.currentTime, 0.015);
      }
    }

    setMetronomeVolume(v) {
      this.metroVol = Math.max(0, Math.min(1, Number(v) || 0));
    }

    setKaraokeVolume(v) {
      this.karaokeVol = Math.max(0, Math.min(1, Number(v) || 0));
      if (this.karaokeGain && this.ctx && this.karaokeSrcNode) {
        this.karaokeGain.gain.setTargetAtTime(this.karaokeVol, this.ctx.currentTime, 0.015);
      } else if (this.karaokeEl) {
        this.karaokeEl.volume = this.karaokeVol;
      }
    }

    attachKaraokeElement(srcUrl, isObjectUrl) {
      this.clearKaraoke();
      if (!srcUrl) return false;
      this.karaokeUrl = srcUrl;
      this.karaokeIsObjectUrl = !!isObjectUrl;
      const el = new Audio();
      el.preload = 'auto';
      el.src = srcUrl;
      el.preservesPitch = true;
      el.webkitPreservesPitch = true;
      el.mozPreservesPitch = true;
      this.karaokeEl = el;
      this.karaokeLoaded = true;

      // Connect through Web Audio gain node when possible for click-free WAIT fades
      const ctx = this.ensureContext();
      if (ctx) {
        try {
          this.karaokeSrcNode = ctx.createMediaElementSource(el);
          this.karaokeSrcNode.connect(this.karaokeGain);
          el.volume = 1.0;
          this.karaokeGain.gain.setValueAtTime(this.karaokeVol, ctx.currentTime);
        } catch (_) {
          this.karaokeSrcNode = null;
          el.volume = this.karaokeVol;
        }
      } else {
        el.volume = this.karaokeVol;
      }
      return true;
    }

    loadKaraokeBlob(blob) {
      if (!blob) {
        this.clearKaraoke();
        return false;
      }
      return this.attachKaraokeElement(URL.createObjectURL(blob), true);
    }

    loadKaraokeUrl(url) {
      if (!url) {
        this.clearKaraoke();
        return false;
      }
      return this.attachKaraokeElement(url, false);
    }

    clearKaraoke() {
      if (this.karaokePauseTimer) {
        clearTimeout(this.karaokePauseTimer);
        this.karaokePauseTimer = null;
      }
      if (this.karaokeEl) {
        try {
          this.karaokeEl.pause();
          this.karaokeEl.src = '';
        } catch (_) {}
        this.karaokeEl = null;
      }
      if (this.karaokeSrcNode) {
        try { this.karaokeSrcNode.disconnect(); } catch (_) {}
        this.karaokeSrcNode = null;
      }
      if (this.karaokeUrl && this.karaokeIsObjectUrl) {
        try { URL.revokeObjectURL(this.karaokeUrl); } catch (_) {}
      }
      this.karaokeUrl = null;
      this.karaokeIsObjectUrl = false;
      this.karaokeLoaded = false;
    }

    hasKaraoke() {
      return this.karaokeLoaded && !!this.karaokeEl;
    }

    playKaraokeAt(songSec, rate = 1, offsetMs = 0) {
      if (!this.hasKaraoke()) return;
      if (this.karaokePauseTimer) {
        clearTimeout(this.karaokePauseTimer);
        this.karaokePauseTimer = null;
      }
      const el = this.karaokeEl;
      const targetTime = Math.max(0, songSec + (offsetMs || 0) / 1000);
      el.preservesPitch = true;
      el.webkitPreservesPitch = true;
      el.playbackRate = Math.max(0.5, Math.min(1.5, rate || 1));

      if (Number.isFinite(el.duration) && targetTime >= el.duration) return;
      if (Math.abs(el.currentTime - targetTime) > 0.12) {
        try { el.currentTime = targetTime; } catch (_) {}
      }

      if (this.karaokeGain && this.ctx && this.karaokeSrcNode) {
        const now = this.ctx.currentTime;
        this.karaokeGain.gain.cancelScheduledValues(now);
        this.karaokeGain.gain.setValueAtTime(Math.max(0.0001, this.karaokeGain.gain.value), now);
        this.karaokeGain.gain.linearRampToValueAtTime(this.karaokeVol, now + 0.018);
      } else {
        el.volume = this.karaokeVol;
      }

      if (el.paused) {
        el.play().catch(() => {});
      }
    }

    pauseKaraokeSmooth() {
      if (!this.hasKaraoke()) return;
      const el = this.karaokeEl;
      if (el.paused) return;
      if (this.karaokeGain && this.ctx && this.karaokeSrcNode) {
        const now = this.ctx.currentTime;
        this.karaokeGain.gain.cancelScheduledValues(now);
        this.karaokeGain.gain.setValueAtTime(Math.max(0.0001, this.karaokeGain.gain.value), now);
        this.karaokeGain.gain.linearRampToValueAtTime(0.0001, now + 0.018);
        clearTimeout(this.karaokePauseTimer);
        this.karaokePauseTimer = setTimeout(() => {
          try { el.pause(); } catch (_) {}
          this.karaokePauseTimer = null;
        }, 22);
      } else {
        try { el.pause(); } catch (_) {}
      }
    }

    syncKaraokeTime(songSec, rate = 1, offsetMs = 0) {
      if (!this.hasKaraoke() || this.karaokeEl.paused) return;
      const el = this.karaokeEl;
      const targetTime = Math.max(0, songSec + (offsetMs || 0) / 1000);
      if (Math.abs(el.playbackRate - rate) > 0.01) {
        el.playbackRate = Math.max(0.5, Math.min(1.5, rate || 1));
      }
      if (Math.abs(el.currentTime - targetTime) > 0.16) {
        try { el.currentTime = targetTime; } catch (_) {}
      }
    }

    createPianoVoice(midi, velocity, bus, autoReleaseSec = null) {
      const ctx = this.ensureContext();
      if (!ctx) return null;
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});

      const now = ctx.currentTime;
      const freq = M.midiToFreq(midi);
      const targetGain = bus === 'user' ? this.userGain : this.guideGain;
      const vel = Math.max(0.08, Math.min(1, velocity || 0.8));

      const voiceGain = ctx.createGain();
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      const baseCutoff = Math.min(7200, Math.max(950, freq * (4.2 + vel * 2.5)));
      filter.frequency.setValueAtTime(baseCutoff, now);
      filter.frequency.exponentialRampToValueAtTime(Math.max(420, freq * 2.1), now + 0.9);
      filter.Q.value = 0.7;

      // Warm 3-harmonic piano-like blend
      const osc1 = ctx.createOscillator();
      osc1.type = 'triangle';
      osc1.frequency.setValueAtTime(freq, now);

      const osc2 = ctx.createOscillator();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(freq * 2, now);
      const g2 = ctx.createGain();
      g2.gain.value = 0.24;

      const osc3 = ctx.createOscillator();
      osc3.type = 'sine';
      osc3.frequency.setValueAtTime(freq * 3, now);
      const g3 = ctx.createGain();
      g3.gain.value = 0.07;

      osc1.connect(filter);
      osc2.connect(g2);
      g2.connect(filter);
      osc3.connect(g3);
      g3.connect(filter);

      filter.connect(voiceGain);
      voiceGain.connect(targetGain);

      // Percussive envelope scaled slightly for lower/higher registers
      const peak = 0.34 * vel * (midi < 48 ? 1.08 : midi > 80 ? 0.75 : 0.95);
      const naturalDecay = Math.max(1.1, Math.min(3.8, 3.6 - (midi - 36) * 0.032));

      voiceGain.gain.setValueAtTime(0.0001, now);
      voiceGain.gain.linearRampToValueAtTime(peak, now + 0.009);
      voiceGain.gain.exponentialRampToValueAtTime(peak * 0.42, now + 0.22);
      voiceGain.gain.exponentialRampToValueAtTime(0.0008, now + naturalDecay);

      osc1.start(now);
      osc2.start(now);
      osc3.start(now);

      let stopped = false;
      const stop = (releaseSec = 0.14) => {
        if (stopped) return;
        stopped = true;
        const t = ctx.currentTime;
        try {
          voiceGain.gain.cancelScheduledValues(t);
          voiceGain.gain.setValueAtTime(Math.max(0.0001, voiceGain.gain.value), t);
          voiceGain.gain.exponentialRampToValueAtTime(0.0001, t + releaseSec);
          const stopAt = t + releaseSec + 0.03;
          osc1.stop(stopAt);
          osc2.stop(stopAt);
          osc3.stop(stopAt);
        } catch (_) {}
      };

      if (autoReleaseSec !== null) {
        const stopAt = now + Math.max(0.08, autoReleaseSec);
        try {
          voiceGain.gain.setValueAtTime(Math.max(0.0001, peak * 0.4), Math.min(stopAt, now + 0.25));
          voiceGain.gain.exponentialRampToValueAtTime(0.0001, stopAt + 0.18);
          osc1.stop(stopAt + 0.22);
          osc2.stop(stopAt + 0.22);
          osc3.stop(stopAt + 0.22);
        } catch (_) {}
        stopped = true;
      }

      return { stop };
    }

    playNote(midi, durationSec = 0.5, velocity = 0.78, bus = 'guide') {
      if (bus === 'guide' && this.guideVol <= 0.001) return;
      if (bus === 'user' && this.userVol <= 0.001) return;
      this.createPianoVoice(midi, velocity, bus, durationSec);
    }

    noteOn(midi, velocity = 0.85, bus = 'user') {
      if (bus === 'user' && this.userVol <= 0.001) return;
      const prev = this.activeVoices.get(midi);
      if (prev) prev.stop(0.06);
      const voice = this.createPianoVoice(midi, velocity, bus, null);
      if (voice) this.activeVoices.set(midi, voice);
    }

    noteOff(midi) {
      const voice = this.activeVoices.get(midi);
      if (voice) {
        voice.stop(0.18);
        this.activeVoices.delete(midi);
      }
    }

    playMetronomeClick(isAccent = false, overrideVolume = null) {
      const vol = overrideVolume !== null ? overrideVolume : this.metroVol;
      if (vol <= 0.01) return;
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(isAccent ? 1280 : 880, now);
      osc.frequency.exponentialRampToValueAtTime(isAccent ? 640 : 440, now + 0.035);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.26 * vol, now + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
      osc.connect(gain);
      gain.connect(this.metroGain);
      osc.start(now);
      osc.stop(now + 0.065);
    }

    stopAll() {
      for (const [, v] of this.activeVoices) {
        v.stop(0.08);
      }
      this.activeVoices.clear();
    }
  }

  PBT.AudioEngine = AudioEngine;
})(window);
