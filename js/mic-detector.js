(function (global) {
  'use strict';

  const PBT = global.PianoBluTenue = global.PianoBluTenue || {};
  const M = PBT.music;

  /**
   * Upgraded real-time acoustic piano microphone detector (v0.2.0).
   * Designed for a phone/tablet resting on the piano music stand (~40–70 cm)
   * with zero cables or Bluetooth required.
   *
   * Key improvements over v0.1.5:
   *  - Robust 30th-percentile ambient noise calibration (ignores single knocks/voice spikes).
   *  - Fast RMS window (last 2048 samples) + lower floor (0.003) for soft key presses.
   *  - Full-resolution YIN pitch detection with parabolic interpolation (A1–C7).
   *  - High-note FFT harmonic fallback above C5 where short lags lose accuracy.
   *  - Persistent per-MIDI peak & cooldown maps so repeated same notes (e.g. Mi4 -> Mi4)
   *    require either a decay below threshold or a genuine new attack (+4.5 dB).
   *  - Simultaneous chord verification via weighted fundamental + 2nd/3rd harmonic SNR.
   */
  class MicDetector {
    constructor(callbacks = {}) {
      this.cb = callbacks;
      this.ctx = null;
      this.stream = null;
      this.source = null;
      this.analyser = null;
      this.freqData = null;
      this.timeData = null;

      this.active = false;
      this.rafId = null;
      this.sensitivity = 1.0; // 0.5 .. 2.0 (higher = easier to trigger)
      this.echoCancel = false;

      // Robust ambient noise calibration (~0.5s)
      this.calibrating = false;
      this.calibEndTime = 0;
      this.calibSamples = [];
      this.noiseFloorRms = 0.006;

      // Persistent per-MIDI tracking (never cleared abruptly on chord change!)
      this.expectedMidis = new Set();
      this.bandPeakDb = new Map(); // midi -> previous absPeak dB
      this.bandActive = new Map(); // midi -> boolean currently sounding above threshold
      this.lastTriggeredMs = new Map(); // midi -> ms timestamp

      // Free pitch stability tracker
      this.candidateMidi = null;
      this.candidateFrames = 0;
      this.lastFreeMidi = null;
      this.lastFreeTriggerMs = 0;
      this.activeHeldMidis = new Map(); // midi -> expireMs
      this.lastLevelEmitMs = 0;
      this.prevRms = 0;
    }

    isSupported() {
      return !!(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function');
    }

    isActive() {
      return this.active;
    }

    setOptions(opts = {}) {
      if (opts.sensitivity !== undefined) {
        this.sensitivity = Math.max(0.5, Math.min(2.0, Number(opts.sensitivity) || 1.0));
      }
      if (opts.echoCancel !== undefined) {
        this.echoCancel = !!opts.echoCancel;
      }
    }

    setExpectedMidis(midiSet) {
      this.expectedMidis = new Set(midiSet || []);
    }

    async start() {
      if (this.active) return { ok: true, message: 'Microfono già attivo.' };

      const isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
      if (location.protocol !== 'https:' && !isLocal) {
        return {
          ok: false,
          message: 'Il microfono richiede HTTPS (apri il link GitHub Pages https://... o localhost).'
        };
      }
      if (!this.isSupported()) {
        return {
          ok: false,
          message: 'Questo browser non supporta l’accesso al microfono.'
        };
      }

      try {
        this.stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: this.echoCancel,
            noiseSuppression: false,
            autoGainControl: false,
            channelCount: 1
          }
        });
      } catch (err) {
        const name = (err && err.name) || '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          return { ok: false, message: 'Permesso microfono negato. Abilitalo nelle impostazioni del browser.' };
        }
        if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          return { ok: false, message: 'Nessun microfono trovato su questo dispositivo.' };
        }
        return { ok: false, message: `Impossibile avviare il microfono: ${err.message || name}` };
      }

      try {
        const AudioCtx = global.AudioContext || global.webkitAudioContext;
        this.ctx = new AudioCtx();
        if (this.ctx.state === 'suspended') {
          await this.ctx.resume().catch(() => {});
        }
        this.source = this.ctx.createMediaStreamSource(this.stream);
        this.analyser = this.ctx.createAnalyser();
        this.analyser.fftSize = 8192;
        this.analyser.smoothingTimeConstant = 0.2;
        this.analyser.minDecibels = -105;
        this.analyser.maxDecibels = -10;
        this.source.connect(this.analyser);

        this.freqData = new Float32Array(this.analyser.frequencyBinCount);
        this.timeData = new Float32Array(this.analyser.fftSize);

        this.active = true;
        this.calibrating = true;
        this.calibSamples = [];
        this.calibEndTime = performance.now() + 500;
        this.bandPeakDb.clear();
        this.bandActive.clear();
        this.lastTriggeredMs.clear();
        this.activeHeldMidis.clear();
        this.candidateMidi = null;
        this.candidateFrames = 0;
        this.lastFreeMidi = null;

        if (this.cb.onStateChange) this.cb.onStateChange(true, true);
        this.loop();
        return { ok: true, message: 'Microfono attivo! Calibrazione stanza...' };
      } catch (err) {
        this.stop();
        return { ok: false, message: `Errore audio microfono: ${err.message}` };
      }
    }

    stop() {
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      if (this.activeHeldMidis.size > 0 && this.cb.onNoteOff) {
        for (const m of this.activeHeldMidis.keys()) {
          this.cb.onNoteOff(m, 'mic');
        }
      }
      this.activeHeldMidis.clear();

      if (this.source) {
        try { this.source.disconnect(); } catch (_) {}
        this.source = null;
      }
      if (this.stream) {
        for (const t of this.stream.getTracks()) {
          try { t.stop(); } catch (_) {}
        }
        this.stream = null;
      }
      if (this.ctx) {
        try { this.ctx.close(); } catch (_) {}
        this.ctx = null;
      }
      this.analyser = null;
      const wasActive = this.active;
      this.active = false;
      this.calibrating = false;
      if (wasActive && this.cb.onStateChange) this.cb.onStateChange(false, false);
      if (this.cb.onLevel) this.cb.onLevel(0);
    }

    binForFreq(freq) {
      const nyquist = this.ctx.sampleRate / 2;
      return Math.round((freq / nyquist) * this.freqData.length);
    }

    peakDbAround(freq, pct = 0.032) {
      const low = Math.max(1, this.binForFreq(freq * (1 - pct)));
      const high = Math.min(this.freqData.length - 1, this.binForFreq(freq * (1 + pct)));
      let best = -120;
      for (let i = low; i <= high; i++) {
        if (this.freqData[i] > best) best = this.freqData[i];
      }
      return best;
    }

    localNoiseDb(freq) {
      const center = this.binForFreq(freq);
      const inner = Math.max(3, Math.round(center * 0.06));
      const outer = Math.max(9, Math.round(center * 0.16));
      let sum = 0;
      let count = 0;
      const lo = Math.max(1, center - outer);
      const hi = Math.min(this.freqData.length - 1, center + outer);
      for (let i = lo; i <= hi; i++) {
        if (Math.abs(i - center) < inner) continue;
        sum += this.freqData[i];
        count++;
      }
      return count > 0 ? sum / count : -90;
    }

    computeHarmonicScore(midi) {
      const f0 = M.midiToFreq(midi);
      const nyquist = this.ctx.sampleRate / 2;
      const p1 = this.peakDbAround(f0, 0.032);
      const n1 = this.localNoiseDb(f0);
      const snr1 = p1 - n1;

      let snr2 = 0;
      let p2 = -110;
      if (f0 * 2 < nyquist - 100) {
        p2 = this.peakDbAround(f0 * 2, 0.028);
        snr2 = p2 - this.localNoiseDb(f0 * 2);
      }

      let snr3 = 0;
      if (f0 * 3 < nyquist - 100) {
        snr3 = this.peakDbAround(f0 * 3, 0.028) - this.localNoiseDb(f0 * 3);
      }

      // On real pianos (especially low notes), 2nd harmonic is often as strong as f0
      const isLow = midi < 48;
      const snr = isLow
        ? snr1 * 0.42 + Math.max(0, snr2) * 0.38 + Math.max(0, snr3) * 0.20
        : snr1 * 0.60 + Math.max(0, snr2) * 0.28 + Math.max(0, snr3) * 0.12;
      const absPeak = Math.max(p1, p2 - 2.5);
      return { snr, absPeak, p1 };
    }

    detectHighNoteFFT() {
      // Fallback for high notes (> C5 = MIDI 72) where time-domain YIN loses resolution
      let bestMidi = null;
      let bestScore = 0;
      for (let m = 72; m <= 96; m++) {
        const { snr, absPeak } = this.computeHarmonicScore(m);
        if (absPeak > -72 && snr > 15 && snr > bestScore) {
          bestScore = snr;
          bestMidi = m;
        }
      }
      return bestMidi !== null ? { midi: bestMidi, confidence: Math.min(1, bestScore / 28) } : null;
    }

    detectFreePitchYIN(rms) {
      if (rms <= 0) return null;
      const buf = this.timeData;
      const sampleRate = this.ctx.sampleRate;
      const size = Math.min(1536, buf.length);
      const half = Math.floor(size / 2);
      const offset = buf.length - size;

      const minFreq = 55; // A1
      const maxFreq = 1200; // ~D6 (above C5 FFT fallback also helps)
      const minLag = Math.max(8, Math.floor(sampleRate / maxFreq));
      const maxLag = Math.min(half - 2, Math.floor(sampleRate / minFreq));

      const yin = new Float32Array(maxLag + 2);
      let runningSum = 0;
      yin[0] = 1;

      for (let lag = 1; lag <= maxLag + 1; lag++) {
        let diff = 0;
        // Full resolution without sample skipping for crisp high/mid pitch accuracy
        for (let i = 0; i < half; i++) {
          const d = buf[offset + i] - buf[offset + i + lag];
          diff += d * d;
        }
        runningSum += diff;
        yin[lag] = runningSum > 0 ? (diff * lag) / runningSum : 1;
      }

      // True YIN: pick the FIRST local minimum below threshold
      const threshold = 0.18;
      let tau = -1;
      for (let lag = minLag; lag <= maxLag; lag++) {
        if (yin[lag] < threshold) {
          while (lag + 1 <= maxLag && yin[lag + 1] < yin[lag]) {
            lag++;
          }
          tau = lag;
          break;
        }
      }

      if (tau === -1) return this.detectHighNoteFFT();

      // Parabolic interpolation for sub-sample frequency precision
      const s0 = yin[tau - 1] !== undefined ? yin[tau - 1] : yin[tau];
      const s1 = yin[tau];
      const s2 = yin[tau + 1] !== undefined ? yin[tau + 1] : yin[tau];
      const denom = 2 * (2 * s1 - s2 - s0);
      const betterTau = Math.abs(denom) > 1e-6 ? tau + (s2 - s0) / denom : tau;

      const freq = sampleRate / betterTau;
      if (freq < minFreq || freq > 2100) return null;
      const midi = Math.round(69 + 12 * Math.log2(freq / 440));
      if (midi < 21 || midi > 108) return null;

      // Cross-check with FFT when pitch is high to avoid octave jumps
      if (midi >= 73) {
        const fftAlt = this.detectHighNoteFFT();
        if (fftAlt) return fftAlt;
      }

      return { midi, freq, confidence: Math.max(0, 1 - s1) };
    }

    processFrame() {
      if (!this.active || !this.analyser) return;
      const nowMs = performance.now();

      this.analyser.getFloatTimeDomainData(this.timeData);
      this.analyser.getFloatFrequencyData(this.freqData);

      // Fast RMS on the most recent 2048 samples (~43ms) so soft attacks pop immediately
      const rmsLen = Math.min(2048, this.timeData.length);
      const rmsStart = this.timeData.length - rmsLen;
      let sumSq = 0;
      for (let i = rmsStart; i < this.timeData.length; i++) {
        const s = this.timeData[i];
        sumSq += s * s;
      }
      const rms = Math.sqrt(sumSq / rmsLen);
      const rmsJump = rms - this.prevRms;
      this.prevRms = rms;

      // Report normalized visual level (~20Hz)
      if (this.cb.onLevel && nowMs - this.lastLevelEmitMs > 50) {
        this.lastLevelEmitMs = nowMs;
        const visualLevel = Math.min(1, Math.max(0, (rms - 0.002) * 18 * this.sensitivity));
        this.cb.onLevel(visualLevel);
      }

      // Robust 30th-percentile ambient noise calibration
      if (this.calibrating) {
        this.calibSamples.push(rms);
        if (nowMs >= this.calibEndTime) {
          const sorted = [...this.calibSamples].sort((a, b) => a - b);
          const idx = Math.floor(sorted.length * 0.30);
          const p30 = sorted.length ? sorted[idx] : 0.006;
          this.noiseFloorRms = Math.max(0.003, Math.min(0.05, p30));
          this.calibrating = false;
          if (this.cb.onStateChange) this.cb.onStateChange(true, false);
        }
        return;
      }

      // Release timed-out live notes
      for (const [midi, exp] of this.activeHeldMidis) {
        if (exp <= nowMs) {
          this.activeHeldMidis.delete(midi);
          if (this.cb.onNoteOff) this.cb.onNoteOff(midi, 'mic');
        }
      }

      // Sensitive RMS gate with lower floor for quiet upright/digital pianos
      const rmsGate = Math.max(0.003, (this.noiseFloorRms * 1.9) / this.sensitivity);
      const isLoudEnough = rms >= rmsGate;

      // 1. Targeted harmonic verification for WAIT mode (handles chords + repeated notes)
      if (this.expectedMidis && this.expectedMidis.size > 0 && isLoudEnough) {
        const snrThreshold = 11.0 / Math.sqrt(this.sensitivity);
        const absDbThreshold = -74 - (this.sensitivity - 1) * 10;
        const reAttackDb = 4.5 / Math.sqrt(this.sensitivity);

        for (const midi of this.expectedMidis) {
          const { snr, absPeak } = this.computeHarmonicScore(midi);
          const prevPeak = this.bandPeakDb.get(midi) ?? -115;
          const prevActive = !!this.bandActive.get(midi);
          const lastTrig = this.lastTriggeredMs.get(midi) || 0;

          const present = snr >= snrThreshold && absPeak >= absDbThreshold;
          const reAttack = (absPeak - prevPeak) >= reAttackDb && absPeak >= absDbThreshold;

          if (present && (!prevActive || reAttack) && (nowMs - lastTrig) > 155) {
            this.lastTriggeredMs.set(midi, nowMs);
            this.activeHeldMidis.set(midi, nowMs + 340);
            if (this.cb.onHeard) this.cb.onHeard(midi);
            if (this.cb.onNoteOn) this.cb.onNoteOn(midi, Math.min(1, rms * 10), 'mic');
          }

          this.bandPeakDb.set(midi, absPeak);
          this.bandActive.set(midi, present);
        }
      } else if (this.expectedMidis && this.expectedMidis.size > 0) {
        // Decay active flag when quiet so a repeated note triggers immediately when struck again
        for (const midi of this.expectedMidis) {
          this.bandActive.set(midi, false);
          const prev = this.bandPeakDb.get(midi);
          if (prev !== undefined) this.bandPeakDb.set(midi, Math.max(-110, prev - 6));
        }
      }

      // 2. General monophonic pitch detection (for live keyboard glow + FLOW mode + paused testing)
      if (!isLoudEnough) {
        this.candidateMidi = null;
        this.candidateFrames = 0;
        this.lastFreeMidi = null;
        return;
      }

      const detected = this.detectFreePitchYIN(rms);
      if (detected) {
        if (detected.midi === this.candidateMidi) {
          this.candidateFrames++;
        } else {
          this.candidateMidi = detected.midi;
          this.candidateFrames = 1;
        }

        const fastOnset = rmsJump > Math.max(0.008, this.noiseFloorRms * 1.4);
        const needFrames = fastOnset ? 1 : 2;
        if (this.candidateFrames >= needFrames && (nowMs - this.lastFreeTriggerMs) > 135) {
          if (detected.midi !== this.lastFreeMidi || fastOnset || (nowMs - this.lastFreeTriggerMs) > 360) {
            this.lastFreeMidi = detected.midi;
            this.lastFreeTriggerMs = nowMs;
            if (this.cb.onHeard) this.cb.onHeard(detected.midi);

            // Prevent double-triggering notes already accepted by targeted WAIT detection
            const alreadyHandled = this.expectedMidis && this.expectedMidis.has(detected.midi) &&
              (nowMs - (this.lastTriggeredMs.get(detected.midi) || 0)) < 260;

            if (!alreadyHandled) {
              this.activeHeldMidis.set(detected.midi, nowMs + 340);
              if (this.cb.onLiveKey) this.cb.onLiveKey(detected.midi);
              if (this.cb.onNoteOn) this.cb.onNoteOn(detected.midi, Math.min(1, rms * 10), 'mic');
            }
          }
        }
      }
    }

    loop() {
      if (!this.active) return;
      this.processFrame();
      this.rafId = requestAnimationFrame(() => this.loop());
    }
  }

  PBT.MicDetector = MicDetector;
})(window);
