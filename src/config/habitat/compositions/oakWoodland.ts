/* oakWoodland.ts - the oak woodland layer (PT.8a): habitat bands for oak sites.
 * Purpose: DATA for world/scatter/oakSites.ts - where an oak may stand, stated as
 * habitat bands + co-location rules, replacing the old fbm>0.5 mask as the decider.
 * The fbm "woodland patch" band still modulates survival inside oakSites, but it
 * never decides alone; this layer's score does.
 * Inputs: nothing but other config constants (sea level, shore setback).
 * Outputs: OAK_WOODLAND_LAYER, one HabitatLayer (not a registered composition -
 * oakSites consumes the layer directly; the habitat lab never plants it).
 * Invariants (the PT.8a rules, each a line below):
 * - slopeDeg band [0,0,26,38]: no lower ramp (flat is full habitat), fading
 *   26-38 deg, zero at 38 - no oak steeper. The soft edges are WIDE (PT.8c
 *   contour fix): a hard
 *   band edge acts like a contour line and trees plant in single-file rows
 *   along it; every edge here ramps over a long horizontal run instead.
 * - heightM band bottoms at seaLevel + shoreSetbackM (the forestSpec S3 shore
 *   rule): beach is not habitat; oakSites also hard-skips below it. The band
 *   itself ramps from 40 m below that line to 35 m above, so the shore thins
 *   gradually instead of starting in a row at one contour.
 *   Top: full to 200 m, gone at 380 m - west-Scottish oakwood stops near 300 m, so
 *   the high ground is open grass, heather and rock. Hazel shares these bands.
 * - moisture prefers mid ground: dry ridges and bogs fade out, wide ramps.
 * - trail co-location gain 0 inside 2.5 m: no oak on the walked path.
 * - rock co-location gain 0 at the stone rising to 1 at 7 m (crown radius):
 *   a bole never forks out of a boulder.
 * How to change safely: numbers here are the habitat; the tests in
 * world/scatter/oakSites.test.ts pin the hard edges (sea, slope, trail core).
 * A tuning move gets a docs/TUNING.md row, like every other config number. */
import type { HabitatLayer } from '../../../world/habitat/composition';
import { WATER_V1 } from '../../water';
import { FOREST_WALK_LAB } from '../../forestWalkLab';

/** GROUND-V2 ("beach must be sand"): height band plus the worker's 8-sample
 * horizontal circle setback (`shoreSetback.ts`, radius = sandWidthM) both apply. */
const SEA_MIN_M = WATER_V1.seaLevelM + FOREST_WALK_LAB.trees.shoreSetbackM;

/** PT.8h camera-distance impostor density (fieldForestSetup cell repack):
 * a cell draws only a hash-sorted PREFIX of its instances, keep(d) of them -
 * 1 within fullM of the camera, smoothstep down to midKeep at edgeM, then to
 * beyondKeep at vistaM and past. Survivors scale by sqrt(1/keep) (clamped)
 * so the far canopy does not read thinner. Density now follows the CAMERA,
 * never a fixed centre (the PT.8c2 farThin taper is gone from generation). */
export const IMPOSTOR_DENSITY = {
  fullM: 900, edgeM: 3500, vistaM: 6000, midKeep: 0.2, beyondKeep: 0.08,
  bucketM: 250, scaleCap: 1.6
} as const;

/** keep(d) for IMPOSTOR_DENSITY, metres in/out (kept with the row so the
 * curve has one home; smooth01 matches oakSites' band shaping). */
export function impostorKeepAt(dM: number): number {
  const { fullM, edgeM, vistaM, midKeep, beyondKeep } = IMPOSTOR_DENSITY;
  if (dM <= fullM) return 1;
  if (dM >= vistaM) return beyondKeep;
  const s01 = (t: number): number => { const c = Math.min(1, Math.max(0, t)); return c * c * (3 - 2 * c); };
  return dM <= edgeM
    ? 1 + (midKeep - 1) * s01((dM - fullM) / (edgeM - fullM))
    : midKeep + (beyondKeep - midKeep) * s01((dM - edgeM) / (vistaM - edgeM));
}

export const OAK_WOODLAND_LAYER: HabitatLayer = {
  slot: 'oakWoodland',
  bands: {
    slopeDeg: [0, 0, 26, 38],
    heightM: [SEA_MIN_M - 40, SEA_MIN_M + 35, 200, 380],
    moisture: [0.02, 0.3, 0.8, 0.97],
    curvature: [-1, -0.5, 0.7, 1]
  },
  colocate: [
    { near: 'trail', withinM: 2.5, gain: 0 },
    { near: 'rock', withinM: 7, gain: 0 }
  ],
  /* Drift/patch fields ride along for validator-shape completeness; oakSites
   * reads only bands + colocate (its own patch band is the fbm modulator). */
  driftLongM: 60,
  driftBandHM: 3,
  driftCover: 0.5,
  driftEdge: 0.12,
  patchM: 60,
  patchCover: 0.5,
  stragglerRate: 0,
  density: 1,
  clumpPlants: [1, 1],
  clumpSigmaM: 0
};
