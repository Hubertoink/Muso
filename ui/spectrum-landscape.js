'use strict';

// Canvas adaptations of pulsrweb's ridge, puddle, joyride and ink looks.
// https://github.com/1337raspberry/pulsrweb (MIT, see LICENSE-pulsrweb.txt)
const landscapeStyles = ['division', 'walldots', 'runner', 'sumi'];

function createSpectrumLandscape(canvas) {
  const ctx = canvas.getContext('2d');
  const paper = '#fff2dc', ink = '#211c19';
  const history = Array.from({length: 32}, () => new Float32Array(16));
  let count = 0, start = 0, lastCut = 0;
  let w, h, unit;

  function clear() {
    canvas.style.opacity = '0';
    count = 0;
  }

  // Each logarithmic band owns an equal slice, from bass on the left to
  // treble on the right. Only taper outside the two outer band centres.
  function profile(bands, x) {
    const position = (x + 1) * .5 * bands.length - .5;
    const index = Math.max(0, Math.min(bands.length - 1, position));
    const i = Math.floor(index), t = index - i;
    const level = bands[i] + (bands[Math.min(i + 1, bands.length - 1)] - bands[i]) * t * t * (3 - 2 * t);
    const edge = Math.max(0, 1 - 2 * Math.abs(position - index));
    return level * edge * edge * (3 - 2 * edge);
  }

  // A fine ink edge keeps pale strokes legible over sunlit artwork.
  function stroke(colour, alpha, width) {
    ctx.strokeStyle = ink;
    ctx.globalAlpha = alpha * .58;
    ctx.lineWidth = (width + 1.6) * unit;
    ctx.stroke();
    ctx.strokeStyle = colour;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = width * unit;
    ctx.stroke();
  }

  function ridges(sumi, reach, colour, phase, cut) {
    const rows = sumi ? 7 : 30;
    for (let r = Math.min(rows, count - 1); r >= 0; r--) {
      const age = r === 0 ? 0 : (r - 1 + phase) / rows;
      const bands = history[r];
      const base = h * (.84 - age * (sumi ? .23 : .34));
      const span = w * (sumi ? .49 : .38 - age * .09);
      const alpha = Math.max(0, 1 - age);
      const seed = (r === 0 ? cut - 1 + phase : cut - r) * .68;
      ctx.beginPath();
      for (let j = -128; j <= 128; j++) {
        const x = j / 128;
        const u = x + (1 - x*x) * (sumi ? .15 * Math.sin(seed) : .035 * Math.sin(seed + x * 17));
        let level = profile(bands, u);
        if (sumi) {
          level = (level * 2 + profile(bands, u * .94 + .06) + profile(bands, u * .94 - .06)) / 4;
        } else {
          const grain = Math.sin(j * 12.21 + seed) * Math.sin(j * 1.74 - seed);
          level = level * (.65 + .35 * level) * (1 + .14 * grain) + .008 * grain;
        }
        ctx.lineTo(w / 2 + x * span, base - level * h * reach * (sumi ? .60 : .44));
      }
      if (sumi) {
        const wash = ctx.createLinearGradient(0, base - h * reach * .35, 0, base);
        wash.addColorStop(0, r === 0 ? colour : ink);
        wash.addColorStop(1, ink + '00');
        ctx.fillStyle = wash;
        ctx.globalAlpha = .52 * alpha;
        ctx.fill();
      } else {
        // Erase the hidden part of the preceding contours on the overlay
        // itself. The artwork remains completely visible between the lines.
        ctx.globalCompositeOperation = 'destination-out';
        ctx.globalAlpha = 1;
        ctx.fill();
        ctx.globalCompositeOperation = 'source-over';
      }
      stroke(r === 0 ? colour : paper, alpha ** .5 * (r === 0 ? 1 : .9), sumi ? 2 : 1.3);
    }
  }

  function dots(reach, colour, phase, seconds) {
    const pitch = 5 * unit;
    const horizon = Math.round(h * .66 / pitch);
    const columns = Math.floor(w * .44 / pitch);
    // Sample on a fixed LED lattice so the reflection shares the same pixels.
    for (let r = Math.min(10, count - 1); r >= 0; r--) {
      const age = r === 0 ? 0 : (r - 1 + phase) / 10;
      const bands = history[r];
      const amplitude = h * reach * .52 / pitch;
      ctx.beginPath();
      for (let j = -columns; j <= columns; j++) {
        const x = j / columns;
        const lift = profile(bands, x) ** 1.5 * amplitude;
        const y = Math.round(lift + age * h * .09 / pitch);
        const reflected = Math.round(lift * .53 + age * h * .05 / pitch + Math.sin(j * .17 + seconds * 2 + age * 10));
        const px = w / 2 + j * pitch;
        const radius = (r === 0 ? 2.1 : 1.65) * unit;
        ctx.moveTo(px + radius, (horizon - y) * pitch);
        ctx.arc(px, (horizon - y) * pitch, radius, 0, 2 * Math.PI);
        ctx.moveTo(px + radius * .62, (horizon + reflected + 2) * pitch);
        ctx.arc(px, (horizon + reflected + 2) * pitch, radius * .62, 0, 2 * Math.PI);
      }
      ctx.globalAlpha = Math.sqrt(1 - age) * (r === 0 ? 1 : .87);
      ctx.fillStyle = r === 0 ? colour : paper;
      ctx.strokeStyle = '#211c19bb';
      ctx.lineWidth = unit * 1.45;
      ctx.stroke();
      ctx.fill();
    }
  }

  function runner(bands, reach, colour, phase, seconds, cut) {
    // Project successive cross sections of the same live spectrum. Each rail
    // passes through corresponding vertices as the road bends towards the eye.
    const bend = .095 * Math.sin(seconds * .57) + .025 * Math.sin(seconds * 1.31);
    const grid = new Path2D();
    const rails = new Path2D();
    const previous = [];
    for (let r = 0; r <= 25; r++) {
      const depth = (r + phase) / 24;
      const near = 1 / (5 - depth * 4);
      const centre = w * (.5 + bend * (1 - near) ** 2);
      const base = h * (.31 + .76 * near);
      ctx.beginPath();
      for (let j = -48; j <= 48; j++) {
        const u = j / 48, side = Math.abs(u);
        const x = centre + w * near * u;
        // The near rows extend past the viewport. Keep their entire spectrum
        // on screen and leave the centre lane responsive to the midrange.
        const slope = .35 + .65 * Math.max(0, Math.min(1, (side - .09) * 5));
        const level = profile(bands, u * Math.max(1, near * 2));
        const y = base - h * near * (slope * level * reach * .64 + bend * u);
        ctx.lineTo(x, y);
        if (j % 4 === 0) {
          const path = Math.abs(j) === 4 ? rails : grid;
          const i = (j + 48) / 4;
          if (r) {
            path.moveTo(previous[i].x, previous[i].y);
            path.lineTo(x, y);
          }
          previous[i] = {x, y};
        }
      }
      stroke((r - cut) % 4 === 0 ? colour : paper, Math.min(.95, near * 1.3) * Math.min(1, depth * 5), 1.4);
    }
    ctx.globalAlpha = .58;
    ctx.strokeStyle = paper;
    ctx.lineWidth = unit;
    ctx.stroke(grid);
    ctx.globalAlpha = .95;
    ctx.strokeStyle = colour;
    ctx.lineWidth = 2.3 * unit;
    ctx.stroke(rails);
  }

  function draw(style, levels, time, reach, colour, opacity) {
    // Only the lower 60% of the artwork needs a backing store, even on a 4K TV.
    const {clientWidth, clientHeight} = canvas;
    if (!clientWidth || !clientHeight) return;
    const scale = Math.min(devicePixelRatio, 1920 / clientWidth, 1080 / clientHeight);
    w = Math.round(clientWidth * scale);
    h = Math.round(clientHeight * scale);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    ctx.clearRect(0, 0, w, h);
    ctx.lineJoin = 'round';
    unit = Math.max(.85, w / 1440);
    canvas.style.opacity = String(opacity);

    // Advance on meter events only. Sliding the rows between cuts keeps their
    // speed independent of the display refresh rate.
    const interval = style === 'sumi' ? 350 : 110;
    if (!count) {
      count = 1;
      lastCut = 0;
      start = time;
    }
    const elapsed = (time - start) / interval;
    const cut = Math.floor(elapsed);
    if (cut > lastCut + 1) {
      count = 1;
    } else if (cut !== lastCut) {
      history.unshift(history.pop());
      count = Math.min(count + 1, history.length);
    }
    lastCut = cut;
    history[0].set(levels);
    const phase = elapsed - cut;
    const seconds = (time - start) / 1000;
    if (style === 'runner') runner(levels, reach, colour, phase, seconds, cut);
    else if (style === 'walldots') dots(reach, colour, phase, seconds);
    else ridges(style === 'sumi', reach, colour, phase, cut);
  }

  return {draw, clear};
}
