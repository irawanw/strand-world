/* seam_plot.mjs - raster output for the seam gate: the distance-profile chart and
 * the walk film strip.
 * Purpose: the gate's numbers (ring step, block spike) are only reviewable if a
 * human can see them. plotProfile draws L/a/b against camera distance with the
 * handover bands marked, so a distance-to-colour step is visible as a break in the
 * curve; frameStrip tiles the walk's sampled frames so a pop is visible as a band
 * that appears between two neighbouring frames.
 * Inputs: profile bins ({ lo, hi, L, a, b }) + bands ({ name, lo, hi }); decoded
 * PNG frames ({ width, height, data }).
 * Outputs: writes PNG files via pngjs. No browser, no DOM.
 * How to change safely: these are pure drawing helpers - keep them free of the
 * metric code in seam.mjs so a re-analysis can import the maths without pngjs. */
import { PNG } from 'pngjs';
import { writeFileSync } from 'node:fs';

const W = 900;
const H = 460;
const PAD_L = 56;
const PAD_R = 20;
const PAD_T = 34;
const PAD_B = 46;

function blank(w, h, bg = [16, 16, 20, 255]) {
  const png = new PNG({ width: w, height: h });
  for (let p = 0; p < png.data.length; p += 4) {
    png.data[p] = bg[0];
    png.data[p + 1] = bg[1];
    png.data[p + 2] = bg[2];
    png.data[p + 3] = 255;
  }
  return png;
}
function dot(png, x, y, c) {
  if (x < 0 || y < 0 || x >= png.width || y >= png.height) return;
  const p = (y * png.width + x) * 4;
  png.data[p] = c[0];
  png.data[p + 1] = c[1];
  png.data[p + 2] = c[2];
  png.data[p + 3] = 255;
}
function hline(png, x0, x1, y, c) {
  for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) dot(png, x, y, c);
}
function vline(png, x, y0, y1, c) {
  for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) dot(png, x, y, c);
}

/* A 3x5 bitmap font (pngjs ships no text): only the glyphs the axis labels need
 * - digits, '-', '.', the legend letters L/a/b and the 'm' metre suffix. */
const FONT = {
  '0': ['###', '#.#', '#.#', '#.#', '###'],
  '1': ['.#.', '##.', '.#.', '.#.', '###'],
  '2': ['###', '..#', '###', '#..', '###'],
  '3': ['###', '..#', '###', '..#', '###'],
  '4': ['#.#', '#.#', '###', '..#', '..#'],
  '5': ['###', '#..', '###', '..#', '###'],
  '6': ['###', '#..', '###', '#.#', '###'],
  '7': ['###', '..#', '..#', '..#', '..#'],
  '8': ['###', '#.#', '###', '#.#', '###'],
  '9': ['###', '#.#', '###', '..#', '###'],
  '-': ['...', '...', '###', '...', '...'],
  '.': ['...', '...', '...', '...', '.#.'],
  ' ': ['...', '...', '...', '...', '...'],
  'L': ['#..', '#..', '#..', '#..', '###'],
  'a': ['.##', '..#', '.##', '#.#', '.##'],
  'b': ['#..', '#..', '##.', '#.#', '##.'],
  'm': ['...', '###', '#.#', '#.#', '#.#']
};

/** Draw `str` at (x, y) top-left, 1px per cell, 4px advance; returns end x. */
function text(png, x, y, str, col) {
  let cx = x;
  for (const ch of String(str)) {
    const g = FONT[ch] ?? FONT[' '];
    for (let r = 0; r < 5; r++) for (let c = 0; c < 3; c++) if (g[r][c] === '#') dot(png, cx + c, y + r, col);
    cx += 4;
  }
  return cx;
}
/** Draw `str` so its right edge lands at `xEnd` (for the y-axis numbers). */
function textRight(png, xEnd, y, str, col) {
  text(png, xEnd - String(str).length * 4, y, str, col);
}

/** Draw L/a/b (median Lab per distance bin) against distance, with vertical
 * markers at every handover band edge. Returns the plot bounds actually used. */
export function plotProfile(bins, bands, outPath, { title = 'distance profile' } = {}) {
  const png = blank(W, H);
  if (!bins.length) {
    writeFileSync(outPath, PNG.sync.write(png));
    return { bins: 0 };
  }
  const dMin = bins[0].lo;
  const dMax = bins[bins.length - 1].hi;
  let vMin = Infinity;
  let vMax = -Infinity;
  for (const b of bins) for (const v of [b.L, b.a, b.b]) {
    if (v < vMin) vMin = v;
    if (v > vMax) vMax = v;
  }
  const pad = (vMax - vMin) * 0.08 || 1;
  vMin -= pad;
  vMax += pad;
  const X = (d) => PAD_L + ((d - dMin) / (dMax - dMin || 1)) * (W - PAD_L - PAD_R);
  const Y = (v) => H - PAD_B - ((v - vMin) / (vMax - vMin || 1)) * (H - PAD_T - PAD_B);
  for (let g = 0; g <= 4; g++) hline(png, PAD_L, W - PAD_R, Math.round(PAD_T + (g / 4) * (H - PAD_T - PAD_B)), [48, 48, 56]);
  for (const band of bands) {
    for (const d of [band.lo, band.hi]) {
      if (d >= dMin && d <= dMax) vline(png, Math.round(X(d)), PAD_T, H - PAD_B, [90, 90, 40]);
    }
  }
  const series = [['L', 'L', [235, 235, 235]], ['a', 'a', [220, 90, 90]], ['b', 'b', [90, 130, 240]]];
  for (const [, key, col] of series) {
    for (let i = 1; i < bins.length; i++) {
      const x0 = Math.round(X((bins[i - 1].lo + bins[i - 1].hi) / 2));
      const x1 = Math.round(X((bins[i].lo + bins[i].hi) / 2));
      const y0 = Math.round(Y(bins[i - 1][key]));
      const y1 = Math.round(Y(bins[i][key]));
      const steps = Math.max(1, Math.abs(x1 - x0));
      for (let s = 0; s <= steps; s++) dot(png, x0 + Math.round(((x1 - x0) * s) / steps), y0 + Math.round(((y1 - y0) * s) / steps), col);
    }
  }
  // axis frame + numbers: x = camera distance in metres, y = Lab
  for (let g = 0; g <= 4; g++) vline(png, Math.round(PAD_L + (g / 4) * (W - PAD_L - PAD_R)), PAD_T, H - PAD_B, [48, 48, 56]);
  for (let g = 0; g <= 4; g++) {
    const gy = Math.round(PAD_T + (g / 4) * (H - PAD_T - PAD_B));
    textRight(png, PAD_L - 4, gy - 2, String(Math.round(vMax - (g / 4) * (vMax - vMin))), [150, 150, 160]);
    const gx = Math.round(PAD_L + (g / 4) * (W - PAD_L - PAD_R));
    const mLabel = String(Math.round(dMin + (g / 4) * (dMax - dMin))) + 'm';
    text(png, gx - (mLabel.length * 4) / 2, H - PAD_B + 8, mLabel, [150, 150, 160]);
  }
  // legend: which curve is L / a / b, and the cam title above the plot
  let lx = PAD_L + 6;
  for (const [label, , col] of series) { text(png, lx, PAD_T + 4, label, col); lx += 20; }
  text(png, PAD_L, 10, title, [200, 200, 210]);
  writeFileSync(outPath, PNG.sync.write(png));
  return { bins: bins.length, dMin, dMax, title };
}

/** Tile up to `count` frames (evenly spaced through the route) into one vertical
 * film strip, each scaled to `frameW` px wide. A pop shows as a band that is
 * present in one row and not the next. */
export function frameStrip(frames, outPath, { frameW = 320, count = 10 } = {}) {
  if (!frames.length) return { rows: 0 };
  const step = Math.max(1, Math.floor(frames.length / count));
  const picked = [];
  for (let i = 0; i < frames.length && picked.length < count; i += step) picked.push(frames[i]);
  const f0 = picked[0];
  const frameH = Math.max(1, Math.round((f0.height / f0.width) * frameW));
  const gap = 6;
  const strip = blank(frameW, picked.length * (frameH + gap), [8, 8, 10, 255]);
  picked.forEach((fr, idx) => {
    const yOff = idx * (frameH + gap);
    for (let y = 0; y < frameH; y++) {
      const sy = Math.min(fr.height - 1, Math.floor((y / frameH) * fr.height));
      for (let x = 0; x < frameW; x++) {
        const sx = Math.min(fr.width - 1, Math.floor((x / frameW) * fr.width));
        const sp = (sy * fr.width + sx) * 4;
        const dp = ((yOff + y) * frameW + x) * 4;
        strip.data[dp] = fr.data[sp];
        strip.data[dp + 1] = fr.data[sp + 1];
        strip.data[dp + 2] = fr.data[sp + 2];
        strip.data[dp + 3] = 255;
      }
    }
  });
  writeFileSync(outPath, PNG.sync.write(strip));
  return { rows: picked.length, frameW, frameH };
}

/** 1b diagnostic composite: frame A over frame B over the amplified |A-B|
 * diff, each row scaled to `frameW` px wide, so a whole-frame colour jump can
 * be opened and its cause named (which band of the frame changed). */
export function writeDiag(outPath, a, b) {
  const frameW = 420;
  const frameH = Math.max(1, Math.round((a.height / a.width) * frameW));
  const gap = 6;
  const out = new PNG({ width: frameW, height: 3 * (frameH + gap) });
  const put = (row, diff) => {
    const yOff = row * (frameH + gap);
    for (let y = 0; y < frameH; y++) {
      const sy = Math.min(a.height - 1, Math.floor((y / frameH) * a.height));
      for (let x = 0; x < frameW; x++) {
        const sx = Math.min(a.width - 1, Math.floor((x / frameW) * a.width));
        const dp = ((yOff + y) * frameW + x) * 4;
        if (diff) {
          const ap = (sy * a.width + sx) * 4;
          const bp = (sy * b.width + sx) * 4;
          out.data[dp] = Math.min(255, Math.abs(a.data[ap] - b.data[bp]) * 8);
          out.data[dp + 1] = Math.min(255, Math.abs(a.data[ap + 1] - b.data[bp + 1]) * 8);
          out.data[dp + 2] = Math.min(255, Math.abs(a.data[ap + 2] - b.data[bp + 2]) * 8);
        } else {
          const sp = (sy * a.width + sx) * 4;
          out.data[dp] = a.data[sp];
          out.data[dp + 1] = a.data[sp + 1];
          out.data[dp + 2] = a.data[sp + 2];
        }
        out.data[dp + 3] = 255;
      }
    }
  };
  put(0, false);
  // row 1 is frame B (b has the same dimensions as a)
  const yOff = frameH + gap;
  for (let y = 0; y < frameH; y++) {
    const sy = Math.min(b.height - 1, Math.floor((y / frameH) * b.height));
    for (let x = 0; x < frameW; x++) {
      const sx = Math.min(b.width - 1, Math.floor((x / frameW) * b.width));
      const sp = (sy * b.width + sx) * 4;
      const dp = ((yOff + y) * frameW + x) * 4;
      out.data[dp] = b.data[sp];
      out.data[dp + 1] = b.data[sp + 1];
      out.data[dp + 2] = b.data[sp + 2];
      out.data[dp + 3] = 255;
    }
  }
  put(2, true);
  writeFileSync(outPath, PNG.sync.write(out));
}
