/* createField.ts - the one place a height field is assembled.
 * Purpose: every caller - the main thread, the chunk worker, the field worker,
 * the macro bake, the player's ground ray - must get the SAME field: same seed,
 * same tuning, same elevation window. Two fields that disagree about the window
 * is the same bug class as two rings disagreeing about a height (TERRAIN_GUIDE
 * ): tile borders and the player's feet would separate.
 * Inputs: world seed, the decoded elevation window (null = procedural macro).
 * Outputs: a HeightV1, which satisfies the HeightField interface.
 * Invariants: DEM_V1.enabled false puts every caller back on the pure
 * procedural field at once, which is what the pre-T1 unit tests pin; nothing
 * here reads files or fetches - the caller loads the bytes and decodes them
 * (world/dem/demMap.ts), so `src/world` stays runnable in Node.
 * How to change safely: add the parameter to HeightV1's constructor first, then
 * pass it through here; never let a caller build a HeightV1 directly (grep
 * `new HeightV1(` should only show this file and the tests). */
import { DEM_V1 } from '../../config/dem';
import { HEIGHT_V1, STRATA_V1 } from '../../config/terrain';
import type { DemMap } from '../dem/demMap';
import { HeightV1 } from './height';

/** The production field for one seed. `dem` is ignored while DEM_V1.enabled is
 * false, so a debug toggle or a missing asset cannot split the world in two. */
export function createHeightField(seed: number, dem: DemMap | null = null): HeightV1 {
  return new HeightV1(seed, HEIGHT_V1, STRATA_V1, DEM_V1.enabled ? dem : null);
}
