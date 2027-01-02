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
import { IMPOSTOR_DENSITY } from '../../config/habitat/compositions/oakWoodland';
import { I } from '../shared/instLayout';
import { subAdd, subOn } from '../../debug/subTimer';
import { LivePack, type CellTable, type DensityRow } from './fieldCells';
import type { ForestField } from './forestField';
import { shadeFeed } from './shadeFeed';
export type { DensityRow } from './fieldCells';

/** F1.3: true when the camera's framing (matrixWorld + projection) is byte-identical to the
 *  signature the last cull was built from. */
function sameFraming(sig: Float64Array, cam: THREE.Camera): boolean {
  const m = cam.matrixWorld.elements, pe = cam.projectionMatrix.elements;
  for (let i = 0; i < 16; i++) if (sig[i] !== m[i] || sig[16 + i] !== pe[i]) return false;
  return true;
}
/** Cull reuse (user 12-29 walk fps): the padded frustum widens tan(half-fov) by CULL_PAD on
 *  both axes; a cull is reused while the eye stays within CULL_MOVE_M of where it was taken and the
 *  view, however it turned and whatever its lens does, stays inside the padded one.
 *  The impostor density keep(d) buckets are 250 m, so a few metres of staleness is invisible. */
const CULL_PAD = 1.3, CULL_MOVE_M = 6;
interface Reuse { ok: boolean; x: number; y: number; z: number; fwd: THREE.Vector3; v: number; h: number }
function makeReuse(): Reuse {
  return { ok: false, x: 0, y: 0, z: 0, fwd: new THREE.Vector3(), v: 0, h: 0 };
}
const _fwd = new THREE.Vector3();
/** Half-angle of the view, widened by `pad`; `e` is the projection's entry of that axis: 1 / tan. */
const half = (e: number, pad = 1): number => Math.atan(pad / e);
function armReuse(r: Reuse, cam: THREE.Camera): void {
  const p = cam.projectionMatrix.elements;
  r.v = half(p[5]!, CULL_PAD); r.h = half(p[0]!, CULL_PAD);
  cam.getWorldDirection(r.fwd);
  r.x = cam.position.x; r.y = cam.position.y; r.z = cam.position.z;
  r.ok = true;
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
  const dx = cam.position.x - r.x, dy = cam.position.y - r.y, dz = cam.position.z - r.z;
  if (dx * dx + dy * dy + dz * dz > CULL_MOVE_M * CULL_MOVE_M) return false;
  const room = Math.min(r.v - half(p[5]!), r.h - half(p[0]!)) * 0.9;
  return room > 0 && cam.getWorldDirection(_fwd).dot(r.fwd) >= Math.cos(room);
}

/** ?prof=1 proof of the reuse: cells the REAL frustum touches (inside the far skip) that the
 *  reused cull did not pack. Must stay 0, or a tree could pop in at the screen edge. */
const _mf = new THREE.Frustum(), _mm = new THREE.Matrix4();
function missingCells(cam: THREE.Camera, table: CellTable): number {
  _mf.setFromProjectionMatrix(_mm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
  const far = (cam as THREE.PerspectiveCamera).far ?? Infinity;
  return table.missing(_mf, cam.position.x, cam.position.z, far * far);
}

/** FAR SHADE: the dynamic imports keep the shared shadow nodes compiled with their sampler (S1). */
function armFarShade(imp: THREE.Mesh, field: ForestField, crownR: readonly number[],
  heightAt: (x: number, z: number) => number): void {
  const urlMode = urlParam('farShade');
  if (urlMode === '0') return;
  const feed = shadeFeed(field, crownR), splat = urlMode === 'splat' || REAL_V1.shadow.farShade.mode === 'splat';
  if (splat) void import('../shadow/farShadeBake').then((m) => m.installFarShade(imp, feed.snapshot()));
  else void import('../shadow/farSunBake').then((m) => m.installFarSunBake(imp, feed, heightAt));
  // FLY CP1: the wide vista bake rides alongside either near map, same method.
  if (urlParam('vistaShade') !== '0')
    void import('../shadow/vistaShadeBake').then((m) => m.installVistaShade(imp, feed, heightAt, splat));
}

/** H2b: install the set-change culler on the far-picture mesh of a forest. The live instance
 *  attributes are a compacted copy of the visible part of `field.base`. */
export function installFieldCuller(imp: THREE.Mesh, field: ForestField, crownR: readonly number[],
  heightAt: (x: number, z: number) => number, density: DensityRow = IMPOSTOR_DENSITY, farShade = true): void {
  const geo = imp.geometry as THREE.InstancedBufferGeometry, { records, table } = field;
  const attr = (name: string): THREE.InstancedBufferAttribute => geo.getAttribute(name) as THREE.InstancedBufferAttribute;
  const aO = attr('iOrigin'), aY = attr('iYaw'), aS = attr('iScale'), aK = attr('iKeep');
  const aL = geo.getAttribute('iLayer') as THREE.InstancedBufferAttribute | undefined;
  const liveK = aK.array as Float32Array;
  // S1 sun caster: a DYNAMIC import, after boot. A static one changed the bundle's module
  // order so the shared shadow nodes (terrainSharedTsl) compiled without their sampler.
  void import('./fieldSunCaster').then((m) => m.installFieldSunCaster(imp, field));
  if (farShade) armFarShade(imp, field, crownR, heightAt);
  const frustum = new THREE.Frustum(), reuse = makeReuse(); // reuse: user 12-29 walk fps
  let cullOn = true, lastCam: THREE.Camera | null = null;
  let prevSig = 0, prevValid = false, lastCullMs = 0, seen = field.version, shown = field.shown;
  // F1.3: the cull signature (matrixWorld + projection, post-updateMatrixWorld). An unchanged
  // camera yields the identical frustum and visible set, so the rebuild below is skipped.
  const camSig = new Float64Array(32); let camSigValid = false; // f64: three's elements are doubles
  let visibleCells = 0, drawn = 0;
  // H2c: the pool writes signed keeps by tree id; the pack routes them to the right instance.
  const pack = new LivePack(table, field.cellOf, field.base, { o: aO.array as Float32Array, y: aY.array as Float32Array,
    s: aS.array as Float32Array, l: (aL?.array as Float32Array | undefined) ?? new Float32Array(field.cap), k: liveK });
  // PT.8h H2: upload only the drawn prefix. three clears ranges after upload, so each pack just
  // sets its range; setKeep accumulates single ranges.
  const packVisible = (list: readonly number[], ex: number, ez: number): void => {
    send(0, pack.pack(list, ex, ez, density)); visibleCells = list.length;
  };
  const send = (from: number, dst: number): void => {
    for (const a of [aO, aY, aS, aK, aL]) {
      if (!a) continue;
      if (from === 0) a.clearUpdateRanges();
      if (dst > from) { a.addUpdateRange(from * a.itemSize, (dst - from) * a.itemSize); a.needsUpdate = true; }
    }
    geo.instanceCount = dst; drawn = dst;
  };
  /** The view must be packed again although nobody moved. */
  const recheck = (): void => { prevValid = false; camSigValid = false; reuse.ok = false; };
  const cullUpdate = (cam: THREE.Camera): void => {
    lastCam = cam;
    (imp.userData.sunUpdate as ((eye: THREE.Vector3) => void) | undefined)?.(cam.position);
    // trees came or went: look again, and pack only if some of them are in view (the checksum knows)
    if (field.version !== seen) { seen = field.version; camSigValid = false; reuse.ok = false; }
    if (!cullOn || !imp.visible) return;
    if (field.shown !== shown) { shown = field.shown; if (prevValid) send(pack.solid, pack.packYoung()); }
    cam.updateMatrixWorld();
    if (camSigValid && sameFraming(camSig, cam)) return; // standing still: same frustum, same set
    camSig.set(cam.matrixWorld.elements); camSig.set(cam.projectionMatrix.elements, 16); camSigValid = true;
    if (reuseOrPad(reuse, cam, frustum, () => missingCells(cam, table))) return;
    const t0 = performance.now();
    const ex = cam.position.x, ez = cam.position.z;
    const far = (cam as THREE.PerspectiveCamera).far ?? Infinity;
    const visList = table.collect(frustum, ex, ez, (far + 192) * (far + 192));
    // PT.8h H1: repack key = checksum over (ci, distBucket) - allocation-free
    // compare instead of a Set scan; buckets quantise keep(d) to 250 m steps.
    const sig = table.checksum(ex, ez, density.bucketM);
    if (prevValid && sig === prevSig) { lastCullMs = performance.now() - t0; return; }
    prevSig = sig; prevValid = true;
    packVisible(visList, ex, ez); if (subOn) subAdd('cull.repack', 1);
    lastCullMs = performance.now() - t0;
  };
  imp.userData.cullUpdate = cullUpdate;
  imp.userData.recheck = recheck;
  imp.userData.setCull = (on: boolean): void => { // off = the present set stays, whatever the camera does
    cullOn = on; recheck(); // a re-enable must repack even at a still camera
    if (on && lastCam) cullUpdate(lastCam);
  };
  imp.userData.cullStats = (): Record<string, number> =>
    ({ blocks: field.list().length, visibleCells, drawn, total: field.size, cullMs: +lastCullMs.toFixed(3) });
  (window as unknown as { __FIELDCULL?: unknown }).__FIELDCULL = imp.userData.cullStats;
  // H2c pool surface: id-based records/nearest keeps and signed impostor keeps.
  // H3b ownership diagnostics (no shader change): keep and culled-instance presence by tree id.
  imp.userData.getKeep = (id: number): number => pack.keepOf(id);
  imp.userData.hasInstance = (id: number): boolean => pack.indexOf(id) >= 0;
  imp.userData.setKeep = (id: number, keep: number): void => {
    if (pack.keepOf(id) === keep) return; // no 708 KB keep-buffer upload for settled trees
    pack.setKeep(id, keep);
    const li = pack.indexOf(id);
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
    take?: (id: number) => boolean): Array<{ id: number; d: number }> => {
    const ids: number[] = [];
    field.near(x, z, maxR, ids);
    return ids.filter((id) => !exclude.has(id) && (!take || take(id)))
      .map((id) => ({ id, d: Math.hypot(records[id * 6]! - x, records[id * 6 + 2]! - z) }))
      .sort((p, q) => p.d - q.d).slice(0, count);
  };
}
