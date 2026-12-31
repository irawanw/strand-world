/* scatterKindValues.ts - the per-kind tuning objects of ground cover: one
 * ScatterKindTuning per kind (rock, bush, tree, palm) plus the tree species
 * bands, assembled into SCATTER_V1 by config/scatter.ts.
 * Purpose: each kind's numbers live in ONE file of their own, so re-tuning a
 * grove never touches the rock table and every comment stays next to its
 * number.
 * Inputs: none (pure data). Outputs: ROCK_TUNING, BUSH_TUNING, TREE_TUNING,
 * PALM_TUNING, TREE_SPECIES_TUNING.
 * Invariants: the `= detailRings ringsFor(200)` comments are load-bearing -
 * applyDetailRings writes the live ring into these fields at boot, and a
 * mismatch between the literal and the ring table means the first frames and
 * the steady state draw different distances.
 * How to change safely: every field of ScatterKindTuning (scatterKinds.ts)
 * must be present for all four kinds; `densityByLayer` keys are
 * config/materials MatIds and a missing key reads as 0 (the kind avoids that
 * layer). */
import type { ScatterKindTuning, TreeSpecies, TreeSpeciesTuning } from './scatterKinds';

export const TREE_SPECIES_TUNING: Record<TreeSpecies, TreeSpeciesTuning> = {
  // birch: moist valley floors, the lowest of the three.
  birch: {
    altOffsetM: -60,
    altRampM: 90,
    moistureLo: 0.42,
    moistureHi: 0.72,
    curvatureMax: 1,
    weight: 1,
    leafGain: 1.45
  },
  // pine: drier ground and the high ground above the birch band.
  pine: {
    altOffsetM: 60,
    altRampM: 110,
    moistureLo: 0.15,
    moistureHi: 0.45,
    curvatureMax: 1,
    weight: 0.9,
    leafGain: 1.25
  },
  // broadleaf: low, sheltered hollows and benches only.
  broadleaf: {
    altOffsetM: -140,
    altRampM: 80,
    moistureLo: 0.38,
    moistureHi: 0.68,
    curvatureMax: 0.15,
    weight: 0.8,
    leafGain: 1.45
  }
};

export const ROCK_TUNING: ScatterKindTuning = {
  cellM: 8,
  maxPerCell: 6, // rubble fields on slopes (GROUND_SOIL_V1.rubble)
  drawM: 200, // = detailRings ringsFor(200).rockDrawM
  lodM: 120, // = detailRings ringsFor(200).rockLodM
  lodCrossfadeM: 0, // rocks dissolve at the draw edge, not between LOD forms
  fadeM: 30,
  maxInstances: 6000,
  cellBudgetMs: 3,
  cellsPerFrame: 12,
  nearSyncM: 150,
  queueCells: 256,
  /* 0.35: sunk a third of its own height, so the root is under the surface
   * but the rock still reads as sitting ON the ground. */
  sinkFrac: 0.35,
  scaleMin: 0.35,
  scaleMax: 2.2,
  minAcrossM: 0.25,
  crumbCutoffM: 40,
  crumbAcrossM: 0.6,
  tiltMaxDeg: 30, // a slab lies on its slope, it does not hover over it
  /* 'scree': rocks like the steep ground, so the flat pair below is unused
   * (kept at harmless values rather than made optional, so the rule never has
   * to branch on `undefined`). */
  slopePref: 'scree',
  slopeFlatDeg: 0,
  slopeCapDeg: 90,
  vegMinWeight: 0,
  vegRampWeight: 0,
  moistureLo: 0,
  moistureHi: 0,
  slopeMinDeg: 8,
  slopeRampDeg: 22,
  slopeMaxDeg: 55,
  clusterWavelengthM: 28,
  clusterLo: 0.45,
  clusterHi: 0.75,
  clusterFloor: 0.25,
  clusterGain: 1.5,
  clusterWarpM: 0,
  clusterWarpGain: 0,
  // The scree family owns the density; soil and forest floor only get the
  // occasional stray boulder (TERRAIN_GUIDE 16 item 2).
  densityByLayer: {
    gravel: 1,
    rock: 0.8,
    cliff_rock: 0.6,
    grass_ground: 0.08,
    forest_floor: 0.05,
  },
  tintMin: 0.85,
  tintSpan: 0.3,
};

export const BUSH_TUNING: ScatterKindTuning = {
  /* The SAME 8 m grid as the rocks (TERRAIN_GUIDE 15: "a cell's integer coords +
   * seed hash decide what grows there"), its own hash stream, so a bush never
   * nudges a rock out of its cell. */
  cellM: 8,
  maxPerCell: 3,
  /* The mesh stops at `lodM` and the baked 2-quad card carries the shrub to
   * `drawM`, dissolving over `lodCrossfadeM` metres and then out over the last
   * `fadeM`. applyDetailRings writes these from the live ring, so they must
   * match ringsFor(200). */
  drawM: 200, // = detailRings ringsFor(200).bushDrawM
  lodM: 60, // = detailRings ringsFor(200).bushLodM
  lodCrossfadeM: 20, // = detailRings ringsFor(200).bushLodCrossfadeM
  fadeM: 60, // = detailRings ringsFor(200).bushFadeM
  maxInstances: 9000,
  cellBudgetMs: 3,
  cellsPerFrame: 12,
  nearSyncM: 150,
  queueCells: 256,
  /* A shrub's root crown is a mat of twigs, not a point: 6 % of its own height
   * under the surface is enough to kill the "sitting on glass" look. */
  sinkFrac: 0.06,
  /* 0.9-2.0 m. At 0.5 a shrub was a 0.5 m tuft the same size as the grass
   * around it, which read as "nothing there" even when it drew. */
  scaleMin: 0.9,
  scaleMax: 2.0,
  minAcrossM: 0.35,
  crumbCutoffM: 40, // = detailRings ringsFor(200).bushCrumbM
  crumbAcrossM: 0.6,
  tiltMaxDeg: 4,
  /* 'flat': the brief's "slope < 25 deg", with the last 9 deg ramped out so a
   * stand does not end on a hard line at the 25 deg contour. */
  slopePref: 'flat',
  slopeFlatDeg: 16,
  slopeCapDeg: 25,
  slopeMinDeg: 0,
  slopeRampDeg: 1,
  slopeMaxDeg: 25,
  /* "grass_ground + forest_floor weight > 0.4", ramped by 0.1 so the
   * edge is a meadow edge and not a cut-out. */
  vegMinWeight: 0.4,
  vegRampWeight: 0.1,
  /* "moisture high": the splat's own wetness field. 0.35 is the dry end of what
   * the grass layers tolerate here, 0.6 is where the forest floor starts. */
  moistureLo: 0.35,
  moistureHi: 0.6,
  /* The brief's clump: smoothstep(0.45, 0.7) on a 40 m field. The floor is NOT 0
   * (a "from nothing to full" floor would put the whole 40 m field outside the
   * core at zero, which reads as shrub islands in a blank lawn); 0.15 leaves
   * scattered singles between the groups. */
  clusterWavelengthM: 40,
  clusterLo: 0.45,
  clusterHi: 0.7,
  clusterFloor: 0.15,
  clusterGain: 0.85,
  clusterWarpM: 0,
  clusterWarpGain: 0,
  /* Affinities, not probabilities: `densityAt` is (affinity x gates x clump), so
   * these are what set the SPACING. Pushing the meadow affinity to 1.0 makes the
   * rule SATURATE: every one of the cell's candidates lands, which is the hedge
   * scan measured at 218 shrubs per 60 m disc (flora.test.ts pins the headroom).
   * 0.65 is +30 % on the first signed-off value without saturating; it is the
   * slider to push if the gate shots still read sparse - not `cellM`, which
   * would move every rock and bush. */
  densityByLayer: {
    grass_ground: 0.65,
    forest_floor: 0.52,
    dirt: 0.1
  },
  tintMin: 0.8,
  tintSpan: 0.4
};

export const TREE_TUNING: ScatterKindTuning = {
  /* 12 m cells, three candidates each: a full-density cell is then one tree per
   * 48 m2 (~7 m spacing). At two per cell the grove shot still read as scattered
   * trees with the sward visible between every crown; ~7 m is where 5-8 m crowns
   * start to overlap from inside the stand ("raise the grove density until you
   * do not see bare ground between crowns at 20-40 m"). The 200 m grove mask
   * below still decides WHERE, so open ground stays open. */
  cellM: 12,
  maxPerCell: 3,
  drawM: 800, // = detailRings ringsFor(200).treeDrawM
  lodM: 80, // = detailRings ringsFor(200).treeLodM
  lodCrossfadeM: 0, // treeSystem owns its mesh/impostor hand-off, not cellStream
  /* 40 m, was 150. Inside this band a tree packs into BOTH draws (cellStream's
   * crossfade), so the band costs mesh triangles twice: at 150 m the ring
   * 80-230 m alone was ~1900 generated trees. With the mip-aware alpha cut
   * (lib/cutout.glsl) the wide band is no longer needed to hide the switch. */
  fadeM: 40, // = detailRings ringsFor(200).treeFadeM
  /* A billboard is ONE quad (2 tris, impostorBake.billboardGeometry), so the far
   * field is cheap and the cap mostly buys silhouette. The mesh buckets are the
   * expensive ones (a variant is ~1.7 k tris) and they only hold what is inside
   * `lodM` (+ the crossfade band).
   * 9000, was 7000: the impostor now draws to 2 km (detailRings treeDrawM), and
   * the stream packs nearest-first, so a bigger cap is what lets the far ring
   * fill at all where the near field is sparse; where the near field is dense
   * the cap simply runs out and the field thins. */
  maxInstances: 9000,
  cellBudgetMs: 3,
  cellsPerFrame: 12,
  nearSyncM: 150,
  queueCells: 256,
  /* A tree grows ON the ground; its root plate is a few centimetres, so 4 % of a
   * 12 m tree (0.5 m) is enough to hide the trunk's cut base. */
  sinkFrac: 0.04,
  /* 0.95, was 0.7: at 0.7 the small end of the distribution grew 2-3 m "trees"
   * in a meadow, which are shrubs, and a stand of them reads as scattered sticks
   * rather than a wood. */
  scaleMin: 0.95,
  scaleMax: 1.6,
  /* A tree is never a twig: below 1.5 m across a "tree" is a shrub, and the
   * shrub kind already covers that size. */
  minAcrossM: 1.5,
  crumbCutoffM: 120, // = detailRings ringsFor(200).treeCrumbM
  crumbAcrossM: 2.5,
  tiltMaxDeg: 5,
  /* 'flat' with the brief's "slope < 30 deg" as the hard reject. */
  slopePref: 'flat',
  slopeFlatDeg: 22,
  slopeCapDeg: 30,
  slopeMinDeg: 0,
  slopeRampDeg: 1,
  slopeMaxDeg: 30,
  vegMinWeight: 0.3,
  vegRampWeight: 0.12,
  /* "valleys/moist": the kind-level wetness floor under which no tree roots at
   * all, whatever species would qualify. */
  moistureLo: 0.28,
  moistureHi: 0.5,
  /* The grove field ("grove noise, 200 m wavelength"). Floor 0: most of
   * the world is open ground, and trees come in stands. */
  clusterWavelengthM: 200,
  clusterLo: 0.45,
  /* Wider stands with a denser core: hi 0.62 -> 0.55 makes every grove bigger,
   * gain 1.15 -> 1.35 pushes a grove's centre to full density instead of ~0.7. */
  clusterHi: 0.55,
  clusterFloor: 0,
  clusterGain: 1.35,
  /* 30 m, 85 %: the short field is what breaks the row. */
  clusterWarpM: 30,
  clusterWarpGain: 0.85,
  /* Trees root in the two green layers; `dirt` keeps the occasional lone tree on
   * a track-side bank, and scree/cliff/snow/sand have no entry, so 0. */
  densityByLayer: {
    grass_ground: 0.62,
    forest_floor: 0.9,
    dirt: 0.06
  },
  tintMin: 0.85,
  tintSpan: 0.3
};

/* A palm is a TREE for the renderer (same shader, same stream, LOD1 instead of
 * an impostor), but it is its own kind here: its home is the shore band, which
 * every other kind's gate refuses. */
export const PALM_TUNING: ScatterKindTuning = {
  /* 8 m cells x 3 candidates: a kept cell holds 2-3 palms within ~8 m and the
   * clump field still chains several cells into a 2-5 stand. It was 5 until the
   * aerial shore shot: a palm's crown is ~7 m across, so five trunks in one 8 m
   * cell drew as a single mass of fronds with no sky between them, which reads
   * as one impossible plant. At the tree's 12 m the same three would spread
   * into a row. */
  cellM: 8,
  maxPerCell: 3,
  /* Same distances as the tree kind (applyDetailRings writes the ring values
   * into both): a palm is the same height class, so it must not appear or vanish
   * on a different ring edge than a pine next to it. */
  drawM: 2000, // = detailRings ringsFor(200).treeDrawM
  lodM: 80, // = detailRings ringsFor(200).treeLodM
  lodCrossfadeM: 0, // palmSystem owns its own hand-off, like the trees
  fadeM: 40, // = detailRings ringsFor(200).treeFadeM
  /* The coast is a thin band, so a few hundred palms fill every shore the camera
   * can see; the cap also keeps the shore from out-packing the groves. */
  maxInstances: 900,
  cellBudgetMs: 1.5,
  cellsPerFrame: 6,
  nearSyncM: 150,
  queueCells: 256,
  sinkFrac: 0.05,
  scaleMin: 0.8,
  scaleMax: 1.3,
  /* A palm crown is ~5 m across; below 1.6 m across it is a seedling, and the
   * crumb rule keeps those from dotting the beach. */
  minAcrossM: 1.6,
  crumbCutoffM: 120, // = detailRings ringsFor(200).treeCrumbM
  crumbAcrossM: 2.5,
  /* The lean PLAN asks for ("toward the sea"): the instance tilt follows the
   * downhill, and on a shore the downhill IS the sea. 8 deg is the most a trunk
   * can claim without looking fallen; the geometry's own `leanM` arch does the rest. */
  tiltMaxDeg: 8,
  slopePref: 'flat',
  slopeFlatDeg: 12,
  slopeCapDeg: 22,
  slopeMinDeg: 0,
  slopeRampDeg: 1,
  slopeMaxDeg: 22,
  /* No green-layer gate and no wetness gate: a palm roots in dry sand, and the
   * shore band is what qualifies the ground (see `densityByLayer`). */
  vegMinWeight: 0,
  vegRampWeight: 0,
  /* The palm's home IS the sand the shared shore gate refuses, so this kind
   * lowers that gate for itself (world/scatter/scatter.ts `densityWith`). The
   * wash below `shoreFootM` stays bare; full shore gate by `shoreTopM`, which is
   * where the seed-7 beach starts to slope inland. */
  shoreFootM: 0.35,
  shoreTopM: 0.9,
  moistureLo: 0,
  moistureHi: 0,
  /* Clusters, not a lawn: floor 0 means most of the coast gets NO palm at all,
   * and where the 45 m field is high a whole cell fills. */
  clusterWavelengthM: 45,
  clusterLo: 0.42,
  clusterHi: 0.6,
  clusterFloor: 0,
  clusterGain: 1,
  clusterWarpM: 0,
  clusterWarpGain: 0,
  /* The shore band IS the habitat: `sand` is painted only between
   * WATER_V1.shore.sandFootM/sandTopM, so an affinity for it is the CPU's version
   * of "within ~60 m of the waterline" without a distance search. Gravel berms
   * and the grass line at the back of the beach take the smaller shares. */
  densityByLayer: {
    sand: 0.7,
    gravel: 0.45,
    grass_ground: 0.3,
    dirt: 0.12
  },
  tintMin: 0.85,
  tintSpan: 0.3
};
