/* lowland.ts - how far high country is lowered so the habitat's height rules hold there.
 * Purpose: woods, grass and rock are placed by metres above the sea. In Tibet that would mean bare rock
 *   everywhere, so the ground is measured from the local lowland instead.
 * Inputs: heights around a grid (coarse tiles). Outputs: lowlandField -> metres to take off at a point;
 *   lower() -> the height the game uses.
 * Invariants: a pure function of position (blocks sit on one lattice of the frame), smooth over
 *   kilometres, so a journey never meets a step. 0 within REACH of the sea: coasts and beaches keep their
 *   surveyed height. Lowered ground never sinks under the game's sea.
 * How to change safely: smoothing must stay inside REACH_BLOCKS, or a coast would move. */
import { type GeoPoint, type GridSpec, resample, tilesFor, type TileRange, type Tiles } from './place';

/** Lowest ground is taken per block, then over REACH_BLOCKS around it, then smoothed over the same reach. */
const BLOCK_M = 1000, REACH_BLOCKS = 12, ZOOM = 8, CELL_M = 250, PER = BLOCK_M / CELL_M;
/** Lowland this low is left alone. */
const KEEP_M = 40;
/** Ground of a lowered country ends softly this high above the sea. */
const FLOOR_M = 4, SOFT_M = 8;

/** The grid of heights the field over a square (centre, half size in metres) needs. */
export function lowlandGrid(cx: number, cz: number, halfM: number): GridSpec {
  const c = (v: number): number => Math.round(v / BLOCK_M) * BLOCK_M;
  return { n: 2 * (Math.ceil(halfM / BLOCK_M) + 2 * REACH_BLOCKS + 2) * PER, cellM: CELL_M, cx: c(cx), cz: c(cz), zoom: ZOOM };
}

/** Running minimum or mean over +-r along rows, then columns. */
function spread(src: Float32Array, n: number, r: number, min: boolean): Float32Array {
  const pass = (s: Float32Array): Float32Array => { // one axis, transposed on the way out
    const o = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      let v = min ? Infinity : 0;
      const a = Math.max(0, i - r), b = Math.min(n - 1, i + r);
      for (let k = a; k <= b; k++) v = min ? Math.min(v, s[j * n + k]!) : v + s[j * n + k]!;
      o[i * n + j] = min ? v : v / (b - a + 1);
    }
    return o;
  };
  return pass(pass(src));
}

export function lowlandField(p: GeoPoint, g: GridSpec, r: TileRange, tiles: Tiles): (x: number, z: number) => number {
  const h = resample(p, g, r, tiles), n = g.n / PER, low = new Float32Array(n * n).fill(Infinity);
  for (let j = 0; j < g.n; j++) for (let i = 0; i < g.n; i++) {
    const k = Math.floor(j / PER) * n + Math.floor(i / PER);
    low[k] = Math.min(low[k]!, h[j * g.n + i]!);
  }
  const wide = spread(low, n, REACH_BLOCKS, true).map((v) => Math.max(0, v - KEEP_M));
  const f = spread(spread(wide, n, REACH_BLOCKS / 2, false), n, REACH_BLOCKS / 2 - 1, false);
  return (x, z) => {
    const u = (x - g.cx) / BLOCK_M + n / 2 - 0.5, v = (z - g.cz) / BLOCK_M + n / 2 - 0.5;
    const i = Math.min(n - 2, Math.max(0, Math.floor(u))), j = Math.min(n - 2, Math.max(0, Math.floor(v))), s = u - i, t = v - j, k = j * n + i;
    return (f[k]! * (1 - s) + f[k + 1]! * s) * (1 - t) + (f[k + n]! * (1 - s) + f[k + n + 1]! * s) * t;
  };
}
export const lowlandTiles = (p: GeoPoint, g: GridSpec): TileRange => tilesFor(p, g);

/** Surveyed height and the local lowland -> the height the game stands on (the sea stays 0). */
export function lower(h: number, base: number): number {
  if (base <= 0) return Math.max(0, h);
  const v = h - base, edge = FLOOR_M + SOFT_M, soft = v >= edge ? v : FLOOR_M + SOFT_M * Math.exp((v - edge) / SOFT_M);
  const w = Math.min(1, base / 20);
  return Math.max(0, v + w * (soft - v));
}
