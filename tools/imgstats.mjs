/* imgstats.mjs — pixel statistics for shot review (pngjs).
 * Purpose: quantify "is this frame sane" without a human for every pose;
 * report.json feeds the AGENTS.md visual checklist.
 * API:
 *   stats(pngPath) -> { width, height, blackPct, whitePct, meanLum, skyPct, skyBelowPct }
 *   diff(pngA, pngB) -> { diffPct }  // mean abs pixel diff, 0..100
 *   cropZoom(pngPath, outPath, zoom) -> { width, height }  // bottom-centre 1/zoom
 *             box, nearest-neighbour scaled back up (the section 12 close-up gate)
 * Metric definitions (documented so log rows are comparable over time):
 *   blackPct: luminance < 0.02 (NaN in WebGL quantizes to black in RGBA8, so
 *             shader NaN blowups surface here; skyPct collapsing confirms)
 *   whitePct: luminance > 0.98 (overexposure / cleared canvas)
 *   meanLum:  Rec.709 luma average, 0..1
 *   skyPct:   the region that MATCHES the top-left pixel (RGB-distance < 24) and
 *             is 4-connected to the TOP EDGE (the sky dome is contiguous with the
 *             top of the frame); a missing sky dome -> ~0%. Islands of the same
 *             colour elsewhere (pale gravel, a dirt slope) are not sky.
 *   skyBelowPct: that same region, as a share of the BOTTOM QUARTER of the frame.
 *             A pitch-0 camera puts the true horizon at the vertical middle, so
 *             sky reaching down there means missing ground (a culled/absent
 *             terrain band). The quarter - not the whole lower half - because
 *             distant terrain dissolving into sky-tinted fog legitimately hugs the
 *             horizon line a few rows below the middle; a hole reaches the bottom.
 *   Precondition: the reference colour IS the top-left pixel, so the gate only
 *             means something for a pose whose top edge is sky. poses.json flags
 *             `groundBelow` on those (pitch near 0); a pose pitched into a
 *             hillside or straight down (terrain_edge, top) has a DIRT corner and
 *             must not be flagged - it would report its own slope as sky.
 * How to change safely: keep names stable - TRACKER numbers reference them. */
import fs from 'node:fs';
import { PNG } from 'pngjs';

function load(pngPath) {
  return PNG.sync.read(fs.readFileSync(pngPath));
}

const luma = (r, g, b) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

export function stats(pngPath) {
  const png = load(pngPath);
  const { width, height, data } = png;
  const sky = [data[0], data[1], data[2]];
  let black = 0, white = 0, lumSum = 0;
  const n = width * height;
  const match = new Uint8Array(n); // within RGB-distance 24 of the corner colour
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) << 2;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const l = luma(r, g, b);
      lumSum += l;
      if (l < 0.02) black++;
      if (l > 0.98) white++;
      const dr = r - sky[0], dg = g - sky[1], db = b - sky[2];
      match[y * width + x] = dr * dr + dg * dg + db * db < 24 * 24 ? 1 : 0;
    }
  }
  const belowTop = ((height * 3) >> 2) + 1; // bottom quarter: rows > 3/4 height
  let skyN = 0;
  let skyBelow = 0;
  // Flood from the top edge: the dome is one region touching the top row, so a
  // hole in the terrain shows as sky reaching below the horizon, while an
  // island of the same colour (pale gravel, a dirt slope) never counts.
  const seen = new Uint8Array(n);
  const stack = [];
  const push = (q) => {
    if (match[q] && !seen[q]) {
      seen[q] = 1;
      stack.push(q);
    }
  };
  for (let x = 0; x < width; x++) push(x);
  while (stack.length > 0) {
    const p = stack.pop();
    skyN++;
    if (p >= belowTop * width) skyBelow++;
    const col = p % width;
    if (p >= width) push(p - width);
    if (p < n - width) push(p + width);
    if (col > 0) push(p - 1);
    if (col < width - 1) push(p + 1);
  }
  const nBelow = width * (height - belowTop);
  return {
    width,
    height,
    blackPct: +((black / n) * 100).toFixed(2),
    whitePct: +((white / n) * 100).toFixed(2),
    meanLum: +(lumSum / n).toFixed(4),
    skyPct: +((skyN / n) * 100).toFixed(2),
    skyBelowPct: +((skyBelow / nBelow) * 100).toFixed(2)
  };
}

export function diff(pngA, pngB) {
  const a = load(pngA), b = load(pngB);
  if (a.width !== b.width || a.height !== b.height) {
    return { diffPct: null, reason: 'size mismatch' };
  }
  let sum = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    sum +=
      Math.abs(a.data[i] - b.data[i]) +
      Math.abs(a.data[i + 1] - b.data[i + 1]) +
      Math.abs(a.data[i + 2] - b.data[i + 2]);
  }
  const n = a.width * a.height * 3;
  return { diffPct: +((sum / n / 255) * 100).toFixed(2) };
}

/** The close-up gate (TERRAIN_GUIDE section 12): a 1280x720 frame hides a 2 m tile
 * repeat and the 0.3-1 m grain, so every gate pose also writes a zoomed crop. The
 * crop is the BOTTOM-CENTRE 1/zoom box (where the ground under the camera is),
 * nearest-neighbour scaled `zoom` times so the output is back at the frame size and
 * reads at the agreed normal zoom. Nearest, not bilinear: the check is whether
 * real texture detail exists in those pixels, and a filter would invent some. */
export function cropZoom(pngPath, outPath, zoom) {
  const src = load(pngPath);
  const z = Math.max(1, Math.round(zoom));
  const cw = Math.floor(src.width / z), ch = Math.floor(src.height / z);
  const x0 = Math.floor((src.width - cw) / 2), y0 = src.height - ch;
  const out = new PNG({ width: cw * z, height: ch * z });
  for (let y = 0; y < out.height; y++) {
    const sy = y0 + Math.floor(y / z);
    for (let x = 0; x < out.width; x++) {
      const si = ((sy * src.width + x0 + Math.floor(x / z)) << 2);
      const di = ((y * out.width + x) << 2);
      out.data[di] = src.data[si];
      out.data[di + 1] = src.data[si + 1];
      out.data[di + 2] = src.data[si + 2];
      out.data[di + 3] = 255;
    }
  }
  fs.writeFileSync(outPath, PNG.sync.write(out));
  return { width: out.width, height: out.height };
}
