/* scatter.ts - ground-cover scatter knobs: where rocks may sit, how many,
 * how big, how far they draw.
 *
 * Purpose: one typed home for every number the scatter rules read
 * (world/scatter/scatter.ts) and the streaming renderer (render/scatter/) needs.
 * Nothing in the scatter code carries a literal; the debug GUI edits these
 * objects live, so a shot and a tuned look are the same numbers.
 * Layout: the per-kind SHAPE and the world-identity constants (TREE_SPECIES,
 * VEGETATION_LAYERS) are in scatterKinds.ts; the four kind tables and the
 * species bands are in scatterKindValues.ts; this file is the cross-kind
 * tuning interface and its values.
 *
 * Model (TERRAIN_GUIDE 15/16): the world is a grid of `cellM` squares; a cell's
 * integer coords + the world seed decide what grows in it, so the same place has
 * the same rocks forever and NOTHING is stored. Density comes from the same
 * splat inputs the ground shader uses, so a rock sits on scree, not on a wall.
 *
 * Units: metres, seconds, degrees, radians.
 *
 * How to change safely:
 * - `cellM` x `maxPerCell` is the instance cost per unit area. Halving `cellM`
 *   quadruples instances; check `info().scatter.instances` and the 3060 bench
 *   after moving either.
 * - `slopeMinDeg`/`slopeRampDeg` are the "flat meadow gets almost none" gate.
 *   They must stay ABOVE the slope where the splat rules still pick grass, or
 *   rocks march onto the meadow (the exact artifact the gate exists to stop).
 * - `drawM` must stay >= the LOD1 switch (`lodM`) + `fadeM`, or a rock pops
 *   instead of dissolving.
 * - `densityByLayer` keys are config/materials `MatId`s; the value is that
 *   layer's share of the winner's weight times its rockiness. Adding a material
 *   means deciding here whether rocks like it - a missing key reads as 0. */
import type { ScatterSwitches } from './scatterSwitches';
import type { ScatterKindTuning, TreeSpecies, TreeSpeciesTuning } from './scatterKinds';
import {
  TREE_SPECIES_TUNING,
  ROCK_TUNING,
  BUSH_TUNING,
  TREE_TUNING,
  PALM_TUNING
} from './scatterKindValues';

export interface ScatterTuning extends ScatterSwitches {
  /** Top-facing moss: albedo mixes toward the grass layer's colour on faces
   * whose world normal is above `mossUpLo`..`mossUpHi`. */
  mossAmount: number;
  mossUpLo: number;
  mossUpHi: number;
  /** Rock albedo toward its own Rec.709 luma. Every CC0 scan set we
   * measured is brown (warmth 0.28-0.58), so bare rock read as orange
   * sandstone; this is what takes the hue out. 0.85 leaves the grain and the
   * per-instance variation but no hue; the first number tried was 0.5,
   * which on a 0.20-luma brown scan still reads brown. */
  greyMix: number;
  /** Brightness after the grey mix: 0.8 stops the rock sitting lighter than the
   * dark mossy ground it stands on. */
  greyGain: number;
  /** The shrub LOOK (the three shapes are presets in render/scatter/bushAssets.ts).
   * `bushSwayMps` is how far the top of a 1 m shrub leans, in metres, per m/s of
   * wind; `bushSwayRate` the speed of its own back-and-forth; `bushDryMix` the cap
   * on the dry FIELD's straw pull - the R1e grass rule, so a dry bank grows dry
   * shrubs and four tan blobs never replace a meadow. */
  bushSwayMps: number;
  bushSwayRate: number;
  bushDryMix: number;
  /** Build and draw the shrubs at all. Read ONCE at boot (the shrub library
   * and its buckets are created there), so the GUI needs a reload to take
   * effect. The first "nothing ever drew" was in cellStream, not here -
   * `bucket()` built the mesh but never did `group.add()` on it, so every bucket
   * had `mesh.parent === null` and three.js never saw it (the same missing line hid
   * the rocks after the stream refactor). `cellStream.test.ts` pins the membership. */
  bushEnabled: boolean;
  /** Build and draw the trees at all. Read ONCE at boot like `bushEnabled`
   * (the species library and its impostor atlas are built there), so the GUI
   * needs a reload to take effect. */
  treeEnabled: boolean;
  /** Build and draw the palms at all (coastal only). Read ONCE at
   * boot like `treeEnabled`: the two palm meshes and their frond sprite are
   * generated there. */
  palmsEnabled: boolean;
  /** The band above sea level a palm roots in, metres ("altitude
   * 1.5-25 m"). The brief's 1.5 m floor was written before this world fixed sea
   * level at 0 m: the sand the
   * splat paints (WATER_V1.shore.sandFootM/sandTopM = 1.5-4 m above sea) covers a
   * beach whose flat is 0.95 m on seed 7, so a 1.5 m floor refuses the whole beach.
   * The floor here is therefore the WASH line, and `palm.shoreFootM` lowers the
   * shared shore gate for this kind only - the other kinds stay off the sand.
   * `palmAltMaxM` is where the coast stops being a coast; both edges ramp over
   * `palmAltRampM` so a palm stand ends on a scatter, not a line. */
  palmAltMinM: number;
  palmAltMaxM: number;
  palmAltRampM: number;
  /** The treeline in metres above sea level ("~400 m"). A species cuts
   * off at `treelineM + altOffsetM`, so this one number moves the forest edge on
   * every slope without re-tuning the bands. */
  treelineM: number;
  /** Trunk bend: the lean at the TIP in metres, per m/s of local wind, for a tree
   * of its OWN height ("trunk bend ~ height^2"): the displacement is
   * `treeBendMps * wind * (h/H)^2 * H`, so the root never moves. */
  treeBendMps: number;
  /** The long sway's rate (1/s). A trunk is heavy: it rocks several times slower
   * than a shrub's twigs (`bushSwayRate` 1.8). */
  treeSwayRate: number;
  /** Leaf flutter amplitude as a fraction of the tree's own height: the crown
   * shivers on top of the trunk's rock instead of doubling it. */
  treeFlutter: number;
  /** Cap on the dry FIELD's straw pull on a crown - the grass and shrub rule, so a
   * dry hillside yellowing its trees also yellowing its sward. */
  treeDryMix: number;
  /** Multiplier on every species' flat bark colour ("a slight
   * bark albedo lift"). Applied once, at boot, where the colour is written into the
   * geometry, so the mesh and the impostor bake cannot disagree. */
  treeBarkGain: number;
  /** Ground mark under a tree ("a tree standing in sun with no
   * shadow reads fake"). This renderer has NO shadow map - the world's only
   * shadows are the grass's root AO and the rock's contact darkening - so a tree
   * carries its own mark: a third geometry part (`aPart` 2, treeAssets.ts) laid
   * flat at the tree's base height, pushed down-sun, dithered by the shared
   * `dissolve()`, and faded out inside `treeShadowNearM` where a dither pattern
   * would be visible. A projected ellipse would need the height field on the GPU
   * to follow the ground, which the scatter shaders do not have (only a CDLOD
   * node's own lattice); the short, trunk-weighted blob is the version that
   * cannot float over a slope. */
  /** Ellipse radius as a multiple of the tree's own height. */
  treeShadowRadius: number;
  /** How far the ellipse centre moves away from the sun, as a multiple of height. */
  treeShadowSun: number;
  /** Peak darkness at the trunk, scaled by the key light (0 at night). */
  treeShadowStrength: number;
  /** Height of the ellipse above the planted base (m): the sward's top, so the
   * mark lands on the grass instead of under it. */
  treeShadowLiftM: number;
  /** Inside this camera distance (m) the mark fades out. */
  treeShadowNearM: number;
  /** The mark's albedo (linear RGB). The fragment shades it with the key light
   * removed, so this is the SURFACE the shadow falls on, not a darkness. */
  treeMarkAlbedo: readonly [number, number, number];
  /** The same mark with the beach's own surface colour (palms). */
  palmMarkAlbedo: readonly [number, number, number];
  /** The palm's own mark SHAPE. A palm's shade is a crown at the top of a
   * bare trunk, so the blob has to sit almost under the crown: the tree's 0.16 h
   * push left a dark ellipse detached from every palm on flat sand (the shore
   * fly-over shot), which reads as a hole in the beach rather than a shadow. It
   * is also weaker, because bleached sand at a low sun is bright and a
   * full-strength blob reads as a puddle. */
  palmShadowRadius: number;
  palmShadowSun: number;
  palmShadowStrength: number;
  /** A beach has no sward to land on, so the palm's mark sits on the sand itself
   * (the tree's 0.35 m lift only floats it over a dune). */
  palmShadowLiftM: number;
  /** Per-species gates and shares, keyed by TREE_SPECIES. */
  treeSpecies: Record<TreeSpecies, TreeSpeciesTuning>;
  /** Reveal ramp seconds (scatter.ts `I_BIRTH`): when a cell LANDS in a stream
   * late - a rebuild only happens every `rebuildDistM` metres, the per-kind
   * instance cap shifts, an evicted cell re-lands - its bushes would otherwise
   * appear at full strength in one frame. `seam_gate` measured that pop as a
   * 3.6 region-step at the first rebuild after standing (the walk-through bush
   * pop the user reported). The vertex shader (lib/vegReveal.glsl) ramps `keep`
   * from the landing time over this window, so a late arrival dithers in.
   * 0.35 s: under the ~0.5 s the seam harness settles between steps, and short
   * enough to read as nothing while walking. 0 = off. */
  revealS: number;
  rock: ScatterKindTuning;
  /** The shrubs: the same cell grid and the same streaming, the opposite rules
   * (green layers, gentle ground, damp) and a two-quad card instead of a
   * decimated scan past `lodM`. */
  bush: ScatterKindTuning;
  /** The trees: the same cell stream, one candidate per cell, the generated mesh
   * to `lodM` and an 8-view impostor billboard to `drawM` (TERRAIN_GUIDE 15:
   * "trees 0-2 km, impostors past ~300 m"). */
  tree: ScatterKindTuning;
  /** The coastal palms. Same stream, shader and LOD machinery as `tree`, its
   * own density rule (world/scatter/palms.ts) and its own mesh generator
   * (render/scatter/palm.ts). */
  palm: ScatterKindTuning;
}

export const SCATTER_V1: ScatterTuning = {
  resampleGen: 0,
  enabled: true,
  testPatchM: 60,
  settleM: 60,
  rebuildDistM: 2,
  rebuildTurnDeg: 10,
  revealS: 0.35,
  /* 0.6 with a wider band (was 0.65 on 0.55-0.85): the band is what made moss
   * look weak - a top face on a tilted rock rarely reaches n.y 0.85, so most
   * faces sat under the ramp. Widening it beats raising the amount. */
  mossAmount: 0.6,
  mossUpLo: 0.4,
  mossUpHi: 0.7,
  /* The scan's own hue, not a flat grey. An early pass pushed this to 0.85/0.8
   * to kill the "brown gravel" look, and review called the result near-BLACK:
   * at 0.85 a brown scan (0.35, 0.25, 0.15) becomes a neutral 0.27 grey, x 0.8
   * gain takes it to 0.22, and the dawn key plus the moss band leaves a dark
   * pebble next to a bright sward. 0.6 keeps the sets consistent with each
   * other, 1.0 gain stops the darkening. Both stay GUI sliders. */
  greyMix: 0.82,
  greyGain: 1.2,
  bushSwayMps: 0.006,
  bushSwayRate: 1.8,
  bushDryMix: 0.5,
  bushEnabled: true,
  /* Trees are the far silhouette, so they draw far. The 200 m grove mask in
   * the tree kind is what turns an even sprinkle into groves and open ground
   * instead of a plantation; what happens INSIDE a grove (12 m cells, two
   * candidates each) was raised after a grove shot still showed bare ground
   * between crowns. */
  treeEnabled: true,
  palmsEnabled: true,
  palmAltMinM: 0.35,
  palmAltMaxM: 25,
  palmAltRampM: 0.55,
  treelineM: 400,
  /* 0.0016 m of tip lean per m/s per own height: a 12 m birch in 10 m/s wind tips
   * 0.19 m, about 1 deg - visible, not cartoonish. (The shrub's 0.006 is per METRE
   * of height, which on a 12 m tree would be 2 m of sway.) */
  treeBendMps: 0.0016,
  treeSwayRate: 0.35,
  treeFlutter: 0.012,
  /* 0.12, was 0.4: the meadow's dry-field tint is straw-yellow, and
   * at 0.4 a crown pulled the full amount and turned into dead grass. A tree is
   * not a tuft - it keeps its own colour and only hints at the soil it roots
   * in. */
  treeDryMix: 0.12,
  treeBarkGain: 1.35,
  /* A canopy is roughly 0.3 x the height wide, so the mark is a little wider than
   * the crown silhouette (0.36) and sits 0.16 h down-sun: enough to say which way
   * the light comes from without a long quad that would float over a slope.
   *
   * `LiftM` puts the ellipse at the TOP of the sward rather than on the soil: the
   * shadow of a canopy falls on the grass, and a mark at ground height is simply
   * hidden under it (the first version drew at ground height and was invisible).
   * Lifting it above the tallest blade would float over the ground. */
  treeShadowRadius: 0.36,
  treeShadowSun: 0.16,
  treeShadowStrength: 0.55,
  treeShadowLiftM: 0.35,
  /* 8 m, not 12: at 12 the trees you can walk up to had no mark at all, which is
   * exactly the frame review called fake. Inside this radius the dither that
   * carries the ellipse's edge would be the thing you see. */
  treeShadowNearM: 8,
  /* The mark's own albedo, per kind: the shade under a tree is the MOSS layer
   * (there is grass to shade), the shade under a palm is BLEACHED SAND - the same
   * expression with the sun switched off, only the surface swapped. A palm on a
   * beach with the moss value punched a dark green-brown hole in the sand
   * (the shore fly-over shot). Linear, like every other colour here. */
  treeMarkAlbedo: [0.055, 0.085, 0.045],
  palmMarkAlbedo: [0.62, 0.5, 0.33],
  /* The tree's mark is a shade on MOSS, which is already dark; the same albedo on
   * bleached sand at a low sun was a black oil-slick ellipse on the beach
   * (the shore fly-over shot). Brighter surface, weaker darkness, and a smaller
   * blob: a palm's shade is the crown's footprint, and an ellipse wider than the
   * crown reads as a hole next to the trunk, not under it. */
  palmShadowRadius: 0.17,
  palmShadowSun: 0.04,
  palmShadowStrength: 0.15,
  palmShadowLiftM: 0.05,
  treeSpecies: TREE_SPECIES_TUNING,
  rock: ROCK_TUNING,
  bush: BUSH_TUNING,
  tree: TREE_TUNING,
  palm: PALM_TUNING
};
