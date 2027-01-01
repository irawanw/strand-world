/* rills.ts - the rain gullies of loose slopes: water runs over the survey and cuts them.
 * Purpose: the survey has one point every ~30 m, so the gullies that score a volcano are missing. Drawn lines look
 *   drawn; here the rain finds its own way, so cuts start at the rim, join on the way down and leave sharp ribs.
 * Inputs: the survey heights under a ground window, its tuning (config/ground/erosion.ts RillTuning).
 * Outputs: cutRills -> depth per cell, one byte (RILL_STEP_M), cutting only ground the last window did not have, and on
 *   request only round the player (firstSquare; runOut ends those gullies softly); rillsOf -> depth in metres at a point;
 *   hollowOf -> how far a point lies below the ground round it (a gully's bed; below 0 on its ribs).
 * Method: stream power erosion (Braun & Willett 2013, "A very efficient O(n), implicit ... method"): every round each
 *   cell drains to its steepest neighbour, water adds up downhill, cells sink towards the one they drain to by the
 *   root of their water; then sides steeper than loose ground holds slide in and the soil creeps, which rounds off the
 *   steps of the grid. Only slopes take part. First on cells twice as large, then the last rains on the real ones.
 * Invariants: pure, on the frame's own lattice, so two windows agree (water counts up to `rainM2`, so what lies
 *   beyond a window's border does not matter). 0 on gentle ground. Only ever lowers.
 * How to change safely: time grows with the slopes' cells x rounds; `deepestM` must fit one byte. */
import { smoothstep } from '../../core/math';
import type { RillTuning } from '../../config/ground/erosion';
import { boxMean } from '../dem/deepenGullies';

export const RILL_GRID = { n: 3072, cellM: 15.625 / 3 } as const;
/** Metres of depth per unit of a cell. */
export const RILL_STEP_M = 0.09;
/** Cells worked on outside the grid: water arrives from there. */
const PAD = 96;
/** The grid is cut in squares this wide, cells: 2 km, the slide lattice of groundWindow.ts. */
const BLOCK = 384;
/** Odd factors: one chance a cell, mixed anew for every rain. */
const STIR = [2654435769, 1540483477, 3432918353, 461845907, 2246822519, 3266489917, 668265263, 374761393];
/** Sorting bins per metre of height. */
const BINS = 20;

function hash(i: number, j: number, k: number): number {
  let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(k, 1440662683);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Smooth bumps 0..1, `cells` wide, fixed to the frame's lattice. */
function bump(i: number, j: number, cells: number, seed: number): number {
  const u = i / cells, v = j / cells, a = Math.floor(u), b = Math.floor(v), s = smoothstep(0, 1, u - a), t = smoothstep(0, 1, v - b);
  const at = (p: number, q: number): number => hash(a + p, b + q, seed) / 0xffffffff;
  return (at(0, 0) * (1 - s) + at(1, 0) * s) * (1 - t) + (at(0, 1) * (1 - s) + at(1, 1) * s) * t;
}

type Cell = readonly [number, number];
/** Cubic B-spline weights: the survey without its facets. */
const cubic = (t: number): readonly number[] =>
  [(1 - t) ** 3 / 6, (3 * t ** 3 - 6 * t * t + 4) / 6, (-3 * t ** 3 + 3 * t * t + 3 * t + 1) / 6, t ** 3 / 6];

/** The survey (m x m) on a grid `per` times as fine whose cell `pad` begins at texel (mx, mz); rows then columns. */
function refined(h: Float32Array, m: number, [mx, mz]: Cell, per: number, n: number, pad: number): Float32Array {
  const rows = new Float32Array(n * m), out = new Float32Array(n * n);
  const spots = (first: number): { a: number; w: readonly number[] }[] => Array.from({ length: n }, (_, i) => {
    const u = first + (i - pad + 0.5) / per - 0.5, a = Math.floor(u);
    return { a: a - 1, w: cubic(u - a) };
  });
  const across = spots(mx), down = spots(mz);
  for (let j = down[0]!.a; j <= down[n - 1]!.a + 3; j++) for (let i = 0; i < n; i++) {
    const { a, w } = across[i]!, k = j * m + a;
    rows[j * n + i] = h[k]! * w[0]! + h[k + 1]! * w[1]! + h[k + 2]! * w[2]! + h[k + 3]! * w[3]!;
  }
  for (let j = 0; j < n; j++) {
    const { a, w } = down[j]!, k = a * n;
    for (let i = 0; i < n; i++) {
      out[j * n + i] = rows[k + i]! * w[0]! + rows[k + n + i]! * w[1]! + rows[k + 2 * n + i]! * w[2]! + rows[k + 3 * n + i]! * w[3]!;
    }
  }
  return out;
}

/** The cells that erode, in grid order: index, strength 0..1, and the steepest side each one holds (m/m). */
interface Slopes { readonly at: Int32Array; readonly on: Float32Array; readonly hold: Float32Array }
function slopesOf(h: Float32Array, n: number, cellM: number, t: RillTuning): Slopes {
  const at = new Int32Array(n * n), on = new Float32Array(n * n), hold = new Float32Array(n * n), c = 2 * cellM;
  let count = 0;
  for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) {
    const k = j * n + i, s = Math.hypot(h[k + 1]! - h[k - 1]!, h[k + n]! - h[k - n]!) / c;
    if (s <= t.slope[0]) continue;
    const o = smoothstep(t.slope[0], t.slope[1], s) * smoothstep(t.footM[0], t.footM[1], h[k]!);
    if (o <= 0.01) continue;
    at[count] = k; on[count] = o; hold[count++] = Math.max(t.side, s * 1.35);
  }
  return { at: at.slice(0, count), on: on.slice(0, count), hold: hold.slice(0, count) };
}

/** Order of the slope cells from low to high. */
function sorted(h: Float32Array, at: Int32Array, order: Int32Array): void {
  let low = Infinity, top = -Infinity;
  for (const k of at) { if (h[k]! < low) low = h[k]!; if (h[k]! > top) top = h[k]!; }
  const first = Math.floor(low * BINS), start = new Int32Array(Math.floor(top * BINS) - first + 2);
  for (const k of at) start[Math.floor(h[k]! * BINS) - first + 1]!++;
  for (let b = 1; b < start.length; b++) start[b]! += start[b - 1]!;
  for (let q = 0; q < at.length; q++) order[start[Math.floor(h[at[q]!]! * BINS) - first]!++] = q;
}

interface Work { readonly order: Int32Array; readonly to: Int32Array; readonly water: Float32Array; readonly next: Float32Array; readonly chance: Uint32Array }

/** One rain: where each cell drains to, the water it carries, and how far that lets it sink. */
function rain(h: Float32Array, n: number, c: number, sl: Slopes, t: RillTuning, stir: number, w: Work): void {
  const { at, on } = sl, { order, to, water } = w, cell = c * c, D = Math.SQRT1_2;
  const step = [1, -1, n, -n, n + 1, n - 1, 1 - n, -n - 1], far = [1, 1, 1, 1, D, D, D, D];
  for (let q = 0; q < at.length; q++) {
    const k = at[q]!, own = h[k]!;
    // a little chance in the choice keeps the grid's eight directions out of the picture
    let best = 0, r = -1, bits = Math.imul(w.chance[q]!, stir) >>> 0;
    for (let d = 0; d < 8; d++, bits >>>= 4) {
      const g = (own - h[k + step[d]!]!) * far[d]! * (0.84 + 0.021 * (bits & 15));
      if (g > best) { best = g; r = d; }
    }
    to[q] = r; water[k] = cell;
  }
  sorted(h, at, order);
  for (let s = order.length - 1; s >= 0; s--) {
    const q = order[s]!, k = at[q]!;
    if (to[q]! >= 0) water[k + step[to[q]!]!]! += water[k]!;
  }
  for (const q of order) {
    const k = at[q]!, d = to[q]!;
    if (d < 0) continue;
    const f = t.cut * on[q]! * Math.sqrt(Math.min(water[k]!, t.rainM2)) * far[d]! / c;
    h[k] = Math.min(h[k]!, (h[k]! + f * h[k + step[d]!]!) / (1 + f));
  }
}

/** Sides steeper than loose ground holds come half way down, and every cut creeps towards the mean of
 * the cuts round it (`was` = the uncut ground): the mountain's own edges stay. */
function settle(h: Float32Array, was: Float32Array, n: number, c: number, { at, hold }: Slopes, creep: number, next: Float32Array): void {
  for (let q = 0; q < at.length; q++) {
    const k = at[q]!, a = h[k + 1]!, b = h[k - 1]!, d = h[k + n]!, e = h[k - n]!, f = h[k + n + 1]!, g = h[k + n - 1]!;
    const i = h[k - n + 1]!, j = h[k - n - 1]!, side = hold[q]! * c, own = h[k]!;
    const most = Math.min(Math.min(a, b, d, e) + side, Math.min(f, g, i, j) + side * Math.SQRT2);
    const mean = (a + b + d + e) / 6 + (f + g + i + j) / 12;
    const still = (was[k + 1]! + was[k - 1]! + was[k + n]! + was[k - n]!) / 6
      + (was[k + n + 1]! + was[k + n - 1]! + was[k - n + 1]! + was[k - n - 1]!) / 12;
    next[q] = own + (mean - still - own + was[k]!) * creep + Math.min(0, most - own) / 2;
  }
  for (let q = 0; q < at.length; q++) h[at[q]!] = next[q]!;
}

/** One grid's rains on `now`, whose uncut ground is `was`; (x0, z0) = its first cell on the frame's lattice. */
function erode(was: Float32Array, now: Float32Array, n: number, c: number, x0: number, z0: number, rounds: readonly [number, number], t: RillTuning): void {
  const sl = slopesOf(was, n, c, t), count = sl.at.length, first = rounds[0] === 0;
  if (count === 0) return;
  if (t.uneven > 0) for (let q = 0; q < count; q++) {
    const k = sl.at[q]!, i = x0 + (k % n), j = z0 + Math.floor(k / n);
    sl.on[q]! *= 1 + t.uneven * (bump(i, j, 130 / c, -6) + bump(i, j, 45 / c, -7) - 1);
  }
  if (first) for (let q = 0; q < count; q++) {
    // bumps in the ground make the water wander and meet: on an even slope it would run in parallel lines
    const k = sl.at[q]!, i = x0 + (k % n), j = z0 + Math.floor(k / n);
    now[k]! += Math.min(1, 2 * sl.on[q]!) * (t.swellM[0] * bump(i, j, t.swellM[1] / c, -5) 
      + t.roughM[0] * bump(i, j, 7, -1) + t.roughM[1] * bump(i, j, 3, -2) + hash(i, j, -3) / 0xffffffff);
  }
  const work: Work = { order: new Int32Array(count), to: new Int32Array(count), water: new Float32Array(n * n), next: new Float32Array(count),
    chance: new Uint32Array(count) };
  for (let q = 0; q < count; q++) work.chance[q] = hash(x0 + (sl.at[q]! % n), z0 + Math.floor(sl.at[q]! / n), -4);
  for (let r = rounds[0]; r < rounds[1]; r++) {
    rain(now, n, c, sl, t, STIR[r % STIR.length]!, work);
    settle(now, was, n, c, sl, t.creep, work.next);
  }
}

/** Heights the rain falls on: m x m survey texels of `cellM`, texel 0 at frame texel (i0, j0); the gully grid covers all but `margin`. */
export interface Survey { readonly h: Float32Array; readonly m: number; readonly cellM: number;
  readonly i0: number; readonly j0: number; readonly margin: number }

/** `size` x `size` cells whose first lies `from` texels into the survey. */
function cut({ h, m, cellM, i0, j0 }: Survey, from: Cell, size: number, t: RillTuning): Uint8Array {
  const per = cellM / RILL_GRID.cellM, n = size + 2 * PAD, half = n / 2, out = new Uint8Array(size * size);
  const at = (i: number, p: number, pad: number): number => Math.round(i * p) - pad, x0 = i0 + from[0], z0 = j0 + from[1];
  const wasBig = refined(h, m, from, per / 2, half, PAD / 2), big = wasBig.slice();
  erode(wasBig, big, half, 2 * RILL_GRID.cellM, at(x0, per / 2, PAD / 2), at(z0, per / 2, PAD / 2), [0, t.rounds[0]], t);
  const was = refined(h, m, from, per, n, PAD), now = was.slice();
  for (let k = 0; k < big.length; k++) big[k] = wasBig[k]! - big[k]!;
  for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) {
    // cell centres of the two grids lie a quarter of a large cell apart
    const a = (i - 1) >> 1, b = (j - 1) >> 1, s = i & 1 ? 0.25 : 0.75, q = j & 1 ? 0.25 : 0.75, k = b * half + a;
    now[j * n + i]! -= (big[k]! * (1 - s) + big[k + 1]! * s) * (1 - q) + (big[k + half]! * (1 - s) + big[k + half + 1]! * s) * q;
  }
  erode(was, now, n, RILL_GRID.cellM, at(x0, per, PAD), at(z0, per, PAD), [t.rounds[0], t.rounds[0] + t.rounds[1]], t);
  for (let k = 0; k < now.length; k++) now[k] = was[k]! - now[k]!;
  // the last rain leaves steps one cell wide, and crests too flat to erode would stand up like teeth: one 1-2-1 blur
  const soft = new Float32Array(n * n);
  for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) {
    const k = j * n + i, a = now[k - 1]! + now[k + 1]! + now[k - n]! + now[k + n]!;
    soft[k] = now[k]! / 4 + a / 8 + (now[k - n - 1]! + now[k - n + 1]! + now[k + n - 1]! + now[k + n + 1]!) / 16;
  }
  // then ribs rise and beds sink away from the mean round them: crisp edges, the same depth on the whole
  const mean = boxMean(soft, n, 2);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const k = (j + PAD) * n + i + PAD, d = soft[k]! + t.crisp * (soft[k]! - mean[k]!);
    if (d > 0) out[j * size + i] = Math.round(t.deepestM * (1 - Math.exp(-d / t.deepestM)) / RILL_STEP_M);
  }
  return out;
}

/** A square of the frame, metres. */
export interface Square { readonly x: number; readonly z: number; readonly half: number }
/** Depth per cell, and which 2 km squares of it are cut (the others are 0). */
export interface RillCut { readonly cells: Uint8Array; readonly done: Uint8Array }
/** Squares a side. */
const BLOCKS = RILL_GRID.n / BLOCK, BLOCK_M = BLOCK * RILL_GRID.cellM;
/** The gullies cut first run out over this many cells where the rest is still missing. */
const RUN_OUT = 96;

/** The squares cut first for a player at (x, z): at least 1 km of finished ground on every side. */
export const firstSquare = (x: number, z: number): Square =>
  ({ x: Math.round(x / BLOCK_M) * BLOCK_M, z: Math.round(z / BLOCK_M) * BLOCK_M, half: BLOCK_M });

/** The grid of a window centred at (cx, cz), square by square. Squares the last window `had` (it lay (dx, dz) cells
 * from here) are copied; with `only`, squares outside it stay uncut. */
export function cutRills(s: Survey, t: RillTuning, had: RillCut | null = null, dx = 0, dz = 0, only: Square | null = null, cx = 0, cz = 0): RillCut {
  const n = RILL_GRID.n, per = s.cellM / RILL_GRID.cellM, cells = new Uint8Array(n * n), done = new Uint8Array(BLOCKS * BLOCKS);
  const old = dx % BLOCK || dz % BLOCK ? null : had, bx = dx / BLOCK, bz = dz / BLOCK;
  const mid = (i: number, c: number): number => c + (i + 0.5 - BLOCKS / 2) * BLOCK_M;
  for (let j = 0; j < BLOCKS; j++) for (let i = 0; i < BLOCKS; i++) {
    const x = i + bx, z = j + bz, kept = old !== null && x >= 0 && z >= 0 && x < BLOCKS && z < BLOCKS && old.done[z * BLOCKS + x] === 1;
    if (!kept && only && Math.max(Math.abs(mid(i, cx) - only.x), Math.abs(mid(j, cz) - only.z)) > only.half) continue;
    const from = kept ? old.cells : cut(s, [s.margin + i * BLOCK / per, s.margin + j * BLOCK / per], BLOCK, t);
    const w = kept ? n : BLOCK, at = kept ? (z * n + x) * BLOCK : 0;
    for (let r = 0; r < BLOCK; r++) cells.set(from.subarray(at + r * w, at + r * w + BLOCK), (j * BLOCK + r) * n + i * BLOCK);
    done[j * BLOCKS + i] = 1;
  }
  return { cells, done };
}

/** The same cells, running out to nothing at the border of `only`: no step where the rest is still uncut. */
export function runOut(cells: Uint8Array, only: Square, cx: number, cz: number): Uint8Array {
  const { n, cellM } = RILL_GRID, out = new Uint8Array(n * n), x0 = (only.x - cx) / cellM + n / 2 - 0.5, z0 = (only.z - cz) / cellM + n / 2 - 0.5;
  const share = (d: number): number => smoothstep(0, RUN_OUT, only.half / cellM - Math.abs(d));
  for (let j = 0; j < n; j++) {
    const v = share(j - z0);
    if (v > 0) for (let i = 0; i < n; i++) out[j * n + i] = Math.round(cells[j * n + i]! * v * share(i - x0));
  }
  return out;
}

/** Half the cells a side: what far tiles draw. */
function halved(a: Uint8Array, n: number): Uint8Array {
  const h = n / 2, out = new Uint8Array(h * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < h; i++) {
    const k = j * 2 * n + i * 2;
    out[j * h + i] = (a[k]! + a[k + 1]! + a[k + n]! + a[k + n + 1]! + 2) >> 2;
  }
  return out;
}

/** Quadratic B-spline over 3 x 3 cells: smooth slopes, no overshoot. */
function spline(a: Uint8Array, n: number, u: number, v: number): number {
  const i = Math.floor(u), j = Math.floor(v);
  if (i < 1 || j < 1 || i >= n - 1 || j >= n - 1) return 0;
  const s = u - i, t = v - j, x0 = 0.5 * (1 - s) * (1 - s), x2 = 0.5 * s * s, x1 = 1 - x0 - x2, k = j * n + i;
  const row = (r: number): number => a[r - 1]! * x0 + a[r]! * x1 + a[r + 1]! * x2;
  const z0 = 0.5 * (1 - t) * (1 - t), z2 = 0.5 * t * t;
  return (row(k - n) * z0 + row(k) * (1 - z0 - z2) + row(k + n) * z2) * RILL_STEP_M;
}

/** Metres a point lies deeper than the cuts' mean over some 40 m round it: a bed above 0, a rib below. */
export function hollowOf(cells: Uint8Array): (x: number, z: number) => number {
  const { n, cellM } = RILL_GRID, depth = rillsOf(cells, 0, 0), mean = halved(halved(halved(cells, n), n / 2), n / 4), c = 8 * cellM;
  return (x, z) => depth(x, z) - spline(mean, n / 8, x / c + n / 16, z / c + n / 16);
}

/** Depth in metres at a frame point of the window centred at (cx, cz); `far` = the coarse copy. */
export function rillsOf(cells: Uint8Array, cx: number, cz: number): (x: number, z: number, far?: boolean) => number {
  const { n, cellM } = RILL_GRID, half = halved(cells, n);
  return (x, z, far = false) => far ? spline(half, n / 2, (x - cx) / (2 * cellM) + n / 4, (z - cz) / (2 * cellM) + n / 4)
    : spline(cells, n, (x - cx) / cellM + n / 2, (z - cz) / cellM + n / 2);
}
