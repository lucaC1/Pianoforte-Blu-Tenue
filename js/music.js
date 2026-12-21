(function (global) {
  'use strict';

  const PBT = global.PianoBluTenue = global.PianoBluTenue || {};

  const IT_NAMES = ['Do', 'Do#', 'Re', 'Re#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'];
  const EN_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const BLACK_PC = new Set([1, 3, 6, 8, 10]);

  const HAND_COLORS = {
    right: { white: '#7DD3FC', black: '#0284C7', glow: 'rgba(125, 211, 252, 0.72)' },
    left: { white: '#34D399', black: '#059669', glow: 'rgba(52, 211, 153, 0.72)' }
  };

  // 7-note rainbow palette for optional "Colori per Nota" mode
  const PITCH_COLORS = {
    0: { white: '#F87171', black: '#DC2626' }, // Do / C
    1: { white: '#FB923C', black: '#EA580C' },
    2: { white: '#FBBF24', black: '#D97706' }, // Re / D
    3: { white: '#A3E635', black: '#65A30D' },
    4: { white: '#34D399', black: '#059669' }, // Mi / E
    5: { white: '#22D3EE', black: '#0891B2' }, // Fa / F
    6: { white: '#60A5FA', black: '#2563EB' },
    7: { white: '#7DD3FC', black: '#0284C7' }, // Sol / G
    8: { white: '#818CF8', black: '#4F46E5' },
    9: { white: '#A78BFA', black: '#7C3AED' }, // La / A
    10: { white: '#E879F9', black: '#C026D3' },
    11: { white: '#F472B6', black: '#DB2777' } // Si / B
  };

  const NOTE_BASE_MAP = {
    do: 0, re: 2, mi: 4, fa: 5, sol: 7, la: 9, si: 11,
    c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11
  };

  function isBlackKey(midi) {
    return BLACK_PC.has(((midi % 12) + 12) % 12);
  }

  function midiToFreq(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  function midiToName(midi, style = 'it', includeOctave = true) {
    const pc = ((midi % 12) + 12) % 12;
    const oct = Math.floor(midi / 12) - 1;
    const base = style === 'en' ? EN_NAMES[pc] : IT_NAMES[pc];
    return includeOctave ? base + oct : base;
  }

  function getNoteColor(midi, hand, colorMode = 'hand') {
    const black = isBlackKey(midi);
    if (colorMode === 'pitch') {
      const pc = ((midi % 12) + 12) % 12;
      const entry = PITCH_COLORS[pc] || HAND_COLORS.right;
      return {
        fill: black ? entry.black : entry.white,
        glow: entry.white
      };
    }
    const palette = hand === 'left' ? HAND_COLORS.left : HAND_COLORS.right;
    return {
      fill: black ? palette.black : palette.white,
      glow: palette.white
    };
  }

  function parseNoteToken(rawToken) {
    const clean = String(rawToken || '')
      .trim()
      .replace(/♯/g, '#')
      .replace(/♭/g, 'b');
    const m = clean.match(/^(sol|do|re|mi|fa|la|si|[a-g])([#b]?)(-?\d)?$/i);
    if (!m) return null;
    const baseName = m[1].toLowerCase();
    const acc = m[2];
    const oct = m[3] !== undefined ? parseInt(m[3], 10) : 4;
    let pc = NOTE_BASE_MAP[baseName];
    if (pc === undefined) return null;
    if (acc === '#') pc += 1;
    else if (acc === 'b') pc -= 1;
    const midi = (oct + 1) * 12 + pc;
    if (midi < 21 || midi > 108) return null;
    return midi;
  }

  function parseDurationStr(durStr) {
    if (!durStr) return 1;
    const trimmed = durStr.trim().replace(',', '.');
    if (trimmed.includes('/')) {
      const parts = trimmed.split('/');
      const num = parseFloat(parts[0]);
      const den = parseFloat(parts[1]);
      if (num > 0 && den > 0) return num / den;
      return 1;
    }
    const val = parseFloat(trimmed);
    return Number.isFinite(val) && val > 0 && val <= 32 ? val : 1;
  }

  function parseManualText(text, bpm = 110, hand = 'right') {
    const safeBpm = Math.max(30, Math.min(260, Number(bpm) || 110));
    const secPerBeat = 60 / safeBpm;
    const notes = [];
    const errors = [];
    let currentBeat = 0;

    // Normalize separators: keep bracketed chords intact, strip barlines
    const source = String(text || '').replace(/[|]/g, ' ');
    const tokenRegex = /\[[^\]]+\](?:\([^)]+\))?|[^\s,;]+/g;
    let match;
    let idx = 0;

    while ((match = tokenRegex.exec(source)) !== null) {
      const raw = match[0].trim();
      if (!raw) continue;

      // Chord syntax: [Do4+Mi4+Sol4](2)
      if (raw.startsWith('[')) {
        const cm = raw.match(/^\[([^\]]+)\](?:\(([^)]+)\))?$/);
        if (!cm) {
          errors.push(`Accordo non valido: "${raw}"`);
          continue;
        }
        const durBeats = parseDurationStr(cm[2]);
        const parts = cm[1].split(/[+\s,]+/).filter(Boolean);
        let validInChord = 0;
        for (const p of parts) {
          const midi = parseNoteToken(p);
          if (midi === null) {
            errors.push(`Nota non riconosciuta in accordo: "${p}"`);
            continue;
          }
          notes.push({
            id: `${hand[0]}_${idx++}`,
            midi,
            time: +(currentBeat * secPerBeat).toFixed(4),
            duration: +(durBeats * secPerBeat * 0.96).toFixed(4),
            velocity: hand === 'left' ? 0.68 : 0.85,
            hand
          });
          validInChord++;
        }
        if (validInChord > 0) currentBeat += durBeats;
        continue;
      }

      // Rest syntax: P, P(2), -, -(0.5), R(1)
      const rm = raw.match(/^(?:p|r|pausa|rest|-)(?:\(([^)]+)\))?$/i);
      if (rm) {
        currentBeat += parseDurationStr(rm[1]);
        continue;
      }

      // Single note syntax: Mi4(1.5), C#5, Sol3(0.5)
      const nm = raw.match(/^([^(]+?)(?:\(([^)]+)\))?$/);
      if (!nm) {
        errors.push(`Token non valido: "${raw}"`);
        continue;
      }
      const midi = parseNoteToken(nm[1]);
      if (midi === null) {
        errors.push(`Nota non riconosciuta: "${raw}"`);
        continue;
      }
      const durBeats = parseDurationStr(nm[2]);
      notes.push({
        id: `${hand[0]}_${idx++}`,
        midi,
        time: +(currentBeat * secPerBeat).toFixed(4),
        duration: +(durBeats * secPerBeat * 0.96).toFixed(4),
        velocity: hand === 'left' ? 0.68 : 0.85,
        hand
      });
      currentBeat += durBeats;
    }

    return {
      notes,
      errors,
      duration: +(currentBeat * secPerBeat).toFixed(3)
    };
  }

  function parseLyricsText(text) {
    const out = [];
    const lines = String(text || '').split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const m = trimmed.match(/^(\d+(?:[.,]\d+)?)\s*[:=\-]\s*(.+)$/);
      if (m) {
        const sec = parseFloat(m[1].replace(',', '.'));
        const content = m[2].trim();
        if (Number.isFinite(sec) && content) {
          out.push({ time: sec, text: content });
        }
      }
    }
    out.sort((a, b) => a.time - b.time);
    return out;
  }

  function formatBeatDur(beats) {
    const rounded = Math.round(beats * 4) / 4;
    if (Math.abs(rounded - 1) < 0.05) return '';
    if (rounded <= 0.25) return '(0.25)';
    return `(${+rounded.toFixed(2)})`;
  }

  function notesToManualText(notes, bpm = 110) {
    if (!notes || !notes.length) return '';
    const safeBpm = Math.max(30, Number(bpm) || 110);
    const beatSec = 60 / safeBpm;
    const sorted = [...notes].sort((a, b) => a.time - b.time || a.midi - b.midi);

    // Group simultaneous notes into chords
    const groups = [];
    for (const n of sorted) {
      const last = groups[groups.length - 1];
      if (last && Math.abs(n.time - last.time) < 0.04) {
        last.notes.push(n);
      } else {
        groups.push({ time: n.time, notes: [n] });
      }
    }

    const tokens = [];
    let cursor = 0;
    for (const g of groups) {
      const gapBeats = (g.time - cursor) / beatSec;
      if (gapBeats > 0.2) {
        const restBeats = Math.round(gapBeats * 4) / 4;
        if (restBeats >= 0.25) {
          tokens.push(`P${formatBeatDur(restBeats)}`);
          cursor += restBeats * beatSec;
        }
      }
      const maxDur = Math.max(...g.notes.map((x) => x.duration));
      const durBeats = Math.max(0.25, Math.round((maxDur / beatSec) * 4) / 4);
      const durStr = formatBeatDur(durBeats);
      if (g.notes.length > 1) {
        const names = g.notes.map((x) => midiToName(x.midi, 'it', true)).join('+');
        tokens.push(`[${names}]${durStr}`);
      } else {
        tokens.push(`${midiToName(g.notes[0].midi, 'it', true)}${durStr}`);
      }
      cursor = g.time + durBeats * beatSec;
    }
    return tokens.join(' ');
  }

  function computeSongRange(notes) {
    if (!notes || !notes.length) {
      return { minMidi: 48, maxMidi: 76 };
    }
    let min = Infinity;
    let max = -Infinity;
    for (const n of notes) {
      if (n.midi < min) min = n.midi;
      if (n.midi > max) max = n.midi;
    }
    return { minMidi: min, maxMidi: max };
  }

  function getSongDuration(song) {
    if (!song || !song.notes || !song.notes.length) return 0;
    let end = 0;
    for (const n of song.notes) {
      const t = n.time + n.duration;
      if (t > end) end = t;
    }
    return end;
  }

  function formatTime(sec) {
    const safe = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(safe / 60);
    const s = safe % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  PBT.music = {
    IT_NAMES,
    EN_NAMES,
    HAND_COLORS,
    PITCH_COLORS,
    isBlackKey,
    midiToFreq,
    midiToName,
    getNoteColor,
    parseNoteToken,
    parseManualText,
    parseLyricsText,
    notesToManualText,
    computeSongRange,
    getSongDuration,
    formatTime
  };
})(window);
