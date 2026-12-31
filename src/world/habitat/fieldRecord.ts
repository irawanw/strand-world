/* world/habitat/fieldRecord.ts - the habitat record of a real spot on the map
 * (docs/G13_HABITAT.md 5, H5).
 * Purpose: `habitatRecordFrom` (record.ts) says what a record IS; this says where
 * its numbers COME FROM - the splat query the forb bake already pays for, a 1 m
 * gradient (the near tile's tap step, the same step forbCells uses), the trail
 * polyline and the rock index. One place, so the composition's rules and the
 * placement answer for the SAME ground; two readers measuring their own slope is
 * how a lab and a field drift apart.
 * Inputs: the height field and material fields, an index (trail shape, rock
 * distance), the point, and optionally the query the caller already holds.
 * Outputs: a HabitatRecord, ready for `habitatScore`.
 * Invariants: pure per call (the index memoises inside itself), no three.js, no
 * randomness, no config import. Reusing the caller's query is not a micro-opts:
 * `queryAt` is the bake's most expensive call, and a second one per 2 m cell
 * doubles it. `bankDistM` and `hollowDistM` stay `NO_COLOCATION` because no index
 * answers them yet - `colocateGain` reads that as exactly 1, which is the model's
 * designed silence, not a missing feature. `dryness` keeps the neutral 0.5 for
 * the same reason: it is the EXPOSURE term, not 1 - moisture, and nothing bakes
 * it until H3c, so no layer may band on it and claim to have measured it.
 * The height parameter is deliberately `Pick<HeightField, 'heightAt'>`: the
 * scatter's probe carries exactly that much of the map, and a record built from a
 * probe is the same record the bake builds.
 * How to change safely: when a bank or hollow index exists, fill it here and
 * nowhere else. Keep the query parameter's default - a caller without one gets a
 * correct record, a caller that has one must pass it. */
import type { HeightField } from '../height/height';
import { queryAt, type FieldProbe, type SplatQuery } from '../materials/splat';
import type { RockDistance } from './skirt';
import { trailDistanceM, type TrailShape } from './trail';
import { habitatRecordFrom, NO_COLOCATION, type HabitatRecord } from './record';

/** What the point can be measured against. A null member means that index is not
 * built here (an unarmed lab, a world without rocks), which the record reads as
 * "unknown", never as "far". */
export interface FieldRecordIndex {
  readonly trail: TrailShape | null;
  readonly rock: RockDistance | null;
}

/** The gradient step, metres: 1, the near tile's tap step, so the aspect the
 * bands threshold on is the aspect the renderer shades. */
const GRADIENT_STEP_M = 1;

export function fieldRecordAt(
  /** only `heightAt` is read (the 1 m gradient), so a scatter probe can hand over
   * the narrow field it holds rather than the whole map. */
  height: Pick<HeightField, 'heightAt'>,
  /** the two material reads `queryAt` needs; `MaterialFields` is one. */
  fields: FieldProbe,
  index: FieldRecordIndex,
  x: number,
  z: number,
  q: SplatQuery = queryAt(height, fields, x, z)
): HabitatRecord {
  const s = GRADIENT_STEP_M;
  const gx = (height.heightAt(x + s, z) - height.heightAt(x - s, z)) / (2 * s);
  const gz = (height.heightAt(x, z + s) - height.heightAt(x, z - s)) / (2 * s);
  return habitatRecordFrom(
    {
      h: q.heightM,
      slopeDeg: q.slopeDeg,
      // the VEGETATION wetness (materials/fields.ts vegMoistureAt): habitat layers
      // (oaks, flowers, tufts) keep their 12-29 placement; the 12-30 drainage lines
      // and dry patches move ground and grass only
      moisture: q.vegMoisture ?? q.moisture,
      curvature: q.curvature,
      gx,
      gz
    },
    0.5, // dryness: no baked exposure field yet (H3c), so stay neutral
    {
      trailDistM: index.trail ? trailDistanceM(index.trail, x, z) : NO_COLOCATION,
      rockDistM: index.rock ? index.rock.distanceM(x, z) : NO_COLOCATION
    }
  );
}
