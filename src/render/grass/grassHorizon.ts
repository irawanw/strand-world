/* grassHorizon.ts - horizon (ridge) cull for grass patches (`?gHorizon=1`).
 *
 * Purpose: a patch whose TOP (ground maxY + tallest blade) sits under the
 * sight line from the camera to itself, with higher coarse ground in between,
 * is hidden behind a ridge and costs nothing if not drawn. The test marches
 * the sight line over the baked macro field (docs/G6_GRASS_POC.md method 1:
 * "a horizon test against the coarse height field").
 *
 * Inputs: the camera position, the patch centre + top Y, the MacroField the
 * App baked at boot (16 m lattice, C1-interpolated; inside the DEM window it
 * IS the surveyed ground). Output: a boolean per patch, per rebuild.
 *
 * Invariants:
 *  - Pure function of (field, camera, patch): deterministic, unit-testable.
 *  - Never culls within `minDistM` of the camera, and the march skips the
 *    first/last `stepM` so a patch's own slope or the camera's own knoll
 *    cannot self-occlude it.
 *  - Conservative by construction: `marginM` above the sight line must be
 *    exceeded before a sample counts as a ridge, so the 16 m grid's error
 *    against the detailed surface cannot delete a visible patch. A wrong cull
 *    is a hole in the meadow; a missed cull is only lost performance.
 *
 * How to change safely: keep the march monotone in t and the both-ends skip;
 * if the macro resolution changes, change `stepM` with it (2 cells). The cost
 * per patch is d/stepM bilinear samples (~50 ns each), far under the rebuild
 * budget; do not move this to per-frame - it runs inside `bucket()`. */
import { sampleMacro, type MacroField } from '../../world/macro/macroMap';

/** World-step of the march: 2 macro cells (32 m at 16 m cells). */
const STEP_M = 32;
/** Sight-line clearance a sample needs to count as a ridge (the macro grid's
 * interpolation error against the detailed surface, generously). */
const MARGIN_M = 3;
/** Patches closer than this are never culled (near geometry is never a ridge
 * victim, and the worm cams live here). */
const MIN_DIST_M = 60;
/** Hard cap on march samples (d > 768 m stops testing; the grass ring ends
 * well inside it anyway). */
const MAX_SAMPLES = 24;

export class HorizonCuller {
  /** Is the patch top (px, topY, pz) under a ridge, seen from the camera? */
  occluded(field: MacroField, camX: number, camY: number, camZ: number, px: number, pz: number, topY: number): boolean {
    const dx = px - camX;
    const dz = pz - camZ;
    const d = Math.hypot(dx, dz);
    if (d < MIN_DIST_M) return false;
    const n = Math.min(MAX_SAMPLES, Math.floor(d / STEP_M) - 1);
    const invD = 1 / d;
    for (let k = 1; k <= n; k++) {
      const t = k * STEP_M;
      const h = sampleMacro(field, camX + dx * (t * invD), camZ + dz * (t * invD));
      if (h > camY + (topY - camY) * (t * invD) + MARGIN_M) return true;
    }
    return false;
  }
}
