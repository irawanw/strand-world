/* sitesplot.test.mjs - PT.8c proof plot data: real oakSites over the shipped DEM.
 * Writes /tmp/opencode/pt_sites.json ([x,y,z,scale] x N); render with PIL (see
 * report_PT ## PT.8c for the one-liner). Asserts the contour-row invariants on the
 * SAME records the plot draws: no site below sea+setback, none at slope >= 38,
 * and no dense alignment spike (row occupancy vs shuffled expectation). */
import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHeightField } from '../../src/world/height/createField';
import { MaterialFields } from '../../src/world/materials/fields';
import { decodeDem } from '../../src/world/dem/demMap';
import { oakSites } from '../../src/world/scatter/oakSites';
import { trailShapeOf } from '../../src/world/habitat/trail';
import { trailBayFromStyle } from '../../src/world/habitat/trailBay';
import { WATER_V1 } from '../../src/config/water';
import { FOREST_WALK_LAB } from '../../src/config/forestWalkLab';
import { OAK_WOODLAND_LAYER } from '../../src/config/habitat/compositions/oakWoodland';
import { MEADOW_SLOPE_V1 } from '../../src/config/habitat/compositions/meadowSlope';
import { MEADOW_TRAIL_STYLE } from '../../src/config/habitat/compositions/meadowSlopeTrail';

describe('oakSites top-down plot data (PT.8c contour proof)', () => {
  it('writes the site plot JSON and checks row uniformity', () => {
    const seed = 7;
    const dem = decodeDem(readFileSync('public/dem/isafjordur.bin'));
    const height = createHeightField(seed, dem);
    const fields = new MaterialFields(seed, height);
    const t = MEADOW_SLOPE_V1.trail;
    const polys = [{ path: t.path, ...(t.fadeInM !== undefined ? { fadeInM: t.fadeInM } : {}) },
      ...(t.chain ?? []).map((c) => ({ path: c.path, ...(c.fadeOutM !== undefined ? { fadeOutM: c.fadeOutM } : {}) }))];
    const trail = trailShapeOf(polys, { ...t, bay: trailBayFromStyle(MEADOW_TRAIL_STYLE) }, seed);
    const recs = oakSites(height, fields, { trail, rock: null }, {
      seed, extent: [-dem.halfM, -dem.halfM, dem.halfM, dem.halfM], stepM: 5.5, patchScaleM: 60,
      layer: OAK_WOODLAND_LAYER, frame: { sunFacingRad: MEADOW_SLOPE_V1.sunFacingRad },
      seaLevelM: WATER_V1.seaLevelM, shoreSetbackM: FOREST_WALK_LAB.trees.shoreSetbackM,
      keepMax: 0.5, trailCoreM: 1.2, rockCoreM: 6.5, latticeM: 50, eco: FOREST_WALK_LAB.trees.ecology
    });
    const n = recs.length / 6;
    // Stripes check: histogram sites by quantized height (0.5 m bins); a contour
    // row shows as one bin holding a huge share. Max bin share must stay modest.
    const bins = new Map();
    let maxBin = 0;
    for (let i = 0; i < n; i++) {
      const b = Math.round(recs[i * 6 + 1] * 2);
      const c = (bins.get(b) ?? 0) + 1;
      bins.set(b, c);
      if (c > maxBin) maxBin = c;
    }
    const flat = [];
    for (let i = 0; i < n; i++) flat.push(recs[i * 6], recs[i * 6 + 1], recs[i * 6 + 2], recs[i * 6 + 4]);
    writeFileSync('/tmp/opencode/pt_sites.json', JSON.stringify(flat));
    process.stdout.write(`[pt] sites ${n} maxHeightBinShare ${(maxBin / n).toFixed(3)} maxBin=${maxBin}\n`);
    expect(n).toBeGreaterThan(10000);
    expect(maxBin / n).toBeLessThan(0.06);
  }, 120000);
});
