(function (global) {
  'use strict';

  const PBT = global.PianoBluTenue = global.PianoBluTenue || {};
  const M = PBT.music;

  function readAscii(view, offset, len) {
    let s = '';
    for (let i = 0; i < len && offset + i < view.byteLength; i++) {
      s += String.fromCharCode(view.getUint8(offset + i));
    }
    return s;
  }

  function decodeBytes(bytes) {
    try {
      return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    } catch (_) {
      let s = '';
      for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
      return s;
    }
  }

  function readVLQ(view, state) {
    let value = 0;
    for (let i = 0; i < 4; i++) {
      if (state.offset >= view.byteLength) return value;
      const b = view.getUint8(state.offset++);
      value = (value << 7) | (b & 0x7f);
      if ((b & 0x80) === 0) break;
    }
    return value;
  }

  function buildTempoMap(tempoEvents, division) {
    const sorted = tempoEvents.length
      ? [...tempoEvents].sort((a, b) => a.tick - b.tick)
      : [{ tick: 0, usPerQuarter: 500000 }];
    if (sorted[0].tick > 0) {
      sorted.unshift({ tick: 0, usPerQuarter: 500000 });
    }
    const map = [];
    let currentTime = 0;
    let prevTick = 0;
    let prevUs = sorted[0].usPerQuarter;
    for (let i = 0; i < sorted.length; i++) {
      const ev = sorted[i];
      if (i > 0) {
        currentTime += ((ev.tick - prevTick) * prevUs) / (division * 1e6);
      }
      map.push({ tick: ev.tick, time: currentTime, usPerQuarter: ev.usPerQuarter });
      prevTick = ev.tick;
      prevUs = ev.usPerQuarter;
    }
    return map;
  }

  function tickToSeconds(tick, tempoMap, division) {
    let seg = tempoMap[0];
    for (let i = 1; i < tempoMap.length; i++) {
      if (tempoMap[i].tick <= tick) seg = tempoMap[i];
      else break;
    }
    return seg.time + ((tick - seg.tick) * seg.usPerQuarter) / (division * 1e6);
  }

  function parseMidi(arrayBuffer, fileName = 'Spartito MIDI') {
    const view = new DataView(arrayBuffer);
    if (view.byteLength < 14 || readAscii(view, 0, 4) !== 'MThd') {
      throw new Error('File MIDI non valido (intestazione MThd mancante).');
    }

    const headerLen = view.getUint32(4, false);
    const format = view.getUint16(8, false);
    const numTracks = view.getUint16(10, false);
    const division = view.getUint16(12, false);
    if ((division & 0x8000) !== 0) {
      throw new Error('Formato temporale SMPTE non supportato in questa versione.');
    }

    let offset = 8 + headerLen;
    const tempoEvents = [];
    const lyricEvents = [];
    const trackNotes = [];
    let timeSignature = { numerator: 4, denominator: 4 };
    let firstTitle = '';

    for (let t = 0; t < numTracks && offset + 8 <= view.byteLength; t++) {
      const chunkId = readAscii(view, offset, 4);
      const chunkLen = view.getUint32(offset + 4, false);
      offset += 8;
      const trackEnd = Math.min(view.byteLength, offset + chunkLen);

      if (chunkId !== 'MTrk') {
        offset = trackEnd;
        continue;
      }

      const state = { offset };
      let tick = 0;
      let runningStatus = 0;
      const activeNotes = new Map(); // key: `${ch}_${midi}` -> stack
      const notesInTrack = [];
      let trackName = '';

      while (state.offset < trackEnd) {
        const delta = readVLQ(view, state);
        tick += delta;
        if (state.offset >= trackEnd) break;

        let status = view.getUint8(state.offset);
        if (status < 0x80) {
          if (runningStatus === 0) break;
          status = runningStatus;
        } else {
          state.offset++;
          if (status < 0xf0) runningStatus = status;
        }

        if (status === 0xff) {
          // Meta event
          const metaType = view.getUint8(state.offset++);
          const metaLen = readVLQ(view, state);
          const dataStart = state.offset;
          const dataEnd = Math.min(trackEnd, dataStart + metaLen);
          const bytes = new Uint8Array(arrayBuffer, dataStart, Math.max(0, dataEnd - dataStart));

          if (metaType === 0x51 && metaLen >= 3) {
            const us = (view.getUint8(dataStart) << 16) | (view.getUint8(dataStart + 1) << 8) | view.getUint8(dataStart + 2);
            if (us > 0) tempoEvents.push({ tick, usPerQuarter: us });
          } else if (metaType === 0x58 && metaLen >= 2) {
            timeSignature = {
              numerator: view.getUint8(dataStart),
              denominator: Math.pow(2, view.getUint8(dataStart + 1))
            };
          } else if (metaType === 0x03 && !trackName) {
            trackName = decodeBytes(bytes).trim();
            if (t === 0 && trackName && !firstTitle) firstTitle = trackName;
          } else if (metaType === 0x05 || metaType === 0x01) {
            const txt = decodeBytes(bytes).trim();
            if (txt && !txt.startsWith('@') && metaType === 0x05) {
              lyricEvents.push({ tick, text: txt });
            }
          } else if (metaType === 0x2f) {
            state.offset = trackEnd;
            break;
          }
          state.offset = dataEnd;
        } else if (status === 0xf0 || status === 0xf7) {
          const sysexLen = readVLQ(view, state);
          state.offset = Math.min(trackEnd, state.offset + sysexLen);
        } else {
          const type = status & 0xf0;
          const channel = status & 0x0f;
          const data1 = view.getUint8(state.offset++);
          const data2 = (type === 0xc0 || type === 0xd0) ? 0 : view.getUint8(state.offset++);

          // Skip percussion channel 10 (index 9)
          if (channel === 9) continue;

          if (type === 0x90 && data2 > 0) {
            const key = `${channel}_${data1}`;
            let stack = activeNotes.get(key);
            if (!stack) {
              stack = [];
              activeNotes.set(key, stack);
            }
            stack.push({ startTick: tick, velocity: Math.max(0.25, data2 / 127), midi: data1 });
          } else if (type === 0x80 || (type === 0x90 && data2 === 0)) {
            const key = `${channel}_${data1}`;
            const stack = activeNotes.get(key);
            if (stack && stack.length > 0) {
              const started = stack.pop();
              if (tick > started.startTick && started.midi >= 21 && started.midi <= 108) {
                notesInTrack.push({
                  startTick: started.startTick,
                  endTick: tick,
                  midi: started.midi,
                  velocity: started.velocity,
                  trackIndex: t
                });
              }
            }
          }
        }
      }

      if (notesInTrack.length > 0) {
        const avgMidi = notesInTrack.reduce((sum, n) => sum + n.midi, 0) / notesInTrack.length;
        trackNotes.push({ index: t, name: trackName || `Traccia ${t + 1}`, avgMidi, notes: notesInTrack });
      }

      offset = trackEnd;
    }

    if (trackNotes.length === 0) {
      throw new Error('Nessuna nota melodica trovata nel file MIDI.');
    }

    const tempoMap = buildTempoMap(tempoEvents, division);
    const initialBpm = Math.round(60e6 / tempoMap[0].usPerQuarter);

    // Assign hands cleanly
    const assignedNotes = [];
    let idx = 0;
    if (trackNotes.length >= 2) {
      const sortedByPitch = [...trackNotes].sort((a, b) => b.avgMidi - a.avgMidi);
      const rightTrackIdx = new Set([sortedByPitch[0].index]);
      // Any track with average pitch >= C4 goes right if clearly treble
      for (const tr of trackNotes) {
        if (tr.avgMidi >= 62) rightTrackIdx.add(tr.index);
      }
      for (const tr of trackNotes) {
        const hand = rightTrackIdx.has(tr.index) ? 'right' : 'left';
        for (const n of tr.notes) {
          const startSec = tickToSeconds(n.startTick, tempoMap, division);
          const endSec = tickToSeconds(n.endTick, tempoMap, division);
          assignedNotes.push({
            id: `m_${idx++}`,
            midi: n.midi,
            time: +startSec.toFixed(4),
            duration: +Math.max(0.08, endSec - startSec).toFixed(4),
            velocity: +n.velocity.toFixed(2),
            hand
          });
        }
      }
    } else {
      for (const n of trackNotes[0].notes) {
        const startSec = tickToSeconds(n.startTick, tempoMap, division);
        const endSec = tickToSeconds(n.endTick, tempoMap, division);
        assignedNotes.push({
          id: `m_${idx++}`,
          midi: n.midi,
          time: +startSec.toFixed(4),
          duration: +Math.max(0.08, endSec - startSec).toFixed(4),
          velocity: +n.velocity.toFixed(2),
          hand: n.midi >= 60 ? 'right' : 'left'
        });
      }
    }

    assignedNotes.sort((a, b) => a.time - b.time || a.midi - b.midi);

    // Group lyrics into short phrases
    const lyrics = [];
    if (lyricEvents.length > 0) {
      let buf = '';
      let bufTime = 0;
      let lastTime = -10;
      for (const le of lyricEvents.sort((a, b) => a.tick - b.tick)) {
        const sec = tickToSeconds(le.tick, tempoMap, division);
        const startsLine = le.text.startsWith('/') || le.text.startsWith('\\') || sec - lastTime > 2.2 || buf.length > 42;
        const cleanTxt = le.text.replace(/^[/\\]+/, '');
        if (!cleanTxt) continue;
        if (buf && startsLine) {
          lyrics.push({ time: +bufTime.toFixed(2), text: buf.trim() });
          buf = '';
        }
        if (!buf) bufTime = sec;
        buf += (buf && !cleanTxt.startsWith('-') ? ' ' : '') + cleanTxt;
        lastTime = sec;
      }
      if (buf.trim()) lyrics.push({ time: +bufTime.toFixed(2), text: buf.trim() });
    }

    const cleanFileTitle = String(fileName || 'Spartito MIDI')
      .replace(/\.(mid|midi|kar)$/i, '')
      .replace(/[_-]+/g, ' ')
      .trim();

    return {
      schemaVersion: '1.0',
      id: `midi_${Date.now()}`,
      title: cleanFileTitle || firstTitle || 'Spartito MIDI',
      artist: `Importato da MIDI (${format === 0 ? 'Type 0' : `${trackNotes.length} tracce`})`,
      sourceType: 'midi',
      bpm: Math.max(40, Math.min(240, initialBpm)),
      timeSignature,
      range: M.computeSongRange(assignedNotes),
      tracks: [
        { id: 'rh', name: 'Mano Destra', hand: 'right', color: '#7DD3FC' },
        { id: 'lh', name: 'Mano Sinistra', hand: 'left', color: '#34D399' }
      ],
      notes: assignedNotes,
      lyrics,
      karaokeAudio: null
    };
  }

  PBT.midiParser = { parseMidi };
})(window);
