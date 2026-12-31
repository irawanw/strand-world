/* materialsReal.ts - the ground rows that exist in REALISM mode only (R3 CP3.1).
 * Purpose: three scans the reference frames ask for (docs/realism/R3_ground.md CP3.1:
 * thatch under the sward, litter under the canopy, scree on dry crests). They ship in the
 * SAME texture array and manifest as the live rows - the pack order is one list, and a
 * layer index is a texture slice - but the live rule engine must never place them, so each
 * row carries `rule.realOnly` and world/materials/realRows.ts scores it 0 while `!realOn()`.
 * Inputs: none (pure data; no three.js import, so Node tests and workers read it).
 * Outputs: `MATERIALS_REAL_V1`, appended to `MATERIALS_V1` by config/materials.ts.
 * Invariants: APPEND-ONLY at the end of the list, and every row has `realOnly: true`
 * (materials.test.ts pins both); a row without the flag would move the live world.
 * How to change safely: add a row here, add the `PH` row in tools/fetch_assets.mjs at the
 * same position, `node tools/fetch_assets.mjs --only=<id> --repin`, then
 * `node tools/pack_materials.mjs`. Tuning tileM/tint is one line here (docs/TUNING.md). */

import { HEIGHT_V1 } from './terrain';
import type { MaterialDef } from './materialsTypes';

/** Appended after the live rows: layer index = MATERIALS_LIVE_V1.length + position. */
export const MATERIALS_REAL_V1: readonly MaterialDef[] = [
  /* ---- R3 CP3.1: the three REAL-mode layers (docs/realism/R3_ground.md CP3.1). ----
   * All three carry `realOnly: true`: world/materials/splat.ts scores them 0 and
   * world/materials/splatTable.ts encodes their preference as 0 while `!realOn()`, so the
   * live splat and the live GroundTables block behave exactly as they did at eight rows
   * (the live golden is the proof). They are APPENDED, so the eight live layer indices
   * never move and no baked digest has to be re-pinned. */
  {
    /* The floor UNDER the sward: dead grass and brown soil in the gaps between blades
     * (`fab_01/03`). In real mode it takes `grass_ground`'s role wherever a real sward
     * stands, and grass keeps the short, bare turf. */
    id: 'meadow_thatch',
    role: 'grass_ground',
    asset: 'brown_mud_leaves_01',
    tileM: 1.6, // ASSETS.md 3: the thatch grain is small, so it tiles close
    farScale: 7,
    tint: [0.76, 0.84, 1.3], // leaf brown; the scan's own colour turns orange in sun
    roughness: 0.92,
    scanAlbedo: [0.1496, 0.114, 0.0421],
    heightBlend: 0.35,
    dispAmpM: 0.8,
    rule: {
      /* The brief's gate is "grass_ground wins today AND the grass cover gd > 0.4".
       * The rule engine is a band product, so the second half is written as the slope
       * ceiling where gd is still above 0.4: gd = sum(weight x densityByLayer) x
       * (1 - smoothstep(slopeRampDeg 15, slopeMaxDeg 35, slope)) with
       * densityByLayer.grass_ground = 2 (config/grass/kindGrass.ts), so gd = 0.4 at
       * smoothstep = 0.8, i.e. t = 0.71, i.e. slope 29 deg. Below that ceiling grass
       * wins its own band, so the band below is grass_ground's own, and the row simply
       * out-scores it (SPLAT_V1.preference.meadow_thatch 1.15 > grass 1.08) - while
       * still losing to `dirt` (1.2), so a dry drainage line stays earth, and to
       * `forest_litter` (1.18), so the canopy floor belongs to the litter. */
      slopeDeg: [0, 29],
      heightM: [HEIGHT_V1.seaFloorM, 1250],
      moisture: [0.12, 1], // grass_ground's 12-30 dry floor (config/materials.ts)
      curvature: [-1, 1],
      // grass's own tight ramp: the fade sits inside the band, not 14 deg past 29
      soft: { slopeDeg: 14, moisture: 0.1 },
      forestMin: 0,
      realOnly: true,
    },
  },
  {
    /* Needles, cones and small twigs under conifers (`fab_05`). */
    id: 'forest_litter',
    role: 'forest_floor',
    asset: 'forest_ground_05',
    tileM: 2.0, // ASSETS.md 3
    farScale: 6,
    tint: [1, 1, 1], // the scan's own colour is the ASSETS 3 target (88,68,46 sRGB)
    roughness: 0.9,
    scanAlbedo: [0.1011, 0.0605, 0.0286],
    heightBlend: 0.4,
    dispAmpM: 0.35,
    rule: {
      /* The brief's band is the canopy alone: `uField.g` > 0.35 -> forestMin 0.35
       * (the same field `forest_floor` thresholds at 0.5, so litter arrives earlier
       * than the mossy floor and out-scores it there: 1.18 > 1.12).
       * The two extra bounds are the canopy's own, not new policy: SPLAT_V1.fields
       * cuts the canopy above `forestSlopeCutDeg` 34 (a steep flank carries no trees,
       * so a litter band past it would paint leaf litter on rock) and above
       * `forestTopM` 1150 (the treeline). */
      slopeDeg: [0, 34],
      heightM: [HEIGHT_V1.seaFloorM, 1150],
      moisture: [0, 1],
      curvature: [-1, 1],
      forestMin: 0.35,
      realOnly: true,
    },
  },
  {
    /* Loose stones on dry crests and at outcrop feet (`fab_06/10`). R5 adds the
     * "within 2 m of an outcrop" term; this CP ships the slope-and-dryness band only. */
    id: 'scree',
    role: 'gravel',
    asset: 'river_small_rocks',
    tileM: 2.5, // ASSETS.md 3
    farScale: 5,
    tint: [1, 1, 1], // the scan's own colour is the ASSETS 3 target (121,108,91 sRGB)
    roughness: 0.85,
    scanAlbedo: [0.2061, 0.1636, 0.1169],
    heightBlend: 0.45,
    dispAmpM: 0.5,
    rule: {
      /* "slope 22-38 deg AND dryness > 0.6". The field is WETNESS (0 = dry, see
       * MatRule.moisture), so dryness > 0.6 is the band [0, 0.4]. 22 deg starts where
       * a walkable slope stops holding soil, and 38 is where `rock` (30-45) takes the
       * flank; the preference (1.25) is what puts stones rather than moss or earth on
       * the dry belt. The ceiling is the snow line's floor, so the row cannot out-score
       * `snow` (1.0) on a snowfield. */
      // 12-30 ground request ("dirt small rock"): the driest core of a bare patch
      // carries stones too, from 10 deg (a dry flank, not the walkable flat); the
      // 22-38 deg belt keeps its old 0.4 dryness by the second clause below being the
      // same row's moisture ramp - one band, so the floor moved and the ceiling of the
      // dry band came down to 0.14 (inside dirt's 0.27) so stones sit INSIDE earth.
      slopeDeg: [10, 38],
      heightM: [HEIGHT_V1.seaFloorM, 1200],
      moisture: [0, 0.14],
      curvature: [-1, 1],
      soft: { slopeDeg: 5, moisture: 0.06 },
      forestMin: 0,
      realOnly: true,
    },
  },
];
