/* shoreSetback.ts - GROUND-V2's one CPU beach test ("pls no oak on beach,
 * beach must be sand").
 * Purpose: decide whether a candidate plant sits on the sandy shore band before
 * any geometry or impostor is built. The terrain's sand paint uses the shore
 * bake's signed distance to the coast; the workers/CPU placement path has no
 * access to that GPU field, so this pure helper approximates the same distance
 * with 8 samples of the CPU height field on a circle of radius `shoreSetbackDistM`.
 * Inputs: world x/z (metres), a pure `heightAt(x,z)` callback, and the setback
 * config (sea level, radius, water-foot threshold).
 * Outputs: boolean `isBeachAt` - true when the candidate's centre OR any circle
 * sample is below `seaLevelM + beachSampleFootM`.
 * Invariants: deterministic (fixed compass angles, no Math.random), no three.js
 * import so Node unit tests and workers both use it; one helper shared by the
 * forest stand, the PT oak sites and the PT ground-plant sites.
 * How to change safely: keep `shoreSetbackDistM` equal to
 * `WATER_V1.shore.sandWidthM` so the tree/plant line sits behind the dry sand;
 * change the config, never the angles or the sample count here. */
import { WATER_V1 } from '../config/water';
import { FOREST_WALK_LAB } from '../config/forestWalkLab';

export interface BeachProbe {
  seaLevelM: number;
  /** Radius of the sample circle, metres (FOREST_WALK_LAB.trees.shoreSetbackDistM). */
  shoreSetbackDistM: number;
  /** Any sample below `seaLevelM + beachSampleFootM` means "beach". */
  beachSampleFootM: number;
}

/** Fixed compass angles: 8 evenly spaced directions, no stochastic choice. */
const COS8 = [1, Math.SQRT1_2, 0, -Math.SQRT1_2, -1, -Math.SQRT1_2, 0, Math.SQRT1_2] as const;
const SIN8 = [0, Math.SQRT1_2, 1, Math.SQRT1_2, 0, -Math.SQRT1_2, -1, -Math.SQRT1_2] as const;

/** True when any of the centre + 8 circle samples touches the waterline.
 * `heightAt` is the same CPU field the renderer uses to place the plant. */
export function isBeachAt(
  x: number,
  z: number,
  heightAt: (x: number, z: number) => number,
  p: BeachProbe = {
    seaLevelM: WATER_V1.seaLevelM,
    shoreSetbackDistM: FOREST_WALK_LAB.trees.shoreSetbackDistM,
    beachSampleFootM: WATER_V1.shore.beachSampleFootM
  }
): boolean {
  const foot = p.seaLevelM + p.beachSampleFootM;
  if (heightAt(x, z) < foot) return true;
  const r = p.shoreSetbackDistM;
  if (r <= 0) return false;
  for (let i = 0; i < 8; i++) {
    if (heightAt(x + r * COS8[i]!, z + r * SIN8[i]!) < foot) return true;
  }
  return false;
}
