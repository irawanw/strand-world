/* cover.ts - what really covers the land (satellite map), inside the ground window.
 * Purpose: one answer for every painter and planter: sand, grass, scrub, trees, fields or nothing known.
 * Inputs: a baked file (tools/bake_cover.mjs, bake_cover_seasons.py) around its own place. Outputs: COVER classes, coverOf (ESA code ->
 *   class), decodeCover, cutCover (the part under a ground window), landOf (the questions painters ask).
 * Invariants: pure. Class 0 = nobody looked: the height rule of the habitat decides there. A window's part is
 *   cut on the fine window's own lattice, so two windows agree.
 * How to change safely: bake every file again after a change to COVER_GRID or the codes. */
import { smoothstep } from '../../core/math';
import { hash3 } from '../noise/hashNoise';
import { geoAt, type GeoPoint } from './place';

export const COVER = { unknown: 0, trees: 1, scrub: 2, grass: 3, crops: 4, built: 5, bare: 6, snow: 7, water: 8, wet: 9,
  ash: 10, ashMid: 11, ashThin: 12, dry: 13, vent: 14 } as const;
/** A baked file: 32 km square. */
export const COVER_GRID = { n: 2048, cellM: 15.625 } as const;
const ESA: Readonly<Record<number, number>> = { 10: 1, 20: 2, 30: 3, 40: 4, 50: 5, 60: 6, 70: 7, 80: 8, 90: 9, 95: 1, 100: 3 };
export const coverOf = (esa: number): number => ESA[esa] ?? 0;

export function decodeCover(bytes: ArrayBuffer): Uint8Array {
  const src = new Uint8Array(bytes), n = COVER_GRID.n, out = new Uint8Array(n * n);
  let o = 0;
  for (let i = 0; i + 1 < src.length; i += 2) { out.fill(src[i]!, o, o + src[i + 1]! + 1); o += src[i + 1]! + 1; }
  if (o !== n * n) throw new Error(`land cover: ${o} cells, not ${n * n}`);
  return out;
}

export interface CoverFile { readonly at: GeoPoint; readonly cells: Uint8Array }
/** Metres per degree of latitude; enough to find the file's cell, the scale of a frame is its anchor's. */
const M_PER_DEG = 111320;

/** The classes under an n x n window (texel `cellM`, centre cx, cz) of the frame anchored at `p`; 0 outside the file. */
export function cutCover(f: CoverFile, p: GeoPoint, n: number, cellM: number, cx: number, cz: number): Uint8Array {
  const out = new Uint8Array(n * n), N = COVER_GRID.n, kx = M_PER_DEG * Math.cos((f.at.lat * Math.PI) / 180), half = (n * cellM) / 2;
  // the frame is a plain stretch of longitude and mercator latitude: one column and one row say it all
  const col = Int32Array.from({ length: n }, (_, i) => {
    const d = ((geoAt(p, cx - half + (i + 0.5) * cellM, cz).lon - f.at.lon + 540) % 360) - 180;
    return Math.floor((d * kx) / COVER_GRID.cellM + N / 2);
  });
  for (let j = 0; j < n; j++) {
    const row = Math.floor(((f.at.lat - geoAt(p, cx, cz - half + (j + 0.5) * cellM).lat) * M_PER_DEG) / COVER_GRID.cellM + N / 2);
    if (row < 0 || row >= N) continue;
    for (let i = 0; i < n; i++) { const c = col[i]!; if (c >= 0 && c < N) out[j * n + i] = f.cells[row * N + c]!; }
  }
  return out;
}

/** What a place says about its land: how its height bands stretch (climate.ts) and what covers it. */
export interface PlaceLand {
  readonly bandScale: number;
  /** Share of land where nothing grows by itself (sand, ash, streets, fields), 0..1; 0 where nobody looked. */
  clearAt(x: number, z: number): number;
  /** Share of ploughed and planted land, 0..1; 0 where nobody looked. */
  fieldsAt(x: number, z: number): number;
  /** What the ground painter lays down: -1 fields, 0 what the height rules say, 0.5 sand, 1 dark ash. */
  paintAt(x: number, z: number): number;
  /** Share of trees, 0..1; -1 where nobody looked. */
  treesAt(x: number, z: number): number;
  /** The rain gullies (rills.ts) round (cx, cz), for the far shading; absent = none. `picture` = them and the hills' shade (sunShade.ts). */
  readonly rills?: { readonly cells: Uint8Array; readonly picture?: Uint8Array | null | undefined; readonly cx: number; readonly cz: number };
}
export interface LandParts { readonly bandScale: number; readonly cover: Uint8Array | null;
  /** depth of the rain gullies (rills.ts); null = none */
  readonly rills: Uint8Array | null;
  /** the gullies and the hills' shade as the GPU reads them (sunShade.ts); made in the ground worker only */
  readonly picture?: Uint8Array | null }
/** The covered square round a ground window's centre: it reaches past the ground field's (fieldLibrary.ts). */
export const LAND_GRID = { n: 2048, cellM: 15.625 } as const;
// 0 trees = not even a lone one: open grass stays open
const CLEAR = [0, 0, 0, 0, 1, 1, 1, 0, 0, 0, 1, 1, 1, 0, 1], TREES = [0, 1, 0.25, 0, 0.03, 0.03, 0, 0, 0, 0.1, 0, 0, 0, 0, 0];
const FIELDS = [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], PAINT = [0, 0, 0, 0, -1, 0.5, 0.5, 0, 0, 0, 1, 0.83, 0.67, 0.1, 0.72];
const SAND = [0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 0, 1], MEADOW = [0, 0.4, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0];
const VENT = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1];
/** How far grass has spread over each kind of sand: old grey ash keeps a green film in the wet months, the black hardly any. */
const FILM = [0, 0, 0, 0, 0, 0, 0.8, 0, 0, 0, 0, 0.3, 0.62, 0, 0];
/** Grass thins out into open sand over about twice this, metres, with a ragged line; islands of it lie as far out as `isleM`. */
const SHORE = { m: 46, raggedM: 34, isleM: 330, cellM: 74, filmM: 260, fieldM: 290 } as const;

/** An island of grass in the sand is thin: this share of full turf at its heart. */
const ISLE_GRASS = 0.72;

/** Smooth noise 0..1, one value per `cell` metres. */
function patch(x: number, z: number, cell: number, salt: number): number {
  const u = x / cell, v = z / cell, i = Math.floor(u), j = Math.floor(v), s = smoothstep(0, 1, u - i), t = smoothstep(0, 1, v - j);
  const r = (a: number, b: number): number => hash3(a, b, salt);
  return (r(i, j) * (1 - s) + r(i + 1, j) * s) * (1 - t) + (r(i, j + 1) * (1 - s) + r(i + 1, j + 1) * s) * t;
}

/** Value of a class table round a point, blended over two texels; `none` where the map knows nothing. */
function blend(c: Uint8Array, table: readonly number[], u: number, v: number, none = -1): number {
  const n = LAND_GRID.n, a = u - 0.5, b = v - 0.5, i = Math.floor(a), j = Math.floor(b), s = a - i, t = b - j;
  if (i < 0 || j < 0 || i >= n - 1 || j >= n - 1) return none;
  const k = j * n + i, p = c[k]!, q = c[k + 1]!, r = c[k + n]!, w = c[k + n + 1]!;
  if (p * q * r * w === 0) return none;
  if (p === q && p === r && p === w) return table[p]!;
  return (table[p]! * (1 - s) + table[q]! * s) * (1 - t) + (table[r]! * (1 - s) + table[w]! * s) * t;
}

export function landOf(p: LandParts, cx: number, cz: number): PlaceLand {
  const { n, cellM } = LAND_GRID, cells = p.cover;
  const u = (x: number): number => (x - cx) / cellM + n / 2, v = (z: number): number => (z - cz) / cellM + n / 2;
  const at = (t: readonly number[], x: number, z: number): number => blend(cells!, t, u(x), v(z), 0);
  /** Mean of a table on a ring of four round a point. */
  const ring = (t: readonly number[], x: number, z: number, r: number): number =>
    (at(t, x - r, z - 0.6 * r) + at(t, x + 0.6 * r, z - r) + at(t, x + r, z + 0.6 * r) + at(t, x - 0.6 * r, z + r)) / 4;
  /** Share of open sand 0..1, its edge drawn out and ragged, with islands of grass near the meadows. */
  const sandAt = (x: number, z: number): number => {
    const wx = x + (patch(x, z, 61, 5) - 0.5) * 2 * SHORE.raggedM, wz = z + (patch(x, z, 61, 6) - 0.5) * 2 * SHORE.raggedM;
    const here = at(SAND, wx, wz), s = (here + ring(SAND, wx, wz, SHORE.m) * 2) / 3;
    if (s < 0.05) return 0;
    if (at(VENT, x, z) > 0) return s; // nothing holds in a crater
    const meadow = Math.max(ring(MEADOW, x, z, SHORE.isleM), 0.75 * ring(MEADOW, x, z, SHORE.isleM * 2));
    const film = (at(FILM, wx, wz) + 2 * ring(FILM, wx, wz, SHORE.filmM)) / 3, more = Math.max(0.2 * meadow, 0.56 * film);
    if (more <= 0) return s;
    const n = patch(x, z * 1.7, SHORE.cellM, 7) * 0.55 + patch(x, z * 1.4, SHORE.cellM / 3.4, 8) * 0.3 + patch(x, z * 1.3, SHORE.fieldM, 9) * 0.34 - 0.095;
    return s * (1 - ISLE_GRASS * smoothstep(0.58 - more, 0.94 - more, n));
  };
  return {
    bandScale: p.bandScale,
    clearAt: cells ? (x, z) => { const c = at(CLEAR, x, z), f = at(FIELDS, x, z);
      return f > 0 ? c : at(SAND, x, z) > 0 || c === 0 ? sandAt(x, z) : c; } : () => 0,
    fieldsAt: cells ? (x, z) => blend(cells, FIELDS, u(x), v(z), 0) : () => 0,
    paintAt: cells ? (x, z) => {
      if (at(FIELDS, x, z) > 0) return at(PAINT, x, z);
      const s = sandAt(x, z), p0 = at(PAINT, x, z);
      if (s <= 0) return Math.min(p0, 0.1);
      const open = Math.max(p0, ring(PAINT, x, z, SHORE.m), 0.5), turf = at(PAINT, x, z) < 0.2 ? Math.max(0, p0) : 0.13;
      return turf + (open - turf) * s ** 1.5;
    } : () => 0,
    treesAt: cells ? (x, z) => blend(cells, TREES, u(x), v(z)) : () => -1
  };
}
