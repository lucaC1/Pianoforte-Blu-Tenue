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

  // Cinematic palettes inspired by Patrik Pietschmann (clean rounded luminous bars + nebula dust + white key bloom)
  const VISUAL_THEMES = {
    'pietschmann-blue': {
      right: {
        top: '#0284C7',
        mid: '#38BDF8',
        bottom: '#BAE6FD',
        glow: 'rgba(56, 189, 248, 0.50)',
        nebula: 'rgba(56, 189, 248, 1)',
        dust: '#BAE6FD',
        bloom: '#38BDF8',
        keyTint: 'rgba(56, 189, 248, 0.72)'
      },
      left: {
        top: '#6B21A8',
        mid: '#9333EA',
        bottom: '#D8B4FE',
        glow: 'rgba(168, 85, 247, 0.52)',
        nebula: 'rgba(147, 51, 234, 1)',
        dust: '#E9D5FF',
        bloom: '#A855F7',
        keyTint: 'rgba(168, 85, 247, 0.72)'
      }
    },
    'pietschmann-violet': {
      right: {
        top: '#7E22CE',
        mid: '#A855F7',
        bottom: '#E9D5FF',
        glow: 'rgba(192, 132, 252, 0.55)',
        nebula: 'rgba(168, 85, 247, 1)',
        dust: '#F3E8FF',
        bloom: '#C084FC',
        keyTint: 'rgba(168, 85, 247, 0.78)'
      },
      left: {
        top: '#3730A3',
        mid: '#6366F1',
        bottom: '#C7D2FE',
        glow: 'rgba(129, 140, 248, 0.50)',
        nebula: 'rgba(99, 102, 241, 1)',
        dust: '#E0E7FF',
        bloom: '#818CF8',
        keyTint: 'rgba(129, 140, 248, 0.72)'
      }
    },
    'fire-classic': {
      right: {
        top: '#B91C1C',
        mid: '#F97316',
        bottom: '#FDE047',
        glow: 'rgba(249, 115, 22, 0.55)',
        nebula: 'rgba(234, 88, 12, 1)',
        dust: '#FED7AA',
        bloom: '#FB923C',
        keyTint: 'rgba(249, 115, 22, 0.76)'
      },
      left: {
        top: '#1D4ED8',
        mid: '#38BDF8',
        bottom: '#BAE6FD',
        glow: 'rgba(56, 189, 248, 0.50)',
        nebula: 'rgba(14, 165, 233, 1)',
        dust: '#E0F2FE',
        bloom: '#7DD3FC',
        keyTint: 'rgba(56, 189, 248, 0.72)'
      }
    }
  };

  function getNotePalette(note, colorMode) {
    if (colorMode === 'pitch') {
      const c = M.getNoteColor(note.midi, note.hand, 'pitch');
      return {
        top: c.fill,
        mid: c.fill,
        bottom: c.glow,
        glow: c.glow,
        nebula: c.fill,
        dust: '#FFFFFF',
        bloom: c.fill,
        keyTint: c.fill
      };
    }
    const theme = VISUAL_THEMES[colorMode] || VISUAL_THEMES['pietschmann-blue'];
    return note.hand === 'left' ? theme.left : theme.right;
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
        colorMode: 'pietschmann-blue',
        handFilter: 'both'
      };

      this.minMidi = 48;
      this.maxMidi = 76;
      this.whiteKeys = [];
      this.blackKeys = [];
      this.keyByMidi = new Map();
      this.fallHeight = 264;
      this.kbHeight = 136;
      this.kbTop = 264;
      this.kbFrameBottom = 10;

      // Volumetric VFX pools (strict caps for smooth 60fps on mobile)
      this.nebulaClouds = []; // max 34
      this.stardust = []; // max 220
      this.streaks = []; // max 60
      this.errorFlashes = new Map(); // midi -> expireMs
      this.hitFlashes = new Map(); // midi -> { expireMs, color }
      this.frameCount = 0;

      this.resize();
    }

    setOptions(opts) {
      this.opts = { ...this.opts, ...opts };
      if (this.opts.colorMode === 'hand' || this.opts.colorMode === 'fire-blue') {
        this.opts.colorMode = 'pietschmann-blue';
      }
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

      // Studio piano-roll ratio: generous black stage, clean full-width keyboard at bottom (no hands!)
      const isShortLandscape = h <= 430;
      this.kbFrameBottom = isShortLandscape ? 6 : 12;
      const desiredKb = Math.round(h * (isShortLandscape ? 0.34 : 0.30));
      this.kbHeight = Math.max(92, Math.min(200, desiredKb));
      this.kbTop = h - this.kbHeight - this.kbFrameBottom;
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
      const blackW = whiteW * 0.60;
      const blackH = this.kbHeight * 0.63;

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
      if (cssY < this.kbTop - 6 || cssY > this.kbTop + this.kbHeight) return null;
      for (const k of this.blackKeys) {
        if (cssX >= k.x && cssX <= k.x + k.w && cssY >= k.y && cssY <= k.y + k.h) return k.midi;
      }
      for (const k of this.whiteKeys) {
        if (cssX >= k.x && cssX <= k.x + k.w && cssY >= k.y && cssY <= k.y + k.h) return k.midi;
      }
      return null;
    }

    spawnNebulaCloud(cx, color) {
      if (this.nebulaClouds.length >= 34) return;
      this.nebulaClouds.push({
        x: cx + (Math.random() - 0.5) * 24,
        y: this.kbTop - 16 - Math.random() * 14,
        vx: (Math.random() - 0.5) * 14,
        vy: -(16 + Math.random() * 24),
        r: 32 + Math.random() * 34,
        maxR: 72 + Math.random() * 44,
        life: 0,
        maxLife: 0.95 + Math.random() * 0.75,
        alpha: 0.09 + Math.random() * 0.06,
        color
      });
    }

    spawnDust(cx, spread, dustColor, count = 4) {
      for (let i = 0; i < count; i++) {
        if (this.stardust.length >= 220) break;
        this.stardust.push({
          x: cx + (Math.random() - 0.5) * spread,
          y: this.kbTop - Math.random() * 22,
          vx: (Math.random() - 0.5) * 28,
          vy: -(22 + Math.random() * 78),
          life: 0,
          maxLife: 0.65 + Math.random() * 0.95,
          size: 0.9 + Math.random() * 1.6,
          color: dustColor
        });
      }
    }

    spawnStreak(cx, color) {
      if (this.streaks.length >= 60) return;
      this.streaks.push({
        x: cx + (Math.random() - 0.5) * 14,
        y: this.kbTop - 4,
        vy: -(90 + Math.random() * 110),
        len: 16 + Math.random() * 24,
        life: 0,
        maxLife: 0.35 + Math.random() * 0.32,
        color
      });
    }

    spawnHitEffect(midi, color = '#7DD3FC') {
      const k = this.keyByMidi.get(midi);
      if (!k) return;
      const cx = k.x + k.w / 2;
      const now = performance.now();
      this.hitFlashes.set(midi, { expireMs: now + 260, color });

      this.spawnNebulaCloud(cx, color);
      this.spawnDust(cx, Math.max(24, k.w * 1.9), '#FFFFFF', 6);
      this.spawnDust(cx, Math.max(32, k.w * 2.4), color, 10);
      this.spawnStreak(cx, color);
      this.spawnStreak(cx, '#FFFFFF');
    }

    triggerErrorFlash(midi) {
      this.errorFlashes.set(midi, performance.now() + 260);
    }

    render(state) {
      this.frameCount++;
      const ctx = this.ctx;
      const w = this.width;
      const h = this.height;
      const nowMs = performance.now();
      const songTime = state.songTime || 0;
      const song = state.song;
      const lookAheadSec = state.lookAheadSec || 2.8;
      const pxPerSec = this.fallHeight / lookAheadSec;

      // 1. Pure black cinematic studio background
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, w, h);

      // 2. Subtle architectural vertical octave lines
      for (const k of this.whiteKeys) {
        const pc = ((k.midi % 12) + 12) % 12;
        if (pc === 0) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.065)';
          ctx.fillRect(Math.round(k.x), 0, 1, this.fallHeight);
        } else if (pc === 5) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.025)';
          ctx.fillRect(Math.round(k.x), 0, 1, this.fallHeight);
        }
      }

      // 3. Thin horizontal measure lines + discreet measure numbers on the left (like "114" in reference)
      if (song && song.bpm) {
        const ts = song.timeSignature || { numerator: 4, denominator: 4 };
        const quarterPerBar = ts.numerator * (4 / (ts.denominator || 4));
        const barSec = (60 / song.bpm) * quarterPerBar;
        if (barSec > 0.2) {
          const firstBar = Math.max(0, Math.floor(songTime / barSec));
          const maxBarTime = songTime + lookAheadSec;
          for (let b = firstBar; b * barSec <= maxBarTime; b++) {
            const bt = b * barSec;
            const y = this.kbTop - (bt - songTime) * pxPerSec;
            if (y >= 4 && y <= this.kbTop) {
              ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
              ctx.fillRect(0, Math.round(y), w, 1);
              if (b >= 0) {
                ctx.fillStyle = 'rgba(226, 232, 240, 0.42)';
                ctx.font = '600 11px system-ui, sans-serif';
                ctx.textAlign = 'left';
                ctx.textBaseline = 'bottom';
                ctx.fillText(String(b + 1), 12, y - 4);
              }
            }
          }
        }
      }

      // 4. Nebula clouds BEHIND the falling bars (atmospheric smoky glow)
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = this.nebulaClouds.length - 1; i >= 0; i--) {
        const c = this.nebulaClouds[i];
        c.life += 1 / 60;
        if (c.life >= c.maxLife) {
          this.nebulaClouds.splice(i, 1);
          continue;
        }
        const t = c.life / c.maxLife;
        c.x += c.vx * (1 / 60);
        c.y += c.vy * (1 / 60);
        const radius = c.r + (c.maxR - c.r) * t;
        const alpha = c.alpha * Math.sin(t * Math.PI);
        ctx.globalAlpha = alpha;
        const rad = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, radius);
        rad.addColorStop(0, c.color);
        rad.addColorStop(0.55, c.color);
        rad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = rad;
        ctx.beginPath();
        ctx.arc(c.x, c.y, radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      const activeKeyGlows = new Map(); // midi -> { color, isWaiting }
      const hitBlooms = []; // { cx, w, color, isWaiting }

      // 5. Clean rounded luminous falling bars
      if (song && song.notes) {
        const visStart = songTime - 0.10;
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
            const rawH = Math.max(7, bottomY - topY);
            const drawTop = Math.max(-10, topY);
            const drawBottom = Math.min(this.kbTop, bottomY);
            if (drawBottom <= drawTop) continue;

            const pal = getNotePalette(n, this.opts.colorMode);
            const padX = Math.max(1.2, k.w * 0.08);
            const barX = k.x + padX;
            const barW = Math.max(4, k.w - padX * 2);
            const barH = Math.max(6, drawBottom - drawTop - 2);
            const radius = Math.min(6, barW * 0.28);

            const isNow = n.time <= songTime + 0.02 && nEnd >= songTime - 0.01;
            const isWaiting = state.waitingMidis && state.waitingMidis.has(n.midi) && Math.abs(n.time - songTime) < 0.12;

            if (isNow || isWaiting) {
              activeKeyGlows.set(n.midi, { color: pal.keyTint, bloom: pal.bloom, isWaiting });
              hitBlooms.push({ cx: barX + barW / 2, w: barW, color: pal.bloom, isWaiting });

              // Emit continuous delicate mist, stardust, and streaks while key is struck
              if (isPracticeHand && this.frameCount % 6 === 0) {
                this.spawnNebulaCloud(barX + barW / 2, pal.bloom);
              }
              if (isPracticeHand && this.frameCount % 2 === 0) {
                this.spawnDust(barX + barW / 2, barW * 2.2, pal.dust, 1);
              }
              if (isPracticeHand && this.frameCount % 8 === 0) {
                this.spawnStreak(barX + barW / 2, pal.bloom);
              }
            }

            ctx.save();
            ctx.globalAlpha = isPracticeHand ? 1.0 : 0.28;

            // Subtle outer luminous halo around the bar
            ctx.fillStyle = pal.glow;
            ctx.globalAlpha = isPracticeHand ? (isNow || isWaiting ? 0.36 : 0.18) : 0.06;
            roundRect(ctx, barX - 2, drawTop - 2, barW + 4, barH + 4, radius + 2);
            ctx.fill();

            ctx.globalAlpha = isPracticeHand ? 1.0 : 0.28;
            const grad = ctx.createLinearGradient(barX, drawTop, barX, drawTop + barH);
            grad.addColorStop(0, pal.top);
            grad.addColorStop(0.65, pal.mid);
            grad.addColorStop(1, isWaiting ? '#FFFFFF' : pal.bottom);
            ctx.fillStyle = grad;
            roundRect(ctx, barX, drawTop, barW, barH, radius);
            ctx.fill();

            // Delicate top/inner highlight for polished glass/neon look
            ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
            roundRect(ctx, barX + 1.5, drawTop + 1.5, Math.max(1, barW - 3), Math.min(4, barH * 0.25), Math.min(3, radius));
            ctx.fill();

            if (isWaiting) {
              ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
              ctx.lineWidth = 1.6;
              roundRect(ctx, barX, drawTop, barW, barH, radius);
              ctx.stroke();
            }

            // Crisp discreet note label inside taller bars
            if (this.opts.labelStyle !== 'off' && rawH >= 26 && barW >= 18) {
              const label = M.midiToName(n.midi, this.opts.labelStyle === 'en' ? 'en' : 'it', false);
              ctx.fillStyle = isWaiting ? '#090D16' : 'rgba(255, 255, 255, 0.92)';
              ctx.font = `700 ${Math.min(11, Math.max(9, Math.floor(barW * 0.38)))}px system-ui, sans-serif`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'bottom';
              ctx.fillText(label, barX + barW / 2, drawBottom - 5);
            }
            ctx.restore();
          }
        }
      }

      // 6. Floating stardust & vertical light streaks
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      for (let i = this.streaks.length - 1; i >= 0; i--) {
        const s = this.streaks[i];
        s.life += 1 / 60;
        if (s.life >= s.maxLife) {
          this.streaks.splice(i, 1);
          continue;
        }
        s.y += s.vy * (1 / 60);
        const alpha = (1 - s.life / s.maxLife) * 0.65;
        ctx.globalAlpha = alpha;
        const sg = ctx.createLinearGradient(s.x, s.y - s.len, s.x, s.y);
        sg.addColorStop(0, 'rgba(0,0,0,0)');
        sg.addColorStop(1, s.color);
        ctx.fillStyle = sg;
        ctx.fillRect(s.x - 0.8, s.y - s.len, 1.6, s.len);
      }

      for (let i = this.stardust.length - 1; i >= 0; i--) {
        const p = this.stardust[i];
        p.life += 1 / 60;
        if (p.life >= p.maxLife) {
          this.stardust.splice(i, 1);
          continue;
        }
        p.x += p.vx * (1 / 60);
        p.y += p.vy * (1 / 60);
        const alpha = 1 - p.life / p.maxLife;
        ctx.globalAlpha = alpha * 0.9;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // 7. Realistic Studio Piano Keyboard (warm ivory white keys, sculpted glossy black keys — NO hands!)
      ctx.fillStyle = '#070709';
      ctx.fillRect(0, this.kbTop, w, this.kbHeight + this.kbFrameBottom);

      // Subtle velvet strip right along the top edge of the keys
      ctx.fillStyle = '#1E1B24';
      ctx.fillRect(0, this.kbTop - 2, w, 3);

      const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.008);

      for (const k of this.whiteKeys) {
        const userDown = state.pressedMidis && state.pressedMidis.has(k.midi);
        const glowInfo = activeKeyGlows.get(k.midi);
        const waiting = state.waitingMidis && state.waitingMidis.has(k.midi);
        const errExp = this.errorFlashes.get(k.midi);
        const isErr = errExp && errExp > nowMs;
        const hitInfo = this.hitFlashes.get(k.midi);
        const isHit = hitInfo && hitInfo.expireMs > nowMs;
        const isC4 = k.midi === 60;

        // Warm ivory base gradient
        const grad = ctx.createLinearGradient(k.x, k.y, k.x, k.y + k.h);
        if (isErr) {
          grad.addColorStop(0, '#FCA5A5');
          grad.addColorStop(1, '#EF4444');
        } else {
          grad.addColorStop(0, '#C9C2B6');
          grad.addColorStop(0.10, '#EAE5DC');
          grad.addColorStop(0.84, '#F5F1E9');
          grad.addColorStop(1, '#BEB6A7');
        }
        ctx.fillStyle = grad;
        roundRect(ctx, k.x + 0.5, k.y + 1, Math.max(1, k.w - 1), k.h - 2, Math.min(3, k.w * 0.1));
        ctx.fill();

        // Colored light bleed spilling down from the impact line across lit/pressed keys
        if (glowInfo || userDown || isHit || waiting) {
          const tint = isHit
            ? '#FFFFFF'
            : (waiting
              ? `rgba(254, 240, 138, ${0.58 + pulse * 0.25})`
              : (glowInfo ? glowInfo.color : 'rgba(125, 211, 252, 0.78)'));
          const spill = ctx.createLinearGradient(k.x, k.y, k.x, k.y + k.h);
          spill.addColorStop(0, '#FFFFFF');
          spill.addColorStop(0.24, tint);
          spill.addColorStop(0.88, tint);
          spill.addColorStop(1, 'rgba(0, 0, 0, 0)');
          ctx.save();
          ctx.globalAlpha = isHit ? 0.92 : (waiting ? 0.85 : 0.72);
          ctx.fillStyle = spill;
          roundRect(ctx, k.x + 0.5, k.y + 1, Math.max(1, k.w - 1), k.h - 2, Math.min(3, k.w * 0.1));
          ctx.fill();
          ctx.restore();
        }

        // Crisp dark key divider
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.65)';
        ctx.lineWidth = 1;
        ctx.stroke();

        // Subtle Do4 (Middle C) powder-blue accent bar on bottom edge for quick alignment
        if (isC4) {
          ctx.fillStyle = '#38BDF8';
          ctx.fillRect(k.x + 2, k.y + k.h - 5, Math.max(2, k.w - 4), 4);
        }

        // Discreet key labels
        const style = this.opts.labelStyle;
        const showLabel = (style === 'c4' && isC4) || ((style === 'it' || style === 'en') && k.w >= 15);
        if (showLabel) {
          const text = style === 'en' ? M.midiToName(k.midi, 'en', isC4) : M.midiToName(k.midi, 'it', isC4);
          ctx.fillStyle = isC4 ? '#0369A1' : 'rgba(30, 41, 59, 0.72)';
          ctx.font = `${isC4 ? '800' : '600'} ${Math.min(11, Math.max(8, Math.floor(k.w * 0.30)))}px system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillText(text, k.x + k.w / 2, k.y + k.h - (isC4 ? 8 : 5));
        }
      }

      // 8. Sculpted glossy black keys on top
      for (const k of this.blackKeys) {
        const userDown = state.pressedMidis && state.pressedMidis.has(k.midi);
        const glowInfo = activeKeyGlows.get(k.midi);
        const waiting = state.waitingMidis && state.waitingMidis.has(k.midi);
        const errExp = this.errorFlashes.get(k.midi);
        const isErr = errExp && errExp > nowMs;
        const hitInfo = this.hitFlashes.get(k.midi);
        const isHit = hitInfo && hitInfo.expireMs > nowMs;

        const grad = ctx.createLinearGradient(k.x, k.y, k.x, k.y + k.h);
        if (isErr) {
          grad.addColorStop(0, '#EF4444');
          grad.addColorStop(1, '#991B1B');
        } else if (isHit) {
          grad.addColorStop(0, '#FFFFFF');
          grad.addColorStop(1, hitInfo.color);
        } else if (waiting) {
          grad.addColorStop(0, '#FEF08A');
          grad.addColorStop(1, '#D97706');
        } else if (glowInfo || userDown) {
          const c = glowInfo ? glowInfo.bloom : '#38BDF8';
          grad.addColorStop(0, '#FFFFFF');
          grad.addColorStop(0.35, c);
          grad.addColorStop(1, '#1E1B2E');
        } else {
          grad.addColorStop(0, '#0B0C10');
          grad.addColorStop(0.84, '#1B1E26');
          grad.addColorStop(1, '#090A0D');
        }

        ctx.fillStyle = grad;
        roundRect(ctx, k.x, k.y, k.w, k.h, Math.min(3, k.w * 0.18));
        ctx.fill();

        // Subtle inner edge bevel
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }

      // 9. Incandescent white bloom halos overlapping BOTH the waterfall line AND top of the piano keys (signature Pietschmann look!)
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      // Also show bloom for live user/mic pressed keys even while paused
      if (state.pressedMidis && state.pressedMidis.size > 0) {
        for (const m of state.pressedMidis) {
          if (activeKeyGlows.has(m)) continue;
          const k = this.keyByMidi.get(m);
          if (!k) continue;
          const defaultCol = this.opts.colorMode === 'pietschmann-violet' ? '#C084FC'
            : (this.opts.colorMode === 'fire-classic' ? '#FB923C' : '#38BDF8');
          hitBlooms.push({ cx: k.x + k.w / 2, w: k.w, color: defaultCol, isWaiting: false });
        }
      }

      for (const bl of hitBlooms) {
        const radius = Math.max(24, bl.w * 1.9);
        const rad = ctx.createRadialGradient(bl.cx, this.kbTop, 1, bl.cx, this.kbTop, radius);
        rad.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
        rad.addColorStop(0.24, bl.isWaiting ? 'rgba(254, 240, 138, 0.72)' : 'rgba(255, 255, 255, 0.55)');
        rad.addColorStop(0.50, bl.isWaiting ? '#FBBF24' : bl.color);
        rad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.globalAlpha = bl.isWaiting ? (0.65 + pulse * 0.25) : 0.78;
        ctx.fillStyle = rad;
        ctx.beginPath();
        ctx.arc(bl.cx, this.kbTop, radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // Subtle bottom dark frame shadow
      ctx.fillStyle = '#040406';
      ctx.fillRect(0, this.kbTop + this.kbHeight, w, this.kbFrameBottom);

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
