/* groundSpec.ts - the shape of one ground-fill row, and the habitat-layer helper.
 * Purpose: shared by the two row files (groundCover.ts, catalog/scottishPlants.ts), so neither
 *   imports the other for its types.
 * Inputs: sea level and shore setback. Outputs: GroundSpeciesSpec, groundLayer(), SEA_MIN_M.
 * Invariants: data shapes only - no rows here.
 * How to change safely: a new optional field must mean "as before" when absent. */
import type { HabitatLayer } from '../../../world/habitat/composition';
import type { Crop } from '../../../world/farmPlots';
import type { PlumeForm } from '../../../veg/pt/plumeGrass';
import { WATER_V1 } from '../../water';
import { FOREST_WALK_LAB } from '../../forestWalkLab';

/** GROUND-V2 ("beach must be sand"): the height band is the FIRST rule; the worker
 * that consumes these layers also applies the 8-sample circle `shoreSetback.ts`
 * (`shoreSetbackDistM` = `WATER_V1.shore.sandWidthM`), so both must pass. */
export const SEA_MIN_M = WATER_V1.seaLevelM + FOREST_WALK_LAB.trees.shoreSetbackM;

/** One ground-fill species: what TreeGen grows, where it lives, what it costs. */
export interface GroundSpeciesSpec {
  /** ?gp arm key (`?<key>=0` drops this species) */
  readonly arm: string;
  /** grows in ploughed fields, row by row (world/farmPlots.ts), and nowhere else: metres between two plants */
  readonly farm?: { readonly crop: Crop; readonly stepM: number };
  /** true = off unless `?<arm>=1` (lab rows) */
  readonly optIn?: boolean;
  /** TreeGen preset KEY (catalog/trees.ts PT_SPECIES_PRESETS) */
  readonly species: string;
  /** display name for logs */
  readonly name: string;
  readonly layer: HabitatLayer;
  /** the layer's heights are real metres above the sea (absent: metres above the local lowland) */
  readonly realHeight?: boolean;
  /** site lattice step, metres */
  readonly spacingM: number;
  /** impostor ring radius, metres (0 = near only: no far field) */
  readonly streamRadiusM: number;
  /** near mesh radius, metres (PT.13 CP3: the L2 outer edge); 0 = impostor only */
  readonly meshM: number;
  /** near mesh instance cap */
  readonly cap: number;
  /** PT.13 CP3: near LOD band edges [L0maxM, L1maxM] (3D metres); meshM is the L2 outer edge.
   *  Absent = [12, 30]. L0/L1 caps are ceil(cap*0.12) / ceil(cap*0.25) of the row's cap.
   *  Woody rows (L0 60-170k tris/plant) carry [6, 20]: full detail point-blank only. */
  readonly lodM?: readonly [number, number];
  /** PT.13 CP4: flight-height fade band [fullM, goneM] metres above the terrain;
   *  the field's keep scales by 1-smoothstep over it and hides past goneM.
   *  Absent = [150, 450] for heightM >= 0.8 rows, else [60, 250]. */
  readonly flyFadeM?: readonly [number, number];
  /** bake reference height, metres (impostor scale chain) */
  readonly refHM: number;
  /** plant height at scale 1, metres */
  readonly heightM: number;
  /** casts shadows? (only the big woody rows) */
  readonly shadow: boolean;
  /** full-density radius as a fraction of streamRadiusM (fade to 0 at the ring edge) */
  readonly fullFrac: number;
  /** habitat-score lattice step, metres (0 = exact per candidate) */
  readonly latticeM: number;
  /** grouping noise period, metres (oakSites patchScaleM: fbm patches) */
  readonly patchScaleM: number;
  /** probability cap on the keep test (absolute density of the row) */
  readonly keepMax: number;
  /** jitter amplitude as a fraction of the lattice step (0.9 = the oak value) */
  readonly jitter: number;
  /** reshapes the habitat score per candidate (hazel's woodland-edge band) */
  readonly scoreMod?: (score: number) => number;
  /** 12-27 (user: lupine "very degraded", "the latest good model is not like
   * that"): linear RGB multiply on the PETAL vertices only (vertex colour with
   * blue > green + 0.08; leaves/stems untouched), applied in the game after the
   * worker build so near tiers and the impostor bake agree. The game's post keeps
   * the TreeGen petal blue where the flower lab (ACES) shows the preset's violet
   * #9559dd; this brings the game back to the lab look. Absent = no change. */
  readonly petalTint?: readonly [number, number, number];
  /** a plumed grass grown by us in place of the kit's crossed cards (veg/pt/plumeGrass.ts) */
  readonly plume?: PlumeForm;
  /** A real tree: the stand tree's crown light, sun shadows, far bake and wind
   *  (render/ground/groundTrees.ts), its near tiers crossfade, and no blob shadow. */
  readonly tree?: boolean;
  /** a bush carpet: a light L2 mesh (ptRecipe lightL2), its near tiers crossfade */
  readonly lightL2?: boolean;
  /** tree rows: linear leaf-colour multiplier of the near mesh, and brightness of the far picture;
   *  together they land the two on each other (measured in game on the same tree) */
  readonly leafTint?: readonly [number, number, number];
  readonly farShade?: number;
  /** near tris budgets per tier when the shared GROUND_NEAR_TRIS_BUDGET is too small (trees) */
  readonly nearTris?: readonly [number, number, number];
  /** radius the grass clears, as a fraction of heightM (absent = 0.35, a bush's whole width) */
  readonly footK?: number;
  /** no two plants of the row closer than this, metres (trunks never grow into each other) */
  readonly minGapM?: number;
  /** alpha cut of the far plant's first two mips (absent = the bake's low ground cut, which
   *  swells fine twigs and small leaves into a solid mass) */
  readonly farCut?: readonly [number, number];
  /** pixels per baked far view (absent = 256; video memory is 67 MB there, 17 MB at 128) */
  readonly farCellPx?: number;
}

/** Layer with the shared drift/patch defaults; `over` is the species' opinion. */
export function groundLayer(slot: string, bands: HabitatLayer['bands'], over: Partial<HabitatLayer>): HabitatLayer {
  return {
    slot, bands,
    colocate: [
      { near: 'trail', withinM: 1.5, gain: 0 },
      { near: 'rock', withinM: 4, gain: 0 }
    ],
    driftLongM: 60, driftBandHM: 4, driftCover: 0.5, driftEdge: 0.2,
    patchM: 30, patchCover: 0.45, stragglerRate: 0.03, density: 1,
    clumpPlants: [1, 1], clumpSigmaM: 0,
    ...over
  };
}
