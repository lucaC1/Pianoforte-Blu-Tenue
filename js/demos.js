(function (global) {
  'use strict';

  const PBT = global.PianoBluTenue = global.PianoBluTenue || {};
  const M = PBT.music;

  function buildDemo({ id, title, artist, bpm, timeSignature, rh, lh, lyrics, level }) {
    const rhNotes = M.parseManualText(rh, bpm, 'right').notes;
    const lhNotes = M.parseManualText(lh, bpm, 'left').notes;
    const notes = [...rhNotes, ...lhNotes].sort((a, b) => a.time - b.time || a.midi - b.midi);
    return {
      schemaVersion: '1.0',
      id,
      title,
      artist,
      level,
      sourceType: 'demo',
      bpm,
      timeSignature,
      range: M.computeSongRange(notes),
      tracks: [
        { id: 'rh', name: 'Mano Destra', hand: 'right', color: '#7DD3FC' },
        { id: 'lh', name: 'Mano Sinistra', hand: 'left', color: '#34D399' }
      ],
      notes,
      lyrics: lyrics || [],
      karaokeAudio: null
    };
  }

  const innoAllaGioia = buildDemo({
    id: 'demo-inno-gioia',
    title: 'Inno alla Gioia',
    artist: 'L. van Beethoven',
    level: 'Principiante',
    bpm: 116,
    timeSignature: { numerator: 4, denominator: 4 },
    rh: [
      'Mi4 Mi4 Fa4 Sol4 | Sol4 Fa4 Mi4 Re4 | Do4 Do4 Re4 Mi4 | Mi4(1.5) Re4(0.5) Re4(2)',
      'Mi4 Mi4 Fa4 Sol4 | Sol4 Fa4 Mi4 Re4 | Do4 Do4 Re4 Mi4 | Re4(1.5) Do4(0.5) Do4(2)',
      'Re4 Re4 Mi4 Do4 | Re4 Mi4(0.5) Fa4(0.5) Mi4 Do4 | Re4 Mi4(0.5) Fa4(0.5) Mi4 Re4 | Do4 Re4 Sol3(2)',
      'Mi4 Mi4 Fa4 Sol4 | Sol4 Fa4 Mi4 Re4 | Do4 Do4 Re4 Mi4 | Re4(1.5) Do4(0.5) Do4(2)'
    ].join(' | '),
    lh: [
      'Do3(2) Sol3(2) | Do3(2) Sol3(2) | Do3(2) Mi3(2) | Sol2(4)',
      'Do3(2) Sol3(2) | Do3(2) Sol3(2) | Do3(2) Mi3(2) | Sol2(2) Do3(2)',
      'Sol2(4) | Sol2(4) | Sol2(4) | Mi3(2) Sol2(2)',
      'Do3(2) Sol3(2) | Do3(2) Sol3(2) | Do3(2) Mi3(2) | Sol2(2) [Do3+Sol3](2)'
    ].join(' | ')
  });

  const perElisa = buildDemo({
    id: 'demo-per-elisa',
    title: 'Per Elisa (Tema)',
    artist: 'L. van Beethoven',
    level: 'Intermedio',
    bpm: 132,
    timeSignature: { numerator: 3, denominator: 8 },
    rh: [
      'Mi5(0.5) Re#5(0.5) Mi5(0.5) Re#5(0.5) Mi5(0.5) Si4(0.5) Re5(0.5) Do5(0.5) La4(1)',
      'P(0.5) Do4(0.5) Mi4(0.5) La4(0.5) Si4(1)',
      'P(0.5) Mi4(0.5) Sol#4(0.5) Si4(0.5) Do5(1)',
      'P(0.5) Mi4(0.5) Mi5(0.5) Re#5(0.5) Mi5(0.5) Re#5(0.5) Mi5(0.5) Si4(0.5) Re5(0.5) Do5(0.5) La4(1)',
      'P(0.5) Do4(0.5) Mi4(0.5) La4(0.5) Si4(1)',
      'P(0.5) Mi4(0.5) Do5(0.5) Si4(0.5) La4(2)'
    ].join(' '),
    lh: [
      'P(4) La2(0.5) Mi3(0.5) La3(0.5) P(1.5)',
      'Mi2(0.5) Mi3(0.5) Sol#3(0.5) P(1.5)',
      'La2(0.5) Mi3(0.5) La3(0.5) P(4)',
      'La2(0.5) Mi3(0.5) La3(0.5) P(1.5)',
      'Mi2(0.5) Mi3(0.5) Sol#3(0.5) P(1.5)',
      'La2(0.5) Mi3(0.5) La3(1)'
    ].join(' ')
  });

  // 108 BPM -> 1 beat = 0.5556s
  const beatT = (b) => +(b * (60 / 108)).toFixed(2);
  const tantiAuguri = buildDemo({
    id: 'demo-tanti-auguri',
    title: 'Tanti Auguri a Te',
    artist: 'Tradizionale',
    level: 'Principiante',
    bpm: 108,
    timeSignature: { numerator: 3, denominator: 4 },
    rh: [
      'Sol4(0.75) Sol4(0.25) | La4 Sol4 Do5 | Si4(2)',
      'Sol4(0.75) Sol4(0.25) | La4 Sol4 Re5 | Do5(2)',
      'Sol4(0.75) Sol4(0.25) | Sol5 Mi5 Do5 | Si4 La4(2)',
      'Fa5(0.75) Fa5(0.25) | Mi5 Do5 Re5 | Do5(2)'
    ].join(' | '),
    lh: [
      'P(1) | [Do3+Mi3+Sol3](3) | [Sol2+Si2+Re3](2)',
      'P(1) | [Sol2+Si2+Re3](3) | [Do3+Mi3+Sol3](2)',
      'P(1) | [Do3+Mi3+Sol3](3) | [Fa2+La2+Do3](3)',
      'P(1) | [Do3+Sol3](2) [Sol2+Re3](1) | [Do3+Mi3+Sol3](2)'
    ].join(' | '),
    lyrics: [
      { time: beatT(0), text: 'Tanti auguri a te...' },
      { time: beatT(6), text: 'Tanti auguri a te...' },
      { time: beatT(12), text: 'Tanti auguri, tanti auguri...' },
      { time: beatT(19), text: 'Tanti auguri a te!' }
    ]
  });

  const bachPreludio = buildDemo({
    id: 'demo-bach-preludio',
    title: 'Preludio in Do Maggiore',
    artist: 'J.S. Bach (BWV 846 — Estratto)',
    level: 'Intermedio',
    bpm: 84,
    timeSignature: { numerator: 4, denominator: 4 },
    rh: [
      // Bar 1: C
      'P(0.25) Mi4(0.25) Sol4(0.25) Do5(0.25) Mi5(0.25) Sol4(0.25) Do5(0.25) Mi5(0.25) P(0.25) Mi4(0.25) Sol4(0.25) Do5(0.25) Mi5(0.25) Sol4(0.25) Do5(0.25) Mi5(0.25)',
      // Bar 2: Dm7/C
      'P(0.25) Re4(0.25) La4(0.25) Re5(0.25) Fa5(0.25) La4(0.25) Re5(0.25) Fa5(0.25) P(0.25) Re4(0.25) La4(0.25) Re5(0.25) Fa5(0.25) La4(0.25) Re5(0.25) Fa5(0.25)',
      // Bar 3: G7/B
      'P(0.25) Re4(0.25) Sol4(0.25) Re5(0.25) Fa5(0.25) Sol4(0.25) Re5(0.25) Fa5(0.25) P(0.25) Re4(0.25) Sol4(0.25) Re5(0.25) Fa5(0.25) Sol4(0.25) Re5(0.25) Fa5(0.25)',
      // Bar 4: C
      'P(0.25) Mi4(0.25) Sol4(0.25) Do5(0.25) Mi5(0.25) Sol4(0.25) Do5(0.25) Mi5(0.25) P(0.25) Mi4(0.25) Sol4(0.25) Do5(0.25) Mi5(0.25) Sol4(0.25) Do5(0.25) Mi5(0.25)',
      // Bar 5: Am/C
      'P(0.25) Mi4(0.25) La4(0.25) Mi5(0.25) La5(0.25) La4(0.25) Mi5(0.25) La5(0.25) P(0.25) Mi4(0.25) La4(0.25) Mi5(0.25) La5(0.25) La4(0.25) Mi5(0.25) La5(0.25)',
      // Bar 6: D7/C
      'P(0.25) Re4(0.25) Fa#4(0.25) La4(0.25) Re5(0.25) Fa#4(0.25) La4(0.25) Re5(0.25) P(0.25) Re4(0.25) Fa#4(0.25) La4(0.25) Re5(0.25) Fa#4(0.25) La4(0.25) Re5(0.25)',
      // Bar 7: G/B
      'P(0.25) Re4(0.25) Sol4(0.25) Re5(0.25) Sol5(0.25) Sol4(0.25) Re5(0.25) Sol5(0.25) P(0.25) Re4(0.25) Sol4(0.25) Re5(0.25) Sol5(0.25) Sol4(0.25) Re5(0.25) Sol5(0.25)',
      // Bar 8: Final C chord
      '[Mi4+Sol4+Do5+Mi5](4)'
    ].join(' '),
    lh: [
      'Do4(2) Do4(2)',
      'Do4(2) Do4(2)',
      'Si3(2) Si3(2)',
      'Do4(2) Do4(2)',
      'Do4(2) Do4(2)',
      'Do4(2) Do4(2)',
      'Si3(2) Si3(2)',
      '[Do3+Sol3](4)'
    ].join(' ')
  });

  PBT.demos = PBT.mindflayerSong
    ? [PBT.mindflayerSong, innoAllaGioia, perElisa, tantiAuguri, bachPreludio]
    : [innoAllaGioia, perElisa, tantiAuguri, bachPreludio];
})(window);
