/* erosion.ts - the gullies that score a real hillside, as a height delta.
 *
 * This Source Code Form is subject to the terms of the Mozilla Public License,
 * v. 2.0. If a copy of the MPL was not distributed with this file, You can obtain
 * one at https://mozilla.org/MPL/2.0/.
 * Ported from the Advanced Terrain Erosion Filter, copyright (c) 2025 Rune Skovbo
 * Johansen (blog.runevision.com/2026/03/fast-and-gorgeous-erosion-filter.html,
 * Shadertoy wXcfWn), via the C# port copyright (c) 2026 Luke Mitchell
 * (github.com/lpmitchell/AdvancedTerrainErosion, MPL-2.0). Changes here: metre
 * units, an integer cell hash, the fade bias
 * cancelled (TerrainHeightOffset (0, 1)) so flat ground keeps its surveyed height,
 * and a random depth per cell (`uneven`) so gullies are not evenly spread.
 *
 * Purpose (user 12-30): "on hill from far we need ... water way ... not smooth like
 * Teletubby land", then on the first stripe pass "not natural ... when I go close
 * gully should real bump terrain ... more random". The 15.6 m survey has the valleys
 * but not the gullies; this adds them to the HEIGHT, so the mesh, the normals,
 * collision, grass and every placement see the same ground.
 * Method (the reference's): per octave, a 4x4 lattice of jittered cells each emits a
 * cosine stripe across the slope ("phacelle" noise) - crests and creases run downhill;
 * the normalised blend is added to height + slope; the next, finer octave follows the
 * slope the previous one produced, so small gullies branch off big ones; a combined
 * mask fades each octave out on ridges and in creases, which keeps peaks sharp and
 * valley floors flat instead of the uniform comb a single stripe octave draws.
 * Inputs: world x/z (m), the surveyed height above the sea and its gradient (m/m)
 * there, the number of octaves, config/ground/erosion.ts. Outputs: height delta (m) and the ridge map (-1 crease, +1 ridge).
 * Called once per survey texel at load (world/dem/deepenGullies.ts), never per height
 * query: it is ~1 us, too dear for the bakes.
 * Invariants: pure function of its inputs (fixed-order f64 maths, integer hash), so
 * every worker and the main thread agree; 0 on flat ground and below `footM`.
 * How to change safely: numbers in config/ground/erosion.ts; this file is the
 * reference math - keep it in step with the reference rather than inventing knobs. */
import type { ErosionTuning } from '../../config/ground/erosion';

const TAU = Math.PI * 2;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const easeOut = (t: number): number => {
  const v = 1 - clamp01(t);
  return 1 - v * v;
};
const smoothStart = (t: number, s: number): number => (t >= s ? t - 0.5 * s : (0.5 * t * t) / s);
const powInv = (t: number, p: number): number => 1 - Math.pow(1 - clamp01(t), p);

/** Two values in [-1, 1) for an integer cell (a 32-bit integer mix, so the result
 * does not depend on float precision at large cell indices). */
function hash2(ix: number, iz: number, seed: number, out: Float64Array): void {
  let h = Math.imul(ix | 0, 0x8da6b343) ^ Math.imul(iz | 0, 0xd8163841) ^ Math.imul(seed | 0, 0xcb1ab31f);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h ^= h >>> 15;
  out[0] = ((h >>> 0) / 4294967296) * 2 - 1;
  let g = Math.imul(h ^ 0x68e31da4, 0x1b56c4e9);
  g = Math.imul(g ^ (g >>> 13), 0x7feb352d);
  g ^= g >>> 16;
  out[1] = ((g >>> 0) / 4294967296) * 2 - 1;
}

const HSCR = new Float64Array(2);
/** Phacelle noise: (cos, sin, side.x, side.y); side = d(phase)/dp direction x freq x tau. */
export function phacelle(px: number, pz: number, dx: number, dz: number, cellScale: number, seed: number, normalization: number, out: Float64Array): void {
  const sx = -dz * cellScale * TAU;
  const sz = dx * cellScale * TAU;
  const offset = 0.25 * TAU;
  const ix = Math.floor(px);
  const iz = Math.floor(pz);
  const fx = px - ix;
  const fz = pz - iz;
  let c = 0;
  let s = 0;
  let wsum = 0;
  let amp = 0;
  for (let i = -1; i <= 2; i++) {
    for (let j = -1; j <= 2; j++) {
      hash2(ix + i, iz + j, seed, HSCR);
      const vx = fx - i - HSCR[0]! * 0.5;
      const vz = fz - j - HSCR[1]! * 0.5;
      const r2 = vx * vx + vz * vz;
      if (r2 >= 2.25) continue; // exp(-4.5) = 0.01111: the kernel is 0 from here, skip the exp
      const w = Math.exp(-r2 * 2) - 0.01111;
      if (w <= 0) continue;
      wsum += w;
      // this cell's own depth: uneven on purpose (a few deep, many faint, some none)
      const r = 0.5 + 0.5 * Math.sin(HSCR[0]! * 91.7 + HSCR[1]! * 47.3);
      amp += w * r * r;
      const a = vx * sx + vz * sz + offset;
      c += Math.cos(a) * w;
      s += Math.sin(a) * w;
    }
  }
  const inv = wsum > 0 ? 1 / wsum : 0;
  c *= inv;
  s *= inv;
  const mag = Math.max(1 - normalization, Math.hypot(c, s));
  out[0] = c / mag;
  out[1] = s / mag;
  out[2] = sx;
  out[3] = sz;
  out[4] = amp * inv;
}

const PH = new Float64Array(5);

/** Result of one erosion evaluation. */
export interface ErosionOut {
  /** Height delta, metres. */
  dh: number;
  /** -1 in a crease, +1 on a ridge, 0 where nothing eroded. */
  ridge: number;
}

/**
 * The eroded height delta at (x, z). `hAboveSeaM` is the surveyed height above the
 * sea, (gx, gz) its gradient (m/m, uphill), `octaves` how many octaves
 * to add (coarse first; 0 returns nothing).
 */
export function erosionAt(
  x: number,
  z: number,
  hAboveSeaM: number,
  gx: number,
  gz: number,
  octaves: number,
  t: ErosionTuning,
  seed: number,
  out: ErosionOut
): ErosionOut {
  out.dh = 0;
  out.ridge = 0;
  if (octaves <= 0) return out;
  const foot = clamp01((hAboveSeaM - t.footM[0]) / Math.max(1e-6, t.footM[1] - t.footM[0]));
  if (foot <= 0) return out;
  const slopeLen = Math.max(Math.hypot(gx, gz), 1e-10);
  const r = t.rounding;
  const on = t.onset;
  let fadeTarget = clamp01((hAboveSeaM - t.valleyM) / Math.max(1e-6, t.peakM - t.valleyM)) * 2 - 1;
  const fade0 = fadeTarget;
  const roundIn = (r[1] + (r[0] - r[1]) * clamp01(fadeTarget + 0.5)) * r[2];
  let mask = easeOut(smoothStart(slopeLen * on[0], roundIn * on[0]));
  if (mask < 1e-4) return out;
  let rMask = easeOut(slopeLen * on[2]);
  let rTarget = fadeTarget;
  // gully direction: the real slope's direction at the assumed steepness
  let gsx = gx + ((gx / slopeLen) * t.assumedSlope[0] - gx) * t.assumedSlope[1];
  let gsz = gz + ((gz / slopeLen) * t.assumedSlope[0] - gz) * t.assumedSlope[1];
  let strength = t.strength * t.wavelengthM; // metres of height per unit gully
  let freq = 1 / (t.wavelengthM * t.cellScale); // cells per metre
  let roundMult = 1;
  let h = 0;
  let magnitude = 0;
  for (let o = 0; o < octaves; o++) {
    const gl = Math.max(Math.hypot(gsx, gsz), 1e-10);
    phacelle(x * freq, z * freq, gsx / gl, gsz / gl, t.cellScale, seed + o * 7919, t.normalization, PH);
    // d/d(world) and pointing down the slope (the reference negates)
    const zx = PH[2]! * -freq;
    const zz = PH[3]! * -freq;
    const sloping = Math.abs(PH[1]!);
    const sg = PH[1]! >= 0 ? 1 : -1;
    gsx += sg * zx * strength * t.gullyWeight;
    gsz += sg * zz * strength * t.gullyWeight;
    const gh = PH[0]! * t.gullyWeight;
    // own depth per gully: the un-cut share stays on the fade line (no bias)
    const own = 1 + (Math.min(1, PH[4]! * 2) - 1) * t.uneven;
    const faded = fadeTarget + (gh - fadeTarget) * mask * own;
    h += faded * strength;
    magnitude += strength;
    fadeTarget = faded;
    const roundO = (r[1] + (r[0] - r[1]) * clamp01(PH[0]! + 0.5)) * roundMult;
    mask = powInv(mask, t.detail) * easeOut(smoothStart(sloping * on[1], roundO * on[1]));
    rTarget = rTarget + (PH[0]! - rTarget) * rMask;
    rMask *= easeOut(sloping * on[3]);
    strength *= t.gain;
    freq *= t.lacunarity;
    roundMult *= r[3];
  }
  // TerrainHeightOffset (0, 1): cancel the fade bias, so un-eroded ground stays put
  out.dh = (h - fade0 * magnitude) * foot;
  out.ridge = rTarget * (1 - rMask) * foot;
  return out;
}
