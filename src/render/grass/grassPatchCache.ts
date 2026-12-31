/* grassPatchCache.ts - the grass patches that exist around the camera.
 *
 * Purpose: sample patches (world/scatter/grass.ts buildPatch), park each one's
 *   ground samples in an atlas block, keep them while the camera is near, and
 *   produce this rebuild's candidate list nearest-first.
 * Streaming model:
 *   - square rings OUTWARD from the camera's patch, so work lands where the eye is;
 *   - a patch is sampled at most once and cached until the camera leaves it
 *     (one ring of margin past farM, so turning around does not re-sample);
 *   - `patchesPerFrame` is the progress floor and `patchBudgetMs` the cap once the
 *     floor is met (the frame's shared FrameBudget bounds both);
 *   - the walk stops at atlas capacity: over-capacity patches are the farthest,
 *     so the near ground is never the victim.
 * Invariant: an atlas block belongs to a PATCH, not a kind: every kind reads the
 *   same candidate list, so a patch is never freed while any kind draws it.
 * How to change safely: the range test is by the patch's NEAREST point
 *   (grassLayout.patchInRange); a centre test pops whole patches at ~5 m. */
import type { GrassTuning } from '../../config/grass';
import { REBUILD_V1 } from '../../config/perf';
import type { FrameBudget } from '../../core/frameBudget';
import { walkRing } from '../../core/gridRing';
import { buildPatch, type GrassPatch, type GrassProbe } from '../../world/scatter/grass';
import type { GrassAtlas } from './grassAtlas';
import type { ChurnMeter } from './grassChurn';
import { patchInRange } from './grassLayout';
import { scanBlockColour, type BlockColour } from './grassPatchStats';

/** Patch-key packing (same scheme as scatterSystem): both digits biased
 * non-negative, so decoding is exact and the key stays an exact double. */
const KEY_BIAS = 2097152;
const KEY_RADIX = 4194304;
export const keyOf = (ix: number, iz: number): number =>
  (ix + KEY_BIAS) * KEY_RADIX + (iz + KEY_BIAS);

/** One cached patch: its atlas block plus what the cull and the bucket need. */
export interface PatchRec {
  ix: number;
  iz: number;
  slot: number;
  baseY: number;
  /** absolute world Y range of the full-cut grid (the cull box) */
  minY: number;
  maxY: number;
  /** mean ground normal at the patch centre */
  nx: number;
  ny: number;
  nz: number;
  /** the sampled grids (the census reads the density grid) */
  patch: GrassPatch;
  /** squared distance to the camera at the last rebuild; -1 = not a candidate */
  dist2: number;
  /** true while this patch is in this rebuild's visible list */
  live: boolean;
  /** the U.uTime second this patch FIRST drew, -1 until it does (RL2.9c). The
   * grass stream rebuilds every `rebuildDistM` metres and a patch starts drawing
   * mid-walk, so without a stamp the shader has no way to ramp the arrival: the
   * whole patch is at full strength in its first frame (config/grass/reveal.ts).
   * Stamped by grassBucket at the same place `live` is set, and it survives
   * rebuilds - a patch that landed long ago keeps its birth. */
  birth: number;
  /** atlas B carried no ground colour: kept (so the walk does not re-sample it
   * every frame) but never drawn - albedo 0 is a black spike, not dark soil */
  noColour: boolean;
}

/** Inputs of one walk. */
export interface WalkArgs {
  camX: number;
  camZ: number;
  farM: number;
  walkMargin: number;
  /** `?veg=test`: only patches within testPatchM of this point */
  testCentre: { x: number; z: number } | null;
}

/** Why and where the walk stopped. */
export interface WalkResult {
  incomplete: boolean;
  stopRing: number;
}

export class GrassPatchCache {
  readonly patches = new Map<number, PatchRec>();
  /** this rebuild's candidates; sorted nearest-first by `walk` */
  readonly visible: PatchRec[] = [];
  private readonly colourScan: BlockColour = { min: 0, max: 0, mean: 0, r: 0, g: 0 };

  constructor(
    private readonly cfg: GrassTuning,
    private readonly probe: GrassProbe,
    private readonly atlas: GrassAtlas,
    private readonly churn: ChurnMeter,
    private readonly budget: FrameBudget | undefined
  ) {}

  /** Drop every cached patch (the grid or the layer means changed). */
  clear(): void {
    for (const rec of this.patches.values()) this.atlas.free(rec.slot);
    this.patches.clear();
  }

  /** Free what the camera left behind, BEFORE building: an atlas full of
   * country behind the eye would stop the outward walk on its first step. */
  evictFar(camX: number, camZ: number, farM: number): void {
    const cfg = this.cfg;
    const keepSq = (farM + cfg.patchM * 2) ** 2;
    for (const [pk, rec] of this.patches) {
      const dx = (rec.ix + 0.5) * cfg.patchM - camX;
      const dz = (rec.iz + 0.5) * cfg.patchM - camZ;
      if (dx * dx + dz * dz > keepSq) {
        this.atlas.free(rec.slot);
        this.patches.delete(pk);
        this.churn.count.evictions++;
      }
    }
    for (const p of this.patches.values()) {
      p.dist2 = -1;
      p.live = false;
    }
  }

  /** Sample one patch into a fresh atlas block; null when no block is free. */
  private build(ix: number, iz: number, means: Float32Array): PatchRec | null {
    const cfg = this.cfg;
    const slot = this.atlas.allocate();
    if (slot < 0) return null;
    const p = buildPatch(this.probe, ix, iz, means, cfg);
    scanBlockColour(p.b, this.colourScan);
    const colZero = this.colourScan.max <= 0;
    this.atlas.write(slot, p);
    // mean normal from the centre of the patch's own grid (the shader refines it
    // per blade; this one keeps the frustum box honest)
    const n = cfg.gridN;
    const c = (n - 1) / 2;
    const stepM = cfg.patchM / (n - 1);
    const at = (i: number, j: number): number => p.a[(j * n + i) * 4]!;
    const gx = (at(c + 1, c) - at(c - 1, c)) / (2 * stepM);
    const gz = (at(c, c + 1) - at(c, c - 1)) / (2 * stepM);
    const inv = 1 / Math.hypot(-gx, 1, -gz);
    return {
      ix, iz, slot,
      baseY: p.baseY,
      minY: p.minY, // already absolute world Y
      maxY: p.maxY,
      nx: -gx * inv, ny: inv, nz: -gz * inv,
      patch: p,
      noColour: colZero,
      dist2: -1,
      live: false,
      birth: -1
    };
  }

  /** Walk rings outward, building uncached patches within budget, and fill
   * `visible` nearest-first. */
  walk(a: WalkArgs, means: Float32Array): WalkResult {
    const cfg = this.cfg;
    this.visible.length = 0;
    this.churn.frontier = 0;
    const deadline = this.budget
      ? Math.min(performance.now() + cfg.patchBudgetMs, this.budget.deadline())
      : performance.now() + cfg.patchBudgetMs;
    const floor = this.budget ? Math.min(cfg.patchesPerFrame, REBUILD_V1.floorCells) : cfg.patchesPerFrame;
    const state = { built: 0, incomplete: false, deadline, floor, cachedOnly: false };
    const visit = (ix: number, iz: number): boolean => this.visit(ix, iz, a, means, state);
    const cx0 = Math.floor(a.camX / cfg.patchM);
    const cz0 = Math.floor(a.camZ / cfg.patchM);
    const rMax = Math.ceil(a.farM / cfg.patchM) + 1;
    /* RP7 (user report, real=1 "grass popup in mid distance 20m", cams 2.3 m
     * apart: "suddenly gone" / "popup"): the walk used to BREAK at the ring where
     * the budget ran out, so every patch already CACHED beyond that ring dropped out
     * of `visible` until a later rebuild walked that far again - whole patches gone
     * for one or two rebuilds, then back. Same disease as the P2g far-tree flash
     * (cellRepair 6bfbdc2). Now a stop only ends the BUILDING: the walk goes on in
     * cached-only mode, so what exists keeps drawing. stopRing still marks where
     * building stopped (streaming / nearDone read it). */
    let stopRing = Number.POSITIVE_INFINITY;
    for (let ring = 0; ring <= rMax; ring++) {
      const wasCachedOnly = state.cachedOnly;
      walkRing(ring, cx0, cz0, visit);
      if (!wasCachedOnly && state.cachedOnly) stopRing = ring;
    }
    // front-to-back: cheap depth rejects, and a stable tier per place
    this.visible.sort((p, q) => p.dist2 - q.dist2);
    return { incomplete: state.incomplete, stopRing };
  }

  /** One cell of the walk. A stop (budget, atlas full) switches the walk to
   * cached-only; it always returns true so the ring walk visits every cell. */
  private visit(
    ix: number, iz: number, a: WalkArgs, means: Float32Array,
    st: { built: number; incomplete: boolean; deadline: number; floor: number; cachedOnly: boolean }
  ): boolean {
    const cfg = this.cfg;
    const px = (ix + 0.5) * cfg.patchM;
    const pz = (iz + 0.5) * cfg.patchM;
    const dx = px - a.camX;
    const dz = pz - a.camZ;
    if (!patchInRange(ix, iz, cfg.patchM, a.camX, a.camZ, a.farM, a.walkMargin)) return true;
    if (a.testCentre) {
      const qx = px - a.testCentre.x;
      const qz = pz - a.testCentre.z;
      if (qx * qx + qz * qz > cfg.testPatchM * cfg.testPatchM) return true;
    }
    const key = keyOf(ix, iz);
    let rec = this.patches.get(key);
    if (rec === undefined) {
      if (st.cachedOnly) return true; // RP7: past the stop, draw only what exists
      this.churn.frontier++;
      // the progress floor, bounded by the frame's aggregate allowance
      const t0 = performance.now();
      const floorLeft = this.budget ? this.budget.floorLeft() : Number.POSITIVE_INFINITY;
      if (t0 >= st.deadline && (st.built >= st.floor || floorLeft <= 0)) {
        return this.stop(st, 'budget');
      }
      const overCap = t0 >= st.deadline;
      // no block free: every later patch is farther than everything cached
      if (this.atlas.inUse() >= this.atlas.blocks) return this.stop(st, 'atlas');
      const made = this.build(ix, iz, means);
      if (made === null) return this.stop(st, 'allocate');
      rec = made;
      st.built++;
      this.churn.count.builds++;
      this.patches.set(key, rec);
      if (overCap) this.budget?.chargeFloor(performance.now() - t0);
    }
    rec.dist2 = dx * dx + dz * dz;
    this.visible.push(rec);
    return true;
  }

  private stop(st: { incomplete: boolean; cachedOnly: boolean }, why: 'budget' | 'atlas' | 'allocate'): true {
    this.churn.stop[why]++;
    st.incomplete = true;
    st.cachedOnly = true;
    return true;
  }
}
