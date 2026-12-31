/* grassField.ts - the deterministic fields grass is drawn from (CPU twins).
 *
 * Every function here has a GLSL twin with the same arithmetic:
 * grassHash -> shaders/grass/bladeHash.glsl grassHash
 * hash22 -> shaders/lib/hash.glsl hash22 (exact integer chain)
 * fieldNoise -> shaders/lib/hash.glsl grassClump
 * mossPatch, mossPatchCoarse, mossBias -> shaders/lib/moss.glsl
 * grass.test.ts pins the hash and the integer chain against the GLSL. No
 * three.js, no world position in any hash (identity cannot degrade with world size).
 * How to change safely: change the GLSL twin in the same commit. */
import { smoothstep } from '../../core/math';
import type { GrassKindTuning } from '../../config/grass';
import type { SplatQuery } from '../materials/splat';

/* ------------------------------------------------------------------ the hash */

/** Hash quality needs small float32 magnitudes, so the patch index is folded
 * into a 2048-patch ring (16 km at an 8 m patch) before the multiply: two
 * patches 16 km apart grow identical grass, and fog ends visibility at ~2 km. */
const HASH_WRAP = 2048;

const wrap = (v: number): number => mod(v + HASH_WRAP / 2, HASH_WRAP);
const mod = (a: number, b: number): number => ((a % b) + b) % b;
const fract = (v: number): number => v - Math.floor(v);

/** (patch index, slot, salt) -> four values in [0,1), the CPU twin of
 * `grassHash` in shaders/grass.vert.glsl: Hoskins' hash13 mix run twice, so a
 * `salt` genuinely re-scrambles instead of rotating one sequence (adding the
 * salt to the mix constant alone would leave the salts perfectly correlated -
 * GPU evaluates the same expression in float32 and may contract multiplies, so
 * the two agree to ~1e-5 rather than bit for bit - enough, because the twin
 * defines WHICH blade lives where (and is what the tests pin), while a few
 * hundredths of a millimetre of jitter is invisible. Channel map by position:
 *   salt 1 -> jitter x, jitter y, height, width
 *   salt 2 -> yaw, wind phase, thinning draw
 *   salt 3 -> curl, dry draw, density draw */
export function grassHash(patchIx: number, patchIz: number, slot: number, salt: number): number[] {
  let p = [fract(wrap(patchIx) * 0.1031), fract(wrap(patchIz) * 0.103), fract(slot * 0.0973)];
  const c1 = 33.33 + salt * 7.19;
  const dot1 = p[0]! * (p[1]! + c1) + p[1]! * (p[2]! + c1) + p[2]! * (p[0]! + c1);
  p = [fract(p[0]! + dot1), fract(p[1]! + dot1), fract(p[2]! + dot1)];
  const c2 = 11.13 + salt * 3.71;
  const dot2 = p[0]! * (p[2]! + c2) + p[1]! * (p[0]! + c2) + p[2]! * (p[1]! + c2);
  p = [p[0]! + dot2, p[1]! + dot2, p[2]! + dot2];
  return [
    fract((p[0]! + p[1]!) * p[2]!),
    fract((p[1]! + p[2]!) * p[2]!),
    fract((p[2]! + p[0]!) * p[1]!),
    fract((p[0]! + p[1]!) * p[0]!)
  ];
}

/* ── clumps: the CPU twin of lib/hash.glsl + the clump block ───────────────
 * `hash22` mirrors the integer chain EXACTLY (uint32 via Math.imul/>>>0, the
 * same 16-bit cell wrap: JS bitwise ops are 32-bit two's complement, so a
 * negative floor wraps to the same low 16 bits as GLSL's `uvec2(ivec2(p)) &
 * 0xFFFF`). Only the final uint->float differs: the GPU rounds through float32,
 * here it is exact division - ~1e-7, invisible except exactly at a mask
 * threshold, where one blade in ten million flips. grass.test.ts pins the
 * chain against a BigInt transcription of the GLSL. */
export function hash22(x: number, y: number): [number, number] {
  const cx = Math.floor(x) & 0xffff;
  const cy = Math.floor(y) & 0xffff;
  let xh = (Math.imul(cx, 1664525) + 1013904223 + Math.imul(cy, 31)) >>> 0;
  let yh = (Math.imul(cy, 1664525) + 1013904223 + Math.imul(cx, 17)) >>> 0;
  xh ^= xh >>> 16;
  xh = Math.imul(xh, 0x7feb352d) >>> 0;
  xh ^= xh >>> 15;
  xh = Math.imul(xh, 0x846ca68b) >>> 0;
  xh ^= xh >>> 16;
  yh ^= yh >>> 13;
  yh = Math.imul(yh, 0x9e3779b1) >>> 0;
  yh = (yh + xh) >>> 0;
  yh ^= yh >>> 16;
  // The last `^=` leaves a SIGNED int32; `>>> 0` puts it back in [0, 2^32).
  return [(xh >>> 0) / 4294967295, (yh >>> 0) / 4294967295];
}

/** The CPU twin of `grassClump` in shaders/grass.vert.glsl: smooth value noise
 * on cells of 1 unit, inputs in CELL units. */
export function fieldNoise(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  let fx = x - ix;
  let fz = z - iz;
  fx = fx * fx * (3 - 2 * fx);
  fz = fz * fz * (3 - 2 * fz);
  const r00 = hash22(ix, iz)[0];
  const r10 = hash22(ix + 1, iz)[0];
  const r01 = hash22(ix, iz + 1)[0];
  const r11 = hash22(ix + 1, iz + 1)[0];
  return (r00 + (r10 - r00) * fx) * (1 - fz) + (r01 + (r11 - r01) * fx) * fz;
}

/** the CPU twin of `mossMaskAt` in
 * shaders/lib/moss.glsl - the PATCH FIELD the moss mat is thresholded from.
 * Site conditions arrive as `bias` (mossBias below); the view fade is NOT
 * mirrored here - the CPU thins per patch, not per pixel. */
export function mossPatch(
  x: number,
  z: number,
  bias: number,
  slopeDeg: number,
  gain: number,
  bandLo = 0.55,
  bandHi = 0.85
): number {
  const fbm2 = (px: number, pz: number) =>
    (fieldNoise(px, pz) + 0.5 * fieldNoise(px * 2.7 + 13.1, pz * 2.7 + 13.1)) / 1.5;
  /* twin: the DOMAIN WARP (moss.glsl) - 1.5 m offset from an 8 m
   * fieldNoise, sampled before the patch field. */
  const wx = (fieldNoise(x / 8, z / 8) - 0.5) * 3 + x;
  const wz = (fieldNoise(x / 8 + 41.3, z / 8 + 41.3) - 0.5) * 3 + z;
  let pf = (fbm2(wx / 2.5, wz / 2.5) + 0.8 * fieldNoise(wx / 1.3, wz / 1.3)) / 1.8;
  /* twin: band 0.55/0.85 (same 0.70
   * mid, cover calibration holds) + the 0.3 m edge fray. GLSL twin
   * mossMaskAt in shaders/lib/moss.glsl. */
  const band = 1 - smoothstep(0.1, 0.35, Math.abs(pf + bias - 0.7));
  pf += (fieldNoise(wx / 0.3, wz / 0.3) - 0.5) * 0.18 * band;
  return (
    smoothstep(bandLo, bandHi, pf + bias) * gain * (1 - smoothstep(38, 50, slopeDeg))
  );
}

/** The COARSE twin of the mask - same warp + bias, but WITHOUT the 1.3 m
 * octave, threshold band 0.60/0.95. No pop: the carpet thinning must follow the 2.5 m cushion
 * field, not the fractal fine edge, and the band is WIDER and HIGHER than
 * the paint's (0.65/0.75): the mid stays inside the coarse field's upper
 * tail so a dry open meadow (bias ~ -0.14) is never thinned, while a hollow
 * (bias +0.09) fades its carpet over ~0.5 m into the cushion. */
export function mossPatchCoarse(
  x: number,
  z: number,
  bias: number,
  slopeDeg: number,
  gain: number
): number {
  const fbm2 = (px: number, pz: number) =>
    (fieldNoise(px, pz) + 0.5 * fieldNoise(px * 2.7 + 13.1, pz * 2.7 + 13.1)) / 1.5;
  const wx = (fieldNoise(x / 8, z / 8) - 0.5) * 3 + x;
  const wz = (fieldNoise(x / 8 + 41.3, z / 8 + 41.3) - 0.5) * 3 + z;
  const pf = fbm2(wx / 2.5, wz / 2.5);
  return (
    smoothstep(0.6, 0.95, pf + bias) * gain * (1 - smoothstep(38, 50, slopeDeg))
  );
}

/** The CPU twin of `mossBias` in shaders/lib/moss.glsl:
 * homes only - wet hollow, forest floor (the SPLAT weight; the canopy field
 * reads 1.0 on the dry veg_walk hillside and cannot gate anything), rock
 * foot and near-saturated moisture; the open-meadow penalty is gated by
 * forestW, not canopy. GLSL twin mirrors every weight. */
export function mossBias(
  q: SplatQuery,
  rockW: number,
  grassW: number,
  forestW: number
): number {
  const wetHollow =
    grassW * smoothstep(0.6, 0.85, q.moisture) * smoothstep(0, 0.2, -q.curvature);
  /* twin: penalty -0.14 -> -0.30 caps
   * the OPEN dry meadow (veg_walk 0.0, walk_path 2.1, the amendment-2 cam
   * 3.3 %); wet terms 0.10 wetHollow + 0.03 saturated moisture keep the
   * wet-hollow homes at 15-20 % (veg_moss 18.8). GLSL twin mossBias in
   * shaders/lib/moss.glsl. */
  return Math.min(
    0.22,
    0.06 * forestW + 0.04 * rockW +
      0.10 * wetHollow + 0.03 * smoothstep(0.9, 0.98, q.moisture) -
      0.30 * grassW * (1 - smoothstep(0.3, 0.6, forestW))
  );
}
/** The sub-cell jitter as a fraction of the patch: 0.6/sqrt(bladesNear) moves a
 * blade by up to ~3.7 cm at the near tier, enough to break the last trace of a
 * regular grid without moving a blade out of the clump it belongs to. */
export const bladeJitter = (kind: GrassKindTuning): number => 0.6 / Math.sqrt(kind.bladesNear);
