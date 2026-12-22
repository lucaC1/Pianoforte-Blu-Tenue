(function (global) {
  'use strict';

  const PBT = global.PianoBluTenue = global.PianoBluTenue || {};
  const M = PBT.music;

  const TARGET_SR = 22050;
  const FFT_SIZE = 4096;
  const HOP_SIZE = 1024; // ~46.4 ms per frame
  const MAX_DURATION_SEC = 240; // 4 minutes cap for mobile responsiveness

  /* ==================== URL PARSER (SUNO / YOUTUBE / AUDIO) ==================== */
  function parseMediaUrl(rawUrl) {
    const cleanUrl = String(rawUrl || '').trim();
    if (!cleanUrl) return { platform: 'unknown', id: null, cleanUrl: '', directMp3Url: null };

    // Suno direct CDN mp3
    const sunoCdn = cleanUrl.match(/cdn\d*\.suno\.ai\/([0-9a-f-]{8,})\.(?:mp3|wav|m4a)/i);
    if (sunoCdn) {
      return {
        platform: 'suno',
        id: sunoCdn[1],
        cleanUrl,
        directMp3Url: `https://cdn1.suno.ai/${sunoCdn[1]}.mp3`
      };
    }

    // Suno song UUID URL: https://suno.com/song/<uuid> or app.suno.ai/song/<uuid>
    const sunoSong = cleanUrl.match(/(?:suno\.com|suno\.ai)\/song\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
    if (sunoSong) {
      return {
        platform: 'suno',
        id: sunoSong[1],
        cleanUrl,
        directMp3Url: `https://cdn1.suno.ai/${sunoSong[1]}.mp3`
      };
    }

    // Suno short share URL: https://suno.com/s/<shortId>
    const sunoShort = cleanUrl.match(/(?:suno\.com|suno\.ai)\/s\/([A-Za-z0-9_-]+)/i);
    if (sunoShort) {
      return {
        platform: 'suno',
        id: sunoShort[1],
        cleanUrl,
        directMp3Url: null
      };
    }

    // YouTube standard, short, shorts, music
    const ytMatch = cleanUrl.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|music\.youtube\.com\/watch\?(?:.*&)?v=|youtu\.be\/)([A-Za-z0-9_-]{11})/i);
    if (ytMatch) {
      return {
        platform: 'youtube',
        id: ytMatch[1],
        cleanUrl: `https://www.youtube.com/watch?v=${ytMatch[1]}`,
        directMp3Url: null
      };
    }

    // Direct audio URL
    if (/^https?:\/\/.+\.(?:mp3|wav|m4a|ogg|webm)(?:\?.*)?$/i.test(cleanUrl)) {
      return { platform: 'direct-audio', id: null, cleanUrl, directMp3Url: cleanUrl };
    }

    return { platform: 'unknown', id: null, cleanUrl, directMp3Url: null };
  }

  /* ==================== ITERATIVE RADIX-2 FFT ==================== */
  function buildHannWindow(n) {
    const win = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
    }
    return win;
  }

  function fftInPlace(re, im) {
    const n = re.length;
    // Bit-reversal permutation
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        let tmp = re[i]; re[i] = re[j]; re[j] = tmp;
        tmp = im[i]; im[i] = im[j]; im[j] = tmp;
      }
    }
    // Cooley-Tukey butterflies
    for (let len = 2; len <= n; len <<= 1) {
      const ang = (-2 * Math.PI) / len;
      const wlenR = Math.cos(ang);
      const wlenI = Math.sin(ang);
      const half = len >> 1;
      for (let i = 0; i < n; i += len) {
        let wR = 1;
        let wI = 0;
        for (let j = 0; j < half; j++) {
          const uR = re[i + j];
          const uI = im[i + j];
          const vR = re[i + j + half] * wR - im[i + j + half] * wI;
          const vI = re[i + j + half] * wI + im[i + j + half] * wR;
          re[i + j] = uR + vR;
          im[i + j] = uI + vI;
          re[i + j + half] = uR - vR;
          im[i + j + half] = uI - vI;
          const nextWR = wR * wlenR - wI * wlenI;
          wI = wR * wlenI + wI * wlenR;
          wR = nextWR;
        }
      }
    }
  }

  function yieldFrame() {
    return new Promise((resolve) => setTimeout(resolve, 0));
  }

  /* ==================== DECODE & BAND-PASS MONO RESAMPLE ==================== */
  async function decodeToFilteredMono(blob, onProgress) {
    if (onProgress) onProgress(8, 'Decodifica audio...');
    const arrayBuffer = await blob.arrayBuffer();
    const AudioCtx = global.AudioContext || global.webkitAudioContext;
    if (!AudioCtx) throw new Error('Web Audio API non supportata da questo browser.');

    const tmpCtx = new AudioCtx();
    let decoded;
    try {
      decoded = await tmpCtx.decodeAudioData(arrayBuffer.slice(0));
    } finally {
      try { await tmpCtx.close(); } catch (_) {}
    }

    const duration = Math.min(decoded.duration, MAX_DURATION_SEC);
    const frameCount = Math.max(FFT_SIZE, Math.ceil(duration * TARGET_SR));
    const OfflineCtx = global.OfflineAudioContext || global.webkitOfflineAudioContext;
    const offline = new OfflineCtx(1, frameCount, TARGET_SR);

    const src = offline.createBufferSource();
    src.buffer = decoded;

    // Musical band-pass (75 Hz - 2800 Hz) removes sub-rumble & hi-hat percussion
    const hp = offline.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 75;
    hp.Q.value = 0.7;

    const lp = offline.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2800;
    lp.Q.value = 0.7;

    src.connect(hp);
    hp.connect(lp);
    lp.connect(offline.destination);
    src.start(0);

    if (onProgress) onProgress(22, 'Pulizia frequenze e preparazione...');
    const rendered = await offline.startRendering();
    return { samples: rendered.getChannelData(0), sampleRate: TARGET_SR, duration: rendered.duration };
  }

  /* ==================== HARMONIC SALIENCE HELPERS ==================== */
  function magAround(mag, sr, freq, pct = 0.025) {
    const halfBins = mag.length;
    const nyquist = sr / 2;
    const center = (freq / nyquist) * halfBins;
    const lo = Math.max(1, Math.floor(center * (1 - pct)));
    const hi = Math.min(halfBins - 1, Math.ceil(center * (1 + pct)));
    let best = 0;
    for (let i = lo; i <= hi; i++) {
      if (mag[i] > best) best = mag[i];
    }
    return best;
  }

  function localMedianFloor(mag, sr, freq) {
    const halfBins = mag.length;
    const nyquist = sr / 2;
    const center = Math.round((freq / nyquist) * halfBins);
    const inner = Math.max(2, Math.round(center * 0.05));
    const outer = Math.max(8, Math.round(center * 0.14));
    let sum = 0;
    let count = 0;
    const lo = Math.max(1, center - outer);
    const hi = Math.min(halfBins - 1, center + outer);
    for (let i = lo; i <= hi; i++) {
      if (Math.abs(i - center) < inner) continue;
      sum += mag[i];
      count++;
    }
    return count > 0 ? sum / count : 0.0001;
  }

  function pickStrongestNote(mag, sr, minMidi, maxMidi, rms, isBass) {
    if (rms < 0.008) return { midi: -1, score: 0 };
    const nyquist = sr / 2;
    let bestMidi = -1;
    let bestScore = 0;

    for (let m = minMidi; m <= maxMidi; m++) {
      const f0 = M.midiToFreq(m);
      const m1 = magAround(mag, sr, f0, 0.025);
      const floor = Math.max(0.0004, localMedianFloor(mag, sr, f0));
      const m2 = f0 * 2 < nyquist - 80 ? magAround(mag, sr, f0 * 2, 0.024) : 0;
      const m3 = f0 * 3 < nyquist - 80 ? magAround(mag, sr, f0 * 3, 0.024) : 0;

      // Harmonic summation favors true pitched notes over drums/noise
      const weighted = isBass
        ? m1 * 0.50 + m2 * 0.35 + m3 * 0.15
        : m1 * 0.62 + m2 * 0.26 + m3 * 0.12;
      const snr = m1 / floor;
      if (snr < (isBass ? 2.1 : 2.3)) continue;

      const score = weighted * Math.min(3.0, Math.log1p(snr));
      if (score > bestScore) {
        bestScore = score;
        bestMidi = m;
      }
    }
    return { midi: bestMidi, score: bestScore };
  }

  function estimateBpm(onsetCurve, frameDt) {
    const n = onsetCurve.length;
    if (n < 32) return 112;
    const minBpm = 72;
    const maxBpm = 156;
    const minLag = Math.max(2, Math.floor((60 / maxBpm) / frameDt));
    const maxLag = Math.min(Math.floor(n / 2), Math.ceil((60 / minBpm) / frameDt));
    let bestLag = Math.round((60 / 112) / frameDt);
    let bestCorr = -1;

    for (let lag = minLag; lag <= maxLag; lag++) {
      let sum = 0;
      const limit = n - lag;
      for (let i = 0; i < limit; i++) {
        sum += onsetCurve[i] * onsetCurve[i + lag];
      }
      const norm = sum / Math.max(1, limit);
      if (norm > bestCorr) {
        bestCorr = norm;
        bestLag = lag;
      }
    }
    const bpm = Math.round(60 / (bestLag * frameDt));
    return Math.max(60, Math.min(180, bpm || 112));
  }

  function smoothAndExtractNotes(midiSeq, scoreSeq, frameDt, hand, density) {
    const n = midiSeq.length;
    if (n === 0) return [];

    // 1. Bridge single-frame dropouts
    const smoothed = [...midiSeq];
    for (let i = 1; i < n - 1; i++) {
      if (smoothed[i] === -1 && smoothed[i - 1] !== -1 && smoothed[i - 1] === smoothed[i + 1]) {
        smoothed[i] = smoothed[i - 1];
      }
      // 3-frame spike removal
      if (smoothed[i] !== -1 && smoothed[i - 1] === smoothed[i + 1] && smoothed[i] !== smoothed[i - 1]) {
        smoothed[i] = smoothed[i - 1];
      }
    }

    // 2. Group contiguous frames of same pitch
    const minDur = density === 'easy' ? 0.22 : (density === 'detailed' ? 0.10 : 0.15);
    const minGap = density === 'easy' ? 0.14 : (density === 'detailed' ? 0.04 : 0.07);
    const rawNotes = [];
    let startIdx = 0;
    let curMidi = smoothed[0];

    for (let i = 1; i <= n; i++) {
      const m = i < n ? smoothed[i] : -999;
      if (m !== curMidi) {
        if (curMidi !== -1) {
          const startSec = startIdx * frameDt;
          const durSec = (i - startIdx) * frameDt;
          if (durSec >= minDur) {
            let maxScore = 0;
            for (let k = startIdx; k < i; k++) if (scoreSeq[k] > maxScore) maxScore = scoreSeq[k];
            rawNotes.push({
              id: `${hand[0]}_a_${rawNotes.length}`,
              midi: curMidi,
              time: +startSec.toFixed(3),
              duration: +Math.min(4.0, durSec).toFixed(3),
              velocity: hand === 'left' ? 0.65 : 0.85,
              score: maxScore,
              hand
            });
          }
        }
        curMidi = m;
        startIdx = i;
      }
    }

    // 3. Merge tiny same-note gaps & trim dense ornaments for Easy mode
    const cleaned = [];
    for (const note of rawNotes) {
      const prev = cleaned[cleaned.length - 1];
      if (prev && prev.midi === note.midi && (note.time - (prev.time + prev.duration)) <= 0.09) {
        prev.duration = +Math.min(4.0, (note.time + note.duration) - prev.time).toFixed(3);
        continue;
      }
      if (prev && (note.time - prev.time) < minGap) {
        continue;
      }
      delete note.score;
      cleaned.push(note);
    }

    return cleaned;
  }

  /* ==================== MAIN TRANSCRIPTION PIPELINE ==================== */
  async function transcribeBlob(blob, opts = {}, onProgress) {
    const mode = opts.mode === 'both' ? 'both' : 'melody';
    const density = opts.density || 'balanced';

    const { samples, sampleRate, duration } = await decodeToFilteredMono(blob, onProgress);
    const windowFn = buildHannWindow(FFT_SIZE);
    const re = new Float32Array(FFT_SIZE);
    const im = new Float32Array(FFT_SIZE);
    const halfBins = FFT_SIZE >> 1;
    const mag = new Float32Array(halfBins);
    const prevMag = new Float32Array(halfBins);

    const numFrames = Math.max(1, Math.floor((samples.length - FFT_SIZE) / HOP_SIZE) + 1);
    const frameDt = HOP_SIZE / sampleRate;

    const melodyMidis = new Int16Array(numFrames).fill(-1);
    const melodyScores = new Float32Array(numFrames);
    const bassMidis = new Int16Array(numFrames).fill(-1);
    const bassScores = new Float32Array(numFrames);
    const onsetCurve = new Float32Array(numFrames);

    // Dynamic energy percentile pass (sample frames quickly)
    const frameRmsList = [];
    for (let f = 0; f < numFrames; f++) {
      const base = f * HOP_SIZE;
      let sumSq = 0;
      for (let i = 0; i < HOP_SIZE; i += 4) {
        const s = samples[base + i] || 0;
        sumSq += s * s;
      }
      frameRmsList.push(Math.sqrt(sumSq / (HOP_SIZE / 4)));
    }
    const sortedRms = [...frameRmsList].sort((a, b) => a - b);
    const quietFloor = sortedRms[Math.floor(sortedRms.length * 0.25)] || 0.005;
    const rmsGate = Math.max(0.008, quietFloor * 1.45);

    const maxScoreTrack = [];
    for (let f = 0; f < numFrames; f++) {
      const base = f * HOP_SIZE;
      for (let i = 0; i < FFT_SIZE; i++) {
        re[i] = (samples[base + i] || 0) * windowFn[i];
        im[i] = 0;
      }
      fftInPlace(re, im);

      let onsetSum = 0;
      for (let b = 1; b < halfBins; b++) {
        const mVal = Math.hypot(re[b], im[b]) / (FFT_SIZE * 0.25);
        mag[b] = mVal;
        const diff = mVal - prevMag[b];
        if (diff > 0) onsetSum += diff;
        prevMag[b] = mVal;
      }
      onsetCurve[f] = onsetSum;

      const rms = frameRmsList[f];
      if (rms >= rmsGate) {
        const mel = pickStrongestNote(mag, sampleRate, 55, 86, rms, false); // G3 - D6
        melodyMidis[f] = mel.midi;
        melodyScores[f] = mel.score;
        if (mel.score > 0) maxScoreTrack.push(mel.score);

        if (mode === 'both') {
          const bas = pickStrongestNote(mag, sampleRate, 36, 54, rms, true); // C2 - F#3
          bassMidis[f] = bas.midi;
          bassScores[f] = bas.score;
        }
      }

      if (f % 45 === 0) {
        if (onProgress) {
          const pct = 25 + Math.round((f / numFrames) * 65);
          onProgress(pct, `Estrazione note... ${Math.round((f / numFrames) * 100)}%`);
        }
        await yieldFrame();
      }
    }

    // Filter weak melody frames below dynamic salience threshold
    if (maxScoreTrack.length > 5) {
      maxScoreTrack.sort((a, b) => a - b);
      const minSalience = density === 'easy'
        ? maxScoreTrack[Math.floor(maxScoreTrack.length * 0.36)]
        : (density === 'detailed'
          ? maxScoreTrack[Math.floor(maxScoreTrack.length * 0.14)]
          : maxScoreTrack[Math.floor(maxScoreTrack.length * 0.24)]);
      for (let f = 0; f < numFrames; f++) {
        if (melodyScores[f] < minSalience) melodyMidis[f] = -1;
      }
    }

    if (onProgress) onProgress(94, 'Pulizia ritmica e sincronizzazione...');
    await yieldFrame();

    const bpm = estimateBpm(onsetCurve, frameDt);
    const rhNotes = smoothAndExtractNotes(melodyMidis, melodyScores, frameDt, 'right', density);
    const lhNotes = mode === 'both'
      ? smoothAndExtractNotes(bassMidis, bassScores, frameDt, 'left', density === 'detailed' ? 'balanced' : 'easy')
      : [];

    const notes = [...rhNotes, ...lhNotes].sort((a, b) => a.time - b.time || a.midi - b.midi);
    if (onProgress) onProgress(100, 'Conversione completata!');

    return {
      notes,
      bpm,
      duration: +duration.toFixed(3),
      range: M.computeSongRange(notes),
      timeSignature: { numerator: 4, denominator: 4 }
    };
  }

  PBT.audioTranscriber = {
    parseMediaUrl,
    transcribeBlob
  };
})(window);
