(function (global) {
  'use strict';

  const PBT = global.PianoBluTenue = global.PianoBluTenue || {};
  const M = PBT.music;

  /**
   * Real-time acoustic piano microphone detector (Android, iOS, Desktop).
   * Uses a hybrid approach:
   *  1) Targeted harmonic FFT scoring for expected notes/chords in WAIT mode
   *     (supports chords AND repeated same-note re-attacks).
   *  2) Time-domain YIN-style autocorrelation pitch detection for free notes
   *     (live keyboard highlight & FLOW feedback).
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

      // Ambient noise calibration (~0.6s)
      this.calibrating = false;
      this.calibEndTime = 0;
      this.calibSamples = [];
      this.noiseFloorRms = 0.012;

      // Expected MIDI notes from WAIT mode
      this.expectedMidis = new Set();
      this.expectedEnergy = new Map(); // midi -> prev score for re-attack detection
      this.expectedTriggered = new Map(); // midi -> last trigger ms

      // Free pitch stability tracker
      this.candidateMidi = null;
      this.candidateFrames = 0;
      this.lastFreeMidi = null;
      this.lastFreeTriggerMs = 0;
      this.lastHeardLabel = '';
      this.activeHeldMidis = new Map(); // midi -> expireMs
      this.lastLevelEmitMs = 0;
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
      const next = new Set(midiSet || []);
      // Clear energy tracking only for notes that left the expected set
      for (const m of [...this.expectedEnergy.keys()]) {
        if (!next.has(m)) {
          this.expectedEnergy.delete(m);
        }
      }
      this.expectedMidis = next;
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
        this.analyser.smoothingTimeConstant = 0.25;
        this.analyser.minDecibels = -100;
        this.analyser.maxDecibels = -10;
        this.source.connect(this.analyser);

        this.freqData = new Float32Array(this.analyser.frequencyBinCount);
        this.timeData = new Float32Array(this.analyser.fftSize);

        this.active = true;
        this.calibrating = true;
        this.calibSamples = [];
        this.calibEndTime = performance.now() + 600;
        this.expectedEnergy.clear();
        this.expectedTriggered.clear();
        this.activeHeldMidis.clear();

        if (this.cb.onStateChange) this.cb.onStateChange(true, true);
        this.loop();
        return { ok: true, message: 'Microfono attivo! Calibrazione stanza in corso...' };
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

    peakDbAround(freq, pct = 0.03) {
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
      const outer = Math.max(8, Math.round(center * 0.16));
      let sum = 0;
      let count = 0;
      for (let i = Math.max(1, center - outer); i <= Math.min(this.freqData.length - 1, center + outer); i++) {
        if (Math.abs(i - center) < inner) continue;
        sum += this.freqData[i];
        count++;
      }
      return count > 0 ? sum / count : -85;
    }

    computeHarmonicScore(midi) {
      const f0 = M.midiToFreq(midi);
      const p1 = this.peakDbAround(f0, 0.03);
      const n1 = this.localNoiseDb(f0);
      const snr1 = p1 - n1;

      const f2 = f0 * 2;
      const nyquist = this.ctx.sampleRate / 2;
      let snr2 = 0;
      let p2 = -100;
      if (f2 < nyquist - 100) {
        p2 = this.peakDbAround(f2, 0.028);
        snr2 = p2 - this.localNoiseDb(f2);
      }

      const f3 = f0 * 3;
      let snr3 = 0;
      if (f3 < nyquist - 100) {
        snr3 = this.peakDbAround(f3, 0.028) - this.localNoiseDb(f3);
      }

      // Weighted score favors fundamental + 2nd harmonic (very reliable on real pianos)
      const snr = snr1 * 0.56 + Math.max(0, snr2) * 0.30 + Math.max(0, snr3) * 0.14;
      const absPeak = Math.max(p1, p2 - 3);
      return { snr, absPeak, p1 };
    }

    detectFreePitch(rms) {
      const buf = this.timeData;
      const sampleRate = this.ctx.sampleRate;
      // Only run YIN/autocorrelation on a 2048-sample tail for speed
      const size = Math.min(2048, buf.length);
      const offset = buf.length - size;
      const minFreq = 55; // A1
      const maxFreq = 2100; // C7
      const minLag = Math.max(4, Math.floor(sampleRate / maxFreq));
      const maxLag = Math.min(Math.floor(size * 0.5), Math.floor(sampleRate / minFreq));

      const threshold = 0.16;
      let bestLag = -1;
      let bestDiff = 1;

      // Compute normalized autocorrelation difference function (simplified YIN)
      let runningSum = 0;
      for (let lag = 1; lag <= maxLag; lag++) {
        let diff = 0;
        for (let i = 0; i < size - lag; i += 2) {
          const d = buf[offset + i] - buf[offset + i + lag];
          diff += d * d;
        }
        runningSum += diff;
        if (lag < minLag) continue;
        const cmnd = runningSum > 0 ? (diff * lag) / runningSum : 1;
        if (cmnd < threshold && cmnd < bestDiff) {
          bestDiff = cmnd;
          bestLag = lag;
          // Local minimum check: stop when it starts rising clearly
          if (cmnd < 0.06) break;
        } else if (cmnd < bestDiff) {
          bestDiff = cmnd;
          bestLag = lag;
        }
      }

      if (bestLag < minLag || bestDiff > 0.24 || rms <= 0) return null;
      const freq = sampleRate / bestLag;
      if (freq < minFreq || freq > maxFreq) return null;
      const midi = Math.round(69 + 12 * Math.log2(freq / 440));
      if (midi < 21 || midi > 108) return null;
      return { midi, freq, confidence: 1 - bestDiff };
    }

    processFrame() {
      if (!this.active || !this.analyser) return;
      const nowMs = performance.now();

      this.analyser.getFloatTimeDomainData(this.timeData);
      this.analyser.getFloatFrequencyData(this.freqData);

      // Compute signal RMS
      let sumSq = 0;
      for (let i = 0; i < this.timeData.length; i += 2) {
        const s = this.timeData[i];
        sumSq += s * s;
      }
      const rms = Math.sqrt(sumSq / (this.timeData.length / 2));

      // Report normalized visual level (~20Hz)
      if (this.cb.onLevel && nowMs - this.lastLevelEmitMs > 50) {
        this.lastLevelEmitMs = nowMs;
        const visualLevel = Math.min(1, Math.max(0, (rms - 0.004) * 14 * this.sensitivity));
        this.cb.onLevel(visualLevel);
      }

      // Calibration phase
      if (this.calibrating) {
        this.calibSamples.push(rms);
        if (nowMs >= this.calibEndTime) {
          const avg = this.calibSamples.reduce((a, b) => a + b, 0) / Math.max(1, this.calibSamples.length);
          this.noiseFloorRms = Math.max(0.006, Math.min(0.08, avg));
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

      // Dynamic RMS gate controlled by sensitivity
      const rmsGate = Math.max(0.008, (this.noiseFloorRms * 2.1) / this.sensitivity);
      const isLoudEnough = rms >= rmsGate;

      // 1. Targeted chord/note detection for WAIT mode (works even with chords!)
      if (this.expectedMidis && this.expectedMidis.size > 0 && isLoudEnough) {
        const snrThreshold = 13 / Math.sqrt(this.sensitivity);
        const absDbThreshold = -70 - (this.sensitivity - 1) * 10;
        const onsetJumpDb = 6.5 / Math.sqrt(this.sensitivity);

        for (const midi of this.expectedMidis) {
          const { snr, absPeak } = this.computeHarmonicScore(midi);
          const prev = this.expectedEnergy.get(midi);
          const prevPeak = prev ? prev.peak : -110;
          const prevActive = prev ? prev.active : false;
          const lastTrig = this.expectedTriggered.get(midi) || 0;

          const present = snr >= snrThreshold && absPeak >= absDbThreshold;
          const reAttack = (absPeak - prevPeak) >= onsetJumpDb && absPeak >= absDbThreshold;

          if (present && (!prevActive || reAttack) && (nowMs - lastTrig) > 190) {
            this.expectedTriggered.set(midi, nowMs);
            this.activeHeldMidis.set(midi, nowMs + 320);
            if (this.cb.onHeard) this.cb.onHeard(midi);
            if (this.cb.onNoteOn) this.cb.onNoteOn(midi, Math.min(1, rms * 8), 'mic');
          }

          this.expectedEnergy.set(midi, { peak: absPeak, active: present });
        }
      } else if (this.expectedMidis && this.expectedMidis.size > 0) {
        // Decay active state while room is quiet so repeated notes trigger immediately
        for (const midi of this.expectedMidis) {
          this.expectedEnergy.set(midi, { peak: -100, active: false });
        }
      }

      // 2. General monophonic pitch detection for live feedback & FLOW mode
      if (!isLoudEnough) {
        this.candidateMidi = null;
        this.candidateFrames = 0;
        this.lastFreeMidi = null;
        return;
      }

      const detected = this.detectFreePitch(rms);
      if (detected) {
        if (detected.midi === this.candidateMidi) {
          this.candidateFrames++;
        } else {
          this.candidateMidi = detected.midi;
          this.candidateFrames = 1;
        }

        if (this.candidateFrames >= 2 && (nowMs - this.lastFreeTriggerMs) > 150) {
          if (detected.midi !== this.lastFreeMidi || (nowMs - this.lastFreeTriggerMs) > 380) {
            this.lastFreeMidi = detected.midi;
            this.lastFreeTriggerMs = nowMs;
            if (this.cb.onHeard) this.cb.onHeard(detected.midi);

            // Avoid double-triggering notes already handled by targeted WAIT detection
            const alreadyHandled = this.expectedMidis && this.expectedMidis.has(detected.midi) &&
              (nowMs - (this.expectedTriggered.get(detected.midi) || 0)) < 260;
            if (!alreadyHandled) {
              this.activeHeldMidis.set(detected.midi, nowMs + 320);
              if (this.cb.onNoteOn) this.cb.onNoteOn(detected.midi, Math.min(1, rms * 8), 'mic');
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
