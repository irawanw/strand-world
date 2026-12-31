/* materialsTypes.ts - the SHAPE of a ground material row (split out of materials.ts).
 * Purpose: `MATERIALS_V1` (config/materials.ts) is the biggest literal in the ground
 * pipeline, and R3 CP3.1 adds three more rows to it. The row shape lives here so the
 * table keeps room for its own comments, which is where the rule reasoning lives.
 * Inputs: none (pure types; no three.js import, so Node tests and workers read them).
 * Outputs: `MatId`, `MatRule`, `MaterialDef`, re-exported by config/materials.ts so every
 * existing `import type { MatId } from '../config/materials'` keeps working.
 * Invariants: `MatId` order == `MATERIALS_V1` order == texture-array layer index; adding
 * an id here without the matching row (and a pack layer) breaks the loader's assert.
 * `realOnly` rows exist in REAL mode only: world/materials/splat.ts scores them 0 when
 * `!realOn()`, and world/materials/splatTable.ts encodes their preference as 0, so the
 * live splat and the live shader see the table it always saw.
 * How to change safely: a new band field goes in THREE places at once - here, the
 * resolver `bandSoftness` (world/materials/splat.ts) and the encoder
 * `encodeSplatTable` (world/materials/splatTable.ts) plus its vec4 component order in
 * shaders/lib/splat.glsl. splatTable.test.ts pins CPU against encoder. */

/** Every ground surface the world can ask for. The order is the layer order. */
export type MatId =
  | 'grass_ground'
  | 'forest_floor'
  | 'dirt'
  | 'gravel'
  | 'rock'
  | 'cliff_rock'
  | 'sand'
  | 'snow'
  /* R3 CP3.1: the three REAL-mode layers (docs/realism/R3_ground.md CP3.1). Appended,
   * never inserted: the eight live rows keep the layer index they shipped with. */
  | 'meadow_thatch'
  | 'forest_litter'
  | 'scree';

/** Where a material is allowed to win the splat (world/materials/splat.ts
 * reads these bands). */
export interface MatRule {
  /** surface slope band, degrees from horizontal (0 flat, 90 vertical) */
  readonly slopeDeg: readonly [number, number];
  /** height band above mean sea level, metres (Infinity = no ceiling) */
  readonly heightM: readonly [number, number];
  /** moisture band 0..1; dry places pick the low end */
  readonly moisture: readonly [number, number];
  /** surface curvature band, normalised: -1 = hollow/concave, 0 = flat or a
   * straight ramp, +1 = crest/convex (world/materials/splat.ts derives it from
   * the height-field Laplacian; SPLAT_V1.curvatureSatM sets the saturation) */
  readonly curvature: readonly [number, number];
  /** Optional per-row softness overrides, in the band's own units. A narrow band
   * needs a tighter ramp than the default: SPLAT_V1.heightSoftM (70 m) on an
   * 11 m beach band would carry sand 70 m up the cliff face. Missing = default. */
  readonly soft?: {
    readonly slopeDeg?: number;
    readonly heightM?: number;
    readonly moisture?: number;
    readonly curvature?: number;
    readonly forestMin?: number;
  };
  /** minimum forest-density field value this material wants (0 = any) */
  readonly forestMin: number;
  /** REAL-mode row (docs/realism/README.md 5): scored 0 while `!realOn()`, so the
   * live splat never sees it and live pixels cannot move. */
  readonly realOnly?: boolean;
}

export interface MaterialDef {
  readonly id: MatId;
  /** RL3.1b - what GROWS here, as a live id. The LOOK tables (texture slice, tint,
   * mean colour, rule bands, preference) key on `id`; every PLACEMENT and DENSITY
   * table (`VEGETATION_LAYERS`, each kind's `densityByLayer`, the moss homes, the forb
   * rule) keys on `role`, because those maps were tuned against the eight live rows and
   * know nothing about a real-only row. A live row is its own id; a real-only row
   * borrows the role of the live layer it replaces in the look: `meadow_thatch` ->
   * `grass_ground`, `forest_litter` -> `forest_floor`, `scree` -> `gravel`.
   * Read it through `roleOf(layer)` (world/materials/realRows.ts), never through `id`.
   * Getting this wrong deletes content: keyed on `id`, the thatch made the pines, the
   * boulder, the palms and the bushes stop growing at c1 in real mode (planner review
   * RL3.1, `bench/review/rl31/c1_before_after.jpg`). A ground change alters the LOOK,
   * never what grows. */
  readonly role: MatId;
  /** the pinned CC0 asset this layer was packed from (recorded in assets/LICENSES.md) */
  readonly asset: string;
  /** metres of world space per texture tile at the near scale (detail blend) */
  readonly tileM: number;
  /** the far/macro pass repeats the same tile `farScale` times coarser */
  readonly farScale: number;
  /** albedo multiplier in LINEAR light; keeps a shared set usable in a new biome */
  readonly tint: readonly [number, number, number];
  /** the packed set's measured mean albedo in LINEAR light. `tint` multiplies THIS
   * (a multiplier alone says nothing about the colour you get), and it is also the
   * stand-in colour when the pack is missing, so a world without textures shades
   * like the real ground instead of eight flat tints. */
  readonly scanAlbedo: readonly [number, number, number];
  /** used where the source set ships no roughness map (and as its base value) */
  readonly roughness: number;
  /** height-blend contrast: higher = a sharper choice between touching layers */
  readonly heightBlend: number;
  /** GROUND-V2 B3 REDO: large-period (5 m) hummock displacement half-range in
   * metres, from `detail.webp`'s B channel. Drives near geometry + normal + CPU
   * plant seating; never procedural noise. */
  readonly dispAmpM: number;
  /** `trailGain`: how hard the worn path pushes this row up, in rule-score
   * units (rows score 0..1, so 2 wins outright); only dirt and gravel set it. */
  readonly rule: MatRule & { readonly trailGain?: number };
}
