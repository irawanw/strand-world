/* shoreBand.ts - the shore field and the height rule at the waterline.
 * Purpose: the sea draws as a flat transparent sheet, so the shore must not
 * poke through it as white plates, and dry ground must not sit where the survey
 * says sea. This file owns both halves: `shallowFloor` builds the stored grid
 * with the ocean floored, `shoreHeight` answers the height within
 * `shoreTopM` metres of the waterline.
 * Inputs: the decoded level-0 grid (metres), the sea level, the sea-depth field
 * (Int16 centimetres), the tuning. Output: one Float32 grid and one pure
 * height function.
 * Invariants: built from fixed-order arithmetic on the same bytes, so it is a
 * pure function of (x, z) and identical in the browser, every worker and the
 * tests; `shoreHeight` is monotone in the stored grid, so it can never put dry
 * ground where the data says sea. The shore is level 0's business in every
 * cut, so a waterline can never move between channels.
 * How to change safely: demMap.test.ts pins the waterline gates (no dry plate
 * inside the sea, no 4 m wall at the band's top edge); run it after touching
 * the band weights. */
import { lerp, smoothstep } from '../../core/math';
import { bilinear } from './gridSample';
import type { DemTuning } from '../../config/dem';

/** The shore field: the stored grid with every ocean texel pushed to at least
 * `seaLevelM - oceanFloorM` below the water (the sources clamp the ocean to
 * EXACTLY `seaLevelM`, so without a floor the shallows are a dead-flat plane AT
 * the waterline and the sea's transparent sheet draws them as bare ground).
 * Deliberately a per-texel min, not a low-pass: a blur pulls the coast seaward
 * by its own radius and puts positive heights on texels the data says are sea,
 * which is the white-plate artifact this whole band exists to remove. Fixed
 * order, so the grid is identical in every process. */
export function shallowFloor(level0: Float32Array, sea: number, oceanFloorM: number): Float32Array {
  const floor = sea - oceanFloorM;
  const out = new Float32Array(level0.length);
  for (let i = 0; i < level0.length; i++) {
    const h = level0[i]!;
    out[i] = h > sea ? h : Math.min(h, floor);
  }
  return out;
}

/** Everything the shore-band branch needs: the sea depth field and the tuning. */
export interface ShoreCtx {
  t: DemTuning;
  sea: number;
  depthCm: Int16Array;
  n: number;
  halfM: number;
  cellM: number;
}

/** Height inside the shore band (|sh - sea| < shoreTopM), where `sh` is the
 * bilinear read of the floored stored grid (`shallowFloor`) and `d` its
 * distance from the water. The full field's Catmull-Rom overshoots at the
 * waterline (a texel stored at exactly sea level reads +0.17 m 16 m off the
 * coast in the shipped window) and left a dry plate inside the sea's
 * transparent sheet; the monotone `sh` cannot. A low-pass would be worse: it
 * pulls the coast seaward by its own radius and re-creates the plates, which is
 * what the first tent did. */
export function shoreHeight(
  x: number,
  z: number,
  sh: number,
  d: number,
  base: number,
  c: ShoreCtx
): number {
  const { t, sea, depthCm, n, halfM, cellM } = c;
  const band = 1 - smoothstep(t.shoreFootM, t.shoreTopM, d);
  const depth = bilinear(depthCm, n, halfM, cellM, x, z) / 100;
  // The sea floor: the floored stored grid, and never shallower than the chamfer
  // shelf. The floor term is what makes the shallows fall away instead of
  // sitting at exactly 0 (the fjord's chamfer is shallower than 1.5 m, so the
  // coast kept dead-flat facets); the max keeps the deeper of the two, so the
  // floor survives the shelf and the chamfer survives an open-water texel.
  const floor = sea - Math.max(depth, sea - sh);
  if (sh <= sea) return floor;
  // Dry side, in the band: the wet weight (1 at the waterline, 0
  // `shoreWetAboveM` metres up) blends that floor up to the surveyed height, so
  // the shore is a beach over a few metres instead of a riser between flat
  // facets, and the splat's wet weight - which reads this same height - turns
  // the band to wet sand. The lerp runs surveyed -> floor as `wet` goes 0 -> 1:
  // the inverse (lerp(floor, surveyed, wet)) snapped every dry point in the
  // band to the floor, i.e. a 4 m vertical wall at the band's top edge.
  const wet = smoothstep(t.shoreWetAboveM, t.shoreWetBelowM, sh);
  return lerp(base + (sh - base) * band, floor, wet);
}
