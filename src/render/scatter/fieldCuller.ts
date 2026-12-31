/* fieldCuller.ts - PT.8h: the field impostor's set-change culler (extracted from
 * fieldForestSetup.ts): 64 m cells + 512 m super-cells, frustum cull with a
 * one-cell margin, and a distance-bucket repack key. Each repack draws only a
 * hash-sorted PREFIX of each visible cell - keep(camera distance) from
 * IMPOSTOR_DENSITY (config/habitat/compositions/oakWoodland) - with survivor
 * scale compensation sqrt(1/keep) clamped, and uploads only the drawn prefix
 * via updateRanges. Density follows the CAMERA, never a fixed centre.
 * Inputs: the field mesh + its sorted instance arrays (from mountFieldImpostor).
 * Outputs: instanced cull with the H2c id API (setKeep/nearest/record/center)
 *   on imp.userData, plus window.__FIELDCULL for diagnostics.
 * How to change safely: keep the scale chain printed at boot in sync with
 * standFarSetup; the checksum repack key must cover every input packVisible
 * reads (visible list + per-cell distance bucket). */
import * as THREE from 'three';
import { REAL_V1 } from '../../config/realism';
import { urlParam } from '../../core/urlQuery';
import { IMPOSTOR_DENSITY, impostorKeepAt } from '../../config/habitat/compositions/oakWoodland';
import { I } from '../shared/instLayout';
import { subAdd, subOn } from '../../debug/subTimer';

/** Same fixed cell side as fieldForestSetup's chunkRecords (kept local: that
 * module imports this culler; a back-import would cycle). */
const CELL_M = 64;

/** F1.3: true when the camera's framing (matrixWorld + projection) is byte-identical to the
 *  signature the last cull was built from. */
function sameFraming(sig: Float64Array, cam: THREE.Camera): boolean {
  const m = cam.matrixWorld.elements, pe = cam.projectionMatrix.elements;
  for (let i = 0; i < 16; i++) if (sig[i] !== m[i] || sig[16 + i] !== pe[i]) return false;
  return true;
}
/** F1.3: numeric cell key (was a `${ix},${iz}` string built per lookup per frame).
 *  Exact while |ix|,|iz| < 32768 (cells are 64 m; the world is ~±8 km). */
export const cellKey = (ix: number, iz: number): number => (ix + 32768) * 65536 + (iz + 32768);


/** Cull reuse (user 12-29 walk fps): the padded frustum widens tan(half-fov) by CULL_PAD on
 *  both axes; a cull is reused while the eye stays within CULL_MOVE_M of where it was taken,
 *  the view turned less than the pad's angular margin, and the projection is unchanged.
 *  The impostor density keep(d) buckets are 250 m, so a few metres of staleness is invisible. */
const CULL_PAD = 1.3, CULL_MOVE_M = 6;
interface Reuse { ok: boolean; x: number; y: number; z: number; fwd: THREE.Vector3; cosMax: number; proj: Float64Array }
function makeReuse(): Reuse {
  return { ok: false, x: 0, y: 0, z: 0, fwd: new THREE.Vector3(), cosMax: 1, proj: new Float64Array(16) };
}
const _fwd = new THREE.Vector3();
function armReuse(r: Reuse, cam: THREE.Camera): void {
  const p = cam.projectionMatrix.elements;
  // half-angles from the projection: tan(v) = 1 / p5, tan(h) = 1 / p0
  const tv = 1 / p[5]!, th = 1 / p[0]!;
  const margin = Math.min(Math.atan(tv * CULL_PAD) - Math.atan(tv), Math.atan(th * CULL_PAD) - Math.atan(th));
  r.cosMax = Math.cos(margin * 0.9);
  cam.getWorldDirection(r.fwd);
  r.x = cam.position.x; r.y = cam.position.y; r.z = cam.position.z;
  r.proj.set(p); r.ok = true;
}
const _pad = new THREE.Matrix4(), _vp = new THREE.Matrix4();
/** A walking camera re-culled + repacked ~82k instances EVERY frame (25 ms of a 48 ms frame,
 *  measured 12-29). Returns true when the last padded cull still covers this view (?prof=1 adds
 *  the missed-cell count); otherwise sets `frustum` to the padded view and re-arms. */
function reuseOrPad(r: Reuse, cam: THREE.Camera, frustum: THREE.Frustum, missing: () => number): boolean {
  if (r.ok && reuseStill(r, cam)) { if (subOn) subAdd('cull.missCells', missing()); return true; }
  _pad.copy(cam.projectionMatrix);
  _pad.elements[0] /= CULL_PAD; _pad.elements[5] /= CULL_PAD;
  frustum.setFromProjectionMatrix(_vp.multiplyMatrices(_pad, cam.matrixWorldInverse));
  armReuse(r, cam);
  return false;
}
function reuseStill(r: Reuse, cam: THREE.Camera): boolean {
  const p = cam.projectionMatrix.elements;
  for (let i = 0; i < 16; i++) if (r.proj[i] !== p[i]) return false;
  const dx = cam.position.x - r.x, dy = cam.position.y - r.y, dz = cam.position.z - r.z;
  if (dx * dx + dy * dy + dz * dz > CULL_MOVE_M * CULL_MOVE_M) return false;
  return cam.getWorldDirection(_fwd).dot(r.fwd) >= r.cosMax;
}

/** ?prof=1 proof of the reuse: cells the REAL frustum touches (inside the far skip) that the
 *  reused cull did not pack. Must stay 0, or a tree could pop in at the screen edge. */
const _mf = new THREE.Frustum(), _mm = new THREE.Matrix4();
function missingCells(cam: THREE.Camera, supers: ReadonlyArray<{ box: THREE.Box3; members: number[] }>,
  cells: readonly Cell[], mark: Int32Array, gen: number, cellCx: Float32Array, cellCz: Float32Array): number {
  _mf.setFromProjectionMatrix(_mm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
  const far = (cam as THREE.PerspectiveCamera).far ?? Infinity, f2 = far * far;
  let miss = 0;
  for (const sup of supers) {
    if (!_mf.intersectsBox(sup.box)) continue;
    for (const ci of sup.members) {
      const dx = cellCx[ci]! - cam.position.x, dz = cellCz[ci]! - cam.position.z;
      if (dx * dx + dz * dz <= f2 && mark[ci] !== gen && _mf.intersectsBox(cells[ci]!.box)) miss++;
    }
  }
  return miss;
}

export interface Cell { ix: number; iz: number; start: number; count: number; box: THREE.Box3 }

/** The keep(d) knobs any species' density row carries (IMPOSTOR_DENSITY fits). */
export interface DensityRow {
  readonly fullM: number; readonly edgeM: number; readonly vistaM: number;
  readonly midKeep: number; readonly beyondKeep: number;
  readonly bucketM: number; readonly scaleCap: number;
  /** a species' own keep(d) (PT.10b ground fill); absent = the oak impostorKeepAt */
  readonly keep?: (dM: number) => number;
}

/** FAR SHADE: same dynamic-import reason as S1. Record layout (x, ground y, z, yaw, scale,
 *  ...) is read here, once, so the bake draws all instances without a per-frame tree pass. */
function armFarShade(imp: THREE.Mesh, baseO: Float32Array, baseY: Float32Array,
  baseS: Float32Array, baseL: Float32Array | null, nRec: number, records: Float32Array,
  sorted: Int32Array, cells: readonly Cell[], crownR: readonly number[], heightAt: (x: number, z: number) => number,
  density: DensityRow = IMPOSTOR_DENSITY): void {
  const mode = REAL_V1.shadow.farShade.mode;
  const urlMode = urlParam('farShade');
  if (urlMode === '0') return;
  // PT.8h H4: the far shade is a soft top-down splat - feed it a hash PREFIX
  // (cells are hash-sorted: first 35% of each) with scale compensation on the
  // splat radius and instance scale, instead of every record at 953k density.
  const FAR_KEEP = 0.35;
  const comp = Math.min(density.scaleCap, Math.sqrt(1 / FAR_KEEP));
  let m = 0;
  for (const c of cells) m += Math.max(1, Math.ceil(c.count * FAR_KEEP));
  const o = new Float32Array(m * 3), y = new Float32Array(m), s = new Float32Array(m);
  const l = baseL ? new Float32Array(m) : null;
  const ground = new Float32Array(m), rad = new Float32Array(m);
  let dst = 0;
  for (const c of cells) {
    const nDraw = Math.max(1, Math.ceil(c.count * FAR_KEEP));
    for (let k = 0; k < nDraw; k++) {
      const srcIdx = c.start + k, rec = sorted[srcIdx]! * 6;
      o.set(baseO.subarray(srcIdx * 3, (srcIdx + 1) * 3), dst * 3);
      y[dst] = baseY[srcIdx]!;
      s[dst] = baseS[srcIdx]! * comp;
      if (l && baseL) l[dst] = baseL[srcIdx]!;
      ground[dst] = records[rec + 1]!;
      rad[dst] = crownR[baseL ? baseL[srcIdx]! : 0]! * records[rec + 4]! * comp;
      dst++;
    }
  }
  console.info(`[FARSHADE] feed ${dst}/${nRec} instances (hash prefix ${FAR_KEEP}, scale comp ${comp.toFixed(2)})`);
  const data = { o, g: ground, r: rad, y, s, l };
  const splat = urlMode === 'splat' || mode === 'splat';
  if (splat) {
    void import('../shadow/farShadeBake').then((m) => m.installFarShade(imp, data));
  } else {
    void import('../shadow/farSunBake').then((m) => m.installFarSunBake(imp, data, heightAt));
  }
  // FLY CP1: the world-anchored vista bake rides alongside either near map, same method.
  if (urlParam('vistaShade') !== '0')
    void import('../shadow/vistaShadeBake').then((m) => m.installVistaShade(imp, data, heightAt, splat));
}

interface PackArrays {
  cells: Cell[]; sorted: Int32Array;
  baseO: Float32Array; baseY: Float32Array; baseS: Float32Array; baseL: Float32Array | null;
  liveO: Float32Array; liveY: Float32Array; liveS: Float32Array; liveL: Float32Array | null;
  liveK: Float32Array; keepByTree: Float32Array; liveIndex: Int32Array;
  /** ids written by the last pack (reset to -1 before the next - no 953k fill) */
  packedIds: number[];
}

/** PT.8h pack (H1): copy each visible cell's hash-sorted PREFIX into the live
 * prefix - keep(camera distance to the cell centre) of its instances, survivors
 * scaled by sqrt(1/keep) clamped (canopy compensation). Ids outside the prefix
 * get liveIndex -1 via the previous pack's written-id list (no full fill).
 * Returns the drawn instance count. */
function packCells(a: PackArrays, list: readonly number[], ex: number, ez: number,
  cellCx: Float32Array, cellCz: Float32Array, density: DensityRow = IMPOSTOR_DENSITY): number {
  for (const id of a.packedIds) a.liveIndex[id] = -1;
  a.packedIds.length = 0;
  let dst = 0;
  for (const ci of list) {
    const c = a.cells[ci]!, s = c.start;
    const d = Math.hypot(cellCx[ci]! - ex, cellCz[ci]! - ez);
    const keep = density.keep ? density.keep(d) : impostorKeepAt(d);
    const nDraw = keep >= 1 ? c.count : Math.max(1, Math.ceil(c.count * keep));
    const comp = keep < 1 ? Math.min(density.scaleCap, Math.sqrt(1 / keep)) : 1;
    a.liveO.set(a.baseO.subarray(s * 3, (s + nDraw) * 3), dst * 3);
    a.liveY.set(a.baseY.subarray(s, s + nDraw), dst);
    if (comp === 1) a.liveS.set(a.baseS.subarray(s, s + nDraw), dst);
    else for (let k = 0; k < nDraw; k++) a.liveS[dst + k] = a.baseS[s + k]! * comp;
    if (a.liveL && a.baseL) a.liveL.set(a.baseL.subarray(s, s + nDraw), dst);
    for (let k = 0; k < nDraw; k++) {
      const id = a.sorted[s + k]!;
      a.packedIds.push(id); a.liveK[dst + k] = a.keepByTree[id]!; a.liveIndex[id] = dst + k;
    }
    dst += nDraw;
  }
  return dst;
}

/** PT.8h H3: 512 m super-cells (8x8 cells) + per-cell centres, built once. */
function buildSupers(cells: readonly Cell[], cellCx: Float32Array, cellCz: Float32Array):
  Array<{ box: THREE.Box3; members: number[] }> {
  const supers: Array<{ box: THREE.Box3; members: number[] }> = [];
  const supByKey = new Map<number, number>();
  cells.forEach((c, ci) => {
    cellCx[ci] = (c.box.min.x + c.box.max.x) / 2;
    cellCz[ci] = (c.box.min.z + c.box.max.z) / 2;
    const sk = (Math.floor(c.ix / 8) + 32768) * 65536 + (Math.floor(c.iz / 8) + 32768);
    let si = supByKey.get(sk);
    if (si === undefined) { si = supers.length; supByKey.set(sk, si); supers.push({ box: c.box.clone(), members: [] }); }
    else supers[si]!.box.union(c.box);
    supers[si]!.members.push(ci);
  });
  return supers;
}

/** PT.8h H1/H3: fill `list` with the visible cells (+1-cell margin) via super-cell
 * pre-test, generation-stamped marks, and a far-plane skip - no Set churn. */
function collectVisible(frustum: THREE.Frustum, supers: ReadonlyArray<{ box: THREE.Box3; members: number[] }>,
  cells: readonly Cell[], byKey: ReadonlyMap<number, number>, mark: Int32Array, gen: number,
  list: number[], ex: number, ez: number, far2: number, cellCx: Float32Array, cellCz: Float32Array): void {
  list.length = 0;
  for (const sup of supers) {
    if (!frustum.intersectsBox(sup.box)) continue;
    for (const ci of sup.members) {
      if (mark[ci] === gen) continue;
      const dcx = cellCx[ci]! - ex, dcz = cellCz[ci]! - ez;
      if (dcx * dcx + dcz * dcz > far2) continue;
      if (frustum.intersectsBox(cells[ci]!.box)) { mark[ci] = gen; list.push(ci); }
    }
  }
  const seenN = list.length;
  for (let k = 0; k < seenN; k++) {
    const c = cells[list[k]!]!;
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const j = byKey.get(cellKey(c.ix + dx, c.iz + dz));
      if (j !== undefined && mark[j] !== gen) { mark[j] = gen; list.push(j); }
    }
  }
}

/** H2b: install the set-change culler on the field mesh. `base` is the immutable sorted
 *  copy of the instance attributes; the live arrays are a compacted prefix of it. */
/** PT.8h H1 repack key: checksum over (cell, distance bucket) in list order -
 * allocation-free compare instead of a Set scan per cull. */
function bucketChecksum(list: readonly number[], cellCx: Float32Array, cellCz: Float32Array,
  ex: number, ez: number, density: DensityRow = IMPOSTOR_DENSITY): number {
  let sig = list.length;
  for (const ci of list) {
    const b = Math.floor(Math.hypot(cellCx[ci]! - ex, cellCz[ci]! - ez) / density.bucketM);
    sig = (Math.imul(sig, 31) + Math.imul(ci + 1, 7) + b) | 0;
  }
  return sig;
}

export function installFieldCuller(imp: THREE.Mesh, cells: Cell[], byKey: Map<number, number>,
  nRec: number, records: Float32Array, sorted: Int32Array, crownR: readonly number[],
  heightAt: (x: number, z: number) => number,
  /** PT.10b: keep(d) curve (default = oak IMPOSTOR_DENSITY). PT.10f: farShade
   * feeds the singleton far-shade map (tree fields only; ground passes false). */
  density: DensityRow = IMPOSTOR_DENSITY, farShade = true): void {
  // The live arrays are a compacted prefix of the immutable sorted copy.
  const geo = imp.geometry as THREE.InstancedBufferGeometry;
  const aO = geo.getAttribute('iOrigin') as THREE.InstancedBufferAttribute;
  const aY = geo.getAttribute('iYaw') as THREE.InstancedBufferAttribute;
  const aS = geo.getAttribute('iScale') as THREE.InstancedBufferAttribute;
  const aK = geo.getAttribute('iKeep') as THREE.InstancedBufferAttribute;
  const baseO = new Float32Array(aO.array as Float32Array), baseY = new Float32Array(aY.array as Float32Array);
  const baseS = new Float32Array(aS.array as Float32Array);
  // K2: the atlas layer travels with the instance (absent = single-pack draw).
  const aL = geo.getAttribute('iLayer') as THREE.InstancedBufferAttribute | undefined;
  const baseL = aL ? new Float32Array(aL.array as Float32Array) : null, liveL = aL ? aL.array as Float32Array : null;
  // S1 sun caster: a DYNAMIC import, after boot. A static one changed the bundle's module
  // order so the shared shadow nodes (terrainSharedTsl) compiled without their sampler.
  void import('./fieldSunCaster').then((m) => m.installFieldSunCaster(imp, cells, byKey, { o: baseO, y: baseY, s: baseS, l: baseL }));
  if (farShade) armFarShade(imp, baseO, baseY, baseS, baseL, nRec, records, sorted, cells, crownR, heightAt, density);
  const liveO = aO.array as Float32Array, liveY = aY.array as Float32Array;
  const liveS = aS.array as Float32Array, liveK = aK.array as Float32Array;
  const frustum = new THREE.Frustum(), reuse = makeReuse(); // reuse: user 12-29 walk fps
  let cullOn = true, lastCam: THREE.Camera | null = null;
  let prevSig = 0, prevValid = false, lastCullMs = 0;
  // F1.3: the cull signature (matrixWorld + projection, post-updateMatrixWorld). An unchanged
  // camera yields the identical frustum and visible set, so the rebuild below is skipped.
  const camSig = new Float64Array(32); let camSigValid = false; // f64: three's elements are doubles
  let visibleCells = cells.length, drawn = nRec;
  // H2c: signed keeps and the tree-id -> live-instance map. The pool writes keeps by tree
  // id; a cell repack rebuilds the map so the keep always reaches the right instance.
  const keepByTree = new Float32Array(nRec).fill(1);
  const liveIndex = new Int32Array(nRec).fill(-1);
  const packedIds: number[] = [];
  // PT.8h H1/H3: cell centres, 512 m super-cells, generation-stamped marks.
  const cellCx = new Float32Array(cells.length), cellCz = new Float32Array(cells.length);
  const supers = buildSupers(cells, cellCx, cellCz);
  const mark = new Int32Array(cells.length);
  let gen = 0;
  const visList: number[] = [];

  const packArrays: PackArrays = { cells, sorted, baseO, baseY, baseS, baseL,
    liveO, liveY, liveS, liveL, liveK, keepByTree, liveIndex, packedIds };
  const restoreAll = (): void => {
    liveO.set(baseO); liveY.set(baseY); liveS.set(baseS); if (liveL && baseL) liveL.set(baseL);
    packedIds.length = 0;
    for (let k = 0; k < nRec; k++) {
      liveIndex[sorted[k]!] = k; liveK[k] = keepByTree[sorted[k]!]!;
      packedIds.push(sorted[k]!);
    }
    for (const a of [aO, aY, aS, aK]) { a.clearUpdateRanges(); a.needsUpdate = true; }
    if (aL) { aL.clearUpdateRanges(); aL.needsUpdate = true; }
    geo.instanceCount = nRec; drawn = nRec; visibleCells = cells.length;
  };
  // PT.8h H2: upload only the drawn prefix (needsUpdate alone re-uploads the
  // whole nRec arrays - 23 MB at 953k). three clears ranges after upload, so
  // each pack just sets its range; setKeep accumulates single ranges.
  const packVisible = (list: readonly number[], ex: number, ez: number): void => {
    const dst = packCells(packArrays, list, ex, ez, cellCx, cellCz, density);
    for (const a of [aO, aY, aS, aK]) { a.clearUpdateRanges(); a.addUpdateRange(0, dst * a.itemSize); a.needsUpdate = true; }
    if (aL) { aL.clearUpdateRanges(); aL.addUpdateRange(0, dst); aL.needsUpdate = true; }
    geo.instanceCount = dst; drawn = dst; visibleCells = list.length;
  };
  const cullUpdate = (cam: THREE.Camera): void => {
    lastCam = cam;
    (imp.userData.sunUpdate as ((eye: THREE.Vector3) => void) | undefined)?.(cam.position);
    if (!cullOn || !imp.visible) return;
    cam.updateMatrixWorld();
    if (camSigValid && sameFraming(camSig, cam)) return; // standing still: same frustum, same set
    camSig.set(cam.matrixWorld.elements); camSig.set(cam.projectionMatrix.elements, 16); camSigValid = true;
    if (reuseOrPad(reuse, cam, frustum, () => missingCells(cam, supers, cells, mark, gen, cellCx, cellCz))) return;
    const t0 = performance.now();
    const ex = cam.position.x, ez = cam.position.z;
    const far = (cam as THREE.PerspectiveCamera).far ?? Infinity;
    gen++;
    collectVisible(frustum, supers, cells, byKey, mark, gen, visList, ex, ez, (far + 192) * (far + 192), cellCx, cellCz);
    // PT.8h H1: repack key = checksum over (ci, distBucket) - allocation-free
    // compare instead of a Set scan; buckets quantise keep(d) to 250 m steps.
    const sig = bucketChecksum(visList, cellCx, cellCz, ex, ez);
    if (prevValid && sig === prevSig) { lastCullMs = performance.now() - t0; return; }
    prevSig = sig; prevValid = true;
    packVisible(visList, ex, ez); if (subOn) subAdd('cull.repack', 1);
    lastCullMs = performance.now() - t0;
  };
  imp.userData.cullUpdate = cullUpdate;
  imp.userData.setCull = (on: boolean): void => {
    cullOn = on; prevValid = false; camSigValid = false; reuse.ok = false; // a re-enable must repack even at a still camera
    if (on && lastCam) cullUpdate(lastCam); else if (!on) restoreAll();
  };
  imp.userData.cullStats = (): Record<string, number> =>
    ({ cells: cells.length, visibleCells, drawn, total: nRec, cullMs: +lastCullMs.toFixed(3) });
  (window as unknown as { __FIELDCULL?: unknown }).__FIELDCULL = imp.userData.cullStats;
  // H2c pool surface: id-based records/nearest keeps and signed impostor keeps.
  // H3b ownership diagnostics (no shader change): keep and culled-instance presence by tree id.
  imp.userData.getKeep = (id: number): number => keepByTree[id]!;
  imp.userData.hasInstance = (id: number): boolean => liveIndex[id]! >= 0;
  imp.userData.setKeep = (id: number, keep: number): void => {
    if (keepByTree[id] === keep) return; // no 708 KB keep-buffer upload for settled trees
    keepByTree[id] = keep;
    const li = liveIndex[id]!;
    // PT.8h H2: accumulate a one-instance range (three clears ranges after the
    // upload; several setKeeps in a frame merge into few ranges).
    if (li >= 0) { liveK[li] = keep; aK.addUpdateRange(li, 1); aK.needsUpdate = true; }
  };
  imp.userData.center = (id: number): [number, number, number] =>
    [records[id * 6]!, records[id * 6 + 1]!, records[id * 6 + 2]!];
  imp.userData.record = (id: number): Float32Array => {
    const rec = new Float32Array(I.STRIDE), o = id * 6;
    const y = records[o + 1]!, yaw = records[o + 3]!;
    rec[I.XZ] = records[o]!; rec[I.XZ + 1] = records[o + 2]!;
    rec[I.CUTS] = y; rec[I.CUTS + 1] = y; rec[I.CUTS + 2] = y;
    rec[I.ROT] = Math.cos(yaw); rec[I.ROT + 1] = Math.sin(yaw);
    rec[I.PARAMS] = records[o + 4]!; rec[I.PARAMS + 1] = 1; rec[I.PARAMS + 2] = 12;
    return rec;
  };
  imp.userData.nearest = (x: number, z: number, count: number, exclude: Set<number>, maxR: number,
    take?: (id: number) => boolean) => nearestField(records, cells, byKey, sorted, x, z, count, exclude, maxR, take);
  console.info(`[HAB H2b/H2c] cull ready: ${cells.length} cells, ${nRec} records sorted; id API ready`);
}

/** H2c/B1: nearest field ids within maxR of the eye, nearest first. Only the cells around
 *  the eye are scanned (never all 177k); candidates are sorted once, not per insert. */
function nearestField(records: Float32Array, cells: Cell[], byKey: Map<number, number>,
  sorted: Int32Array, x: number, z: number, count: number, exclude: Set<number>, maxR: number,
  take?: (id: number) => boolean): Array<{ id: number; d: number }> {
  const ix0 = Math.floor((x - maxR) / CELL_M), ix1 = Math.floor((x + maxR) / CELL_M);
  const iz0 = Math.floor((z - maxR) / CELL_M), iz1 = Math.floor((z + maxR) / CELL_M);
  const found: Array<{ id: number; d: number }> = [];
  for (let ix = ix0; ix <= ix1; ix++) for (let iz = iz0; iz <= iz1; iz++) {
    const ci = byKey.get(cellKey(ix, iz)); if (ci === undefined) continue;
    const c = cells[ci]!;
    for (let k = c.start; k < c.start + c.count; k++) {
      const id = sorted[k]!, o = id * 6;
      if (exclude.has(id) || (take && !take(id))) continue;
      const d = Math.hypot(records[o]! - x, records[o + 2]! - z);
      if (d <= maxR) found.push({ id, d });
    }
  }
  found.sort((a, b) => a.d - b.d);
  return found.length > count ? found.slice(0, count) : found;
}
