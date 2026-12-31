/* grassBucket.ts - turn this rebuild's candidate patches into tier records.
 *
 * For each candidate: frustum-test its box (ground range + the tallest blade),
 * then per kind pick the sparsest tier that still holds as many slots as the
 * distance share needs for the patch's NEAREST blade (grassLayout.patchTierDist:
 * tiering by the centre brought back the 16 m pop), and write one instance.
 * The patch quality (its share of the tier's slots) follows its brightest
 * density, so a thin patch thins UNIFORMLY instead of emptying one side. */
import * as THREE from 'three';
import type { GrassTuning } from '../../config/grass';
import { clamp } from '../../core/math';
import { A_CUT_FULL, GRID_CHANNELS } from '../../world/scatter/grass';
import type { GrassAtlas } from './grassAtlas';
import type { KindDraw } from './grassKinds';
import { patchInRange, patchTierDist, slotPrefix, tierFor, tierMarginM } from './grassLayout';
import type { PatchRec } from './grassPatchCache';
import { patchDensity, type PatchStats } from './grassPatchStats';
import type { MacroField } from '../../world/macro/macroMap';
import { HorizonCuller } from './grassHorizon';
import { CameraFrustum } from '../shared/cameraFrustum';
import { U } from '../shared/uniforms';
import { pocExcludesArmed, understoryRestored } from '../../config/worldPoc';

/** A patch's per-instance draw values for one kind, as this rebuild computes
 * them. If ANY field differs between two rebuilds of the same patch, that patch
 * draws differently - so a flip between consecutive walk steps IS the square-
 * block colour pop. `ti` is the tier bucket; blockX/Y is the atlas slot origin. */
export interface PatchSig {
  ti: number;
  quality: number;
  curv: number;
  baseY: number;
  nx: number;
  ny: number;
  nz: number;
  blockX: number;
  blockY: number;
  /** Drawn slot count (slotPrefix) and the tier distance it was cut at - the
   * two fields a rebuild can change under a walking camera (rb_gate 11-06). */
  slots: number;
  dNear: number;
}
/** One patch whose sig changed between rebuilds: kind index, patch cell, world
 * centre (metres) and the `field old->new` list that flipped. */
export interface PatchChange {
  kind: number;
  ix: number;
  iz: number;
  wx: number;
  wz: number;
  changed: string;
}

/** Human-readable diff of two sigs, or '' if they draw identically. */
function diffSig(a: PatchSig, b: PatchSig): string {
  const f = (v: number, d = 3) => v.toFixed(d);
  const p: string[] = [];
  if (a.ti !== b.ti) p.push(`ti ${a.ti}->${b.ti}`);
  if (Math.abs(a.quality - b.quality) > 1e-3) p.push(`qual ${f(a.quality)}->${f(b.quality)}`);
  if (Math.abs(a.curv - b.curv) > 1e-3) p.push(`curv ${f(a.curv)}->${f(b.curv)}`);
  if (Math.abs(a.baseY - b.baseY) > 1e-2) p.push(`baseY ${f(a.baseY, 2)}->${f(b.baseY, 2)}`);
  if (Math.abs(a.nx - b.nx) > 1e-3 || Math.abs(a.ny - b.ny) > 1e-3 || Math.abs(a.nz - b.nz) > 1e-3)
    p.push(`nrm ${f(a.nx)},${f(a.ny)},${f(a.nz)}->${f(b.nx)},${f(b.ny)},${f(b.nz)}`);
  if (a.blockX !== b.blockX || a.blockY !== b.blockY) p.push(`blk ${a.blockX},${a.blockY}->${b.blockX},${b.blockY}`);
  if (a.slots !== b.slots) p.push(`slots ${a.slots}->${b.slots}`);
  if (Math.abs(a.dNear - b.dNear) > 0.05) p.push(`dNear ${f(a.dNear, 1)}->${f(b.dNear, 1)}`);
  return p.join(', ');
}

/** Patch Laplacian, 1/m: mean 5-point Laplacian of the four central texels of
 * the full-cut height grid (hollows negative, convex positive; the shader turns
 * it into the patch hue). The channel is height minus a constant, so the second
 * difference is exact. `stepM` = patchM / (gridN - 1). */
export function patchCurv(a: Float32Array, gridN: number, stepM: number): number {
  const c = gridN >> 1;
  const h = (i: number, j: number): number => a[(j * gridN + i) * GRID_CHANNELS + A_CUT_FULL]!;
  let sum = 0;
  for (const [i, j] of [[c, c], [c, c - 1], [c - 1, c], [c - 1, c - 1]] as const) {
    sum += h(i + 1, j) + h(i - 1, j) + h(i, j + 1) + h(i, j - 1) - 4 * h(i, j);
  }
  return sum / 4 / (stepM * stepM);
}

export class GrassBucketer {
  private readonly camFrustum = new CameraFrustum();
  private readonly box = new THREE.Box3();
  /* Bench-only square-block probe: last-seen sig per `kind:ix,iz` and the
   * changes pending drain. null unless benchPatchLog(true) - zero cost off. */
  private bench: Map<string, PatchSig> | null = null;
  private benchChanges: PatchChange[] = [];

  constructor(
    private readonly cfg: GrassTuning,
    private readonly atlas: GrassAtlas,
    private readonly mossKind: KindDraw | null
  ) {}

  /** The camera's frustum, composed from the camera itself (cameraFrustum.ts:
   * the renderer only composes it inside render(), which has not run on the
   * frame a pose lands). Expanded by `rebuildTurnDeg`: the bucket is only
   * rebuilt on a dirty trigger, so everything a turn of that size can bring on
   * screen must already be bucketed - otherwise a pitch-down rebuild followed
   * by looking up shows a culled band until the next rebuild (11-06 pop). */
  setCamera(camera: THREE.PerspectiveCamera): void {
    this.camFrustum.update(camera, this.cfg.rebuildTurnDeg);
  }

  /** Is any of this patch (ground + tallest blade) on screen? */
  private onScreen(rec: PatchRec, tipM: number): boolean {
    const m = this.cfg.patchM;
    this.box.min.set(rec.ix * m, rec.minY, rec.iz * m);
    this.box.max.set(rec.ix * m + m, rec.maxY + tipM, rec.iz * m + m);
    return this.camFrustum.frustum.intersectsBox(this.box);
  }

  /** Arm F (`?gHorizon=1`): once the App's macro bake lands, hidden-behind-ridge
   * patches are skipped in `bucket`. null until then (and with the flag off). */
  private macroField: MacroField | null = null;
  private readonly horizon = new HorizonCuller();

  setHorizon(field: MacroField | null): void {
    this.macroField = field;
  }

  /** Bench-only square-block probe. On: remember every drawn patch's sig and
   * record each field that changes between rebuilds. Off: drop everything. */
  benchPatchLog(on: boolean): void {
    this.bench = on ? new Map() : null;
    this.benchChanges = [];
  }

  /** Drain the patches whose sig changed since the last call (empty unless the
   * log is on). The walk gate queries this per step to name the pop's cause. */
  benchPatchDiff(): PatchChange[] {
    const out = this.benchChanges;
    this.benchChanges = [];
    return out;
  }

  /** Bucket every candidate; returns the number of patches drawn. */
  bucket(visible: PatchRec[], kinds: KindDraw[], camX: number, camZ: number, stats: PatchStats, camY: number, horizonOn: boolean): number {
    const cfg = this.cfg;
    for (const kind of kinds) for (const t of kind.tiers) t.n = 0;
    const tipM = Math.max(cfg.grass.heightMaxM, cfg.moss.heightMaxM);
    const field = horizonOn ? this.macroField : null;
    let drawn = 0;
    for (const rec of visible) {
      // WORLD-POC: old grass patches inside the proof square are removed (P2+ replaces them).
      const pm = cfg.patchM;
      if (pocExcludesArmed((rec.ix + 0.5) * pm, (rec.iz + 0.5) * pm) && !understoryRestored('grass')) continue;
      if (rec.noColour) {
        stats.noColour++;
        continue;
      }
      if (!this.onScreen(rec, tipM)) continue;
      if (field) {
        const m = cfg.patchM;
        if (this.horizon.occluded(field, camX, camY, camZ, rec.ix * m + m / 2, rec.iz * m + m / 2, rec.maxY + tipM)) {
          stats.horizonCulled++;
          continue;
        }
      }
      rec.live = true;
      /* RL2.9c: the arrival second. Stamped the first time this patch clears every
       * cull (so it is the frame the eye can first see it, not the frame it was
       * sampled), and it rides into the instance record so the vertex shader ramps
       * the keep gate from it (shaders/grass/bladeReveal.glsl). */
      if (rec.birth < 0) rec.birth = U.uTime.value;
      drawn++;
      const den = patchDensity(rec.patch.a, rec.patch.b);
      stats.add(rec.patch.b, den.mean);
      for (let ki = 0; ki < kinds.length; ki++) {
        const kind = kinds[ki]!;
        this.addToKind(rec, kind, camX, camZ, kind === this.mossKind ? den.moss : den.grass, ki);
      }
    }
    return drawn;
  }

  private addToKind(rec: PatchRec, kind: KindDraw, camX: number, camZ: number, denMax: number, kindIndex: number): void {
    const cfg = this.cfg;
    const kc = kind.cfg;
    const margin = tierMarginM(cfg.rebuildDistM + cfg.bakeWalkM, kc.clumpCellM);
    if (!patchInRange(rec.ix, rec.iz, cfg.patchM, camX, camZ, kc.farM, margin)) return;
    const dNear = patchTierDist(rec.ix, rec.iz, cfg.patchM, camX, camZ, margin);
    // Tier choice is QUANTIZED to the staleness step (rebuildDistM + bakeWalkM):
    // two bucket passes of the SAME view camera (bake poses up to one step apart)
    // must pick the same tier, else the arrival pair fwd/back differs by a whole
    // blade-program swap (the walked-rebuild pop, rb_gate 11-06: flips at dNear
    // 10.0 vs 10.8 across the 10.39 boundary). The prefix keeps exact dNear:
    // its changes are rank-invisible (bladePlace.glsl keeps rank <= share(d)).
    const ti = tierFor(Math.floor(dNear / (cfg.rebuildDistM + cfg.bakeWalkM)) * (cfg.rebuildDistM + cfg.bakeWalkM), kind.tierD);
    const t = kind.tiers[ti]!;
    const quality = clamp(denMax / kc.qualityAtDensity, kc.qualityFloor, 1);
    const slots = slotPrefix(quality, dNear, kind.layout, kc.bladesNear, t.blades);
    t.push({
      originX: rec.ix * cfg.patchM,
      originZ: rec.iz * cfg.patchM,
      ix: rec.ix,
      iz: rec.iz,
      blockX: this.atlas.originX(rec.slot),
      blockY: this.atlas.originY(rec.slot),
      baseY: rec.baseY,
      nx: rec.nx,
      ny: rec.ny,
      nz: rec.nz,
      quality,
      curv: patchCurv(rec.patch.a, cfg.gridN, cfg.patchM / (cfg.gridN - 1)),
      birth: rec.birth
    }, slots);
    if (this.bench) {
      const sig: PatchSig = {
        ti, quality, baseY: rec.baseY, nx: rec.nx, ny: rec.ny, nz: rec.nz,
        blockX: this.atlas.originX(rec.slot), blockY: this.atlas.originY(rec.slot),
        curv: patchCurv(rec.patch.a, cfg.gridN, cfg.patchM / (cfg.gridN - 1)),
        slots, dNear
      };
      const key = `${kindIndex}:${rec.ix},${rec.iz}`;
      const prev = this.bench.get(key);
      this.bench.set(key, sig);
      if (prev) {
        const changed = diffSig(prev, sig);
        if (changed) this.benchChanges.push({ kind: kindIndex, ix: rec.ix, iz: rec.iz, wx: rec.ix * cfg.patchM, wz: rec.iz * cfg.patchM, changed });
      }
    }
  }
}
