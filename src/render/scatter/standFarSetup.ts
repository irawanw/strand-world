/* standFarSetup.ts - HAB H1: stand setup + ONE instanced impostor draw for the L4 trees.
 * Purpose: put the far tier of the approved stand on the GPU as one pack-variant-3 draw,
 *   using the SAME placement affine as the mesh so bole seat and yaw agree. The LOD decider
 *   owns each instance's signed keep through `mesh.userData.setKeep`.
 * Inputs: the stand's I.STRIDE placement records, the pack root, the scene and the owned list.
 * Outputs: the mesh (or null when the flag is absent / the backend is WebGL).
 * Invariants: inert unless ?far=1; no instance is drawn until the decider gives it a keep;
 *   the proxy origin is standXform(model bbox centre), never a typed y offset.
 * How to change safely: keep the iKeep attribute in sync with impostorMaterialTsl.ts. */
import { pageSearch } from '../../core/pageSearch';
import * as THREE from 'three';
import { I } from '../shared/instLayout';
import { mountFieldImpostor } from './fieldForestSetup';
import { createFieldPool, type FieldPoolApi } from './fieldPool';
import { primaryOf, type MixRow } from '../../world/scatter/variantMix';
import { buildInterior, calibrateShares, ecoPicker, ecologyContext } from '../../world/scatter/standEcology';
import { FOREST_WALK_LAB } from '../../config/forestWalkLab';
import { SCENE_POLICY } from '../../rtlab/scene';
import { urlParam } from '../../core/urlQuery';
import type { VariantRow } from '../../catalog/props/variants';
export { standCut } from './fieldForestSetup';
export { extendPoolData, meshBudget } from './fieldPool';

/** H2b: the field culler and K4's mesh pools (one per planted variant), driven once per frame
 *  from the primary sotmOakSystem.update(). */
const fieldCulls: Array<(cam: THREE.Camera) => void> = [];
const fieldPools: Array<ReturnType<typeof createFieldPool>> = [];
export function syncFieldCull(cam: THREE.Camera): void {
  for (const p of fieldPools) p.update(cam.position);
  for (const c of fieldCulls) c(cam);
}
interface FieldShare { api: FieldPoolApi; layerOfRow: (row: VariantRow) => number; ring: ReadonlyArray<readonly number[]> }
let shareField: (f: FieldShare) => void = () => {};
/** K4: the primary's stand materials; every other size's pool draws through them. */
export interface StandMats { mat: THREE.ShaderMaterial; sMats: readonly THREE.ShaderMaterial[];
  heroMat: THREE.ShaderMaterial; dissolveOf: (base: THREE.Material) => THREE.Material }
export let shareStandMats: (m: StandMats) => void = () => {};
export const primaryStandMats = new Promise<StandMats>((ok) => { shareStandMats = ok; });
const fieldShared = new Promise<FieldShare>((ok) => { shareField = ok; });

/** K4: a secondary variant's pool-only stand joins the field once the primary mounted it. A
 *  variant the field does not plant (not baked) gets no pool. */
export async function joinFieldPool(stand: StandLod, row: VariantRow): Promise<void> {
  const f = await fieldShared, k = f.layerOfRow(row), size = stand.poolInfo().size;
  if (k < 0 || size <= 0) return;
  fieldPools.push(createFieldPool(stand, f.api, size, { take: (id) => f.api.layerOf(id) === k, ring: f.ring }));
  console.info(`[K4] pool ${size} slots over ${row.id} sites (layer ${k})`);
}
import { standXform, applyXform } from '../shared/standXform';
import { hideFromSeaPass } from '../shared/seaPassHidden';
import type { StandLod } from '../shared/forestLod';
import type { ForestSpec } from './oakForest';
import { syncStandVariants } from '../shared/nodeMaterialTsl';
import { registerStandCasters } from './heroMaterialTsl';
import { registerStaticCaster as staticCaster, ALL_CASCADES } from '../shadow/shadowCasters';
import { shadowPassesOn } from '../../config/realism';
import { vegCastKilled } from './vegKindShadowCast';
import { resolveGlsl } from '../shared/glslIncludes';
import { packVertexBuffers } from './packVertexBuffers';
import shadowDepthSrc from '../../shaders/shadowDepth.frag.glsl?raw';
import { impostorLookFor } from '../../config/impostorLook';

/** K4 memory probe: CPU-side MB of a stand's geometry (each buffer once) and of its source. */
export function logStandMem(id: string, meshes: readonly THREE.Mesh[], src: THREE.BufferGeometry): void {
  const seen = new Set<ArrayBufferLike>();
  const mb = (gs: readonly THREE.BufferGeometry[]): number => {
    let n = 0;
    for (const g of gs) for (const a of [...Object.values(g.attributes), g.index]) {
      const arr = a ? ((a as { data?: { array: ArrayLike<number> & { buffer: ArrayBufferLike; byteLength: number } } }).data?.array
        ?? (a as unknown as { array: { buffer: ArrayBufferLike; byteLength: number } }).array) : null;
      if (arr && !seen.has(arr.buffer)) { seen.add(arr.buffer); n += arr.byteLength; }
    }
    return n / 1048576;
  };
  const rows = meshes.map((m) => ({ name: m.name, v: m.geometry.getAttribute('position')?.count ?? 0,
    mb: mb([m.geometry]), attrs: Object.keys(m.geometry.attributes).length })).sort((x, y) => y.mb - x.mb);
  console.info(`[K4mesh] ${id}: ` + rows.slice(0, 10).map((r) => `${r.name}:${r.mb.toFixed(0)}MB/${(r.v / 1e6).toFixed(2)}Mv/${r.attrs}a`).join(' | '));
  seen.clear();
  const stand = mb(meshes.map((m) => m.geometry)), s = mb([src]);
  console.info(`[K4mem] ${id}: stand ${stand.toFixed(0)} MB in ${meshes.length} meshes, source ${s.toFixed(0)} MB`);
}

/** A stand's meshes once built: variant sync, sun casters, one packed vertex buffer (WebGPU). */
export function prepStandMeshes(stand: StandLod, wg: boolean): void {
  syncStandVariants();
  if (shadowPassesOn() && !vegCastKilled('TREE'))
    registerStandCasters(stand.meshes, wg, resolveGlsl(shadowDepthSrc), staticCaster, ALL_CASCADES);
  if (wg) packVertexBuffers(stand.meshes);
}

/** HAB H1: everything after buildForestLod that the caller no longer needs to own.
 *  Moving it here keeps the oak system under the file cap; behaviour is unchanged. */
export async function finishStandSetup(o: {
  stand: StandLod; spec: ForestSpec; hx: number; hz: number; wg: boolean;
  scene: THREE.Scene; data: Float32Array; packRoot: string; treeScale: number; seed: number;
  /** K0: the planted variants (catalog rows x ecotope mix, catalog order); primaryOf(mix) is
   *  this system's tree (stand + pool), every row gets its share of the field sites. */
  mix: readonly MixRow[];
  /** the species' build height: a variant's world scale is its height over it. */
  buildM: number;
  heightAt: (x: number, z: number) => number; seaLevel: number;
  cut: (x: number, z: number) => boolean;
  owned: Array<{ dispose(): void }>;
}): Promise<THREE.Mesh | null> {
  const { stand, spec, hx, hz, wg } = o;
  prepStandMeshes(stand, wg);
  const bands = spec.mix.map((b) => `${b[0]}-${b[1]}m:${spec.positions.filter(([px, pz]) => {
    const r = Math.hypot(px - hx, pz - hz); return r >= b[0] && r < b[1]; }).length}`).join(' ');
  console.info(`[sotmOak] fwN=${spec.positions.length}/${spec.count}, half=${spec.halfM}m (${bands}), ${stand.meshes.length} LOD draws`);
  (window as unknown as { __FWLOD?: unknown }).__FWLOD = stand;
  console.info(`[HAB H1e] scale chain: uTreeScale ${o.treeScale.toFixed(4)} x I.PARAMS ` +
    `${o.data[I.PARAMS]!.toFixed(4)} = ${(o.treeScale * o.data[I.PARAMS]!).toFixed(4)}`);
  const primary = primaryOf(o.mix);
  // A variant whose far pack is not baked yet keeps its mesh tiers; far + field stay off.
  const { loadFarPack } = await import('../veg/pack/farPack');
  const baked: MixRow[] = [];
  for (const m of o.mix) {
    try { await loadFarPack(o.packRoot, m.row.pack.index); baked.push(m); } catch (e) {
      console.warn(`[sotmOak] ${m.row.id}: far pack ${m.row.pack.index} not baked (${String(e)}): not planted`);
    }
  }
  if (!baked.some((m) => m.row === primary)) return null;
  const eco = { ...FOREST_WALK_LAB.trees.ecology,
    on: FOREST_WALK_LAB.trees.ecology.on && urlParam('eco') !== '0' };
  const baseCtx = ecologyContext(o.heightAt, o.seed, eco);
  const farImp = await mountStandFarImpostor({ scene: o.scene, wg, owned: o.owned,
    packRoot: o.packRoot, packVariant: primary.pack.index, data: o.data, count: spec.positions.length,
    treeScale: o.treeScale, seed: o.seed });
  // HAB H2a + K2: ONE field draw for every baked variant - atlas arrays, per-site layer pick
  // (variantAt over the baked rows), per-layer world scale; the mesh pool takes the primary's trees.
  if (o.wg) {
    const packs = await Promise.all(baked.map((m) => loadFarPack(o.packRoot, m.row.pack.index)));
    const arrays = baked.length > 1 ? await (await import('../veg/pack/atlasArray')).loadAtlasArrays(o.packRoot, packs) : null;
    const poolLayer = baked.findIndex((m) => m.row === primary);
    const imp = await mountFieldImpostor({ scene: o.scene, owned: o.owned, packRoot: o.packRoot,
      packVariant: primary.pack.index, heightAt: o.heightAt, seaLevel: o.seaLevel, cut: o.cut,
      treeScale: o.treeScale, standParams: o.data[I.PARAMS] ?? 1, primary: true,
      ...(arrays ? { layers: { packs, arrays, treeScales: baked.map((m) => m.row.heightM / o.buildM),
        pick: ecoPicker(baked, eco, baseCtx, siteU), poolLayer,
        pickFactory: (rec, stride) => {
          const expected = Math.PI * eco.interiorR ** 2 / SCENE_POLICY.treeStep ** 2;
          const interiorFn = buildInterior(rec, stride, 16, eco.interiorR, expected);
          const ctx = { ...baseCtx, interior: interiorFn };
          const sites: [number, number][] = [];
          for (let i = 0; i < rec.length / stride; i++) sites.push([rec[i * stride]!, rec[i * stride + 2]!]);
          const cal = eco.keepShares && eco.on ? calibrateShares(baked, eco, ctx, sites, eco.keepSharesTarget) : undefined;
          return ecoPicker(baked, eco, ctx, siteU, cal);
        },
        crownR: packs.map((p, k) => crownRadius(p.meta, baked[k]!.row.heightM)) } } : {}) });
    if (imp) {
      fieldCulls.push(imp.userData.cullUpdate as (cam: THREE.Camera) => void);
      const api = imp.userData as unknown as FieldPoolApi, ring = stand.info().positions.slice(0, stand.poolInfo().start);
      if (stand.poolInfo().size > 0) {
        const pool = createFieldPool(stand, api, stand.poolInfo().size, { take: (id) => api.layerOf(id) === poolLayer, ring });
        fieldPools.push(pool); Object.assign(window, { __POOL: pool, __POOLS: fieldPools });
        console.info(`[HAB H2c] pool ${stand.poolInfo().size} slots over ${primary.id} sites (B1)`);
      }
      shareField({ api, ring, layerOfRow: (row) => baked.findIndex((m) => m.row === row) });
    }
  }
  console.info(`[K2] field: ${baked.map((m) => `${m.row.id} ${m.weight}`).join(', ')} in ONE draw`);
  return farImp;
}

/** K3: a variant's world crown radius - the mean horizontal half extent of its baked frame
 *  bounds, at the row's height (the pack was baked at that height; this only removes the bake's
 *  rounding). */
function crownRadius(meta: { bounds: readonly number[]; height?: number }, heightM: number): number {
  const b = meta.bounds, half = ((b[3]! - b[0]!) + (b[5]! - b[2]!)) / 4;
  return half * heightM / (meta.height ?? heightM);
}

/** Uniform 0..1 per site from its world position (the site grid is fixed, so it is stable). */
function siteU(x: number, z: number): number {
  const h = Math.sin(Math.round(x * 8) * 12.9898 + Math.round(z * 8) * 78.233) * 43758.5453;
  return h - Math.floor(h);
}

/** One call per frame: push the decider's signed keeps into the instance attribute. */
export function syncFarKeep(imp: THREE.Mesh | null, keep: Float32Array | null): void {
  if (imp && keep) (imp.userData.setKeep as (v: ArrayLike<number>) => void)(keep);
}

export async function mountStandFarImpostor(o: {
  scene: THREE.Scene; wg: boolean; owned: Array<{ dispose(): void }>;
  packRoot: string; packVariant: number; data: Float32Array; count: number; treeScale: number;
  seed: number;
}): Promise<THREE.Mesh | null> {
  // The instanced material is a TSL node material; WebGL keeps the H0 probe unchanged.
  // HAB H2a: ?field=1 implies far=1, so the stand's L4 draw is mounted too.
  const q = new URLSearchParams(pageSearch());
  if ((q.get('far') !== '1' && q.get('field') !== '1') || !o.wg) return null;
  const [{ loadFarPack }, { createImpostorInstances }] = await Promise.all([
    import('../veg/pack/farPack'), import('../veg/pack/impostorInstances')]);
  const pack = await loadFarPack(o.packRoot, o.packVariant);
  const b = pack.meta.bounds;
  const bc: [number, number, number] = [(b[0]! + b[3]!) / 2, (b[1]! + b[4]!) / 2, (b[2]! + b[5]!) / 2];
  const placements = Array.from({ length: o.count }, (_, i) => {
    const p = i * I.STRIDE;
    const yaw = Math.atan2(o.data[p + I.ROT + 1]!, o.data[p + I.ROT]!);
    const tree = o.data[p + I.PARAMS]!;
    // HAB H1e: the mesh is placed at uTreeScale * I.PARAMS; the impostor must match BOTH,
    // including the proxy centre offset (bc is in the same tree-local metres as the mesh).
    const q = new URLSearchParams(pageSearch());
    const pin = Number(q.get('farScale'));
    const scale = (Number.isFinite(pin) && pin > 0 ? pin : o.treeScale) * tree;
    const m = standXform({ yaw, scale, tiltX: o.data[p + I.ROT + 2]!,
      tiltZ: o.data[p + I.ROT + 3]! }, o.data[p + I.XZ]!, o.data[p + I.CUTS]!, o.data[p + I.XZ + 1]!);
    const c = applyXform(m, bc);
    return { pos: new THREE.Vector3(c[0], c[1], c[2]), yaw, scale };
  });
  const imp = createImpostorInstances(pack, placements, 0);
  // HAB H1e 2/2: relight from the measured mesh/impostor RGB ratio (see impostorLook.ts).
  const u = (imp.material as THREE.ShaderMaterial).uniforms;
  const look = impostorLookFor(pack);
  if (u.uShade) u.uShade.value = look.shade;
  if (u.uTint) (u.uTint.value as THREE.Vector3).set(...look.tint);
  imp.name = 'impostor.stand.far';
  hideFromSeaPass(imp, 'subTexel');
  o.scene.add(imp);
  o.owned.push({ dispose: () => { imp.geometry.dispose(); (imp.material as THREE.Material).dispose(); } });
  (window as unknown as { __FARIMP?: unknown }).__FARIMP = imp;
  console.info(`[HAB H1] ${placements.length} far impostors in ONE draw (pack variant 3)`);
  return imp;
}
