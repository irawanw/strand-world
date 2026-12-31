/* groundCover.ts - PT.10d: the meadow mix - sparse, grouped ground plants.
 * Purpose: DATA for world/scatter/groundSites.ts and render/ground/groundSystem.ts:
 * one row per plant (a catalog/trees.ts preset key, a habitat layer, a lattice
 * spacing, a streaming ring, a near-mesh radius + cap, a shadow rule, and the
 * grouping knobs oakSites already reads: patchScaleM, keepMax, jitter).
 * Inputs: nothing but other config constants (sea level, shore setback).
 * Outputs: GROUND_SPECIES (one row per species), groundKeepAt (the impostor
 * keep curve), GROUND_TILE_M (the 256 m streaming tile), hazelEdgeMod.
 * Invariants (playbook PT.10d):
 * - Everything here is drawn only behind `?gp=1` (lab) until the user approves
 *   pictures; default OFF leaves the shipped world byte-identical.
 * - Grass is never widened to compensate; this only ADDS plants.
 * - Density is LOW and GROUPED: plants 0.8-3 m in natural groups with open
 *   grass between (target at the meadow cam: ~60-150 visible plants in 250 m,
 *   not thousands). Patches come from the fbm patch field (patchScaleM) times
 *   the habitat score times keepMax - never a uniform carpet.
 * - streamRadiusM 0 = NEAR ONLY (no impostor field is baked or mounted); the
 *   near mesh pool then streams just its meshM ring. The far rings follow the
 *   PT.10d table: scrub 1.5 km, lupine 800 m, juniper 600 m, fireweed 500 m,
 *   ferns/heather 300 m, hazel 600 m (low freq), low flowers near only.
 * - Species names live in catalog/trees.ts (the species rule); this file only
 *   uses preset KEYS, and its comments avoid the species words for the same
 *   reason.
 * How to change safely: a tuning move gets a docs/TUNING.md row. Ring radii are
 * cost ceilings (site count grows as ring^2) - the gate table in report_PT.md
 * justifies them. */
import type { HabitatLayer } from '../../../world/habitat/composition';
import { groundLayer as layer, SEA_MIN_M, type GroundSpeciesSpec } from './groundSpec';
import { SCOTTISH_PLANTS } from '../../../catalog/scottishPlants';
import { OAK_WOODLAND_LAYER } from './oakWoodland';
import { FORBS_V1 } from '../../forbs';

export type { GroundSpeciesSpec } from './groundSpec';

/* ---- the layers (habitat bands + grouping) -------------------------------- */

/** Moor scrub: moist slopes, gullies, the woodland edge. Groups of 3-12. */
const SCRUB_MOOR: HabitatLayer = layer('groundScrubMoor', {
  slopeDeg: [0, 6, 30, 38], heightM: [SEA_MIN_M - 30, SEA_MIN_M + 20, 1600, 2000],
  moisture: [0, 0.02, 0.8, 1], curvature: [-1, -0.7, 0.4, 0.8]
}, {
  driftLongM: 120, driftBandHM: 8, driftCover: 0.35, driftEdge: 0.25,
  // PT.10g numbers: group spacing 25 m, 3-10 members, sigma 4, hard patch cut 0.5
  patchM: 120, patchCover: 0.42, stragglerRate: 0.03, clumpPlants: [2, 8], clumpSigmaM: 5
});

/** Tall scrub (young, 2-4 m): wetter ground and the bog edge. */
const SCRUB_TALL: HabitatLayer = layer('groundScrubTall', {
  slopeDeg: [0, 5, 28, 36], heightM: [SEA_MIN_M - 10, SEA_MIN_M + 30, 1200, 1600],
  moisture: [0.05, 0.15, 1, 1], curvature: [-1, -0.7, 0.2, 0.6]
}, {
  driftLongM: 140, driftBandHM: 8, driftCover: 0.4, driftEdge: 0.25,
  // PT.10g: spacing 40 m, 2-6 members, sigma 5, cut 0.55, no stragglers
  patchM: 140, patchCover: 0.55, stragglerRate: 0, clumpPlants: [2, 6], clumpSigmaM: 5
});

/** Low juniper: dry rocky slope, singles and pairs. */
const JUNIPER_LOW: HabitatLayer = layer('groundJuniper', {
  slopeDeg: [8, 16, 34, 42], heightM: [SEA_MIN_M, SEA_MIN_M + 40, 2000, 2400],
  moisture: [0, 0.05, 0.3, 0.5], curvature: [-1, -0.6, 0.3, 1]
}, {
  driftLongM: 30, driftBandHM: 2, driftCover: 0.6, driftEdge: 0.15,
  // PT.10g: spacing 30 m, 1-3, sigma 1.5, cut 0.5, straggler 0.01
  patchM: 18, patchCover: 0.42, stragglerRate: 0.05, clumpPlants: [1, 4], clumpSigmaM: 2.5
});

/** Lupine drift: flat, gentle, dry meadow. Long purple ribbons. */
const LUPINE_DRIFT: HabitatLayer = layer('groundLupine', {
  slopeDeg: [0, 2, 24, 32], heightM: [SEA_MIN_M - 10, SEA_MIN_M + 10, 900, 1300],
  moisture: [0, 0.01, 0.5, 0.7], curvature: [-1, -0.5, 0.9, 1]
}, {
  driftLongM: 40, driftBandHM: 4, driftCover: 0.3, driftEdge: 0.1,
  // PT.10g: spacing 14 m, 12-30 members, sigma 3.5, cut 0.55, straggler 0.01
  patchM: 10, patchCover: 0.42, stragglerRate: 0.04, clumpPlants: [6, 24], clumpSigmaM: 4.5
});

/** Fireweed: slopes, disturbed ground, rock shoulders. Patches of 5-15 m. */
const FIREWEED_PATCH: HabitatLayer = layer('groundFireweed', {
  slopeDeg: [10, 18, 36, 44], heightM: [SEA_MIN_M, SEA_MIN_M + 30, 1400, 1800],
  moisture: [0.02, 0.08, 0.7, 0.9], curvature: [-1, -0.5, 0.6, 1]
}, {
  driftLongM: 20, driftBandHM: 3, driftCover: 0.45, driftEdge: 0.12,
  // PT.10g: spacing 12 m, 6-15 members, sigma 2, cut 0.55, straggler 0.01
  patchM: 12, patchCover: 0.42, stragglerRate: 0.05, clumpPlants: [3, 12], clumpSigmaM: 3
});

/** Bracken: wet, shaded, under the tree edge. */
const FERN_BRACKEN: HabitatLayer = layer('groundBracken', {
  slopeDeg: [0, 4, 26, 34], heightM: [SEA_MIN_M - 20, SEA_MIN_M + 15, 1400, 1800],
  moisture: [0.03, 0.1, 1, 1], curvature: [-1, -0.6, 0.4, 0.9]
}, {
  driftLongM: 30, driftBandHM: 4, driftCover: 0.5, driftEdge: 0.15,
  // PT.10g: spacing 14 m, 6-14 members, sigma 2.5, cut 0.55, no stragglers
  patchM: 18, patchCover: 0.42, stragglerRate: 0.02, clumpPlants: [4, 12], clumpSigmaM: 3.2
});

/** Lady fern: the wettest shade, tighter patches than bracken. */
const FERN_LADY: HabitatLayer = layer('groundLadyFern', {
  slopeDeg: [0, 4, 24, 34], heightM: [SEA_MIN_M - 20, SEA_MIN_M + 10, 1200, 1600],
  moisture: [0.05, 0.14, 1, 1], curvature: [-1, -0.6, 0.4, 0.9]
}, {
  driftLongM: 24, driftBandHM: 3, driftCover: 0.55, driftEdge: 0.15,
  // PT.10g: spacing 14 m, 6-14 members, sigma 2.5, cut 0.55, no stragglers
  patchM: 14, patchCover: 0.42, stragglerRate: 0.02, clumpPlants: [4, 12], clumpSigmaM: 3
});

/** Open-meadow low flowers (near only): loose scatter in patches. */
const MEADOW_FLOWER: HabitatLayer = layer('groundMeadowFlower', {
  slopeDeg: [0, 2, 24, 32], heightM: [SEA_MIN_M - 10, SEA_MIN_M + 10, 1000, 1400],
  moisture: [0, 0.01, 0.5, 0.7], curvature: [-1, -0.5, 0.9, 1]
}, {
  driftLongM: 15, driftBandHM: 2, driftCover: 0.55, driftEdge: 0.12,
  // PT.10g (oxeye/milfoil): spacing 6 m, 5-15 members, sigma 1.2, cut 0.5, straggler 0.02
  patchM: 10, patchCover: 0.4, stragglerRate: 0.1, clumpPlants: [2, 12], clumpSigmaM: 2.4
});

/** Wet hollow (marigold): only the boggy pockets. */
const MARIGOLD_HOLLOW: HabitatLayer = layer('groundMarigold', {
  slopeDeg: [0, 2, 12, 20], heightM: [SEA_MIN_M - 5, SEA_MIN_M + 5, 800, 1200],
  moisture: [0.6, 0.75, 1, 1], curvature: [-1, -0.5, 0.2, 0.7]
}, {
  driftLongM: 10, driftBandHM: 2, driftCover: 0.6, driftEdge: 0.12,
  // PT.10g: not in the table - stays single plants (no clump expansion)
  patchM: 8, patchCover: 0.5, clumpPlants: [1, 1], clumpSigmaM: 0,
  stragglerRate: 0 // a wet-hollow specialist: no floor, it must not leave its bog
});

/** Heather: dry, steeper, higher ground above the meadow (kept from PT.10b). */
const HEATH_LAYER: HabitatLayer = {
  slot: 'groundHeath',
  bands: {
    slopeDeg: [6, 14, 34, 42],
    heightM: [SEA_MIN_M + 5, SEA_MIN_M + 60, 2200, 2600],
    moisture: [0, 0.05, 0.35, 0.55],
    curvature: [-1, -0.6, 0.5, 1]
  },
  colocate: [
    { near: 'trail', withinM: 1.5, gain: 0 },
    { near: 'rock', withinM: 4, gain: 0 }
  ],
  driftLongM: 120, driftBandHM: 6, driftCover: 0.55, driftEdge: 0.2,
  // PT.10g: spacing 8 m, 5-12 members, sigma 1.5, cut 0.5, straggler 0.01
  patchM: 40, patchCover: 0.42, stragglerRate: 0.06, density: 1,
  clumpPlants: [3, 12], clumpSigmaM: 2.6
};

/** Dry tussock sward: the open dry slopes (the farhill flank), loose drifts of tussocks. */
const TUSSOCK_DRY: HabitatLayer = layer('groundTussockDry', {
  slopeDeg: [0, 4, 36, 41], heightM: [SEA_MIN_M, SEA_MIN_M + 20, 1600, 2000],
  moisture: [0, 0.0, 0.4, 0.6], curvature: [-1, -0.8, 0.8, 1]
}, {
  driftLongM: 40, driftBandHM: 4, driftCover: 0.5, driftEdge: 0.2,
  patchM: 24, patchCover: 0.5, stragglerRate: 0.12, clumpPlants: [3, 14], clumpSigmaM: 2.2
});
/** Wet tussock + reed: hollows, stream sides, flat wet ground. */
const TUSSOCK_WET: HabitatLayer = layer('groundTussockWet', {
  slopeDeg: [0, 2, 18, 26], heightM: [SEA_MIN_M - 10, SEA_MIN_M + 5, 1200, 1600],
  moisture: [0.2, 0.4, 1, 1], curvature: [-1, -0.6, 0.3, 0.8]
}, {
  driftLongM: 20, driftBandHM: 2, driftCover: 0.55, driftEdge: 0.15,
  patchM: 14, patchCover: 0.45, stragglerRate: 0.05, clumpPlants: [4, 16], clumpSigmaM: 2.5
});

/** Hazel: the woodland edge bush, scored on the OAK layer (same bands) and
 * reshaped by the edge band (hazelEdgeMod); a 10 % floor in the open. */
const HAZEL_LAYER: HabitatLayer = { ...OAK_WOODLAND_LAYER, slot: 'groundHazel' };

/** Edge-band reshape of a habitat score for hazel: full in the oak EDGE band
 * (0.15..0.55), fading to a 10 % scatter in closed canopy or open ground. */
export function hazelEdgeMod(score: number): number {
  const scatter = 0.1;
  if (score < 0.15) return scatter + (1 - scatter) * (score / 0.15);
  if (score <= 0.55) return 1;
  return Math.max(scatter, 1 - (1 - scatter) * (score - 0.55) / 0.45);
}

/* ---- the rows -------------------------------------------------------------- */

/* GROUND-V2 (user: "reduce new flower and bush population by 30%"): every row's
 * `spacingM` is x1/sqrt(0.7) = 1.195 (rounded to 0.1 m), so the site lattice
 * drops by 30 %. 12-27: `cap` is back at its pre-V2 value - it is the near-mesh
 * instance budget (PT.13 CP4.0: sized so no plant inside meshM falls to its
 * impostor), and cutting it x0.7 put flat impostors next to meshes at the walker. The rows
 * still carry their own grouping and habitat rules - only the density moves. */
export const GROUND_SPECIES: readonly GroundSpeciesSpec[] = [
  {
    arm: 'gpB', species: 'scrubDwarf', name: 'Moor Scrub', layer: SCRUB_MOOR,
    spacingM: 16.7, streamRadiusM: 1100, meshM: 80, cap: 120, lodM: [6, 20], refHM: 1.4, heightM: 1.4, flyFadeM: [150, 450],
    shadow: false, fullFrac: 0.6, latticeM: 24, patchScaleM: 90, keepMax: 0.9, jitter: 0.9
  },
  {
    arm: 'gpW', species: 'scrubTall', name: 'Tall Scrub', layer: SCRUB_TALL,
    spacingM: 47.8, streamRadiusM: 1500, meshM: 60, cap: 24, lodM: [6, 20], refHM: 2.6, heightM: 2.6, flyFadeM: [150, 450],
    shadow: false, fullFrac: 0.6, latticeM: 24, patchScaleM: 140, keepMax: 0.9, jitter: 0.9
  },
  {
    arm: 'gpJ', species: 'juniperLow', name: 'Low Juniper', layer: JUNIPER_LOW,
    spacingM: 21.5, streamRadiusM: 600, meshM: 70, cap: 120, lodM: [6, 20], refHM: 0.8, heightM: 0.8, flyFadeM: [150, 450],
    shadow: false, fullFrac: 0.6, latticeM: 12, patchScaleM: 30, keepMax: 1, jitter: 0.9
  },
  // 12-28 (user: "pls put back treegen flower from .../x10pre/flowerlab.html"):
  // the seven TreeGen flower/fern rows below are back at their x10pre spacing;
  // the V2 -30 % stays on the scrub/juniper/heather/hazel rows only.
  // PT.15 CP1a: flower/fern rows lodM [8,25] - closeup L0 simplified to ~8k
  // real-petal tris and L1 to ~2k in the worker (L2 stays card), so real
  // geometry spans 0-25 m ("no card near"); impostor beyond meshM.
  {
    arm: 'gpL', species: 'lupine', name: 'Lupine', layer: LUPINE_DRIFT,
    petalTint: [2.6, 1.1, 1.15],
    spacingM: 12, streamRadiusM: 600, meshM: 27, cap: 360, lodM: [8, 25], refHM: 1, heightM: 1, flyFadeM: [150, 450],
    // PT.10g: keepMax retuned for group spacing (was 0.12 at 2.5 m singles)
    shadow: false, fullFrac: 0.6, latticeM: 8, patchScaleM: 20, keepMax: 1, jitter: 0.9
  },
  {
    arm: 'gpF', species: 'fireweed', name: 'Fireweed', layer: FIREWEED_PATCH,
    spacingM: 10, streamRadiusM: 500, meshM: 27, cap: 240, lodM: [8, 25], refHM: 1.2, heightM: 1.2, flyFadeM: [150, 450],
    shadow: false, fullFrac: 0.6, latticeM: 8, patchScaleM: 12, keepMax: 1, jitter: 0.9
  },
  {
    arm: 'gpK', species: 'bracken', name: 'Bracken', layer: FERN_BRACKEN,
    spacingM: 12, streamRadiusM: 300, meshM: 27, cap: 160, lodM: [8, 25], refHM: 0.9, heightM: 0.9, flyFadeM: [150, 450],
    shadow: false, fullFrac: 0.6, latticeM: 12, patchScaleM: 22, keepMax: 0.6, jitter: 0.9
  },
  {
    arm: 'gpN', species: 'ladyFern', name: 'Lady Fern', layer: FERN_LADY,
    spacingM: 12, streamRadiusM: 300, meshM: 27, cap: 160, lodM: [8, 25], refHM: 0.8, heightM: 0.8, flyFadeM: [150, 450],
    shadow: false, fullFrac: 0.6, latticeM: 12, patchScaleM: 18, keepMax: 0.6, jitter: 0.9
  },
  {
    arm: 'gpD', species: 'oxeye', name: 'Oxeye', layer: MEADOW_FLOWER,
    // PT.13 CP4.0: cap ~1.3x the meadow/close candidate count (458) so the one-tier
    // reach == meshM and no flower falls to impostors near the walker.
    spacingM: 5, streamRadiusM: 200, meshM: 27, cap: 600, lodM: [8, 25], refHM: 0.45, heightM: 0.45, flyFadeM: [60, 250],
    shadow: false, fullFrac: 0.6, latticeM: 6, patchScaleM: 26, keepMax: 0.35, jitter: 0.9
  },
  {
    arm: 'gpY', species: 'milfoil', name: 'Milfoil', layer: MEADOW_FLOWER,
    // PT.13 CP4.0: cap ~1.3x the meadow/close candidate count (521), as gpD above.
    spacingM: 5, streamRadiusM: 200, meshM: 27, cap: 680, lodM: [8, 25], refHM: 0.5, heightM: 0.5, flyFadeM: [60, 250],
    shadow: false, fullFrac: 0.6, latticeM: 6, patchScaleM: 19, keepMax: 0.35, jitter: 0.9
  },
  {
    arm: 'gpM', species: 'marigold', name: 'Marigold', layer: MARIGOLD_HOLLOW,
    spacingM: 3, streamRadiusM: 120, meshM: 27, cap: 200, lodM: [8, 25], refHM: 0.35, heightM: 0.35, flyFadeM: [60, 250],
    shadow: false, fullFrac: 0.6, latticeM: 6, patchScaleM: 12, keepMax: 0.3, jitter: 0.9
  },
  {
    arm: 'gpH', species: 'heather', name: 'Heather', layer: HEATH_LAYER,
    spacingM: 6.6, streamRadiusM: 300, meshM: 70, cap: 450, lodM: [6, 20], refHM: 0.4, heightM: 0.4, flyFadeM: [60, 250],
    shadow: false, fullFrac: 0.6, latticeM: 12, patchScaleM: 34, keepMax: 0.55, jitter: 0.9
  },
  {
    arm: 'gpZ', species: 'hazel', name: 'Hazel', layer: HAZEL_LAYER,
    spacingM: 14.3, streamRadiusM: 600, meshM: 60, cap: 20, lodM: [6, 20], refHM: 3, heightM: 3, flyFadeM: [150, 450],
    shadow: true, fullFrac: 0.6, latticeM: 24, patchScaleM: 60, keepMax: 0.3, jitter: 0.9,
    scoreMod: hazelEdgeMod
  },
  {
    arm: 'gpT', species: 'tussockDry', name: 'Dry Tussock', layer: TUSSOCK_DRY,
    optIn: true,
    spacingM: 6.0, streamRadiusM: 700, meshM: 70, cap: 350, lodM: [12, 30], refHM: 0.6, heightM: 0.6, flyFadeM: [60, 250],
    shadow: false, fullFrac: 0.6, latticeM: 10, patchScaleM: 28, keepMax: 0.6, jitter: 0.9
  },
  {
    arm: 'gpS', species: 'fescueDry', name: 'Fescue', layer: TUSSOCK_DRY,
    optIn: true,
    spacingM: 7.2, streamRadiusM: 0, meshM: 60, cap: 300, lodM: [12, 30], refHM: 0.45, heightM: 0.45, flyFadeM: [60, 250],
    shadow: false, fullFrac: 0.6, latticeM: 12, patchScaleM: 21, keepMax: 0.45, jitter: 0.9
  },
  {
    arm: 'gpU', species: 'tussockWet', name: 'Wet Tussock', layer: TUSSOCK_WET,
    optIn: true,
    spacingM: 6.0, streamRadiusM: 400, meshM: 70, cap: 400, lodM: [12, 30], refHM: 0.8, heightM: 0.8, flyFadeM: [150, 450],
    shadow: false, fullFrac: 0.6, latticeM: 10, patchScaleM: 18, keepMax: 0.6, jitter: 0.9
  },
  {
    arm: 'gpR', species: 'reedWet', name: 'Reed', layer: TUSSOCK_WET,
    optIn: true,
    spacingM: 10.8, streamRadiusM: 400, meshM: 60, cap: 120, lodM: [12, 30], refHM: 1.6, heightM: 1.6, flyFadeM: [150, 450],
    shadow: false, fullFrac: 0.6, latticeM: 18, patchScaleM: 15, keepMax: 0.4, jitter: 0.9
  },
  ...SCOTTISH_PLANTS
];

/** keep(d) for a ground species' impostor field: full inside fullFrac of the
 * ring, smooth fade to 0 at the ring edge (no hard line, playbook H4). */
export function groundKeepAt(dM: number, streamRadiusM: number, fullFrac: number): number {
  const fullM = streamRadiusM * fullFrac, edgeM = streamRadiusM * 0.85;
  if (dM <= fullM) return 1;
  if (dM >= streamRadiusM) return 0;
  const t = (dM - fullM) / (edgeM - fullM);
  if (dM <= edgeM) { const c = Math.min(1, Math.max(0, t)); return 1 + (0.35 - 1) * (c * c * (3 - 2 * c)); }
  const u = Math.min(1, Math.max(0, (dM - edgeM) / (streamRadiusM - edgeM)));
  return 0.35 * (1 - u * u * (3 - 2 * u));
}

/** 256 m streaming tile for the worker's 'groundSites' job. */
export const GROUND_TILE_M = 256;

/** PT.13 CP3b: per-tier near-mesh triangle budgets (wood+leaf). A tier's instance
 *  cap is min(row cap, floor(budget[t] / tierTris[t])) - TRIS, not count shares
 *  (CP3's 0.12/0.25 shares let heather alone reach 9.5M tris at the meadow cam:
 *  168k/43k/20k tris per plant at candidate counts the caps never bound). */
export const GROUND_NEAR_TRIS_BUDGET: readonly [number, number, number] = [150e3, 250e3, 400e3];

/** user 12-17 "flower bush from treegen need sway": the PT ground plants' wind (ptMaterials
 *  windPosition, the same TSL sway/flutter the oak stand drives at 0.5). strength =
 *  min(max, perMps x mean wind m/s x (1 + gustK x gust)); 6 m/s default -> 0.35 cap, a
 *  1 m flower's top moves ~4 cm (the oak's 0.5 read as "dancing" on small plants in the lab).
 *  flutter scales the per-leaf/petal tremble (1 = TreeGen's own). */
/* flutter 0 (user 12-18 "badly flashing"): TreeGen's per-leaf flutter shakes every
 * petal/leaf at 8-15 rad/s, which reads as flashing on lupine spikes and bush leaves.
 * Our original flowers (config/forbs.ts sway) only bend the whole stem, slowly. */
/* user 12-18 "new flower also no wind ... SHOULD MOVE LIKE OUR ORIGINAL FLOWER": strength =
 * FORBS_V1.sway.perMps (0.1) x mean wind m/s, no CPU gust (the material's forbBend adds the
 * gust share per plant). At 6 m/s: 0.6 - a 0.45 m daisy's head leans ~9 cm, swings +-7 cm,
 * the original forb's own numbers. Was 0.06 x wind capped 0.35 through TreeGen's height
 * bend (~5 mm: read as no wind). */
export const GROUND_SWAY = { perMps: FORBS_V1.sway.perMps, max: 1.5, flutter: 0 } as const;
