/* config/habitat/assets.ts - the asset registry: slot -> what draws it
 * (docs/G13_HABITAT.md 3b, "every model swappable").
 * Purpose: a composition layer names a SLOT ("swardGrass", "trailDirt"), never
 * a mesh, a species id or a material object. Swapping the daisy for another
 * white flower, or the pebble for a coarser gravel, is ONE line in this file and
 * no code edit - which is the whole reason the meadow can be a config file.
 * Inputs: nothing (pure data).
 * Outputs: HABITAT_ASSETS_V1, keyed by slot; HABITAT_SLOTS for the GUI and the
 * `?comp=` loader.
 * Invariants: `model` is an id some DRAWING code already knows:
 *   kind 'forb'     -> a forb species name (world/scatter/flowerField.ts SPECIES)
 *   kind 'grass'    -> the grass tuning (config/grass.ts GRASS_V1)
 *   kind 'bush'     -> the bush scatter kind (config/scatterKindValues.ts BUSH_TUNING)
 *   kind 'rock'     -> the rock scatter kind (config/scatterKindValues.ts ROCK_TUNING)
 *   kind 'tree'     -> a TREE_SPECIES name (config/scatterKinds.ts)
 *   kind 'material' -> a MatId (config/materials.ts), i.e. a splat ground layer
 * Tints are linear-light multipliers on whatever the model already carries, so
 * white means "the asset's own colour".
 * How to change safely: a new slot is a new key here PLUS a layer or ground rule
 * that names it, or the composition test never exercises it. A slot no
 * composition references is dead weight - delete it, do not leave it parked. */

import { ROCK_MODELS, type RockModelSize } from './rockModels';

export type AssetKind = 'forb' | 'bush' | 'rock' | 'grass' | 'tree' | 'material';

export interface HabitatAsset {
  readonly kind: AssetKind;
  /** the id the drawing code knows; see the header for which namespace */
  readonly model: string;
  /** linear-light multiplier on the asset's own colour */
  readonly tint: readonly [number, number, number];
  /** random scale multiplier applied per instance, [min, max] */
  readonly scaleRange: readonly [number, number];
  /** rock slots only: the size of every model the kind can pick, in the asset
   * manifest's own order, so an instance's model index finds its OWN footprint
   * (R2b, planner 01:17). A ring stated in metres from "the rock" is a ring drawn
   * under the model unless the code knows where the edge is. */
  readonly models?: readonly RockModelSize[];
}

export const HABITAT_ASSETS_V1 = {
  /* the three forbs the island already grows. Their colour lives in the forb
   * form tables (config/forbs.ts), so the tint stays white: the slot says WHERE
   * and HOW MANY, the species file says WHAT it looks like. */
  dandelion: { kind: 'forb', model: 'dandelion', tint: [1, 1, 1], scaleRange: [0.8, 1.25] },
  daisy: { kind: 'forb', model: 'daisy', tint: [1, 1, 1], scaleRange: [0.8, 1.25] },
  yarrow: { kind: 'forb', model: 'yarrow', tint: [1, 1, 1], scaleRange: [0.8, 1.25] },
  /* the parked fourth species (config/flowerComposition.ts `poppy.planted:
   * false`). It is a slot so a composition can NAME it - and since R4 a layer can
   * plant it inside the plot without touching the shipped field. */
  poppy: { kind: 'forb', model: 'poppy', tint: [1, 1, 1], scaleRange: [0.8, 1.25] },
  /* the grass plume (R2 CP2.7, docs/realism/R2_grass.md): the fifth forb,
   * headless - two crossed seed-head cards. The brief's slot name. */
  seedPlume: { kind: 'forb', model: 'grassPlume', tint: [1, 1, 1], scaleRange: [0.8, 1.3] },
  /** the live sward. The composition overrides grass NUMBERS through
   * `grassOverride`; it never replaces this model, and GRASS_V1 itself is not
   * mutated (world/habitat/composition.ts applyGrassOverride, proved by the
   * composition test). */
  swardGrass: { kind: 'grass', model: 'grass', tint: [1, 1, 1], scaleRange: [1, 1] },
  /** the one bush the island scatters today; A2 (the grey mound shrub) will be
   * a new model id under the same slot, which is the swap this registry buys. */
  /* `scaleRange` is the composition's SHRUB SIZE, read only while the habitat lab
   * is armed (config/habitat/bushClump.ts): it multiplies the bush model's own
   * size, on top of the shipped kind's per-instance 0.9-2.0. The planner asked for
   * 2-3x the lab's shrub so a drift reads as a mass. */
  fieldBush: { kind: 'bush', model: 'bush', tint: [1, 1, 1], scaleRange: [1.8, 2.4] },
  /** the sunk boulder group of meadow3; A6 adds flat slab variants as new ids. */
  sunkRock: {
    kind: 'rock',
    model: 'rock',
    tint: [1, 1, 1],
    scaleRange: [0.6, 1.6],
    /* the bake manifest's own per-model sizes: `rockIndex.ts` reads the radius at
     * the instance's model index, so the foot ring starts at that stone's edge. */
    models: ROCK_MODELS
  },
  /** the trail: packed dirt painted into the splat, gravel pebbles scattered on
   * it (A5's job is to make these two read as worn ground, not to rename them). */
  trailDirt: { kind: 'material', model: 'dirt', tint: [1, 1, 1], scaleRange: [1, 1] },
  trailPebble: { kind: 'material', model: 'gravel', tint: [0.9, 0.88, 0.85], scaleRange: [0.7, 1.3] },
  /* R3 CP3.1 (docs/realism/R3_ground.md): the three REAL-only ground layers. They are
   * splat rows first (config/materials.ts carries the rule that places them), and these
   * slots exist so a composition can NAME and override them - CP3.2 puts thatch under the
   * sward, CP3.4 the litter under the canopy, R5 the scree at an outcrop's foot. Until a
   * layer names one, the row's own rule is what paints it. */
  thatchFloor: { kind: 'material', model: 'meadow_thatch', tint: [1, 1, 1], scaleRange: [1, 1] },
  forestLitter: { kind: 'material', model: 'forest_litter', tint: [1, 1, 1], scaleRange: [1, 1] },
  screeGround: { kind: 'material', model: 'scree', tint: [1, 1, 1], scaleRange: [1, 1] }
} as const satisfies Record<string, HabitatAsset>;

export type HabitatSlot = keyof typeof HABITAT_ASSETS_V1;

export const HABITAT_SLOTS = Object.keys(HABITAT_ASSETS_V1) as readonly HabitatSlot[];
