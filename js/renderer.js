(function (global) {
  'use strict';

  const PBT = global.PianoBluTenue = global.PianoBluTenue || {};
  const M = PBT.music;

  function roundRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }

  // Dramatic fire palettes for falling notes
  const FIRE_THEMES = {
    rightClassic: {
      core: '#FFFBEB',
      inner: '#FDE047',
      mid: '#F97316',
      outer: '#DC2626',
      tip: 'rgba(185, 28, 28, 0)',
      glow: 'rgba(249, 115, 22, 0.55)',
      ember: '#FDBA74',
      keyFill: '#FB923C',
      keyBlack: '#EA580C'
    },
    leftBlue: {
      core: '#F0F9FF',
      inner: '#BAE6FD',
      mid: '#38BDF8',
      outer: '#1D4ED8',
      tip: 'rgba(29, 78, 216, 0)',
      glow: 'rgba(56, 189, 248, 0.55)',
      ember: '#7DD3FC',
      keyFill: '#7DD3FC',
      keyBlack: '#0284C7'
    },
    leftEmerald: {
      core: '#ECFDF5',
      inner: '#6EE7B7',
      mid: '#10B981',
      outer: '#047857',
      tip: 'rgba(4, 120, 87, 0)',
      glow: 'rgba(16, 185, 129, 0.55)',
      ember: '#6EE7B7',
      keyFill: '#34D399',
      keyBlack: '#059669'
    }
  };

  function getFirePalette(note, colorMode) {
    // Back-compat: map old 'hand' pref to 'fire-classic'
    const mode = colorMode === 'hand' ? 'fire-classic' : colorMode;
    if (mode === 'pitch') {
      const c = M.getNoteColor(note.midi, note.hand, 'pitch');
      return {
        core: '#FFFFFF',
        inner: c.glow,
        mid: c.fill,
        outer: c.fill,
        tip: 'rgba(0,0,0,0)',
        glow: c.glow,
        ember: c.glow,
        keyFill: c.fill,
        keyBlack: c.fill
      };
    }
    if (mode === 'fire-blue') {
      return note.hand === 'left' ? FIRE_THEMES.leftEmerald : FIRE_THEMES.leftBlue;
    }
    // Default: 'fire-classic' ("Fuoco Vivo": RH real fire, LH arcane powder-blue fire)
    return note.hand === 'left' ? FIRE_THEMES.leftBlue : FIRE_THEMES.rightClassic;
  }

  class PianoRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.width = 800;
      this.height = 400;
      this.dpr = 1;

      this.opts = {
        rangePreset: 'auto',
        labelStyle: 'it',
        colorMode: 'fire-classic',
        handFilter: 'both'
      };

      this.minMidi = 48; // C3
      this.maxMidi = 76; // E5
      this.whiteKeys = [];
      this.blackKeys = [];
      this.keyByMidi = new Map();
      this.fallHeight = 264;
      this.kbHeight = 136;
      this.kbTop = 264;
      this.particles = [];
      this.errorFlashes = new Map(); // midi -> expireMs
      this.hitFlashes = new Map(); // midi -> { expireMs, color }
      this.frameCount = 0;

      this.resize();
    }

    setOptions(opts) {
      this.opts = { ...this.opts, ...opts };
      if (this.opts.colorMode === 'hand') this.opts.colorMode = 'fire-classic';
      this.buildKeyGeometry();
    }

    updateRange(song) {
      const preset = this.opts.rangePreset;
      let min = 48;
      let max = 76;

      if (preset === '2oct') {
        min = 48; max = 72;
      } else if (preset === '4oct') {
        min = 36; max = 84;
      } else if (preset === '5oct') {
        min = 36; max = 96;
      } else if (preset === '88') {
        min = 21; max = 108;
      } else {
        const r = (song && song.range) ? song.range : M.computeSongRange(song ? song.notes : []);
        min = Math.max(21, r.minMidi - 3);
        max = Math.min(108, r.maxMidi + 3);
        if (max - min < 24) {
          const center = Math.round((min + max) / 2);
          min = Math.max(21, center - 12);
          max = Math.min(108, center + 12);
        }
        if (min > 60 && min - 60 <= 12) min = 60;
        if (max < 60 && 60 - max <= 12) max = 60;
      }

      while (M.isBlackKey(min) && min > 21) min--;
      while (M.isBlackKey(max) && max < 108) max++;

      this.minMidi = min;
      this.maxMidi = max;
      this.buildKeyGeometry();
    }

    resize() {
      const rect = this.canvas.getBoundingClientRect();
      const w = Math.max(300, Math.round(rect.width || window.innerWidth));
      const h = Math.max(240, Math.round(rect.height || window.innerHeight));
      const dpr = Math.min(2, window.devicePixelRatio || 1);

      this.width = w;
      this.height = h;
      this.dpr = dpr;
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const isShortLandscape = h <= 430;
      const desiredKb = Math.round(h * (isShortLandscape ? 0.34 : 0.30));
      this.kbHeight = Math.max(96, Math.min(210, desiredKb));
      this.kbTop = h - this.kbHeight;
      this.fallHeight = this.kbTop;

      this.buildKeyGeometry();
    }

    buildKeyGeometry() {
      this.whiteKeys = [];
      this.blackKeys = [];
      this.keyByMidi.clear();

      let whiteCount = 0;
      for (let m = this.minMidi; m <= this.maxMidi; m++) {
        if (!M.isBlackKey(m)) whiteCount++;
      }
      if (whiteCount < 1) return;

      const whiteW = this.width / whiteCount;
      const blackW = whiteW * 0.62;
      const blackH = this.kbHeight * 0.62;

      let wi = 0;
      for (let m = this.minMidi; m <= this.maxMidi; m++) {
        if (!M.isBlackKey(m)) {
          const k = { midi: m, isBlack: false, x: wi * whiteW, y: this.kbTop, w: whiteW, h: this.kbHeight };
          this.whiteKeys.push(k);
          this.keyByMidi.set(m, k);
          wi++;
        }
      }

      for (let m = this.minMidi; m <= this.maxMidi; m++) {
        if (M.isBlackKey(m)) {
          const leftWhite = this.keyByMidi.get(m - 1);
          const rightWhite = this.keyByMidi.get(m + 1);
          let bx = 0;
          if (leftWhite) bx = leftWhite.x + leftWhite.w - blackW / 2;
          else if (rightWhite) bx = rightWhite.x - blackW / 2;
          const k = { midi: m, isBlack: true, x: bx, y: this.kbTop, w: blackW, h: blackH };
          this.blackKeys.push(k);
          this.keyByMidi.set(m, k);
        }
      }
    }

    getLayout() {
      return {
        width: this.width,
        height: this.height,
        kbTop: this.kbTop,
        kbHeight: this.kbHeight,
        fallHeight: this.fallHeight,
        minMidi: this.minMidi,
        maxMidi: this.maxMidi
      };
    }

    getMidiAtPoint(cssX, cssY) {
      if (cssY < this.kbTop - 6 || cssY > this.height) return null;
      for (const k of this.blackKeys) {
        if (cssX >= k.x && cssX <= k.x + k.w && cssY >= k.y && cssY <= k.y + k.h) return k.midi;
      }
      for (const k of this.whiteKeys) {
        if (cssX >= k.x && cssX <= k.x + k.w && cssY >= k.y && cssY <= k.y + k.h) return k.midi;
      }
      return null;
    }

    spawnHitEffect(midi, color = '#FB923C') {
      const k = this.keyByMidi.get(midi);
      if (!k) return;
      const cx = k.x + k.w / 2;
      const now = performance.now();
      this.hitFlashes.set(midi, { expireMs: now + 240, color });

      const count = 14;
      for (let i = 0; i < count; i++) {
        const angle = -Math.PI * (0.12 + Math.random() * 0.76);
        const speed = 55 + Math.random() * 145;
        this.particles.push({
          x: cx + (Math.random() - 0.5) * k.w * 0.7,
          y: this.kbTop - 1,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          life: 0,
          maxLife: 0.30 + Math.random() * 0.32,
          size: 2.2 + Math.random() * 3.8,
          color: i % 3 === 0 ? '#FFFBEB' : (i % 2 === 0 ? '#FDE047' : color),
          isEmber: false
        });
      }
      if (this.particles.length > 180) {
        this.particles.splice(0, this.particles.length - 180);
      }
    }

    spawnTrailingEmber(x, y, w, color) {
      if (this.particles.length >= 180) return;
      this.particles.push({
        x: x + Math.random() * w,
        y: y + (Math.random() - 0.5) * 6,
        vx: (Math.random() - 0.5) * 18,
        vy: -(24 + Math.random() * 44),
        life: 0,
        maxLife: 0.32 + Math.random() * 0.28,
        size: 1.5 + Math.random() * 2.4,
        color,
        isEmber: true
      });
    }

    triggerErrorFlash(midi) {
      this.errorFlashes.set(midi, performance.now() + 280);
    }

    drawFireBar(ctx, barX, drawTop, barW, barH, palette, nowSec, phase, isWaiting, isNow, isPracticeHand) {
      const radius = Math.min(6, barW * 0.32);

      ctx.save();
      ctx.globalAlpha = isPracticeHand ? 1.0 : 0.32;

      // 1. Soft outer flame aura (no expensive shadowBlur)
      const auraGrad = ctx.createLinearGradient(barX, drawTop - 14, barX, drawTop + barH + 6);
      auraGrad.addColorStop(0, palette.tip);
      auraGrad.addColorStop(0.25, palette.glow);
      auraGrad.addColorStop(1, palette.glow);
      ctx.fillStyle = auraGrad;
      ctx.globalAlpha = isPracticeHand ? (isNow || isWaiting ? 0.52 : 0.24) : 0.08;
      roundRect(ctx, barX - 3, Math.max(-18, drawTop - 10), barW + 6, barH + 12, radius + 3);
      ctx.fill();

      ctx.globalAlpha = isPracticeHand ? 1.0 : 0.32;

      // 2. Flickering flame tongues rising above the bar tail
      const tongueCount = barW >= 18 ? 3 : 2;
      const maxTongueH = Math.min(26, Math.max(9, barH * 0.35 + 8));
      const flickerA = 0.72 + 0.28 * Math.sin(nowSec * 14 + phase);
      const flickerB = 0.68 + 0.32 * Math.sin(nowSec * 19 + phase * 1.7 + 1.2);
      const baseTop = drawTop + 4;

      const flameGrad = ctx.createLinearGradient(barX, drawTop - maxTongueH, barX, baseTop + 6);
      flameGrad.addColorStop(0, palette.tip);
      flameGrad.addColorStop(0.42, palette.outer);
      flameGrad.addColorStop(0.75, palette.mid);
      flameGrad.addColorStop(1, palette.inner);
      ctx.fillStyle = flameGrad;

      ctx.beginPath();
      ctx.moveTo(barX, baseTop);
      for (let t = 0; t < tongueCount; t++) {
        const segW = barW / tongueCount;
        const x0 = barX + t * segW;
        const xMid = x0 + segW * 0.5;
        const x1 = x0 + segW;
        const sway = Math.sin(nowSec * (11 + t * 3) + phase + t * 2.1) * segW * 0.24;
        const hScale = t === 1 || tongueCount === 2 ? flickerA : flickerB;
        const peakY = drawTop - maxTongueH * hScale * (tongueCount === 3 && t === 1 ? 1.15 : 0.85);
        ctx.quadraticCurveTo(x0 + segW * 0.22 + sway * 0.4, drawTop - maxTongueH * 0.3, xMid + sway, peakY);
        ctx.quadraticCurveTo(x1 - segW * 0.18 + sway * 0.3, drawTop - maxTongueH * 0.28, x1, baseTop);
      }
      ctx.closePath();
      ctx.fill();

      // 3. Main blazing bar body (hotter toward the leading bottom edge)
      const bodyGrad = ctx.createLinearGradient(barX, drawTop, barX, drawTop + barH);
      bodyGrad.addColorStop(0, palette.outer);
      bodyGrad.addColorStop(0.48, palette.mid);
      bodyGrad.addColorStop(0.84, palette.inner);
      bodyGrad.addColorStop(1, isWaiting ? '#FFFBEB' : palette.core);
      ctx.fillStyle = bodyGrad;
      roundRect(ctx, barX, drawTop, barW, barH, radius);
      ctx.fill();

      // 4. White-hot flickering inner core running down the center
      const coreW = Math.max(2, barW * (0.36 + 0.08 * Math.sin(nowSec * 17 + phase)));
      const coreX = barX + (barW - coreW) / 2;
      const coreGrad = ctx.createLinearGradient(coreX, drawTop + 4, coreX, drawTop + barH);
      coreGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
      coreGrad.addColorStop(0.35, 'rgba(255, 251, 235, 0.52)');
      coreGrad.addColorStop(1, 'rgba(255, 255, 255, 0.92)');
      ctx.fillStyle = coreGrad;
      roundRect(ctx, coreX, drawTop + 2, coreW, Math.max(2, barH - 4), coreW / 2);
      ctx.fill();

      // 5. Incandescent rim on active/waiting note
      if (isWaiting) {
        ctx.strokeStyle = '#FEF08A';
        ctx.lineWidth = 2;
        roundRect(ctx, barX, drawTop, barW, barH, radius);
        ctx.stroke();
      } else if (isNow) {
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.4;
        roundRect(ctx, barX, drawTop, barW, barH, radius);
        ctx.stroke();
      }

      ctx.restore();
    }

    render(state) {
      this.frameCount++;
      const ctx = this.ctx;
      const w = this.width;
      const h = this.height;
      const nowMs = performance.now();
      const nowSec = nowMs * 0.001;
      const songTime = state.songTime || 0;
      const song = state.song;
      const lookAheadSec = state.lookAheadSec || 2.8;
      const pxPerSec = this.fallHeight / lookAheadSec;

      // 1. Pure OLED black background
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, w, h);

      // 2. Subtle octave / key guide lanes
      for (const k of this.whiteKeys) {
        const pc = ((k.midi % 12) + 12) % 12;
        if (k.midi === 60) {
          ctx.fillStyle = 'rgba(124, 185, 232, 0.06)';
          ctx.fillRect(k.x, 0, k.w, this.fallHeight);
        }
        if (pc === 0 || pc === 5) {
          ctx.fillStyle = pc === 0 ? 'rgba(124, 185, 232, 0.14)' : 'rgba(255, 255, 255, 0.045)';
          ctx.fillRect(k.x, 0, 1, this.fallHeight);
        }
      }

      // 3. Horizontal measure lines (sync to BPM)
      if (song && song.bpm) {
        const ts = song.timeSignature || { numerator: 4, denominator: 4 };
        const quarterPerBar = ts.numerator * (4 / (ts.denominator || 4));
        const barSec = (60 / song.bpm) * quarterPerBar;
        if (barSec > 0.2) {
          const firstBar = Math.max(0, Math.floor(songTime / barSec));
          const maxBarTime = songTime + lookAheadSec;
          ctx.fillStyle = 'rgba(148, 163, 184, 0.13)';
          for (let b = firstBar; b * barSec <= maxBarTime; b++) {
            const bt = b * barSec;
            const y = this.kbTop - (bt - songTime) * pxPerSec;
            if (y >= 0 && y <= this.kbTop) {
              ctx.fillRect(0, Math.round(y), w, 1);
            }
          }
        }
      }

      const activeKeyColors = new Map(); // midi -> color
      const hitLineGlows = []; // { x, w, color }

      // 4. Falling Fire Bars
      if (song && song.notes) {
        const visStart = songTime - 0.12;
        const visEnd = songTime + lookAheadSec + 0.15;

        for (let pass = 0; pass < 2; pass++) {
          const wantBlack = pass === 1;
          for (let i = 0; i < song.notes.length; i++) {
            const n = song.notes[i];
            const nEnd = n.time + n.duration;
            if (nEnd < visStart) continue;
            if (n.time > visEnd) break;
            const k = this.keyByMidi.get(n.midi);
            if (!k || k.isBlack !== wantBlack) continue;

            const isPracticeHand = this.opts.handFilter === 'both' || n.hand === this.opts.handFilter;
            const bottomY = this.kbTop - (n.time - songTime) * pxPerSec;
            const topY = this.kbTop - (nEnd - songTime) * pxPerSec;
            const rawH = Math.max(8, bottomY - topY);
            const drawTop = Math.max(-12, topY);
            const drawBottom = Math.min(this.kbTop, bottomY);
            if (drawBottom <= drawTop) continue;

            const palette = getFirePalette(n, this.opts.colorMode);
            const padX = Math.max(1.2, k.w * 0.08);
            const barX = k.x + padX;
            const barW = Math.max(4, k.w - padX * 2);
            const barH = Math.max(6, drawBottom - drawTop - 1.5);
            const isNow = n.time <= songTime + 0.02 && nEnd >= songTime - 0.01;
            const isWaiting = state.waitingMidis && state.waitingMidis.has(n.midi) && Math.abs(n.time - songTime) < 0.1;

            if (isNow || isWaiting) {
              activeKeyColors.set(n.midi, isWaiting ? '#FBBF24' : (k.isBlack ? palette.keyBlack : palette.keyFill));
              hitLineGlows.push({ x: barX + barW / 2, w: barW * 1.45, color: isWaiting ? '#FDE047' : palette.mid });
            }

            const phase = i * 1.73 + n.midi * 0.37;
            this.drawFireBar(ctx, barX, drawTop, barW, barH, palette, nowSec, phase, isWaiting, isNow, isPracticeHand);

            // Spawn subtle rising embers from trailing flame tips
            if (isPracticeHand && drawTop > -4 && (this.frameCount + i) % 5 === 0) {
              this.spawnTrailingEmber(barX, drawTop, barW, palette.ember);
            }

            // Crisp note label near the leading bottom edge
            if (this.opts.labelStyle !== 'off' && rawH >= 24 && barW >= 18) {
              const label = M.midiToName(n.midi, this.opts.labelStyle === 'en' ? 'en' : 'it', false);
              ctx.save();
              ctx.fillStyle = '#090D16';
              ctx.font = `800 ${Math.min(12, Math.max(9, Math.floor(barW * 0.42)))}px system-ui, sans-serif`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'bottom';
              ctx.fillText(label, barX + barW / 2, drawBottom - 4);
              ctx.restore();
            }
          }
        }
      }

      // 5. Fiery Additive Impact Aura & Particles
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      for (const gl of hitLineGlows) {
        const r = Math.max(20, gl.w);
        const rad = ctx.createRadialGradient(gl.x, this.kbTop, 2, gl.x, this.kbTop, r);
        rad.addColorStop(0, '#FFFFFF');
        rad.addColorStop(0.32, gl.color);
        rad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = rad;
        ctx.beginPath();
        ctx.arc(gl.x, this.kbTop, r, Math.PI, Math.PI * 2);
        ctx.fill();
      }

      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.life += 1 / 60;
        if (p.life >= p.maxLife) {
          this.particles.splice(i, 1);
          continue;
        }
        p.x += p.vx * (1 / 60);
        p.y += p.vy * (1 / 60);
        if (!p.isEmber) p.vy += 190 * (1 / 60);
        const alpha = 1 - p.life / p.maxLife;
        ctx.globalAlpha = p.isEmber ? alpha * 0.72 : alpha;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (p.isEmber ? alpha * 0.8 + 0.2 : 1), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // 6. Hit line glow separating waterfall and keyboard
      const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.01);
      const lineGrad = ctx.createLinearGradient(0, this.kbTop - 3, 0, this.kbTop + 1);
      if (state.waitingMidis && state.waitingMidis.size > 0) {
        lineGrad.addColorStop(0, `rgba(251, 191, 36, ${0.45 + pulse * 0.35})`);
        lineGrad.addColorStop(1, '#FEF08A');
      } else if (this.opts.colorMode === 'fire-blue') {
        lineGrad.addColorStop(0, 'rgba(56, 189, 248, 0.35)');
        lineGrad.addColorStop(1, '#7DD3FC');
      } else {
        lineGrad.addColorStop(0, 'rgba(249, 115, 22, 0.35)');
        lineGrad.addColorStop(1, '#FDBA74');
      }
      ctx.fillStyle = lineGrad;
      ctx.fillRect(0, this.kbTop - 3, w, 4);

      // 7. Interactive Piano Keyboard (white keys first)
      ctx.fillStyle = '#0A0D12';
      ctx.fillRect(0, this.kbTop, w, this.kbHeight);

      for (const k of this.whiteKeys) {
        const userDown = state.pressedMidis && state.pressedMidis.has(k.midi);
        const waiting = state.waitingMidis && state.waitingMidis.has(k.midi);
        const errExp = this.errorFlashes.get(k.midi);
        const isErr = errExp && errExp > nowMs;
        const hitInfo = this.hitFlashes.get(k.midi);
        const isHit = hitInfo && hitInfo.expireMs > nowMs;
        const activeCol = activeKeyColors.get(k.midi);
        const isC4 = k.midi === 60;

        let fill = null;
        if (isErr) {
          fill = '#F87171';
        } else if (isHit) {
          fill = '#FFFBEB';
        } else if (userDown) {
          fill = this.opts.colorMode === 'fire-blue' ? '#7DD3FC' : '#FDBA74';
        } else if (waiting) {
          fill = pulse > 0.5 ? '#FCD34D' : '#FBBF24';
        } else if (activeCol) {
          fill = activeCol;
        } else {
          const grad = ctx.createLinearGradient(k.x, k.y, k.x, k.y + k.h);
          if (isC4) {
            grad.addColorStop(0, '#DFF1FE');
            grad.addColorStop(0.84, '#F0F9FF');
            grad.addColorStop(1, '#7CB9E8');
          } else {
            grad.addColorStop(0, '#E2E8F0');
            grad.addColorStop(0.88, '#FFFFFF');
            grad.addColorStop(1, '#CBD5E1');
          }
          fill = grad;
        }

        ctx.fillStyle = fill;
        roundRect(ctx, k.x + 0.6, k.y + 1, Math.max(1, k.w - 1.2), k.h - 2, Math.min(5, k.w * 0.16));
        ctx.fill();

        ctx.strokeStyle = 'rgba(9, 13, 22, 0.7)';
        ctx.lineWidth = 1;
        ctx.stroke();

        // Middle-C (Do4) marker bar for music-stand alignment
        if (isC4) {
          ctx.fillStyle = '#0284C7';
          ctx.fillRect(k.x + 2, k.y + k.h - 6, Math.max(2, k.w - 4), 5);
        }

        if (waiting) {
          ctx.save();
          ctx.strokeStyle = '#FEF3C7';
          ctx.lineWidth = 2.2;
          roundRect(ctx, k.x + 1.5, k.y + 1.5, Math.max(1, k.w - 3), k.h - 3, 4);
          ctx.stroke();
          ctx.restore();
        }

        const style = this.opts.labelStyle;
        const showLabel =
          (style === 'c4' && isC4) ||
          ((style === 'it' || style === 'en') && k.w >= 14);
        if (showLabel) {
          const text = style === 'en'
            ? M.midiToName(k.midi, 'en', isC4)
            : M.midiToName(k.midi, 'it', isC4);
          ctx.fillStyle = isC4 ? '#0C4A6E' : (userDown || activeCol || waiting ? '#06101E' : '#334155');
          ctx.font = `${isC4 ? '800' : '700'} ${Math.min(12, Math.max(8, Math.floor(k.w * 0.34)))}px system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillText(text, k.x + k.w / 2, k.y + k.h - (isC4 ? 9 : 6));
        }
      }

      // 8. Black keys on top
      for (const k of this.blackKeys) {
        const userDown = state.pressedMidis && state.pressedMidis.has(k.midi);
        const waiting = state.waitingMidis && state.waitingMidis.has(k.midi);
        const errExp = this.errorFlashes.get(k.midi);
        const isErr = errExp && errExp > nowMs;
        const hitInfo = this.hitFlashes.get(k.midi);
        const isHit = hitInfo && hitInfo.expireMs > nowMs;
        const activeCol = activeKeyColors.get(k.midi);

        let fill = null;
        if (isErr) fill = '#EF4444';
        else if (isHit) fill = '#FEF08A';
        else if (userDown) fill = this.opts.colorMode === 'fire-blue' ? '#0284C7' : '#EA580C';
        else if (waiting) fill = pulse > 0.5 ? '#FBBF24' : '#D97706';
        else if (activeCol) fill = activeCol;
        else {
          const grad = ctx.createLinearGradient(k.x, k.y, k.x, k.y + k.h);
          grad.addColorStop(0, '#1E293B');
          grad.addColorStop(0.85, '#090D16');
          grad.addColorStop(1, '#334155');
          fill = grad;
        }

        ctx.fillStyle = fill;
        roundRect(ctx, k.x, k.y + 1, k.w, k.h, Math.min(4, k.w * 0.2));
        ctx.fill();

        ctx.strokeStyle = waiting ? '#FEF3C7' : 'rgba(148, 163, 184, 0.24)';
        ctx.lineWidth = waiting ? 2 : 1;
        ctx.stroke();
      }

      for (const [m, exp] of this.errorFlashes) {
        if (exp <= nowMs) this.errorFlashes.delete(m);
      }
      for (const [m, info] of this.hitFlashes) {
        if (info.expireMs <= nowMs) this.hitFlashes.delete(m);
      }
    }
  }

  PBT.PianoRenderer = PianoRenderer;
})(window);
