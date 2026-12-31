/* fieldRecord.test.ts - the record a real spot gets, without a world (H5).
 *
 * What this pins down: the three ways a record could quietly lie. (1) The terrain
 * half must come off the QUERY THE CALLER ALREADY HAS - the bake's expensive call
 * - not a fresh measurement. (2) An index that is not built must read
 * `NO_COLOCATION`, and a co-location rule against it must be exactly 1: a stand-in
 * distance would leak a gain over the whole map, which is the difference between
 * "the lab has no rocks" and "every cell is next to a rock". (3) The aspect comes
 * from a 1 m gradient of the height field, so the bands and the renderer agree.
 * The query is a parameter, so all of this runs with a ramp instead of a DEM. */
import { describe, expect, it } from 'vitest';
import type { HeightField } from '../height/height';
import type { MaterialFields } from '../materials/fields';
import type { SplatQuery } from '../materials/splat';
import { fieldRecordAt, type FieldRecordIndex } from './fieldRecord';
import { colocateGain, NO_COLOCATION } from './record';
import type { TrailShape } from './trail';

/** A tilted plane: the gradient is exact, so gx/gz have numbers to be checked. */
const RAMP = { heightAt: (x: number, z: number) => x * 0.5 + z * 0.25 } as unknown as HeightField;
const FIELDS = {} as MaterialFields;
const Q: SplatQuery = { slopeDeg: 12, heightM: 140.5, curvature: 0.3, moisture: 0.6, forest: 0 };
const NO_INDEX: FieldRecordIndex = { trail: null, rock: null };
/** A straight path along x through the origin, as trail.test.ts draws it. */
const TRAIL: TrailShape = {
  points: [-5, 0, 5, 0],
  widthMinM: 1,
  widthMaxM: 1,
  wobbleM: 0,
  edgeM: 0.5,
  seed: 7
};

describe('field record', () => {
  it('reads the terrain half off the query it was handed', () => {
    const r = fieldRecordAt(RAMP, FIELDS, NO_INDEX, 0, 0, Q);
    expect(r.moisture).toBe(0.6);
    expect(r.curvature).toBe(0.3);
    expect(r.slopeDeg).toBe(12);
    expect(r.heightM).toBe(140.5);
    // dryness has no baked source yet (H3c), so it stays the neutral half
    expect(r.dryness).toBe(0.5);
  });

  it('takes the aspect from a 1 m gradient of the height field', () => {
    const r = fieldRecordAt(RAMP, FIELDS, NO_INDEX, 40, -12, Q);
    expect(r.gx).toBeCloseTo(0.5, 6);
    expect(r.gz).toBeCloseTo(0.25, 6);
  });

  it('reads an unbuilt index as unknown, and a rule against it as exactly 1', () => {
    const r = fieldRecordAt(RAMP, FIELDS, NO_INDEX, 0, 0, Q);
    expect(r.trailDistM).toBe(NO_COLOCATION);
    expect(r.rockDistM).toBe(NO_COLOCATION);
    expect(colocateGain(r, [{ near: 'trail', withinM: 3, gain: 4 }])).toBe(1);
  });

  it('measures the trail to the centreline and the rock through the index', () => {
    const r = fieldRecordAt(RAMP, FIELDS, { trail: TRAIL, rock: { distanceM: () => 2 } }, 0, 3, Q);
    expect(r.trailDistM).toBeCloseTo(3, 5);
    expect(r.rockDistM).toBe(2);
  });
});
