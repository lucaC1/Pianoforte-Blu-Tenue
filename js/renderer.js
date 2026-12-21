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
        colorMode: 'hand',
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

      this.resize();
    }

    setOptions(opts) {
      this.opts = { ...this.opts, ...opts };
      this.buildKeyGeometry();
    }

    updateRange(song) {
      const preset = this.opts.rangePreset;
      let min = 48;
      let max = 76;

      if (preset === '2oct') {
        min = 48; max = 72; // C3 - C5
      } else if (preset === '4oct') {
        min = 36; max = 84; // C2 - C6
      } else if (preset === '5oct') {
        min = 36; max = 96; // C2 - C7
      } else if (preset === '88') {
        min = 21; max = 108; // A0 - C8
      } else {
        // Auto-zoom around the song range (+2 white keys margin, keep Do4 visible when close)
        const r = (song && song.range) ? song.range : M.computeSongRange(song ? song.notes : []);
        min = Math.max(21, r.minMidi - 3);
        max = Math.min(108, r.maxMidi + 3);
        // Ensure a comfortable minimum span (~2 octaves)
        if (max - min < 24) {
          const center = Math.round((min + max) / 2);
          min = Math.max(21, center - 12);
          max = Math.min(108, center + 12);
        }
        // On small portrait screens, keep notes readable if song is modest
        if (min > 60 && min - 60 <= 12) min = 60;
        if (max < 60 && 60 - max <= 12) max = 60;
      }

      // Snap ends to white keys so edges never clip a black key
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

      // Music-stand ratio: ~66% waterfall, ~34% keyboard (clamped for comfort)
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
          const k = {
            midi: m,
            isBlack: false,
            x: wi * whiteW,
            y: this.kbTop,
            w: whiteW,
            h: this.kbHeight
          };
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
          const k = {
            midi: m,
            isBlack: true,
            x: bx,
            y: this.kbTop,
            w: blackW,
            h: blackH
          };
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
      // Check black keys first since they sit visually on top
      for (const k of this.blackKeys) {
        if (cssX >= k.x && cssX <= k.x + k.w && cssY >= k.y && cssY <= k.y + k.h) {
          return k.midi;
        }
      }
      for (const k of this.whiteKeys) {
        if (cssX >= k.x && cssX <= k.x + k.w && cssY >= k.y && cssY <= k.y + k.h) {
          return k.midi;
        }
      }
      return null;
    }

    spawnHitEffect(midi, color = '#7DD3FC') {
      const k = this.keyByMidi.get(midi);
      if (!k) return;
      const cx = k.x + k.w / 2;
      const now = performance.now();
      this.hitFlashes.set(midi, { expireMs: now + 220, color });
      const count = 7;
      for (let i = 0; i < count; i++) {
        const angle = -Math.PI * (0.15 + Math.random() * 0.7);
        const speed = 40 + Math.random() * 110;
        this.particles.push({
          x: cx + (Math.random() - 0.5) * k.w * 0.5,
          y: this.kbTop - 2,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          life: 0,
          maxLife: 0.28 + Math.random() * 0.22,
          size: 2 + Math.random() * 3,
          color
        });
      }
      if (this.particles.length > 140) {
        this.particles.splice(0, this.particles.length - 140);
      }
    }

    triggerErrorFlash(midi) {
      this.errorFlashes.set(midi, performance.now() + 280);
    }

    render(state) {
      const ctx = this.ctx;
      const w = this.width;
      const h = this.height;
      const nowMs = performance.now();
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
          ctx.fillStyle = pc === 0 ? 'rgba(124, 185, 232, 0.14)' : 'rgba(255, 255, 255, 0.05)';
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
          ctx.fillStyle = 'rgba(148, 163, 184, 0.14)';
          for (let b = firstBar; b * barSec <= maxBarTime; b++) {
            const bt = b * barSec;
            const y = this.kbTop - (bt - songTime) * pxPerSec;
            if (y >= 0 && y <= this.kbTop) {
              ctx.fillRect(0, Math.round(y), w, 1);
            }
          }
        }
      }

      // Track active falling keys for lighting up the keyboard
      const activeKeyColors = new Map(); // midi -> color

      // 4. Waterfall notes (Tetris-like vertical blocks proportional to duration)
      if (song && song.notes) {
        const visStart = songTime - 0.12;
        const visEnd = songTime + lookAheadSec + 0.15;

        // Draw white-key notes behind black-key notes for clean overlap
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
            const rawH = Math.max(6, bottomY - topY);
            const drawTop = Math.max(-10, topY);
            const drawBottom = Math.min(this.kbTop, bottomY);
            if (drawBottom <= drawTop) continue;

            const colors = M.getNoteColor(n.midi, n.hand, this.opts.colorMode);
            const padX = Math.max(1.2, k.w * 0.08);
            const barX = k.x + padX;
            const barW = Math.max(3, k.w - padX * 2);
            const barH = Math.max(5, drawBottom - drawTop - 1.5);
            const isNow = n.time <= songTime + 0.02 && nEnd >= songTime - 0.01;
            const isWaiting = state.waitingMidis && state.waitingMidis.has(n.midi) && Math.abs(n.time - songTime) < 0.1;

            if (isNow || isWaiting) {
              activeKeyColors.set(n.midi, isWaiting ? '#FBBF24' : colors.fill);
            }

            ctx.save();
            ctx.globalAlpha = isPracticeHand ? 1.0 : 0.34;
            if (isNow || isWaiting) {
              ctx.shadowColor = isWaiting ? '#FBBF24' : colors.glow;
              ctx.shadowBlur = isWaiting ? 16 : 12;
            }

            const grad = ctx.createLinearGradient(barX, drawTop, barX, drawTop + barH);
            grad.addColorStop(0, colors.fill);
            grad.addColorStop(1, isWaiting ? '#FDE68A' : colors.glow);
            ctx.fillStyle = grad;
            roundRect(ctx, barX, drawTop, barW, barH, Math.min(6, barW * 0.28));
            ctx.fill();

            // Crisp top specular edge
            ctx.shadowBlur = 0;
            ctx.fillStyle = 'rgba(255,255,255,0.28)';
            roundRect(ctx, barX + 1, drawTop + 1, Math.max(1, barW - 2), Math.min(4, barH * 0.25), 3);
            ctx.fill();

            // Subtle outline in wait mode
            if (isWaiting) {
              ctx.strokeStyle = '#FEF3C7';
              ctx.lineWidth = 1.6;
              roundRect(ctx, barX, drawTop, barW, barH, Math.min(6, barW * 0.28));
              ctx.stroke();
            }

            // Optional note label inside taller blocks
            if (this.opts.labelStyle !== 'off' && rawH >= 24 && barW >= 18) {
              const label = M.midiToName(n.midi, this.opts.labelStyle === 'en' ? 'en' : 'it', false);
              ctx.fillStyle = k.isBlack ? '#FFFFFF' : '#06101E';
              ctx.font = `700 ${Math.min(12, Math.max(9, Math.floor(barW * 0.42)))}px system-ui, sans-serif`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'bottom';
              ctx.fillText(label, barX + barW / 2, drawBottom - 4);
            }
            ctx.restore();
          }
        }
      }

      // 5. Hit line glow separating waterfall and keyboard
      const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.01);
      ctx.fillStyle = state.waitingMidis && state.waitingMidis.size > 0
        ? `rgba(251, 191, 36, ${0.65 + pulse * 0.35})`
        : 'rgba(124, 185, 232, 0.72)';
      ctx.fillRect(0, this.kbTop - 2, w, 3);

      // 6. Particles
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.life += 1 / 60;
        if (p.life >= p.maxLife) {
          this.particles.splice(i, 1);
          continue;
        }
        p.x += p.vx * (1 / 60);
        p.y += p.vy * (1 / 60);
        p.vy += 180 * (1 / 60);
        const alpha = 1 - p.life / p.maxLife;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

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
          fill = '#FFFFFF';
        } else if (userDown) {
          fill = '#7DD3FC';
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

        // Key side border
        ctx.strokeStyle = 'rgba(9, 13, 22, 0.7)';
        ctx.lineWidth = 1;
        ctx.stroke();

        // Middle-C (Do4) marker bar on bottom for music-stand alignment
        if (isC4) {
          ctx.fillStyle = '#0284C7';
          ctx.fillRect(k.x + 2, k.y + k.h - 6, Math.max(2, k.w - 4), 5);
        }

        // Wait-mode glow border
        if (waiting) {
          ctx.save();
          ctx.strokeStyle = '#FEF3C7';
          ctx.lineWidth = 2.2;
          ctx.shadowColor = '#FBBF24';
          ctx.shadowBlur = 14;
          roundRect(ctx, k.x + 1.5, k.y + 1.5, Math.max(1, k.w - 3), k.h - 3, 4);
          ctx.stroke();
          ctx.restore();
        }

        // Labels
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
        else if (isHit) fill = '#E0F2FE';
        else if (userDown) fill = '#0284C7';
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

      // Clean expired flash entries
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
