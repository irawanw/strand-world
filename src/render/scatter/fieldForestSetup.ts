/* fieldForestSetup.ts - HAB H2a/H2b: draw the 282k policy forest as ONE impostor instance draw.
 * Purpose: reuse the POC placement (src/rtlab/scene.ts forestRecords) and the H1 impostor
 *   pack/instances for the field outside the approved stand; no field mesh yet.
 * Inputs: heightAt/seaLevel/stand cut, pack root, treeScale (uTreeScale), scene/owned, camera.
 * Outputs: the field mesh (or null when ?field=1 is absent / the backend is not WebGPU),
 *   exposed as window.__FIELDIMP for same-load on/off cost arms.
 * Invariants: flag-only; the stand footprint with one crown gap is removed; placements use
 *   the EXACT standXform + proxy-centre chain as H1 (never derive the frame from geometry);
 *   the record count is built with a loop, never `arr.push(...big)` (282k stack trap).
 * H2b: records are sorted into 64 m cells at load. Each frame tests CELL AABBs (with crown
 *   height) against the frustum, adds a one-cell margin, and re-packs the instance range
 *   ONLY when the visible CELL SET changes - never a per-tree test or upload per frame.
 * PT.8h: inside each cell the instances are hash-sorted at load; a repack draws
 * only a PREFIX of each cell - keep(camera distance) from IMPOSTOR_DENSITY, with
 * survivor scale compensation sqrt(1/keep) clamped. Density follows the CAMERA.
 * How to change safely: keep the scale chain printed at boot in sync with standFarSetup. */
import * as THREE from 'three';
import { forestRecords, SCENE_POLICY } from '../../rtlab/scene';
import { footprintKeep } from '../../world/scatter/footprintThin';
import { woodBaseRadius, seatOnSlope } from '../../world/scatter/slopeSeat';
import { standXformInto } from '../shared/standXform';
import { hideFromSeaPass } from '../shared/seaPassHidden';
import { I } from '../shared/instLayout';
import { impostorLookFor } from '../../config/impostorLook';
import { ecologyStats } from '../../world/scatter/standEcology';
import { hash3 } from '../../world/noise/hashNoise';
import { installFieldCuller, cellKey, type Cell } from './fieldCuller';
type LoadedPack = Awaited<ReturnType<typeof import('../veg/pack/farPack')['loadFarPack']>>;
type AtlasArrays = Awaited<ReturnType<typeof import('../veg/pack/atlasArray')['loadAtlasArrays']>>;
type ImpPlacement = Parameters<typeof import('../veg/pack/impostorInstances')['createImpostorInstances']>[1][number];

const CELL_M = 64; // H2b: fixed cell side, metres (tunable data, not a magic number)
/** E1: ONE 8 x layers R32F table of every pack's per-mip coverage cut. Nearest sampling, so the
 *  shader reads the exact baked threshold at row floor(vLayer + 0.5) (B1: never truncate). */
function coverageTable(packs: readonly LoadedPack[]): THREE.DataTexture {
  const data = new Float32Array(packs.length * 8);
  packs.forEach((p, r) => {
    const thr = (p.meta.atlas as { covThr?: number[] }).covThr ?? [];
    for (let k = 0; k < 8; k++) data[r * 8 + k] = thr[k] ?? 0.5;
  });
  const t = new THREE.DataTexture(data, 8, packs.length, THREE.RedFormat, THREE.FloatType);
  t.minFilter = THREE.NearestFilter; t.magFilter = THREE.NearestFilter;
  t.generateMipmaps = false; t.needsUpdate = true;
  return t;
}

export interface FieldMountOpts {
  scene: THREE.Scene;
  owned: Array<{ dispose(): void }>;
  packRoot: string;
  /** this mount's variant far pack index (catalog/props/variants.ts) */
  packVariant: number;
  /** mixed field: keep only the sites this variant owns (absent = every site). */
  siteKeep?: (x: number, z: number) => boolean;
  /** the mount the mesh pool runs over (the planted variant's). */
  primary?: boolean;
  /** K2: ONE draw for several variants - per-site layer pick, per-layer pack and world scale.
   *  `poolLayer` is the primary's layer (its crown is the site grid's design crown).
   *  K3: `crownR` is each layer's world crown radius; a wider crown than the pool layer's claims
   *  its footprint (world/scatter/footprintThin). */
  layers?: { packs: readonly LoadedPack[]; arrays: AtlasArrays; treeScales: readonly number[];
    pick: (x: number, z: number) => number; poolLayer: number; crownR: readonly number[];
    /** the layer of every record, already chosen (mixed species); replaces `pick` */
    layerOf?: Uint8Array;
    /** Ecology needs the site records for its interior field; built before thinning. */
    pickFactory?: (records: Float32Array, stride: number) => (x: number, z: number) => number };
  heightAt: (x: number, z: number) => number;
  seaLevel: number;
  /** PT.8c: a runtime-baked pack (no pack files loaded) + its site records;
   * when present, neither loadFarPack nor forestRecords runs. */
  packOverride?: LoadedPack;
  recordsOverride?: Float32Array;
  /** the records are already K4-seated with this mount's exact radius (ptStand's
   * worker seat): skip the main-thread seatOnSlope */
  seated?: boolean;
  /** true = site is inside the stand footprint (already grown by one crown). */
  cut: (x: number, z: number) => boolean;
  treeScale: number;
  /** stand I.PARAMS, printed next to the record scale for the chain proof. */
  standParams: number;
  /** PT.10b: this mount's own keep(d) curve (default = the oak IMPOSTOR_DENSITY). */
  density?: import('./fieldCuller').DensityRow;
  /** PT.10f: install the far-shade bake for this field (default true). The far
   * shade map is a SINGLETON texture (shadow/farShadeMap): every field's bake
   * replaces it, so only the tree field may claim it - ground-plant fields
   * pass false or their splats erase the oak groves' shadows. */
  farShade?: boolean;
  /** PT.13 CP2: install the H2b cell culler + its sun caster (default true).
   * Ground-plant fields pass false: nothing drives their cullUpdate (no mesh
   * pool owns them; they draw their whole ring) and every install registered
   * ANOTHER sun caster and TSL material - a fly hitch with no visual gain.
   * Planner review fix 2: false also drops installFieldSunCaster for those
   * fields (accepted; PT.14 CP3 restores plant shadows the cheap way). */
  cull?: boolean;
  /** PT.14 CP3: ground-plant fields only - root-shade the impostor colours
   *  (forest shade x sun shadow at each origin). Absent = tree fields, unchanged. */
  groundShade?: boolean;
}

/** HAB H2a: stand footprint grown by one crown gap, as a forestRecords cut predicate.
 *  The gap is two crown radii, so a field tree's crown never touches a stand tree's crown. */
export function standCut(positions: ReadonlyArray<readonly [number, number]>,
  crownR: number): (x: number, z: number) => boolean {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [px, pz] of positions) {
    if (px < minX) minX = px; if (px > maxX) maxX = px;
    if (pz < minZ) minZ = pz; if (pz > maxZ) maxZ = pz;
  }
  const gap = crownR * 2;
  return (x, z) => x > minX - gap && x < maxX + gap && z > minZ - gap && z < maxZ + gap;
}

/** K4: each size's flared base, read from its own wood, seated at the lowest ground under it. */
function packCenter(p: LoadedPack): [number, number, number] {
  const q = p.meta.bounds; return [(q[0]! + q[3]!) / 2, (q[1]! + q[4]!) / 2, (q[2]! + q[5]!) / 2];
}
export { packCenter };

/** PT.13 CP2: one site -> its world instance numbers, the EXACT chain mountFieldImpostor
 *  has always used (stand affine, atlas centre, scale, layer), written as 6 floats at
 *  `dst`: x, y, z, yaw, scale, layer. `scale` is still pre-radius; a geometry that
 *  carries iLayer multiplies the pack radius in refillImpostorInstances. Allocation-free
 *  so a refill of thousands of sites does not churn the GC (the fly hitch). */
export function placeSiteInto(out: Float32Array, dst: number, records: Float32Array, r: number,
  layer: number, scales: readonly number[], bcs: ReadonlyArray<readonly [number, number, number]>): void {
  const o6 = r * 6, yaw = records[o6 + 3]!, scale = scales[layer]! * records[o6 + 4]!;
  const m = standXformInto(SCRATCH_M, { yaw, scale, tiltX: 0, tiltZ: 0 },
    records[o6]!, records[o6 + 1]!, records[o6 + 2]!);
  const bc = bcs[layer]!;
  out[dst] = m[0]! * bc[0]! + m[1]! * bc[1]! + m[2]! * bc[2]! + m[3]!;
  out[dst + 1] = m[4]! * bc[0]! + m[5]! * bc[1]! + m[6]! * bc[2]! + m[7]!;
  out[dst + 2] = m[8]! * bc[0]! + m[9]! * bc[1]! + m[10]! * bc[2]! + m[11]!;
  out[dst + 3] = yaw; out[dst + 4] = scale; out[dst + 5] = layer;
}
/** one shared affine buffer: placeSiteInto is called in a tight serial loop only */
const SCRATCH_M = new Float32Array(12);

/** PT.13 CP2: re-place a field's whole record set without allocating a Vector3 (or an
 *  object) per site: seat each site on the slope (record y lowered, the mount's own
 *  seatOnSlope maths) then write stride-6 placements via placeSiteInto. `order` is the
 *  field's cell sort when it has one; absent = every record. Returns the placed count. */
export function fieldPlacementsInto(out: Float32Array, records: Float32Array, o: {
  heightAt: (x: number, z: number) => number;
  scales: readonly number[];
  baseR: readonly number[];
  bcs: ReadonlyArray<readonly [number, number, number]>;
  layerOf?: Uint8Array;
  order?: Int32Array;
  /** PT.13 CP2: false when the caller already seated these records (ground tiles are
   * seated ONCE when cached - re-seating a whole ring per crossing cost ~9µs/site,
   * the fly hitch this CP removes; seating is idempotent so the look is unchanged). */
  seat?: boolean;
  /** PT.13 CP4: keep only this fraction of sites (deterministic per-site hash of
   *  the record yaw, uniform on [0,1)) - the flight-height fade thins the field
   *  instead of popping it. Absent/1 = every record. */
  keepFrac?: number;
}): number {
  const lay = o.layerOf;
  if (o.seat !== false) seatOnSlope(records, 6, (i) => {
    const k = lay ? lay[i]! : 0;
    return o.baseR[k]! * o.scales[k]! * records[i * 6 + 4]!;
  }, o.heightAt);
  const count = o.order ? o.order.length : records.length / 6;
  const kf = o.keepFrac ?? 1;
  let dst = 0;
  for (let j = 0; j < count; j++) {
    const r = o.order ? o.order[j]! : j;
    if (kf < 1) {
      const h01 = (records[r * 6 + 3]! * 0.15915494) % 1;
      if ((h01 < 0 ? h01 + 1 : h01) >= kf) continue;
    }
    placeSiteInto(out, dst * 6, records, r, lay ? lay[r]! : 0, o.scales, o.bcs);
    dst++;
  }
  return dst;
}

/** ?field=1 implies far=1; nothing here runs on the WebGL path or with the flag absent. */
export async function mountFieldImpostor(o: FieldMountOpts): Promise<THREE.Mesh | null> {
  if (!o.packOverride && new URLSearchParams(location.search).get('field') !== '1') return null;
  const [{ loadFarPack }, { createImpostorInstances }, { impostorRadius }] = await Promise.all([
    import('../veg/pack/farPack'), import('../veg/pack/impostorInstances'), import('../veg/pack/impostorRaster')]);
  const pack = o.packOverride ?? await loadFarPack(o.packRoot, o.packVariant);
  const all = o.recordsOverride ?? forestRecords(o.heightAt, { seaLevel: o.seaLevel, cut: o.cut });
  const sited = o.siteKeep ? keepSites(all, o.siteKeep) : all;

  const L = o.layers, packs = L?.packs ?? [pack], scales = L?.treeScales ?? [o.treeScale];
  const { records, layerOf } = L ? thinByCrown(sited, L) : { records: sited, layerOf: new Uint8Array(sited.length / 6) };
  // K4: each size's flared base, read from its own wood, seated at the lowest ground under it.
  const baseR = packs.map((p) => woodBaseRadius(p.wood.getAttribute('position')!.array as Float32Array));
  if (!o.seated) seatOnSlope(records, 6, (i) => baseR[layerOf[i]!]! * scales[layerOf[i]!]! * records[i * 6 + 4]!, o.heightAt);
  console.info(`[K4] slope seat: base radius ${baseR.map((r, k) => (r * scales[k]!).toFixed(2)).join('/')} m per layer`);
  const bcs = packs.map(packCenter);
  const treeHeightM = Math.max(...packs.map((p, k) => (p.meta.height ?? 12) * scales[k]!)) + 4;
  const { cells, byKey, sorted } = chunkRecords(records, treeHeightM);
  const nRec = records.length / 6;
  const placements: ImpPlacement[] = [];
  const one = new Float32Array(6);
  for (const r of sorted) {
    const k = layerOf[r]!;
    placeSiteInto(one, 0, records, r, k, scales, bcs);
    placements.push({ pos: new THREE.Vector3(one[0], one[1], one[2]), yaw: one[3]!, scale: one[4]!, layer: k,
      ...(L ? { radius: impostorRadius(packs[k]!) } : {}) });
  }
  const cov = L ? coverageTable(packs) : undefined;
  const imp = createImpostorInstances(pack, placements, 1, L?.arrays, cov, o.groundShade === true);
  imp.userData.layerOf = (id: number): number => layerOf[id]!; // K4: each mesh pool takes its layer
  const u = (imp.material as THREE.ShaderMaterial).uniforms;
  const look = impostorLookFor(pack);
  if (u.uShade) u.uShade.value = look.shade;
  if (u.uTint) (u.uTint.value as THREE.Vector3).set(...look.tint);
  imp.name = 'impostor.field.h2a';
  hideFromSeaPass(imp, 'subTexel');
  o.scene.add(imp);
  o.owned.push({ dispose: () => {
    imp.geometry.dispose(); (imp.material as THREE.Material).dispose(); cov?.dispose();
  } });
  if (!o.siteKeep || o.primary) (window as unknown as { __FIELDIMP?: unknown }).__FIELDIMP = imp;
  console.info(`[HAB H2a] scale chain: uTreeScale ${o.treeScale.toFixed(4)} x recordScale ` +
    `${placements.length ? (records[4]!).toFixed(4) : '0'} = ${(o.treeScale * (records[4] ?? 1)).toFixed(4)}` +
    ` (stand: uTreeScale ${o.treeScale.toFixed(4)} x I.PARAMS ${o.standParams.toFixed(4)} = ` +
    `${(o.treeScale * o.standParams).toFixed(4)})`);
  console.info(`[HAB H2a] ${placements.length} field impostors in ONE draw (pack variant ${o.packVariant}), ` +
    `${cells.length} cells of ${CELL_M} m (H2b cull ${o.cull === false ? 'skipped: refilled in place' : 'ready'})`);

  if (o.cull !== false) {
    installFieldCuller(imp, cells, byKey, nRec, records, sorted, L?.crownR ?? [impostorRadius(pack)], o.heightAt,
      o.density, o.farShade ?? true);
  }
  // K4: a pool mesh tree of layer k is drawn by the primary's materials (uTreeScale = the
  // primary's); its per-tree aParams.x carries the size ratio its impostor already uses.
  if (L) {
    const rec = imp.userData.record as (id: number) => Float32Array;
    imp.userData.record = (id: number): Float32Array => {
      const r = rec(id); r[I.PARAMS] = r[I.PARAMS]! * L.treeScales[layerOf[id]!]! / o.treeScale; return r;
    };
  }
  return imp;
}

/** K3: each site's variant layer, then drop the sites a wider crown covers. Priority among equal
 *  crowns is the site's own yaw hash (records +3), so no second hash is invented here. */
function thinByCrown(all: Float32Array, lay: NonNullable<FieldMountOpts['layers']>):
  { records: Float32Array; layerOf: Uint8Array } {
  const n = all.length / 6, layer = lay.layerOf ?? new Uint8Array(n);
  const pick = lay.pickFactory?.(all, 6) ?? lay.pick;
  if (!lay.layerOf) for (let i = 0; i < n; i++) layer[i] = pick(all[i * 6]!, all[i * 6 + 2]!);
  // Equal crowns (PT tree form variants, user 12-29): nothing to thin, no size mix to report -
  // the 30 m ecology scan alone cost seconds of boot over the ~950k habitat sites.
  if (lay.crownR.every((r) => r === lay.crownR[0])) return { records: all, layerOf: layer };
  const keep = footprintKeep({ records: all, stride: 6, layer, crownR: lay.crownR,
    rGrid: lay.crownR[lay.poolLayer]!, step: SCENE_POLICY.treeStep, priority: (i) => all[i * 6 + 3]! });
  let m = 0;
  for (let i = 0; i < n; i++) m += keep[i]!;
  const records = new Float32Array(m * 6), layerOf = new Uint8Array(m);
  for (let i = 0, k = 0; i < n; i++) {
    if (!keep[i]) continue;
    records.set(all.subarray(i * 6, i * 6 + 6), k * 6); layerOf[k++] = layer[i]!;
  }
  console.info(`[K3] footprint: ${n} sites -> ${m} planted (crown r ${lay.crownR.map((r) => r.toFixed(1)).join('/')} m, ` +
    `grid ${SCENE_POLICY.treeStep} m for r ${lay.crownR[lay.poolLayer]!.toFixed(1)})`);
  const st = ecologyStats(records, layerOf, lay.crownR, lay.packs.map((p) => p.meta.height));
  console.info(`[ECO] planted ${m} shares m/b/vb ${st.shares.slice(1).map((s) => s.toFixed(3)).join('/')} ` +
    `same-class 30m ${st.sameClass.toFixed(3)} sandwiches ${st.sandwiches}`);
  return { records, layerOf };
}

/** Mixed field: the records whose site this variant owns, in the same order. */
function keepSites(records: Float32Array, keep: (x: number, z: number) => boolean): Float32Array {
  const n = records.length / 6, out = new Float32Array(records.length);
  let k = 0;
  for (let i = 0; i < n; i++) {
    if (!keep(records[i * 6]!, records[i * 6 + 2]!)) continue;
    out.set(records.subarray(i * 6, i * 6 + 6), k * 6); k++;
  }
  return out.slice(0, k * 6);
}

/** H2b: chunk records into 64 m cells sorted by (ix,iz); each cell owns a contiguous
 *  instance range. The AABB spans the ground-to-crown height so frustum tests never clip a crown. */
function chunkRecords(records: Float32Array, treeHeightM: number): {
  cells: Cell[]; byKey: Map<number, number>; sorted: Int32Array } {
  const nRec = records.length / 6;
  const cells: Cell[] = [], byKey = new Map<number, number>(), buckets: number[][] = [];
  const p = new THREE.Vector3();
  for (let k = 0; k < nRec; k++) {
    const o6 = k * 6, x = records[o6]!, y = records[o6 + 1]!, z = records[o6 + 2]!;
    const ix = Math.floor(x / CELL_M), iz = Math.floor(z / CELL_M), key = cellKey(ix, iz);
    let ci = byKey.get(key);
    if (ci === undefined) {
      ci = cells.length; byKey.set(key, ci);
      cells.push({ ix, iz, start: 0, count: 0, box: new THREE.Box3().makeEmpty() }); buckets.push([]);
    }
    buckets[ci]!.push(k); cells[ci]!.box.expandByPoint(p.set(x, y, z));
  }
  for (const c of cells) { c.box.min.y -= 2; c.box.max.y += treeHeightM; }
  // PT.8h: hash-sort each cell's ids so a distance prefix is a uniform thinning.
  for (const b of buckets) b.sort((p, q) => hash3(p, 0, 7919) - hash3(q, 0, 7919) || p - q);
  const order = cells.map((_, i) => i).sort((a, z) => cells[a]!.ix - cells[z]!.ix || cells[a]!.iz - cells[z]!.iz);
  // PT.8i: Int32Array sorted ids (a number[] at 953k ids was ~8 MB of the heap delta).
  const sorted = new Int32Array(nRec);
  let w = 0;
  for (const ci of order) {
    const c = cells[ci]!; c.start = w; c.count = buckets[ci]!.length;
    for (const r of buckets[ci]!) sorted[w++] = r;
  }
  return { cells, byKey, sorted };
}
