/* cuts.ts - the R2 rule (10-30 hotfix): fixed height CUTS baked per vertex, and
 * the one distance BLEND the shaders reproduce every frame.
 * Purpose: TERRAIN_GUIDE R1/R2. `h(x, z)` is one function of world position, so
 * a bake may not know the camera at all. Instead of fading octaves by the
 * distance to a (quantised) camera - which is what made T0 drop and re-bake every
 * node on each 64 m cell change, i.e. the flashing the user reported - the bake
 * stores THREE fixed-cut channels per vertex, all pure functions of world
 * position:
 *   cut 0 `h_full` all octaves (and strata)          - what the player walks on
 *   cut 1 `h_mid`  octaves shorter than `midCutM` gone
 *   cut 2 `h_low`  octaves shorter than `lowCutM` gone
 * and the VERTEX SHADER mixes them by the LIVE camera distance:
 *   h = mix(h_low, mix(h_mid, h_full, wFull(d)), wMid(d))
 * A shared border vertex has one world position, so both rings compute the same
 * `d` and the same height: no seams. The blend is continuous while the camera
 * moves: no pops, and nothing is ever re-baked because the camera moved.
 * This file is the single TS twin of that GLSL (shaders/lib/cuts.glsl, included
 * by shaders/terrain.vert.glsl): `blendWeight` must stay line-for-line equal to
 * `cutFade`, because the height probe, the seam metric and the alias metric all
 * compare the DRAWN surface through these functions.
 * Inputs: a tuning block (HEIGHT_V1 cut/blend distances, metres) and a distance.
 * Outputs: per-octave octave masks (for the bake) and the blended drawn height.
 * Pure; no three.js; deterministic.
 * Invariants: `blendWeight` is 1 at or inside `nearM` and 0 at or beyond `farM`
 * (so the near field is EXACTLY `h_full` - the walk/collision ground); `cutMask`
 * only ever turns octaves off, never up, so h_low <= h_full in roughness;
 * `blend3` of three equal values returns that value.
 * Normals are NOT blended here: a node shades from the normal map baked at its own
 * vertex step from the channel that step draws (`cutForStepM`), which is
 * camera-independent, so nothing about a normal can change when the camera moves
 * (TERRAIN_GUIDE R3 keeps the far detail in the normal, not in vertex height).
 * How to change safely: change a cut, and every baked channel changes - bump
 * WORLD_VERSION. Change a blend distance, and only the shader answer moves (no
 * re-bake needed, the bake is cut-only); keep nearM < farM. */
import { HEIGHT_V1, LOD_V1, type HeightCutsTuning } from '../../config/terrain';

/** The three baked channels. 0 = full detail (also the CPU walk surface). */
export type HeightCut = 0 | 1 | 2;

export const CUT_FULL: HeightCut = 0;
export const CUT_MID: HeightCut = 1;
export const CUT_LOW: HeightCut = 2;

/** The cut a channel applies: an octave survives when its wavelength (metres) is
 * at least this. `Infinity` never happens; `0` keeps everything (cut 0). */
export function cutWavelengthM(cut: HeightCut, t: HeightCutsTuning = HEIGHT_V1): number {
  return cut === CUT_FULL ? 0 : cut === CUT_MID ? t.midCutM : t.lowCutM;
}

/** Lattice cells across one node edge times the CDLOD split constant: a point at
 * planar distance d is drawn by a lattice of spacing `d / LOD_STEP_DIVISOR`
 * metres, because the quadtree splits a node while d < k * size and a node of edge
 * `size` has vertices every size / (GRID - 1) metres. Mirrors quadtree.GRID and
 * config LOD_V1.k; cuts.test.ts asserts it against both. */
export const LOD_STEP_DIVISOR = 64 * LOD_V1.k;

/** The channel a lattice of vertex spacing `stepM` is drawn by: that spacing is
 * what the quadtree gives a point `stepM * LOD_STEP_DIVISOR` metres from the
 * camera, and past a band's far edge the shader has fully cross-faded to the next
 * channel. The bake uses it for the NORMALS only (workers/terrainJob.ts), so a
 * coarse ring shades the surface it actually shows instead of sparkling with
 * detail its own vertices cannot hold. */
export function cutForStepM(stepM: number, t: HeightCutsTuning = HEIGHT_V1): HeightCut {
  const d = stepM * LOD_STEP_DIVISOR;
  if (d <= t.fullToMidFarM) return CUT_FULL;
  return d <= t.midToLowFarM ? CUT_MID : CUT_LOW;
}

/** Per-octave 1/0 mask for one term: octave `o` of a term whose BASE wavelength
 * is `baseM` carries `baseM / 2^o`, and the cut drops the short ones. Returns
 * undefined for "no mask" (cut 0), so the bake keeps its fast path. */
export function cutMask(
  baseM: number,
  octaves: number,
  cut: HeightCut,
  t: HeightCutsTuning = HEIGHT_V1,
): readonly number[] | undefined {
  const min = cutWavelengthM(cut, t);
  if (min <= 0) return undefined;
  const out: number[] = [];
  for (let o = 0; o < octaves; o++) out.push(baseM / 2 ** o >= min ? 1 : 0);
  return out;
}

/** The blend weight of a channel pair, from the LIVE planar camera distance `d`
 * (metres): 1 inside `nearM`, 0 at or past `farM`, smoothstep between. This is
 * `cutFade(d, near, far)` in shaders/lib/cuts.glsl - same smoothstep, same edges. */
export function blendWeight(d: number, nearM: number, farM: number): number {
  if (d <= nearM) return 1;
  if (d >= farM) return 0;
  const t = (d - nearM) / (farM - nearM);
  // 1 - smoothstep: the weight of the FINER channel, so it falls as the camera
  // backs off. (The bare smoothstep here was a discontinuity: 1 at `nearM`, ~0
  // just past it, back to ~1 at `farM` - and it drew h_low under the player's
  // feet. cuts.glsl's `cutFade` has always been the 1-smoothstep form.)
  return 1 - t * t * (3 - 2 * t);
}

/** Planar (XZ) distance, the space the LOD lattice is selected in (the quadtree
 * splits on XZ, not 3D, so a hilltop 200 m above the eye is not "closer"). */
export function planarDistanceM(cx: number, cz: number, x: number, z: number): number {
  return Math.hypot(x - cx, z - cz);
}

/** The weights for one distance: `wFull` blends full->mid, `wMid` blends mid->low. */
export function blendWeights(
  d: number,
  t: HeightCutsTuning = HEIGHT_V1,
): { wFull: number; wMid: number } {
  return {
    wFull: blendWeight(d, t.fullToMidNearM, t.fullToMidFarM),
    wMid: blendWeight(d, t.midToLowNearM, t.midToLowFarM),
  };
}

/** `mix(h_low, mix(h_mid, h_full, wFull), wMid)` - the drawn height. */
export function blend3(
  hFull: number,
  hMid: number,
  hLow: number,
  d: number,
  t: HeightCutsTuning = HEIGHT_V1,
): number {
  const { wFull, wMid } = blendWeights(d, t);
  const near = hMid + (hFull - hMid) * wFull;
  return hLow + (near - hLow) * wMid;
}
