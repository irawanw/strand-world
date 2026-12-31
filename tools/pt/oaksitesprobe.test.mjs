/* oaksitesprobe.test.mjs - timing gate probe (vitest, Node): runs the REAL
 * oakSites path (DEM heightfield + MaterialFields + live trail shape + the
 * worker's farThin taper) over the full DEM extent (PT.8c2) and logs ms +
 * site count. The worker job runs the identical code/opts; this probe is its
 * budget evidence (planner ~3 s in the worker; gate 4 s on this shared box). */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHeightField } from '../../src/world/height/createField';
import { MaterialFields } from '../../src/world/materials/fields';
import { decodeDem } from '../../src/world/dem/demMap';
import { oakSites } from '../../src/world/scatter/oakSites';
import { trailShapeOf } from '../../src/world/habitat/trail';
import { WATER_V1 } from '../../src/config/water';
import { FOREST_WALK_LAB } from '../../src/config/forestWalkLab';
import { OAK_WOODLAND_LAYER } from '../../src/config/habitat/compositions/oakWoodland';
import { MEADOW_SLOPE_V1 } from '../../src/config/habitat/compositions/meadowSlope';

describe('oakSites probe (PT.8c2 timing gate)', () => {
  it('full DEM extent with real fields + trail', () => {
    const seed = 7;
    const dem = decodeDem(readFileSync('public/dem/isafjordur.bin'));
    const height = createHeightField(seed, dem);
    const fields = new MaterialFields(seed, height);
    const t = MEADOW_SLOPE_V1.trail;
    const polys = [{ path: t.path, ...(t.fadeInM !== undefined ? { fadeInM: t.fadeInM } : {}) },
      ...(t.chain ?? []).map((c) => ({ path: c.path, ...(c.fadeOutM !== undefined ? { fadeOutM: c.fadeOutM } : {}) }))];
    const trail = trailShapeOf(polys, { ...t }, seed);
    // rock index intentionally null here too: lazy cell generation over the disc
    // measured ~23 s (PT.8a report) - the worker job ships the same null.
    const t0 = performance.now();
    const recs = oakSites(height, fields, { trail, rock: null }, {
      seed, extent: [-dem.halfM, -dem.halfM, dem.halfM, dem.halfM], stepM: 5.5, patchScaleM: 60,
      layer: OAK_WOODLAND_LAYER, frame: { sunFacingRad: MEADOW_SLOPE_V1.sunFacingRad },
      seaLevelM: WATER_V1.seaLevelM, shoreSetbackM: FOREST_WALK_LAB.trees.shoreSetbackM,
      keepMax: 0.5, trailCoreM: 1.2, rockCoreM: 6.5, latticeM: 50, eco: FOREST_WALK_LAB.trees.ecology
    });
    const ms = performance.now() - t0;
    process.stdout.write(`[pt] oakSites ${recs.length / 6} in ${ms.toFixed(0)} ms\n`);
    expect(recs.length).toBeGreaterThan(10000);
    expect(ms).toBeLessThan(4000);
  }, 60000);
});
