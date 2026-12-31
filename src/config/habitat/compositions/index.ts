/* config/habitat/compositions/index.ts - the composition list (docs/G13_HABITAT.md 3b).
 * Purpose: one place that names every composition file, so the lab loader
 * (`?habitatLab=1&comp=<name>`), the composition test, and a future per-region
 * pick in the field all read the same list.
 * Inputs: the composition files in this folder.
 * Outputs: HABITAT_COMPOSITIONS (name -> composition) and the lookup.
 * Invariants: a file added here is validated by
 * compositions.test.ts on the next `npm run check`; a file NOT added here is
 * dead code and the test's count does not cover it - so add the import, do not
 * just drop the file in.
 * How to change safely: keep names lowercase and stable; they appear in URLs
 * (`?comp=meadowSlope`) and in shot labels. */
import type { HabitatComposition } from '../../../world/habitat/composition';
import { LIVE_TRAIL_V1 } from './liveTrail';
import { MEADOW_SLOPE_V1 } from './meadowSlope';

export const HABITAT_COMPOSITIONS: Readonly<Record<string, HabitatComposition>> = {
  meadowSlope: MEADOW_SLOPE_V1,
  liveTrail: LIVE_TRAIL_V1
};

export const HABITAT_COMPOSITION_NAMES = Object.keys(HABITAT_COMPOSITIONS);

/** The composition a `?comp=` asks for; undefined for an unknown name (the
 * caller falls back to the first one and says so, rather than booting a world
 * with a half-read composition). */
export function habitatCompositionByName(name: string | undefined): HabitatComposition | undefined {
  return name ? HABITAT_COMPOSITIONS[name] : undefined;
}
