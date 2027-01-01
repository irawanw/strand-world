/* forestLod.ts - FW4: per-level, per-part instanced draws for the SOTM lab stand.
 * Purpose: split the 100-tree stand into LOD buckets so distant trees pay for cheap crowns
 * instead of one full-detail merged mesh each. The hero's shader drives its LOD from per-draw
 * UNIFORMS (uLodFade/uVolLambda), so a tree's level must be a property of the DRAW: one bucket
 * per level, each bucket one wood draw + one crown draw, all sharing the level's uniform state.
 * Inputs: the hero's bark geometry, its leaf anchors, the stand placement records + material,
 * the pixel-rule bands and the view camera. Outputs: the meshes and a per-frame update().
 * Invariants: every tree appears in exactly one bucket; levels come from the decider with
 * hysteresis so a straight walk never flips a tree twice; the nearest HERO_CAP trees keep the
 * detailed tier; leaves are strided with sqrt(stride) area growth so crown coverage is held.
 * How to change safely: tune the recipes/bands in forestWalkLab.ts, never the decider curve. */
import { pageSearch } from '../../core/pageSearch';
import * as THREE from 'three';
import { I } from './instLayout';
import { tslHeroMaterials, tslTreeMaterial } from '../scatter/heroMaterialTsl';
import { rankHeroes } from '../../lod/heroCap';
import { advanceLod, advanceLodTo, fadeDelay, initialLod, lodWeights, type LodState } from '../../lod/decider';
import { makeFarArms } from './forestFarArms';
import { lodBands, OAK_PIXEL_RULE } from '../../lod/pixelRule';
import type { OakLeaf3d } from '../../config/oakLab';
import { FOREST_WALK_LAB } from '../../config/forestWalkLab';
import { meshKeep, meshKeep3, sphereGapWorld, OAK_RECORD_CENTRE } from './forestHandoff';
import { standXform, applyXform } from './standXform';
import type { LeafInstance } from '../veg/tree/leaves';
import { bakeMergedLeaves } from '../veg/mergedLeaves';
import { leafRank } from './foliageCoverage'; import { simpleStrideMul } from './simpleLeafSize';

/** Crown recipe per level: a leaf tier (0 lobed, 1 rounded, 2 blade) and an anchor stride.
 *  sqrt(stride) area growth keeps the projected crown covered as leaves are thinned out. */
export interface CrownRecipe {
  readonly tier: number;
  readonly stride: number;
  /** HQ3: outline samples for a sub-pixel leaf - same rounded tier, cheaper mesh. */
  readonly samplesOverride?: number;
}
const BASE_RECIPES: readonly CrownRecipe[] = [
  { tier: 1, stride: 1 },   // Q1 hero: EVERY leaf, original size, hero's 3-10 m tier + material
  { tier: 1, stride: 8 },   // L1 (9-90 m): the plan's 'simple leaves' = rounded tier, not blades
  // HQ3: the L2/L3 bands start past leafM/(1.5*pxPerM) ~ 36 m, where a 15 cm leaf is
  // < 2.7 px - 4 outline samples still cover that with <= 0.7 px/chord. Lobes stay 0
  // (rounded), so a governor band move can never reintroduce diamond cards.
  { tier: 1, stride: 16, samplesOverride: FOREST_WALK_LAB.quality.farStandLeafSamples },
  { tier: 1, stride: 32, samplesOverride: FOREST_WALK_LAB.quality.farStandLeafSamples },
];
/** F1.10 lab arms (read once at module init; absent = the tuned default, untouched):
 *  ?l1StrideX=<n> multiplies the L1 stride, ?l2StrideX=<n> the L2+ strides. Survivors still
 *  grow sqrt(stride) in buildForestLod, so crown leaf area (coverage) holds by construction. */
const strideArm = (k: string): number => { const v = Number(new URLSearchParams(globalThis.location?.search ?? '').get(k)); return v > 0 ? v : 1; };
const L1_STRIDE_X = strideArm('l1StrideX'), L2_STRIDE_X = strideArm('l2StrideX');
export const STAND_RECIPES: readonly CrownRecipe[] = BASE_RECIPES.map((r, i) =>
  ({ ...r, stride: r.stride * FOREST_WALK_LAB.quality.standLeafStrideMul * simpleStrideMul(i) * (i === 1 ? L1_STRIDE_X : i >= 2 ? L2_STRIDE_X : 1) }));

/** WebGL-only stand materials: the shared hero treeMat clips tier-2 leaves by the HERO's
 *  distance bands (heroLeafClip), which strips the stand bare. Pin uLodMode=1 to disable the
 *  clip and uLodFade's tier to keep the baked tier fully drawn. WebGPU's TSL path needs none. */
export function makeStandMaterials(treeMat: THREE.ShaderMaterial, scale: number, density: number): THREE.ShaderMaterial[] {
  return [1, 2].map((tier) => {
    const m = treeMat.clone();
    m.uniforms = { ...treeMat.uniforms, uTreeScale: { value: scale }, uDensity: { value: density },
      uLodMode: { value: 1 },
      uLodFade: { value: new THREE.Vector4(1, 0.06, tier, tier) } };
    return m;
  });
}

/** Q1: the hero's own material for a full-quality stand tree. Only the distance clip is
 *  disabled (uLeaf3dBands pushed out of range), so the hero's leaf texture, translucency, AO
 *  and bark maps shade it exactly like the hero - unlike the tier-pinned stand material. */
export function makeHeroStandMaterial(treeMat: THREE.ShaderMaterial, scale: number, density: number): THREE.ShaderMaterial {
  const m = treeMat.clone();
  // (near, mid, fade, macro): near=0/fade=0 keeps the baked tier fully ON at any distance;
  // mid=1e9 keeps tier 2 off. This is the HERO's own clip path, not uLodMode=1.
  m.uniforms = { ...treeMat.uniforms, uTreeScale: { value: scale }, uDensity: { value: density },
    uLeaf3dBands: { value: new THREE.Vector4(0, 1e9, 0, 0) } };
  return m;
}

/** R6d: build the settled stand materials in one place; each owns its uniform objects. */
export function makeOwnedStandMaterials(mat: THREE.ShaderMaterial, leaf: THREE.ShaderMaterial,
  scale: number, density: number, wg: boolean, owned: Array<{ dispose(): void }>): {
  heroMat: THREE.ShaderMaterial; standMats: THREE.ShaderMaterial[];
  treeMat: THREE.ShaderMaterial; leafMat: THREE.ShaderMaterial;
} {
  const baseHero = makeHeroStandMaterial(mat, scale, density);
  baseHero.userData.standRole = 'hero'; mat.userData.standRole = 'far';
  const standMats = wg ? [] : makeStandMaterials(mat, scale, density);
  const heroMat = wg ? tslTreeMaterial(baseHero, true, true) : baseHero;
  const [treeMat, leafMat] = wg ? tslHeroMaterials(mat, leaf) : [mat, leaf];
  owned.push(heroMat, ...standMats, mat, leaf);
  return { heroMat, standMats, treeMat, leafMat };
}

export interface StandLod {
  meshes: THREE.Mesh[];
  /** R3: a Camera enables view culling of the bucket PUSH only; a Vector3 (the settle
   *  call, or a harness that has no camera) keeps the old unculled behaviour. */
  update(cam: THREE.Vector3 | THREE.Camera, dt: number): void;
  /** HAB H1: one signed keep per stand tree for the L4 impostor draw (+1 settled,
   *  +-e during the L3<->L4 fade, 0 while a mesh tier owns the tree). Null when ?far is absent. */
  farKeep(): Float32Array | null;
  /** R6d: number of trees currently in a 2 s LOD fade (for the walk probe). */
  fadingCount(): number;
  fadeT(): readonly number[];
  info(): { levels: number[]; counts: number[]; changes: number[]; maxChanges: number;
    bands: Array<{ startM: number; endM: number }>; scale: number; far: number;
    positions: Array<[number, number, number]>; heroCount: number };
  /** Q2: switch arms inside ONE page load - Infinity = MAX, 10 = Q1, 0 = TODAY. */
  setQuality(radiusM: number): void;
  /** HAB B1: move the mesh->impostor band (the mesh budget's distance). */
  setFarBand(startM: number, endM: number): void;
  resetProbe(): void;
  /** HAB H2c: pool of P extra slots for the nearest field trees (0 when flag absent). */
  poolInfo(): { start: number; size: number };
  poolFree(): number[];
  poolState(slot: number): LodState;
  poolCentre(slot: number): readonly [number, number, number];
  setPoolTree(slot: number, rec: Float32Array, centre: readonly [number, number, number], st: LodState): void;
  parkPoolSlot(slot: number): void;
}

interface Bucket {
  lastIds: number[] | null;
  lastKeep: number[] | null;
  mesh: THREE.Mesh | null;
  geo: THREE.InstancedBufferGeometry;
  mat: THREE.Material;
  data: Float32Array;   // N * STRIDE, rewritten when the membership changes
  count: number;
}

function makeBucket(src: THREE.BufferGeometry, mat: THREE.Material, data: Float32Array,
  instanceGeo: (src: THREE.BufferGeometry, extras: readonly string[], data: Float32Array, name: string) => THREE.InstancedBufferGeometry,
  name: string): Bucket {
  // A private copy: rewriting one level must not disturb another's placement records.
  const own = data.slice();
  const extras = ['aPart', 'aHeight', 'aBark', 'aDepth', 'aRank', 'aLeafC'];
  // R7b: the wood geometry carries aMacro (heroBarkMacro multiplies bark albedo by
  // macro.y); the merged crown sources have none, so never invent one for them.
  if (src.getAttribute('aMacro')) extras.push('aMacro');
  const geo = instanceGeo(src, extras, own, name);
  geo.instanceCount = 0;
  return { geo, mat, data: own, count: 0, lastIds: null, lastKeep: null, mesh: null };
}

function writeBucket(b: Bucket, base: Float32Array, ids: readonly number[], keep?: ReadonlyMap<number, number>): void {
  // HQ1/R6d: skip a re-upload when neither membership nor signed keep changed. A fading
  // bucket is empty on most frames; its packed buffer is large, so skipping the empty
  // frames is what keeps the walk from re-uploading every instance buffer every frame.
  const sig = keep ? ids.map((id) => keep.get(id) ?? 1) : null;
  if (b.lastIds && b.lastIds.length === ids.length && b.lastIds.every((v, k) => v === ids[k])
    && (sig === null ? b.lastKeep === null
      : b.lastKeep !== null && b.lastKeep.length === sig.length && b.lastKeep.every((v, k) => v === sig[k]))) return;
  // Look the buffer up on every write: packVertexBuffers (WebGPU) replaces it after build with
  // a packed copy. The packed instance stride is the sum of the five placement attrs = I.STRIDE
  // with the same offsets, so a whole record can be copied at record index * I.STRIDE.
  const attr = b.geo.getAttribute('aXZ') as THREE.InterleavedBufferAttribute;
  const live = attr.data;
  const dst = live.array as Float32Array;
  const stride = live.stride;
  ids.forEach((id, k) => {
    for (let j = 0; j < I.STRIDE; j++) dst[k * stride + j] = base[id * I.STRIDE + j]!;
    if (keep) dst[k * stride + I.BIRTH] = keep.get(id) ?? 1;
  });
  b.count = ids.length;
  b.lastIds = ids.slice();
  b.lastKeep = sig;
  b.geo.instanceCount = ids.length;
  live.needsUpdate = true;
}

/** WebGPU caps one GPU buffer at 256 MB; a full 128k-leaf hero crown needs ~440 MB. Split the
 *  leaves into chunks: each is a separate instanced draw over the SAME trees, so every leaf is
 *  still drawn, no pruning/growth, and no single buffer exceeds the limit. */
const CROWN_CHUNK_LEAVES = 30000;

function crownBuckets(items: readonly LeafInstance[], blade: OakLeaf3d, r: CrownRecipe,
  seed: number, grow: number, mat: THREE.Material, data: Float32Array,
  instanceGeo: (src: THREE.BufferGeometry, extras: readonly string[], data: Float32Array, name: string) => THREE.InstancedBufferGeometry,
  name: string, baked: THREE.BufferGeometry[]): Bucket[] {
  const keep = 1 / r.stride;
  // Thin by SHOOT (a twig keeps or loses all its leaves): a per-leaf thinning left lone leaves in the air.
  const kept = keep >= 1 ? [...items] : items.filter((it) => leafRank(it.shoot, seed) < keep);
  const g = r.stride <= 1 ? 1 : grow;
  const out: Bucket[] = [];
  // K4 A1: `baked` holds this level's chunks once; the fade twin reuses them (same leaves).
  for (let from = 0, k = 0; from < kept.length; from += CROWN_CHUNK_LEAVES, k++) {
    baked[k] ??= bakeMergedLeaves(kept.slice(from, from + CROWN_CHUNK_LEAVES)
      .map((it) => ({ ...it, size: it.size * g })), blade, r.tier, r.samplesOverride);
    out.push(makeBucket(baked[k]!, mat, data, instanceGeo, `${name}_${out.length}`));
  }
  return out;
}

/**
 * R6a: one tree's mesh keep in the mesh<->impostor hand-off band. This is the CPU mirror of
 * the SI side's `impostorKeep3`; both tiers use the same bayer4 so a pixel is drawn by exactly
 * one tier. `?handoffM=N` is the deprecated fixed-distance A/B; the sphere rule reads the bake's
 * transformed record centre, never a typed radius. Inert on this baseline: only called when
 * `?imp=1` arms the A/B - R6c turns the hand-off on and adds the complementary dissolve.
 * Inputs: i (tree record), data (I.STRIDE placement floats), eye (world), config.
 * Output: keep in [0,1]; 0 removes the mesh bucket (and any caster) for this tree.
 */
export function meshHandoffKeep(i: number, data: Float32Array, eye: THREE.Vector3,
  override: number, cfg: typeof FOREST_WALK_LAB.quality, mode: 'sphere' | 'ring'): number {
  const o = i * I.STRIDE;
  const x = data[o + I.XZ]!, z = data[o + I.XZ + 1]!, scale = data[o + I.PARAMS]!;
  const dh = Math.hypot(eye.x - x, eye.z - z);
  if (override > 0) return dh > override ? 0 : 1;
  if (mode === 'ring') return meshKeep(dh, scale, cfg);
  const centre = applyXform(standXform({
    yaw: Math.atan2(data[o + I.ROT + 1]!, data[o + I.ROT]!), scale,
    tiltX: data[o + I.ROT + 2]!, tiltZ: data[o + I.ROT + 3]!
  }, x, data[o + I.CUTS]!, z), OAK_RECORD_CENTRE);
  return meshKeep3(sphereGapWorld(eye.x - centre[0], eye.y - centre[1], eye.z - centre[2], scale, cfg), cfg);
}

/** R6a: read the inert hand-off A/B switches once at build. Off unless ?imp=1. */
function handoffArms(query: URLSearchParams | null): { on: boolean; override: number; mode: 'sphere' | 'ring' } {
  return { on: query?.get('imp') === '1', override: Number(query?.get('handoffM') ?? 0) || 0,
    mode: query?.get('handoff') === 'ring' ? 'ring' : FOREST_WALK_LAB.quality.mode };
}

/**
 * Build one wood + one crown instanced draw per LOD level and install them in `scene`.
 * `add(mesh)` is the caller's hook (it also owns sea-pass exclusion + disposal).
 */
/** R6d: settled + dissolve bucket sets, built from the same geometry and placement copy. */
function buildBucketSets(o: { src: THREE.BufferGeometry; mat: THREE.Material;
  heroMat: THREE.Material; standMats: readonly THREE.Material[]; data: Float32Array;
  instanceGeo: (s: THREE.BufferGeometry, e: readonly string[], d: Float32Array, n: string) => THREE.InstancedBufferGeometry;
  woodLevels: readonly THREE.BufferAttribute[]; items: readonly LeafInstance[]; blade: OakLeaf3d;
  seed: number; grows: readonly number[]; dissolveOf: (m: THREE.Material) => THREE.Material;
}): { buckets: Bucket[][]; fadeBuckets: Bucket[][] } {
  const bakedByLevel: THREE.BufferGeometry[][] = STAND_RECIPES.map(() => []);
  const build = (dissolve: boolean): Bucket[][] => STAND_RECIPES.map((_, level) => {
    const baseWood = o.mat;
    const baseCrown = level === 0 ? o.heroMat
      : o.standMats.length ? (o.standMats[STAND_RECIPES[level]!.tier === 1 ? 0 : 1] ?? o.mat) : o.mat;
    // Settled and fading draws of a level must look identical, so both use the dissolve twin
    // (settled at keep +1). Only the L0 crown keeps its opaque variant: measured identical to
    // its twin. Before this, wood and L1+ crowns switched bark/moss values at every fade.
    const woodMat = o.dissolveOf(baseWood);
    const crownMat = dissolve || level > 0 ? o.dissolveOf(baseCrown) : baseCrown;
    const suffix = dissolve ? '_fade' : '';
    const wood = makeBucket(o.src, woodMat, o.data, o.instanceGeo, `oak_f${level}_wood${suffix}`);
    const full = typeof location !== 'undefined' && new URLSearchParams(pageSearch()).get('fwWood') === 'full';
    if (o.woodLevels.length && !full) wood.geo.setIndex(o.woodLevels[Math.min(level, o.woodLevels.length - 1)]!);
    const recipe = STAND_RECIPES[level]!;
    return [wood, ...crownBuckets(o.items, o.blade, recipe, o.seed, o.grows[level]!, crownMat,
      o.data, o.instanceGeo, `oak_f${level}_crown${suffix}`, bakedByLevel[level]!)];
  });
  return { buckets: build(false), fadeBuckets: build(true) };
}

/** R6d: largest built crown bound, used for the screen-edge cull sphere. */
function crownBound(buckets: Bucket[][]): number {
  return Math.max(0, ...buckets.flat().filter((b) => b.geo.name.includes('_crown'))
    .map((b) => { if (!b.geo.boundingSphere) b.geo.computeBoundingSphere(); return b.geo.boundingSphere!.radius; }));
}

/** Settled buckets draw the dissolve twin at keep +1 (an empty map writes 1 for every tree). */
const SOLID: ReadonlyMap<number, number> = new Map();

/** R6d: one settled write and one signed-keep write per level. */
function writeAll(buckets: Bucket[][], fade: Bucket[][], grouped: number[][],
  fGrouped: number[][], fKeep: Map<number, number>[], data: Float32Array): void {
  for (let l = 0; l < buckets.length; l++) {
    for (const b of buckets[l]!) { writeBucket(b, data, grouped[l]!, SOLID); if (b.mesh) b.mesh.visible = b.count > 0; }
    for (const b of fade[l]!) { writeBucket(b, data, fGrouped[l]!, fKeep[l]!); if (b.mesh) b.mesh.visible = b.count > 0; }
  }
}

/** HAB H1: the impostor's keep is the L4 weight on arrival; on the way out it carries
 *  the incoming mesh weight with a negative sign (bayer inverted) - the exact complement.
 *  0 when L4 takes no part: a mesh<->mesh fade never shows the impostor (stand AND pool). */
export function farKeepOf(w: readonly number[], to: number): number {
  const ki = w[4]!;
  return ki > 0 ? (to === 4 ? ki : -w[to]!) : 0;
}

/** HAB H1: one signed-keep entry per mesh level, never an extra impostor bucket. */
function writeFarGroups(w: readonly number[], to: number, settled: boolean, i: number,
  grouped: number[][], fadeGrouped: number[][], fadeKeep: Map<number, number>[]): void {
  for (let l = 0; l < 4; l++) {
    const wl = w[l]!;
    if (wl <= 0) continue;
    if (settled) grouped[l]!.push(i);
    else { fadeGrouped[l]!.push(i); fadeKeep[l]!.set(i, l === to ? wl : -w[to]!); }
  }
}

/** HAB H1: the flag-absent path, unchanged - solid keep for a settled tree, signed
 *  complementary keeps for the two halves of a mesh<->mesh fade. */
function writeMeshGroups(bucket: number, settled: boolean, next: LodState, i: number,
  grouped: number[][], fadeGrouped: number[][], fadeKeep: Map<number, number>[]): void {
  if (settled) { grouped[bucket]!.push(i); return; }
  const e = lodWeights(next)[bucket]!;
  fadeGrouped[bucket]!.push(i); fadeKeep[bucket]!.set(i, e);
  // HAB H2a fix: a tree fading INWARD has bucket = to < from; clamping to `bucket` here
  // pushed the same id twice into one fade bucket (132 entries in a 100-slot buffer ->
  // WebGPU validation error). The flag-absent twin must use the OUTGOING level, as at base.
  const from = Math.min(STAND_RECIPES.length - 1, next.from);
  fadeGrouped[from]!.push(i); fadeKeep[from]!.set(i, -e);
}

/** R3: the tree's bound comes from the BUILT geometry; the push is culled, the state is not. */
function treeVisible(frustum: THREE.Frustum, sphere: THREE.Sphere, camera: THREE.Camera | null,
  boundR: number, crownBoundR: number, data: Float32Array, centre: readonly [number, number, number], i: number): boolean {
  if (!camera) return true;
  const o = i * I.STRIDE;
  sphere.center.set(centre[0], centre[1] + 0.55 * data[o + I.PARAMS + 2]!, centre[2]);
  sphere.radius = Math.max(boundR, crownBoundR) * data[o + I.PARAMS]! + 1;
  return frustum.intersectsSphere(sphere);
}

function setFrustum(camera: THREE.Camera, frustum: THREE.Frustum, viewProj: THREE.Matrix4): void {
  camera.updateMatrixWorld();
  frustum.setFromProjectionMatrix(viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
}

function clearGroups(grouped: number[][], fadeGrouped: number[][], fadeKeep: Map<number, number>[]): void {
  for (const g of grouped) g.length = 0;
  for (const g of fadeGrouped) g.length = 0;
  for (const k of fadeKeep) k.clear();
}

function farWeights(arr: Float32Array, i: number, next: LodState): number[] {
  const w = lodWeights(next, 5);
  arr[i] = farKeepOf(w, next.to);
  return w;
}

/** Tree i's crown centre: ground cut (I.CUTS) at the bole, x/z from I.XZ. */
function treeCentres(data: Float32Array, n: number): Array<[number, number, number]> {
  const out: Array<[number, number, number]> = [];
  for (let i = 0; i < n; i++) out.push([
    data[i * I.STRIDE + I.XZ]!, data[i * I.STRIDE + I.CUTS]!, data[i * I.STRIDE + I.XZ + 1]!,
  ]);
  return out;
}

/** H2c: the pool's slot APIs. Kept out of buildForestLod so the builder stays under the
 *  file-size rule. A slot write invalidates every bucket cache, or writeBucket's unchanged-id
 *  shortcut would keep the previous tree's placement data. */
function makePoolApi(data: Float32Array, centres: Array<[number, number, number]>,
  states: LodState[], changes: number[], buckets: Bucket[][], fadeBuckets: Bucket[][],
  n: number, poolStart: number, poolSize: number, dirtySlots: Set<number>): Pick<StandLod,
    'poolInfo' | 'poolFree' | 'poolState' | 'poolCentre' | 'setPoolTree' | 'parkPoolSlot'> {
  const invalidate = (slot: number): void => { dirtySlots.add(slot); };
  const park = (slot: number): void => {
    const o = slot * I.STRIDE;
    data.fill(0, o, o + I.STRIDE);
    data[o + I.XZ] = 1e7; data[o + I.XZ + 1] = 1e7; data[o + I.CUTS] = 0;
    data[o + I.ROT] = 1; data[o + I.PARAMS] = 1; data[o + I.PARAMS + 1] = 1;
    data[o + I.PARAMS + 2] = 12;
    centres[slot] = [1e7, 0, 1e7]; states[slot] = initialLod(4); changes[slot] = 0;
    invalidate(slot);
  };
  return {
    poolInfo: () => ({ start: poolStart, size: poolSize }),
    poolFree: () => {
      const out: number[] = [];
      for (let i = poolStart; i < n; i++) {
        const st = states[i]!;
        if (st.to === 4 && st.t >= 1) out.push(i);
      }
      return out;
    },
    poolState: (slot) => states[slot]!,
    poolCentre: (slot) => centres[slot]!,
    setPoolTree: (slot, rec, centre, st) => {
      data.set(rec.subarray(0, I.STRIDE), slot * I.STRIDE);
      centres[slot] = [centre[0], centre[1], centre[2]];
      states[slot] = st; changes[slot] = 0; invalidate(slot);
    },
    parkPoolSlot: park
  };
}

/** H2c: only buckets holding a changed slot lose their upload-skip cache. */
function flushDirty(buckets: Bucket[][], fade: Bucket[][], dirty: Set<number>): void {
  if (!dirty.size) return;
  for (const set of [buckets, fade]) for (const level of set) for (const b of level) {
    if (b.lastIds && b.lastIds.some((id) => dirty.has(id))) { b.lastIds = null; b.lastKeep = null; }
  }
  dirty.clear();
}

export function buildForestLod(opts: {
  src: THREE.BufferGeometry; mat: THREE.Material; standMats: readonly THREE.Material[];
  heroMat: THREE.Material; data: Float32Array;
  items: readonly LeafInstance[]; blade: OakLeaf3d; seed: number;
  fovDeg: number; screenH: number;
  instanceGeo: (src: THREE.BufferGeometry, extras: readonly string[], data: Float32Array, name: string) => THREE.InstancedBufferGeometry;
  woodLevels: readonly THREE.BufferAttribute[];
  /** R6d: dissolve twin of a settled material (aBirth -> vKeep). */
  dissolveOf: (base: THREE.Material) => THREE.Material;
  /** FW7: governor's screen-error scale, shrinks the band distances when over budget. */
  scale?: () => number;
  /** HAB H2c: extra pool slots appended after the stand records; 0 = unchanged build. */
  poolSize?: number;
  add(mesh: THREE.Mesh): void;
}): StandLod {
  const { src, mat, standMats, heroMat, data, items, blade, seed, fovDeg, screenH, instanceGeo, woodLevels, dissolveOf, scale, add } = opts;
  let heroRadiusM: number = FOREST_WALK_LAB.quality.heroRadiusM; const n = data.length / I.STRIDE, poolSize = opts.poolSize ?? 0, poolStart = n - poolSize;
  const bands = lodBands(OAK_PIXEL_RULE, fovDeg, screenH), row = OAK_PIXEL_RULE;

  // Tree i's crown centre: ground cut MINUS the sink baked into I.CUTS, plus 0.55 height.
  const centres = treeCentres(data, n);

  // Hero cap: the HERO_CAP nearest trees (by projected size at build time) start at L0.
  const heroes = rankHeroes(centres.map((c, i) => ({ id: i, projected: 1 / (1 + Math.hypot(c[0], c[2])) })));
  const query = typeof location === 'undefined' ? null : new URLSearchParams(pageSearch());
  const pin = { v: query?.get('fwLod') ?? '' }; Object.assign(globalThis, { __FWPIN: pin }); // lab: same-load LOD arms
  // R6a: OFF by default. `?imp=1` is the opt-in A/B that lets R6b/R6c compare the hand-off
  // against the mesh-only stand; with it absent no tree is touched (a zero-behaviour build).
  const arms = handoffArms(query), hcfg = FOREST_WALK_LAB.quality;
  const far = makeFarArms(query, n); // HAB H1: inert unless ?far=1
  const states: LodState[] = centres.map((_, i) => initialLod(pin.v ? Number(pin.v) : heroes.has(i) ? 0 : 1));

  // Survivor growth = sqrt(stride): keeping 1/stride of the leaves and growing each by
  // sqrt(stride) keeps the crown's total leaf area (= its see-through density) equal to the
  // full crown. The grid calibration (calibrateGrowth) saturated on its coarse cells and
  // left L1 at 32% of the L0 leaf area (measured from the meshes), which read as sparse.
  const grows = STAND_RECIPES.map((r) => Math.sqrt(r.stride));
  const dirtySlots = new Set<number>(); // H2c: slots whose tree changed this frame
  const { buckets, fadeBuckets } = buildBucketSets({ src, mat, heroMat, standMats, data, instanceGeo,
    woodLevels, items, blade, seed, grows, dissolveOf });
  const meshes: THREE.Mesh[] = []; for (const set of [buckets, fadeBuckets]) for (const level of set) for (const b of level) {
    const m = new THREE.Mesh(b.geo, b.mat);
    b.mesh = m; // R6d: hide empty buckets so three never walks their render items
    m.frustumCulled = false;
    add(m);
    meshes.push(m);
  }

  // A stable per-tree distance stagger spreads a level change over the whole stand instead of
  // flipping every tree at the same metre (the user's "little by little" rule).
  const jitter = centres.map((_, i) => (fadeDelay(seed, i) - 0.5) * 0.25); const grouped: number[][] = STAND_RECIPES.map(() => []);
  const fadeGrouped: number[][] = STAND_RECIPES.map(() => []), fadeKeep: Map<number, number>[] = STAND_RECIPES.map(() => new Map());
  // lod_probe: count settled level changes per tree. A straight walk must move a tree at
  // most once through each band edge; hysteresis in advanceLod is what guarantees it.
  const changes = new Array<number>(n).fill(0);

  // R3: the tree's world-space bound comes from the BUILT geometry, never a typed number.
  if (!src.boundingSphere) src.computeBoundingSphere(); const boundR = src.boundingSphere!.radius;
  // R6d E: crown chunks reach past the wood bound; use the larger built bound at the screen edge.
  const crownBoundR = crownBound(buckets), frustum = new THREE.Frustum();
  const viewProj = new THREE.Matrix4(), sphere = new THREE.Sphere();
  const heroBand = { startM: heroRadiusM * (1 - row.hysteresis), endM: heroRadiusM * (1 + row.hysteresis) };
  const baseBands = [heroBand, ...bands.slice(1)]; let lastScale = -1, liveBands = baseBands;
  const stepBands = (s: number): void => {
    if (s === lastScale) return;
    lastScale = s;
    liveBands = s === 1 ? baseBands : baseBands.map((b) => ({ startM: b.startM * s, endM: b.endM * s }));
  };
  const update = (cam: THREE.Vector3 | THREE.Camera, dt: number): void => {
    // R3: LOD/fade state advances for EVERY tree before culling, so turning back into
    // view never pops - only the bucket push is skipped for an off-screen tree.
    const camera = (cam as THREE.Camera).isCamera ? cam as THREE.Camera : null;
    const eye = camera ? camera.position : cam as THREE.Vector3;
    if (camera) setFrustum(camera, frustum, viewProj);
    stepBands(scale?.() ?? 1);
    far.seed(eye, camera, states, centres, jitter, n, liveBands, row.hysteresis, lastScale, pin.v);
    clearGroups(grouped, fadeGrouped, fadeKeep);
    for (let i = 0; i < n; i++) {
      // B1: pool slots carry no distance jitter - the budget ring, not a per-tree stagger,
      // decides which of them are mesh (jitter + hysteresis kept 88 of 300 slots at L4).
      const c = centres[i]!, d = Math.hypot(eye.x - c[0], eye.y - c[1], eye.z - c[2]) * (1 + (i >= poolStart ? 0 : jitter[i]!));
      // R6a: inert unless ?imp=1. A zero keep means the SI tier owns this tree entirely.
      if (arms.on && meshHandoffKeep(i, data, eye, arms.override, hcfg, arms.mode) <= 0) continue;
      const prev = states[i]!;
      const next = pin.v ? advanceLodTo(prev, Number(pin.v), dt, row.fadeS)
        : far.on ? advanceLodTo(prev, far.target(d, prev, liveBands, row.hysteresis, lastScale), dt, row.fadeS)
        : advanceLod(prev, d, dt, liveBands, row.hysteresis, row.fadeS);
      if (next.to !== prev.to) changes[i] = changes[i]! + 1;
      states[i] = next;
      // HAB H1: the impostor's keep is exactly the L4 weight while it is arriving;
      // while it is LEAVING it carries the incoming mesh weight with a negative sign,
      // so bayer picks one tier and only one (the complement of the mesh fade twin).
      const w = far.keeps ? farWeights(far.keeps, i, next) : null;
      if (!treeVisible(frustum, sphere, camera, boundR, crownBoundR, data, c, i)) continue;
      const settled = next.t >= 1 || next.from === next.to;
      if (w) {
        // One entry per mesh level: incoming +weight, outgoing -weight. L4 has no
        // mesh bucket; its outgoing half lives in the impostor's signed keep.
        writeFarGroups(w, next.to, settled, i, grouped, fadeGrouped, fadeKeep);
      } else {
        const bucket = Math.min(STAND_RECIPES.length - 1, pin.v ? Number(pin.v) : next.to);
        writeMeshGroups(bucket, settled, next, i, grouped, fadeGrouped, fadeKeep);
      }
    }
    flushDirty(buckets, fadeBuckets, dirtySlots);
    writeAll(buckets, fadeBuckets, grouped, fadeGrouped, fadeKeep, data);
  };
  // H1d: ALWAYS settle before the static shadow bake reads stand membership (H1b cause).
  update(new THREE.Vector3(), 1);
  changes.fill(0); // the settle is not a walk

  return {
    meshes, update, farKeep: () => far.keeps,
    ...makePoolApi(data, centres, states, changes, buckets, fadeBuckets, n, poolStart, poolSize, dirtySlots),
    fadingCount: () => fadeGrouped.reduce((a, g) => a + g.length, 0),
    fadeT: () => states.map((v) => v.t),
    info: () => ({ levels: states.map((s) => s.to), counts: buckets.map((b) => b[0]!.count),
      changes: [...changes], maxChanges: Math.max(0, ...changes),
      bands: far.on ? [...liveBands, far.bandAt(lastScale)] : liveBands, scale: lastScale,
      far: far.keeps ? far.keeps.reduce((a, k) => a + (k > 0.5 ? 1 : 0), 0) : 0,
      positions: centres.map((c) => [c[0], c[1], c[2]]), heroCount: buckets[0]![0]!.count }),
    setQuality: (r: number) => { heroRadiusM = r; },
    setFarBand: (s: number, e: number) => far.setBand(s, e),
    resetProbe: () => changes.fill(0),
  };
}
