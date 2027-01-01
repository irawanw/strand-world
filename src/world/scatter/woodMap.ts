/* woodMap.ts - what wood stands at a point: the survey where one exists, the height rule elsewhere.
 * Purpose: the one answer to "how much of this ground is under trees, and which kind of wood".
 * Inputs: the run-length wood map (tools/bake_wood_map.mjs) and its window, or null; WoodRule data; the
 *   point, its height and a seed.
 * Outputs: decodeWoodMap, woodAt (cover 0..1 + type), woodTypeAt, pickTree (species index from a 0..1 hash).
 * Invariants: pure and deterministic, no three.js, no config import; every answer depends on the point
 *   alone, so any tile of the world can ask in any order. Survey cells are read with a wobble of one
 *   cell, so a wood's edge never shows the 15.6 m grid.
 * How to change safely: numbers live in config/habitat/woodMix.ts. */
import type { WoodRule, WoodType } from '../../config/habitat/woodMix';
import { fbm, hash3 } from '../noise/hashNoise';

export interface WoodMap { readonly n: number; readonly halfM: number; readonly cells: Uint8Array }
export interface WoodSample { cover: number; type: number }

export function decodeWoodMap(bytes: ArrayBuffer, spanM: number): WoodMap {
  const src = new Uint8Array(bytes);
  let total = 0;
  for (let i = 1; i < src.length; i += 2) total += src[i]! + 1;
  const n = Math.round(Math.sqrt(total)), cells = new Uint8Array(n * n);
  if (n * n !== total) throw new Error(`wood map: ${total} cells is not a square`);
  for (let i = 0, o = 0; i < src.length; i += 2) { cells.fill(src[i]!, o, o + src[i + 1]! + 1); o += src[i + 1]! + 1; }
  return { n, halfM: spanM / 2, cells };
}

/** Piecewise-linear row lookup over the rule's height columns. */
function at(xs: readonly number[], ys: readonly number[], x: number): number {
  let i = 0;
  while (i < xs.length - 2 && x > xs[i + 1]!) i++;
  const t = Math.min(1, Math.max(0, (x - xs[i]!) / (xs[i + 1]! - xs[i]!)));
  return ys[i]! * (1 - t) + ys[i + 1]! * t;
}
/** Standard normal quantile (Winitzki's closed form): share of land -> cut on the noise. */
function quantile(p: number): number {
  const a = 0.147, y = 2 * p - 1, l = Math.log(1 - y * y), b = 2 / (Math.PI * a) + l / 2;
  return Math.sign(y) * Math.sqrt(2) * Math.sqrt(Math.sqrt(b * b - l / a) - b);
}

function ruleAt(r: WoodRule, x: number, z: number, h: number, seed: number, out: WoodSample): WoodSample {
  const share = at(r.heightM, r.share, h);
  out.cover = 0; out.type = 0;
  if (share <= 0.002) return out;
  const cut = r.noiseMean + r.noiseSd * quantile(1 - share);
  const t = (fbm(x / r.outlineM, z / r.outlineM, seed + 501) - cut) / r.edge + 0.5;
  if (t <= 0) return out;
  out.cover = r.canopy * Math.min(1, t);
  out.type = woodTypeAt(r, x, z, h, seed);
  return out;
}

/** Which kind of wood stands here if one does: a second noise, flattened to 0..1, walks the types' weights at this height. */
export function woodTypeAt(r: WoodRule, x: number, z: number, h: number, seed: number): number {
  let u = 0.5 * (1 + Math.tanh((1.2 * (fbm(x / r.standM, z / r.standM, seed + 977) - r.noiseMean)) / r.noiseSd));
  let total = 0;
  for (const w of r.types) total += at(r.heightM, w, h);
  u *= total;
  for (let k = 0; k < r.types.length; k++) { u -= at(r.heightM, r.types[k]!, h); if (u < 0) return k + 1; }
  return r.types.length;
}

/** How deep the end of the survey wanders into it, metres. */
const BORDER_M = 1200;

/** Cover and wood type at a world point; `h` = metres above the sea. `out` is reused by tight loops. */
export function woodAt(map: WoodMap | null, rule: WoodRule, x: number, z: number, h: number, seed: number,
  out: WoodSample): WoodSample {
  // the survey ends along a wandering line, not along the map's straight border
  const end = map ? map.halfM - BORDER_M * fbm(x / 700, z / 700, seed + 89) : 0;
  if (!map || Math.abs(x) >= end || Math.abs(z) >= end) return ruleAt(rule, x, z, h, seed, out);
  const cell = (2 * map.halfM) / map.n;
  const wx = x + cell * 2 * (fbm(x / 23, z / 23, seed + 31) - 0.5), wz = z + cell * 2 * (fbm(x / 23, z / 23, seed + 67) - 0.5);
  const i = Math.min(map.n - 1, Math.max(0, Math.floor((wx + map.halfM) / cell)));
  const j = Math.min(map.n - 1, Math.max(0, Math.floor((wz + map.halfM) / cell)));
  const v = map.cells[j * map.n + i]!;
  out.type = v >> 4; out.cover = (v & 15) / 10;
  return out;
}

/** The species a site grows in this wood; neighbours lean the same way (small groves, not a shuffle). */
export function pickTree(types: readonly WoodType[], type: number, x: number, z: number, seed: number, ix: number, iz: number): number {
  const mix = types[type]!.mix, grove = 0.5 * (1 + Math.tanh((fbm(x / 38, z / 38, seed + 211) - 0.5) / 0.1));
  const u = hash3(ix, iz, 31) < 0.45 ? grove : hash3(ix, iz, 37);
  let left = Math.min(0.9999, u) * mix.reduce((a, b) => a + b, 0);
  for (let k = 0; k < mix.length; k++) { left -= mix[k]!; if (left < 0) return k; }
  return mix.findIndex((w) => w > 0);
}
