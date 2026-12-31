/* demDerive.ts - the derived fields of a decoded DEM window: the cut pyramid and
 * the sea-depth field. Split out of demMap.ts (one concept per file: this is
 * derivation over the whole grid, not the sampler).
 * Inputs: level-0 metres (Float32, row-major from the north-west texel) plus
 * config/dem.DEM_V1. Outputs: `buildMipLevels` - the box pyramid with per-level
 * side and 1/cell; `seaDepthCm` - centimetres below sea per texel.
 * Invariants: every op is fixed-order integer/exact-float arithmetic, so the
 * browser, the worker and vitest derive identical numbers from identical bytes.
 * How to change safely: any change here changes the derived fields of EVERY
 * consumer that decodes the window (main thread and each worker) - bump
 * WORLD_VERSION and re-shoot, because the walk surface follows. */
import { clamp } from '../../core/math';
import { type DemTuning } from '../../config/dem';
/** Distance-transform "far" seed, in FIFTHS of a texel (the pass stores fifths,
 * so 1.4-texel diagonals stay integer). */
const FAR_FIFTHS = 30000;

/** How many levels a grid of side `n` can carry (a level must stay even-sided
 * and at least 8 texels wide, or the bicubic taps stop meaning terrain). */
function mipCap(n: number): number {
  let k = 1;
  while ((n >> k) % 2 === 0 && n >> k >= 8) k++;
  return k;
}

/** 2x2 box average: the low-pass that makes a cut. Metres in, metres out, so no
 * level carries a unit of its own. */
function boxAverage(src: Float32Array, side: number): Float32Array {
  const half = side >> 1;
  const out = new Float32Array(half * half);
  for (let j = 0; j < half; j++) {
    const ja = j * 2 * side;
    const jb = ja + side;
    const row = j * half;
    for (let i = 0; i < half; i++) {
      const a = src[ja + i * 2]!;
      const b = src[ja + i * 2 + 1]!;
      const c = src[jb + i * 2]!;
      const d = src[jb + i * 2 + 1]!;
      // One multiply by a power of two: exact, order-independent and monotone, so
      // every level is a true low-pass of the one before.
      out[row + i] = (a + b + c + d) * 0.25;
    }
  }
  return out;
}

/** The box pyramid of metres: identical in the browser, the worker and vitest
 * (the four taps and the 1/4 multiply are exact IEEE ops, so no rounding
 * split). Validates the tuning's cut levels against what the grid can carry. */
export function buildMipLevels(
  n: number,
  level0: Float32Array,
  cellM: number,
  t: DemTuning
): { levels: number; grids: Float32Array[]; side: number[]; invCell: number[] } {
  const cap = mipCap(n);
  const levels = clamp(Math.min(t.levels, cap), 1, cap);
  if (t.cutLevels.some((l) => l >= levels)) {
    throw new Error(
      `dem: cutLevels ${t.cutLevels.join('/')} need at most ${levels} level(s)`
    );
  }
  const grids: Float32Array[] = [level0];
  for (let k = 1; k < levels; k++) grids.push(boxAverage(grids[k - 1]!, n >> (k - 1)));
  return {
    levels,
    grids,
    side: grids.map((_, k) => n >> k),
    invCell: grids.map((_, k) => 1 / (cellM * (1 << k)))
  };
}

/** Depth below the sea level in CENTIMETRES (Int16 holds 327 m, so a 60 m floor
 * has 1 cm resolution and the water tint bands stay invisible).
 *
 * The file's sea is a plane at exactly `seaLevelM` (the bake clamps bathymetry to
 * the coast, which is what removes AWS's blocky offshore squares), so WET means
 * `h <= seaLevelM` and never `h < seaLevelM`.
 * Depth is then distance-to-coast shaped: a 3x3 chamfer distance transform
 * (forward then backward pass, integer texel distance with the diagonals weighted
 * by 1.4 -> 7/5) over the wet texels, then
 * `seaFloorDepthM * (1 - exp(-d / seaRampM))`. That gives a real beach slope at
 * the shore (depth 0 exactly where the data is dry), a shelf in the inner fjord
 * and the full floor in the open water, with no square offshore artefacts.
 * The price of the `<=` rule is that a coastal texel the survey reads as exactly
 * 0.0 m counts as sea: one texel of shoreline at a 15.6 m cell, which is below the
 * resolution of the data. */
export function seaDepthCm(
  level0: Float32Array,
  sea: number,
  cellM: number,
  t: DemTuning
): Int16Array {
  const n = Math.round(Math.sqrt(level0.length));
  const dist = new Int16Array(n * n);
  for (let i = 0; i < n * n; i++) dist[i] = level0[i]! <= sea ? FAR_FIFTHS : 0;
  const D = 7; // straight neighbour, in fifths of a texel
  const DIAG = 10; // diagonal neighbour (1.4 texels)
  const idx = (j: number, i: number) => j * n + i;
  const relax = (at: number, cand: number) => {
    const cur = dist[at]!;
    if (cand < cur) dist[at] = cand;
  };
  // Forward pass: neighbours already visited (west, north, and the two NW
  // diagonals) plus the two NE/SW ones in the same row/column order.
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const at = idx(j, i);
      if (dist[at] === 0) continue;
      let best = dist[at]!;
      if (i > 0) best = Math.min(best, dist[at - 1]! + D);
      if (j > 0) {
        best = Math.min(best, dist[at - n]! + D);
        if (i > 0) best = Math.min(best, dist[at - n - 1]! + DIAG);
        if (i < n - 1) best = Math.min(best, dist[at - n + 1]! + DIAG);
      }
      if (i < n - 1) best = Math.min(best, dist[at + 1]! + D);
      relax(at, best);
    }
  }
  // Backward pass: the mirrored neighbours, so every texel sees both halves.
  for (let j = n - 1; j >= 0; j--) {
    for (let i = n - 1; i >= 0; i--) {
      const at = idx(j, i);
      if (dist[at] === 0) continue;
      let best = dist[at]!;
      if (i < n - 1) best = Math.min(best, dist[at + 1]! + D);
      if (j < n - 1) {
        best = Math.min(best, dist[at + n]! + D);
        if (i < n - 1) best = Math.min(best, dist[at + n + 1]! + DIAG);
        if (i > 0) best = Math.min(best, dist[at + n - 1]! + DIAG);
      }
      if (i > 0) best = Math.min(best, dist[at - 1]! + D);
      relax(at, best);
    }
  }
  const out = new Int16Array(n * n);
  // Fifths of a texel -> metres -> the exponential shelf. A 60 m floor is 6000
  // cm, well inside Int16, so the water tint never steps.
  for (let i = 0; i < n * n; i++) {
    const dM = (dist[i]! / 5) * cellM;
    out[i] = Math.round(100 * t.seaFloorDepthM * (1 - Math.exp(-dM / t.seaRampM)));
  }
  return out;
}
