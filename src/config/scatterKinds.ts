/* scatterKinds.ts - the TYPES and world-identity constants of ground cover:
 * what one scatter kind (rock, bush, tree, palm) is tunable in, and the tree
 * species list.
 * Purpose: `config/scatter.ts` owns the numbers; this file owns the shape of
 * those numbers, so a kind's tuning object can be built and read without
 * pulling the whole value table.
 * Outputs: ScatterKindTuning, TreeSpeciesTuning, VEGETATION_LAYERS,
 * TREE_SPECIES / TreeSpecies.
 * Invariants: TREE_SPECIES order IS the species index the instance record
 * carries - it belongs to the world's identity, inserting a species
 * re-assigns every grove planted before it. The two readonly layer lists are
 * gates the density rules read, not display lists.
 * How to change safely: a new field on ScatterKindTuning must be given a
 * value for ALL FOUR kinds in scatterKindValues.ts (TS enforces it); a new
 * species must also be added to the sprite/bake tables in
 * render/scatter/treeAssets.ts or the grove will skip it. */
import type { MatId } from './materials';

/** One scatter kind (rock, bush, tree): the same cell grid and the same stream, a
 * different density rule, model library and LOD form. */
export interface ScatterKindTuning {
  /** A famous view: nothing of this kind within `r` metres of it (world/grove.ts sets it). */
  clear?: { readonly x: number; readonly z: number; readonly r: number } | null;
  /** Grid cell edge in metres. The placement hash is per cell, so this is also
   * the smallest distance between two rocks of this kind. */
  cellM: number;
  /** Candidate positions hashed per cell (each kept with probability `d`). */
  maxPerCell: number;
  /** Draw distance in metres: cells further out are not generated at all. */
  drawM: number;
  /** Beyond this camera distance an instance draws the LOD1 mesh. */
  lodM: number;
  /** Width in metres of the LOD hand-over band: inside `[lodM, lodM + this]` a
   * record is packed into BOTH draws and the two forms dither against each other.
   * 0 where there is nothing to dissolve (rocks: their dissolve is the draw edge;
   * trees and palms run their own impostor system and never read this). */
  lodCrossfadeM: number;
  /** The last `fadeM` metres before `drawM` dither-dissolve to nothing. */
  fadeM: number;
  /** Total instances across all models/LODs. The pre-allocation cap. */
  maxInstances: number;
  /** Generation budget per frame, milliseconds. A cell costs 0.04-0.06 ms of
   * height-field samples on this box, so 3 ms is 50-75 cells: the region around
   * the camera fills in about a second and no single frame hitches. */
  cellBudgetMs: number;
  /** New cells generated per rebuild no matter what the clock says (the progress
   * floor). A pure time budget cannot make progress when the CPU is saturated:
   * under SwiftShader 3 ms of deadline bought 1-2 cells, so the 60 m ring the shot
   * harness waits for took minutes. 12 cells is 0.6 ms of real work on a 3060. */
  cellsPerFrame: number;
  /** Cells whose centre is within this many metres of the camera are generated
   * SYNCHRONOUSLY on the main thread even when a veg worker is wired - the near
   * ring must be complete every frame, so it may never wait on a queue. Only
   * cells beyond it go to the worker and may arrive late. */
  nearSyncM: number;
  /** How many cells of this kind may be in the veg worker's queue at once. A
   * tiny cap serializes the round-trip: after each small batch lands, the walk
   * asks for a few new cells, so the worker runs 1-2-cell tasks and the flight's
   * 800 m tree ring (12k cells) needs a minute. 256 keeps two worker slots busy
   * with ~110 ms batches. */
  queueCells: number;
  /** How far the rock is pushed into the ground, as a fraction of its own
   * height: the root is never a point on a triangle. */
  sinkFrac: number;
  /** Instance scale range, in multiples of the model's own size; the
   * distribution is `rng()^3`, so most rocks are at the small end and a few are
   * `scaleMax` x the model. The models themselves span 0.36-4.2 m across, so
   * this range alone cannot say "no crumbs": `minAcrossM` is the physical floor
   * that binds per model. */
  scaleMin: number;
  scaleMax: number;
  /** Hard floor on the instance's width across, metres. The scale draw is
   * clamped up to this, so no rock is ever a pebble-sized speck - nothing is
   * allowed below a quarter metre across. */
  minAcrossM: number;
  /** Past this distance (m) the instances under `crumbAcrossM` across are not
   * packed: at 40 m a 0.5 m rock is a few pixels, and dots read as dirt noise
   * rather than stones. */
  crumbCutoffM: number;
  crumbAcrossM: number;
  /** Max lean toward the downhill direction, degrees. */
  tiltMaxDeg: number;
  /** Which side of the slope the kind likes.
   * 'scree' (rocks): 0 density below `slopeMinDeg`, full above `slopeRampDeg`,
   *   hard reject above `slopeMaxDeg` - the "flat meadow gets almost none" gate.
   * 'flat' (bushes): full below `slopeFlatDeg`, gone at `slopeCapDeg`, which
   *   is also the hard reject. A shrub on 30 deg scree is a rock's home, not its
   *   own (TERRAIN_GUIDE 15: "moss in hollows, grass on gentle ground"). */
  slopePref: 'scree' | 'flat';
  /** 'flat' only: full density up to this slope, none at `slopeCapDeg` (deg). */
  slopeFlatDeg: number;
  slopeCapDeg: number;
  /** The slope gate for 'scree': 0 density below `slopeMinDeg`, full above
   * `slopeRampDeg` (the splat's own scree band starts around 20 deg). */
  slopeMinDeg: number;
  slopeRampDeg: number;
  /** No instance glued to a cliff face above this slope (deg). */
  slopeMaxDeg: number;
  /** The shrub gate: the shrubs only grow where the GREEN layers win, so the
   * combined weight of the `densityByLayer` entries that are vegetation-bearing
   * must reach this (`vegRampWeight` is the ramp half-width). 0 disables it. */
  vegMinWeight: number;
  vegRampWeight: number;
  /** The shared shore gate is `WATER_V1.shore.vegFootM..vegTopM` above the
   * sea, which keeps every kind off the beach. A kind that LIVES on the beach
   * (palms) overrides both edges here; absent = the shared shore band. Lower
   * it only together with a `densityByLayer` entry for the shore layers, or the
   * kind will grow in the water. */
  shoreFootM?: number;
  shoreTopM?: number;
  /** The splat's own moisture field (0..1) ramps the density in over
   * `moistureLo..moistureHi`. `moistureHi <= moistureLo` disables it (rocks
   * do not care whether the ground is damp). */
  moistureLo: number;
  moistureHi: number;
  /** Cluster mask wavelength (metres) and its ramp: density is multiplied by
   * `floor + gain * smoothstep(lo, hi, noise)`, which is what turns an even
   * sprinkle into groups and leave-behinds. */
  clusterWavelengthM: number;
  clusterLo: number;
  clusterHi: number;
  clusterFloor: number;
  clusterGain: number;
  /** A grove front is an isoline of one smooth noise, and at 200 m an isoline
   * over flat ground is a STRAIGHT LINE, so trees arrive in a row along it.
   * This adds a second, short field (wavelength `clusterWarpM`, ~30 m) that
   * multiplies the mask down toward `1 - clusterWarpGain` in its low places:
   * the front becomes the intersection of two contours, and inside a grove you
   * get clumps and leave-behinds instead of an even plantation. 0 disables it,
   * which is what rocks and shrubs keep (their look is already signed off). */
  clusterWarpM: number;
  clusterWarpGain: number;
  /** Rockiness / shrubbiness per ground material (its splat weight is the
   * multiplier). A missing key reads as 0, i.e. this kind avoids that layer. */
  densityByLayer: Partial<Record<MatId, number>>;
  /** Albedo gain range: `tintMin + tintSpan * rng()`, per instance. */
  tintMin: number;
  tintSpan: number;
}

/** The vegetation-bearing layers a bush may root in: the gate sums these
 * layers' splat weights and compares to `vegMinWeight`. Rocks leave it alone
 * (`vegMinWeight` 0), because their gate is the scree family instead. */
export const VEGETATION_LAYERS: readonly MatId[] = ['grass_ground', 'forest_floor'];

/** The tree species. The order IS the species index the instance record
 * carries, so it belongs to the world's identity: inserting a species
 * re-assigns every grove planted before it. */
export const TREE_SPECIES = ['birch', 'pine', 'broadleaf'] as const;
export type TreeSpecies = (typeof TREE_SPECIES)[number];

/** One species' share of a grove ("pine higher/drier, birch moist valleys,
 * broadleaf low and sheltered"). Every field is a GATE on the splat query
 * the cell already paid for - altitude, wetness, curvature - so a species
 * boundary is a line on the same fields the ground is painted from, never a fourth
 * noise field that can drift away from the look of the land. */
export interface TreeSpeciesTuning {
  /** This species' treeline, as an OFFSET (m) from `SCATTER_V1.treelineM`: pine
   * climbs above the line (+60), broadleaf stops well below it (-140). One slider
   * moves the whole forest edge and keeps the species in order. */
  altOffsetM: number;
  /** The ramp width (m) below that line over which the species thins out, so the
   * treeline is a band of scattered trunks and not a wall. */
  altRampM: number;
  /** The species' own wetness band (the splat's moisture 0..1), ramped IN: pine
   * starts at 0.15 because it tolerates dry ground, birch only at 0.42. */
  moistureLo: number;
  moistureHi: number;
  /** Shelter: the highest curvature (crest = +1) this species roots on. Broadleaf
   * takes hollows and benches only; 1 means the species does not care. */
  curvatureMax: number;
  /** Relative share where two or three species qualify at once. */
  weight: number;
  /** Byte-space (sRGB) gain on this species' leaf sprite, applied to the decoded
   * pixels in render/scatter/treeAssets.ts. The sprites ez-tree ships average
   * (95,125,54) sRGB, which under our ACES curve and the dawn key reads as straw,
   * not canopy: the target is an average of ~(140,175,80). 1.45 on the two
   * broadleaf sprites lands there; pine stays a third darker on purpose, because
   * a spruce is not a birch. */
  leafGain: number;
}
