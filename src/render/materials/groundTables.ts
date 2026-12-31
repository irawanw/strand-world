/* groundTables.ts - the ground's constant per-layer tables as ONE std140 UBO
 * .
 * Purpose: the terrain used to spread 16 uniform ARRAYS into every CDLOD node's
 * ShaderMaterial. three.js re-uploads array uniforms on every draw (WebGLUniforms'
 * PureArrayUniform has no cache), and with ~55 drawn nodes that was ~500 gl.uniformNfv
 * calls per frame, 94% of them byte-identical (CDP profile: 518k of 553k array uploads,
 * ~50% of the main thread at walk_path). This module owns the single `GroundTables`
 * uniform buffer that shaders/lib/groundTables.glsl declares: three uploads it at most
 * once per frame and each draw only rebinds it.
 * Inputs: the same sources the old uniforms bag read - encodeSplatTable/encodeMaterialLook
 * (the rule table and the per-layer look), the shared bag `U` (the scan means and the
 * variant pivots, which materialLibrary.ts (re)writes when the texture array loads), and
 * GRASS_V1's per-layer grass density.
 * Outputs: `GROUND_TABLES` (the group every terrain material lists in
 * `material.uniformsGroups`), `refreshGroundTables()` (repacks the CPU buffers IN PLACE
 * after any of those sources change), `GROUND_TABLE_OFFSETS`/`GROUND_TABLE_BYTES` (the
 * CPU layout) and groundTablesLayout.ts's `verifyGroundTablesPrograms(renderer)`, which
 * compares that layout with what the driver actually linked.
 * Layout: the member order of `MEMBERS` IS the GLSL block's member order - std140 offsets
 * are positional, so the two must never disagree. std140 rounds EVERY array element up to
 * a 16-byte stride, so each member is `16 * count` bytes and each element wastes the
 * floats past its own component count (that padding is written here, not in the shader).
 * groundTables.test.ts pins the order against the chunk text and the padding against the
 * std140 rule, because a mismatch compiles cleanly and paints the ground with garbage.
 * Invariants: every member is a Float32Array whose byteLength is exactly its std140 size;
 * the layer count must equal SPLAT_GLSL_LAYERS (the number lib/splat.glsl compiles into
 * the loop bound) or the pack throws at build, because a short table reads as garbage
 * bounds rather than an error.
 * How to change safely: add the member to MEMBERS here AND to the block in
 * shaders/lib/groundTables.glsl in the same commit, pack it inside refreshGroundTables(),
 * then boot with `?gpucheck=1` - the driver's offsets are the only proof the two agree. */
import * as THREE from 'three';
import { GRASS_V1 } from '../../config/grass';
import { MATERIALS_V1 } from '../../config/materials';
import { habitatMaterialTable } from '../../config/habitat/materialBridge';
import { MAT_SLICE_MAX } from '../../config/materialVariants';
import { SPLAT_V1 } from '../../config/splat';
import type { SplatConfig } from '../../config/splatTypes';
import {
  encodeMaterialLook,
  encodeSplatTable,
} from '../../world/materials/splatTable';
import { SPLAT_GLSL_LAYERS } from './splatGlslLayers';
import { U } from '../shared/uniforms';

/** The block's members, in the exact order `shaders/lib/groundTables.glsl` declares
 * them. The order is the memory layout; the test compares this list to the chunk. */
export const MEMBERS = [
  'uMatLo',
  'uMatHi',
  'uMatSoftLo',
  'uMatSoftHi',
  'uMatForestMin',
  'uMatForestSoft',
  'uMatPrefer',
  'uMatTile',
  'uMatTint',
  'uMatHBlend',
  'uMatAvgCol',
  'uMatAvgRough',
  'uGrassDensityByLayer',
  'uMatVar',
  'uMatTrailScan',
  'uMatVarGain',
  'uMatVarBias',
] as const;

export type GroundTableMember = (typeof MEMBERS)[number];

/** std140 rounds EVERY array element up to a 16-byte stride, so a float, vec2, vec3 and
 * vec4 element all begin 4 floats apart, and only the first `COMPONENTS[m]` floats of
 * each slot are ever read. three copies the Float32Array as-is (WebGLUniformsGroups
 * .getUniformSize: an ArrayBuffer view is boundary 16, storage = byteLength, no
 * per-element padding), so the CPU buffer has to carry the padding itself. Planner
 * 11-01 15:33: the first version packed the float and vec2 tables tightly, so GLSL read
 * element i at byte 16*i and got its neighbours' garbage - the flat blue-grey ground and
 * the -22 % PNG of the first UBO shot. groundTablesLayout.ts is the check. */
const STRIDE = 4;

/** floats an element USES: 1 = float, 2 = vec2, 3 = vec3, 4 = vec4. */
const COMPONENTS: Record<GroundTableMember, 1 | 2 | 3 | 4> = {
  uMatLo: 4,
  uMatHi: 4,
  uMatSoftLo: 4,
  uMatSoftHi: 4,
  uMatForestMin: 1,
  uMatForestSoft: 1,
  uMatPrefer: 1,
  uMatTile: 2,
  uMatTint: 3,
  uMatHBlend: 1,
  uMatAvgCol: 4,
  uMatAvgRough: 1,
  uGrassDensityByLayer: 1,
  uMatVar: 2,
  uMatTrailScan: 2,
  uMatVarGain: 3,
  uMatVarBias: 3,
};

/** element count per member: layers, except the variant pivots (array slices). */
const COUNT: Record<GroundTableMember, number> = Object.fromEntries(
  MEMBERS.map((m) => [m, m === 'uMatVarGain' || m === 'uMatVarBias' ? MAT_SLICE_MAX : SPLAT_GLSL_LAYERS]),
) as Record<GroundTableMember, number>;

const data = Object.fromEntries(
  MEMBERS.map((m) => [m, new Float32Array(STRIDE * COUNT[m])]),
) as Record<GroundTableMember, Float32Array>;

/** Byte offset of each member in the buffer, by the std140 rule three implements: every
 * member starts on a 16-byte boundary and costs 16 B an element. Exported for the
 * boot-time check against the linked program's UNIFORM_OFFSET / UNIFORM_ARRAY_STRIDE. */
export const GROUND_TABLE_OFFSETS: Record<GroundTableMember, number> = (() => {
  const out = {} as Record<GroundTableMember, number>;
  let offset = 0;
  for (const m of MEMBERS) {
    out[m] = offset;
    offset += 16 * COUNT[m];
  }
  return out;
})();

/** Total buffer size in bytes (16 B an element, members already 16-aligned). */
export const GROUND_TABLE_BYTES: number = MEMBERS.reduce((n, m) => n + 16 * COUNT[m], 0);

/** Pack one member from a flat source table (COMPONENTS[m] floats an element: 1 for the
 * scalars, 2 for vec2, 4 for vec4) into its padded slots. A loop, not `set(subarray)`,
 * because `U` holds some tables as plain number[]. The length is checked against
 * COMPONENTS and COUNT, so a wrong entry in either table fails at build instead of
 * painting the ground with garbage. */
function writeFlat(name: GroundTableMember, src: Float32Array | readonly number[]): void {
  const dst = data[name];
  const c = COMPONENTS[name];
  const n = COUNT[name];
  if (src.length < c * n) {
    throw new Error(`${name}: ${src.length} floats, expected ${c * n}`);
  }
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < c; k++) dst[i * STRIDE + k] = src[i * c + k] as number;
    // the padding stays deterministic: the same bytes every refresh
    for (let k = c; k < STRIDE; k++) dst[i * STRIDE + k] = 0;
  }
}

/** Pack one member from Vector-like values (vec3 or vec4) into its padded slots. */
function writeVecs(
  name: GroundTableMember,
  src: readonly { x: number; y: number; z: number; w?: number }[],
): void {
  const dst = data[name];
  const c = COMPONENTS[name];
  const n = COUNT[name];
  if (src.length < n) {
    throw new Error(`${name}: ${src.length} elements, expected ${n}`);
  }
  for (let i = 0; i < n; i++) {
    const v = src[i]!;
    dst[i * STRIDE] = v.x;
    dst[i * STRIDE + 1] = v.y;
    dst[i * STRIDE + 2] = v.z;
    dst[i * STRIDE + 3] = c === 4 ? (v.w ?? 0) : 0;
  }
}

/** Repack every member in place from its source. Called once at build and again by
 * materialLibrary.ts whenever it writes the scan means / variant pivots into `U`,
 * because the UBO - unlike the old uniforms bag - is a copy, and a copy that is never
 * refreshed is how a re-pack would silently keep the old colours. */
export function refreshGroundTables(cfg: SplatConfig = SPLAT_V1): void {
  const t = encodeSplatTable(cfg, MATERIALS_V1);
  const look = encodeMaterialLook(habitatMaterialTable());
  if (t.layers !== SPLAT_GLSL_LAYERS || look.layers !== SPLAT_GLSL_LAYERS) {
    throw new Error(
      `splat table has ${t.layers} layers, shaders/lib/splat.glsl declares ${SPLAT_GLSL_LAYERS}`,
    );
  }
  writeFlat('uMatLo', t.lo);
  writeFlat('uMatHi', t.hi);
  writeFlat('uMatSoftLo', t.softLo);
  writeFlat('uMatSoftHi', t.softHi);
  writeFlat('uMatForestMin', t.forestMin);
  writeFlat('uMatForestSoft', t.forestSoft);
  writeFlat('uMatPrefer', t.prefer);
  writeFlat('uMatTile', look.tile);
  writeFlat('uMatTint', look.tint);
  writeFlat('uMatHBlend', look.heightBlend);
  // The scan means and variant pivots live in the shared bag because scatter.frag still
  // binds uMatAvgCol as a plain uniform; read them from there so the ground and the
  // rocks cannot disagree about a layer's mean after a texture re-pack.
  writeVecs('uMatAvgCol', U.uMatAvgCol.value);
  writeFlat('uMatAvgRough', U.uMatAvgRough.value);
  writeVecs('uMatVarGain', U.uMatVarGain.value);
  writeVecs('uMatVarBias', U.uMatVarBias.value);
  writeFlat('uMatVar', U.uMatVar.value);
  writeFlat('uMatTrailScan', U.uMatTrailScan.value);
  // The grass kind's density, in RULE-LAYER order (MATERIALS_V1 = the packed array's
  // order = the layerIds the shader indexes with), keyed by the row's ROLE (RL3.1b): a
  // REAL-only row reports the grassiness of the live layer it replaces, so the thatch
  // under the sward still reads as sward ground. A missing role is 0, which is the
  // point: scree, sea and snow grow no grass, so they stay soil.
  writeFlat(
    'uGrassDensityByLayer',
    MATERIALS_V1.map((m) => GRASS_V1.grass.densityByLayer[m.role] ?? 0),
  );
}

const group = new THREE.UniformsGroup();
// the name must equal the GLSL block name: WebGLProgram looks the binding point up by it
group.setName('GroundTables');
for (const m of MEMBERS) group.add(new THREE.Uniform(data[m]));
refreshGroundTables();

/** The one uniform buffer the ground reads its tables from. List it in every material
 * whose shader includes shaders/lib/groundTables.glsl. */
export const GROUND_TABLES: THREE.UniformsGroup = group;

/** The packed bytes of one member: the test's window into the layout, and anything
 * that wants to assert the GPU got a specific number. */
export function groundTableBytes(name: GroundTableMember): Float32Array {
  return data[name];
}

