/* terrainSharedTsl.ts — the TSL uniform nodes the WebGPU terrain reads (WG2a).
 * Purpose: the WebGPU twin of the WebGL terrain's shared uniforms. On the WebGL path a
 * material spreads the same `U` bag and the same `GroundTables` buffer, so 55 node
 * materials cost no per-node copies. TSL binds VALUES, so this module owns one set of
 * uniform nodes (module singleton: every node material references the same nodes, and
 * the WebGPU backend uploads them once), and `sync()` copies the shared U slots into
 * them once per frame. Constants (the splat rule tables, the ground distance knobs) are
 * built once from the same encoders the GLSL path uses, so the two backends cannot
 * disagree about a rule.
 * Inputs: `U` (render/shared/uniforms.ts, written by render/light.ts and the libraries)
 * and config (`SPLAT_V1`, `MATERIALS_V1`).
 * Outputs: `TERRAIN_TSL` — uniform/array/texture nodes and the splat rule tables.
 * Invariants: ONE writer per value; `sync()` never creates a node (a uniform that is
 * re-created re-compiles every pipeline). The per-layer tables `avgCol`/`avgRough` are
 * re-copied every frame because materialLibrary REPLACES `U.uMatAvgCol.value` when the
 * pack lands (a captured array would keep the stand-in's colours).
 * How to change safely: add a slot here only if the shader reads it; keep the names
 * close to the GLSL ones so a diff between the two materials reads.
 * b additions: `groundA` (the layer-count distance budget), the `tile`/`hBlend`
 * look blocks (per-layer tile metres near/far + height-blend strength), and the three
 * material-array texture nodes (`matAlbedo`/`matDetail`/`matSRAO`) the texture blend
 * samples; materialLibrary REPLACES those U slots when the pack lands, so `sync()`
 * re-points the nodes every frame like it does for `field`. */
import * as THREE from 'three';
import { texture, uint } from 'three/tsl';
import { sceneUniform, sceneUniformArray } from '../shared/sceneUniform';
import type { Node, TextureNode, UniformArrayNode, UniformNode } from 'three/webgpu';
import { U } from '../shared/uniforms';
import { MATERIALS_V1, MATERIAL_COUNT, type MaterialDef } from '../../config/materials';
import { GRASS_V1 } from '../../config/grass';
import { layoutParams } from '../grass/grassLayout';
import { SPLAT_V1 } from '../../config/splat';
import { encodeMaterialLook, encodeSplatTable } from '../../world/materials/splatTable';
import { CUTS_UNIFORM, GROUND_A, GROUND_C, GROUND_FAR_SCALE } from '../terrain/cutsUniform';
import { createGroundUniforms } from '../materials/groundUniforms';
import { syncGroundDetail } from '../materials/groundUniformGroups';
import { habitatMaterialTable } from '../../config/habitat/materialBridge';

type Vec2U = UniformNode<'vec2', THREE.Vector2>;
type Vec3U = UniformNode<'vec3', THREE.Vector3>;
type Vec4U = UniformNode<'vec4', THREE.Vector4>;
type Mat4U = UniformNode<'mat4', THREE.Matrix4>;
type FloatU = UniformNode<'float', number>;
/** the ground's constant knobs, from the same factory the GLSL material uses */
const ground = createGroundUniforms();

/** 8 (SPLAT_LAYERS / GROUND_LAYERS): the rule, look and mean tables are per layer. */
const LAYERS = MATERIAL_COUNT;

const rule = encodeSplatTable(SPLAT_V1, MATERIALS_V1);
const look = encodeMaterialLook(habitatMaterialTable());
/** The table `look` was encoded from. A module-level const is evaluated before the
 * URL arms the lab, so syncMeans re-encodes the tint block when the table changes;
 * unarmed the table is MATERIALS_V1 forever and it never re-encodes. */
let lookTable: readonly MaterialDef[] = MATERIALS_V1;

/** vec4 per layer, from a flat table of `stride` floats an element. */
function packVec4(src: Float32Array, stride: number): THREE.Vector4[] {
  return Array.from({ length: LAYERS }, (_, i) => {
    const o = i * stride;
    return new THREE.Vector4(
      src[o] ?? 0,
      stride > 1 ? src[o + 1] ?? 0 : 0,
      stride > 2 ? src[o + 2] ?? 0 : 0,
      stride > 3 ? src[o + 3] ?? 0 : 0
    );
  });
}

/** float table as vec4.x, so every table has ONE element type on the GPU. */
const packScalar = (src: readonly number[] | Float32Array): THREE.Vector4[] =>
  Array.from({ length: LAYERS }, (_, i) => new THREE.Vector4(src[i] ?? 0, 0, 0, 0));

/** The grass kind's density in RULE-LAYER order (the same map groundTables.ts packs). */
// RL3.1b: keyed by ROLE, so a REAL-only row carries the grassiness of the live layer
// it replaces in the look (the CPU twin is groundTables.refreshGroundTables).
const grassDensity = MATERIALS_V1.map((m) => GRASS_V1.grass.densityByLayer[m.role] ?? 0);
/** scratch for a missing layer mean */
const EMPTY = new THREE.Vector4();

export interface TerrainSharedTsl extends UniformNodes, TableNodes {
  /** the same density as plain numbers (constant; no fetch needed) */
  readonly grassDensityCpu: readonly number[];
  sync(): void;
}

/** Every scalar/vector/texture node the terrain graph reads. */
interface UniformNodes {
  sunDir: Vec3U;
  keyDir: Vec3U;
  keyColor: Vec3U;
  skyColor: Vec3U;
  groundColor: Vec3U;
  fogDensity: FloatU;
  fogHeight: Vec2U;
  fogBank: FloatU;
  seaLevel: FloatU;
  shoreLod: Vec2U;
  cuts: Vec4U;
  fieldInv: FloatU;
  forestSlope: Vec2U;
  groundC: Vec4U;
  groundA: Vec4U;
  /** uTexNear: (D m, grass-cover threshold) for the near-only texture fade (R4-P1). */
  texNear: Vec2U;
  farScale: FloatU;
  warpA: Vec2U;
  ragged: Vec4U;
  raggedP: Vec2U;
  biome: Vec3U;
  macro: Vec3U;
  dryRamp: Vec2U;
  grassGroundTint: FloatU;
  /** PT.10h: the blade field's (r0, farM, fadeM) triple, for the far-sward gate */
  bladeCover: Vec3U;
  canopyAo: FloatU;
  lushColour: Vec3U;
  strawColour: Vec3U;
  splatFloor: FloatU;
  /** the place (render/terrain/placeLook.ts): height-band scale, slope shift (deg), bedded rock 0/1 */
  place: Vec4U;
  /** its rock: scan slice, mean height, spread, mean luminance */
  placeRock: Vec4U;
  field: TextureNode;
  matAlbedo: TextureNode;
  matDetail: TextureNode;
  matSRAO: TextureNode;
  /** R4-P2: the sun's three cascaded depth maps and their fit uniforms (the same
   *  U slots `shadowSystem` writes on WebGL). The depth textures carry
   *  compareFunction = LessEqualCompare, so a `.compare(d)` sample is a PCF tap. */
  shadow0: TextureNode;
  shadow1: TextureNode;
  shadow2: TextureNode;
  shadowVP0: Mat4U;
  shadowVP1: Mat4U;
  shadowVP2: Mat4U;
  shadowSplit: Vec4U;
  shadowParams: Vec4U;
  shadowTexel: Vec3U;
  shadowSizeInv: Vec3U;
}

/** A colour as the linear-light vec3 every shader uniform carries. */
const toVec3 = (c: THREE.Color): THREE.Vector3 => new THREE.Vector3(c.r, c.g, c.b);

function makeUniformNodes(): UniformNodes {
  return {
    sunDir: sceneUniform(new THREE.Vector3(0, 1, 0)),
    keyDir: sceneUniform(new THREE.Vector3(0, 1, 0)),
    keyColor: sceneUniform(new THREE.Vector3(1, 1, 1)),
    skyColor: sceneUniform(new THREE.Vector3(0.5, 0.5, 0.5)),
    groundColor: sceneUniform(new THREE.Vector3(0.2, 0.2, 0.2)),
    fogDensity: sceneUniform(0),
    fogHeight: sceneUniform(new THREE.Vector2(0, 1)),
    fogBank: sceneUniform(0),
    seaLevel: sceneUniform(0),
    shoreLod: sceneUniform(new THREE.Vector2(0, 1)),
    // CUTS_UNIFORM is mutated in place by syncDetailUniforms(), so the node reads it live.
    cuts: sceneUniform(CUTS_UNIFORM),
    fieldInv: sceneUniform(ground.uFieldInv.value),
    forestSlope: sceneUniform(ground.uForestSlope.value),
    groundC: sceneUniform(GROUND_C),
    groundA: sceneUniform(GROUND_A),
    texNear: sceneUniform(ground.uTexNear.value.clone()),
    farScale: sceneUniform(GROUND_FAR_SCALE.value),
    warpA: sceneUniform(ground.uWarpA.value),
    ragged: sceneUniform(ground.uRagged.value),
    raggedP: sceneUniform(ground.uRaggedP.value),
    biome: sceneUniform(ground.uBiome.value),
    macro: sceneUniform(ground.uMacro.value),
    dryRamp: sceneUniform(ground.uDryRamp.value),
    grassGroundTint: sceneUniform(ground.uGrassGroundTint.value),
    bladeCover: sceneUniform(new THREE.Vector3(GRASS_V1.grass.tiers[0]!.distM * 0.75, GRASS_V1.grass.farM, GRASS_V1.grass.fadeM)),
    canopyAo: sceneUniform(ground.uCanopyAo.value),
    lushColour: sceneUniform(toVec3(ground.uLushColour.value)),
    strawColour: sceneUniform(toVec3(ground.uStrawColour.value)),
    splatFloor: sceneUniform(ground.uSplatFloor.value),
    place: sceneUniform(new THREE.Vector4(1, 0, 1, 0)),
    placeRock: sceneUniform(new THREE.Vector4(0, 0.33, 0.13, 0.07)),
    field: texture(U.uField.value),
    matAlbedo: texture(U.uMatAlbedo.value),
    matDetail: texture(U.uMatDetail.value),
    matSRAO: texture(U.uMatSRAO.value),
    shadow0: texture(U.uShadow0.value),
    shadow1: texture(U.uShadow1.value),
    shadow2: texture(U.uShadow2.value),
    shadowVP0: sceneUniform(U.uShadowVP0.value.clone()),
    shadowVP1: sceneUniform(U.uShadowVP1.value.clone()),
    shadowVP2: sceneUniform(U.uShadowVP2.value.clone()),
    shadowSplit: sceneUniform(U.uShadowSplit.value.clone()),
    shadowParams: sceneUniform(U.uShadowParams.value.clone()),
    shadowTexel: sceneUniform(U.uShadowTexel.value.clone()),
    shadowSizeInv: sceneUniform(U.uShadowSizeInv.value.clone())
  };
}

/** The one shared table buffer and its per-layer accessors. */
interface TableNodes {
  tables: UniformArrayNode<'vec4'>;
  matLo(i: number): Node<'vec4'>;
  matHi(i: number): Node<'vec4'>;
  matSoftLo(i: number): Node<'vec4'>;
  matSoftHi(i: number): Node<'vec4'>;
  forestMin(i: number): Node<'vec4'>;
  forestSoft(i: number): Node<'vec4'>;
  prefer(i: number): Node<'vec4'>;
  tint(i: number): Node<'vec4'>;
  tile(i: number): Node<'vec4'>;
  hBlend(i: number): Node<'vec4'>;
  avgCol(i: number): Node<'vec4'>;
  avgRough(i: number): Node<'vec4'>;
  grassDensity(i: number): Node<'vec4'>;
  /** GPU-indexed element of a block: OFFSET[block] + layer id (0..7). The R4-P1
   *  texture blend walks the splat's RANKED ids, which are only known at runtime,
   *  so the per-layer tile/tint/heightBlend cannot use the JS-constant accessors. */
  atDyn(block: 'tint' | 'tile' | 'hBlend' | 'dispAmp' | 'avgCol' | 'avgRough' | 'grassDensity', id: Node<'float'>): Node<'vec4'>;
}

/** The built table nodes plus the per-frame mean copy (kept off the public
 * TerrainSharedTsl so callers cannot reach into the buffer). */
interface TableState {
  nodes: TableNodes;
  syncMeans(col: readonly THREE.Vector4[], rough: readonly number[]): void;
}

function makeTables(): TableState {
  // ONE uniform array for every table: offset of each block, then the block itself.
  const blocks = {
    lo: packVec4(rule.lo, 4),
    hi: packVec4(rule.hi, 4),
    softLo: packVec4(rule.softLo, 4),
    softHi: packVec4(rule.softHi, 4),
    forestMin: packScalar(rule.forestMin),
    forestSoft: packScalar(rule.forestSoft),
    prefer: packScalar(rule.prefer),
    tint: packVec4(look.tint, 3),
    avgCol: packScalar([]),
    avgRough: packScalar([]),
    grassDensity: packScalar(grassDensity),
    tile: packVec4(look.tile, 2),
    hBlend: packScalar(look.heightBlend),
    dispAmp: packScalar(look.dispAmp),
  } as const;
  const ORDER = Object.keys(blocks) as Array<keyof typeof blocks>;
  const OFFSET = {} as Record<keyof typeof blocks, number>;
  {
    let n = 0;
    for (const key of ORDER) {
      OFFSET[key] = n;
      n += LAYERS;
    }
  }
  const tables = sceneUniformArray<'vec4'>(ORDER.flatMap((key) => blocks[key]), 'vec4');
  const at = (key: keyof typeof blocks) => (i: number): Node<'vec4'> => tables.element(OFFSET[key] + i);
  const nodes: TableNodes = {
    tables,
    matLo: at('lo'),
    matHi: at('hi'),
    matSoftLo: at('softLo'),
    matSoftHi: at('softHi'),
    forestMin: at('forestMin'),
    forestSoft: at('forestSoft'),
    prefer: at('prefer'),
    tint: at('tint'),
    tile: at('tile'),
    hBlend: at('hBlend'),
    avgCol: at('avgCol'),
    avgRough: at('avgRough'),
    grassDensity: at('grassDensity'),
    atDyn: (block, id) => tables.element(uint(id.add(0.5)).add(OFFSET[block]))
  };
  return {
    nodes,
    syncMeans(col, rough): void {
      for (let i = 0; i < LAYERS; i++) {
        const c = tables.array[OFFSET.avgCol + i] as THREE.Vector4;
        c.copy(col[i] ?? EMPTY);
        (tables.array[OFFSET.avgRough + i] as THREE.Vector4).set(rough[i] ?? 0, 0, 0, 0);
      }
      const t = habitatMaterialTable();
      if (t !== lookTable) {
        lookTable = t;
        const tint = encodeMaterialLook(t).tint;
        for (let i = 0; i < LAYERS; i++) {
          (tables.array[OFFSET.tint + i] as THREE.Vector4).set(
            tint[i * 3] ?? 0,
            tint[i * 3 + 1] ?? 0,
            tint[i * 3 + 2] ?? 0,
            0
          );
        }
      }
    }
  };
}

/** Copy a linear colour into a vec3 uniform without allocating a Vector3. */
function copyColor(dst: Vec3U, c: THREE.Color): void {
  dst.value.set(c.r, c.g, c.b);
}

/** Copy the shared U slots into the nodes; never creates a node. */
function makeSync(
  u: UniformNodes,
  nodes: TableNodes,
  syncMeans: (col: readonly THREE.Vector4[], rough: readonly number[]) => void
): () => void {
  return (): void => {
    (u.sunDir.value as THREE.Vector3).copy(U.uSunDir.value);
    (u.keyDir.value as THREE.Vector3).copy(U.uKeyDir.value);
    copyColor(u.keyColor, U.uKeyColor.value);
    copyColor(u.skyColor, U.uSkyColor.value);
    copyColor(u.groundColor, U.uGroundColor.value);
    u.fogDensity.value = U.uFogDensity.value;
    (u.fogHeight.value as THREE.Vector2).copy(U.uFogHeight.value);
    u.fogBank.value = U.uFogBank.value;
    u.seaLevel.value = U.uSeaLevel.value;
    (u.shoreLod.value as THREE.Vector2).copy(U.uShoreLod.value);
    u.farScale.value = GROUND_FAR_SCALE.value;
    // PT.10h: the same triple grassSystem writes for the blades (live kind
    // values, so ?gFar / ?detailM move the hand-over with the blades).
    const bl = layoutParams(GRASS_V1.grass);
    u.bladeCover.value.set(bl.r0, GRASS_V1.grass.farM, GRASS_V1.grass.fadeM);
    // the module-level `ground` uniform was built before applyPerfLookOverrides:
    // refresh it from the live perfLook so ?gDetailM reaches the TSL near-fade.
    syncGroundDetail();
    (u.texNear.value as THREE.Vector2).copy(ground.uTexNear.value);
    // fieldLibrary / materialLibrary own these four slots and REPLACE the values.
    u.matAlbedo.value = U.uMatAlbedo.value;
    u.matDetail.value = U.uMatDetail.value;
    u.matSRAO.value = U.uMatSRAO.value;
    u.field.value = U.uField.value;
    // R4-P2: shadowSystem (WebGL or WebGPU) owns these slots; copy them every frame.
    u.shadow0.value = U.uShadow0.value;
    u.shadow1.value = U.uShadow1.value;
    u.shadow2.value = U.uShadow2.value;
    (u.shadowVP0.value as THREE.Matrix4).copy(U.uShadowVP0.value);
    (u.shadowVP1.value as THREE.Matrix4).copy(U.uShadowVP1.value);
    (u.shadowVP2.value as THREE.Matrix4).copy(U.uShadowVP2.value);
    (u.shadowSplit.value as THREE.Vector4).copy(U.uShadowSplit.value);
    (u.shadowParams.value as THREE.Vector4).copy(U.uShadowParams.value);
    (u.shadowTexel.value as THREE.Vector3).copy(U.uShadowTexel.value);
    (u.shadowSizeInv.value as THREE.Vector3).copy(U.uShadowSizeInv.value);
    syncMeans(U.uMatAvgCol.value, U.uMatAvgRough.value);
  };
}

function createTerrainSharedTsl(): TerrainSharedTsl {
  const u = makeUniformNodes();
  const { nodes, syncMeans } = makeTables();
  return {
    ...u,
    ...nodes,
    grassDensityCpu: grassDensity,
    sync: makeSync(u, nodes, syncMeans)
  };
}

/** The one set of terrain TSL uniforms (see the header). */
export const TERRAIN_TSL: TerrainSharedTsl = createTerrainSharedTsl();
