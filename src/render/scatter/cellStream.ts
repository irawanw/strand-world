/* cellStream.ts - the cell streaming engine every scatter kind shares.

 * Decide which 8 m cells exist near the camera, generate each one exactly once,
 * pack its instances into per-(variant, LOD) instance buffers, and report when
 * the NEAR ring is complete. Pure plumbing: the rules live in world/scatter/,
 * the look in the caller's material - this file only moves records from the CPU
 * generator into GPU buffers, so rocks, shrubs, trees and (later) pebbles all
 * stream identically.
 *
 * Layout: this class owns the frame loop, the scene group, the sea-pass reach
 * and the stats; `CellCache` (cellCache.ts) owns the generated-cell cache and
 * the worker round-trip; `CellPlanner` (cellPlanner.ts) owns the ring walk and
 * the bucket buffers.
 *
 * Inputs: a `CellScatter` (may still be loading: pass a getter that returns
 * null), the kind's `ScatterKindTuning` (the GUI edits this object in place, so
 * it is read every frame), the global switches via `globals()`, and one hook
 * that builds a (variant, LOD) draw with the instance attributes attached.
 * Outputs: writes `stats` (the same field names `Params.scatter`/`Params.bush`
 * use), and the meshes' `instanceCount`/`visible`.
 *
 * Invariants:
 * - The draw meshes are added to the group exactly once, at creation; a bucket
 *   whose mesh has no parent draws nothing while every counter still says it
 *   should - the classic "nothing appears" regression. Pinned by
 *   cellStream.test.ts.
 * - `plan` (counting) and `pack` (writing) share one reject loop, so a bucket's
 *   count is exactly what its buffer holds (see cellPlanner.ts).
 * - The uniforms (`onRebuild`) follow the camera EVERY frame, not only rebuild
 *   frames: the cut blend and the dissolve are distance-driven, and returning
 *   early before this call freezes them at the last rebuild's camera.
 * - The drawn set and the far dissolve share ONE edge: the fade pair handed to
 *   `onRebuild` is built from `drawM * planner.scale`, never from the raw
 *   `cfg.drawM`. Two edges means a cell leaves while its shader still says
 *   keep = 1, which is a pop the probe reads as a CPU change.
 *
 * How to change safely: the per-frame generation budget is two rules on purpose
 * (a progress FLOOR plus a wall-clock cap) - see `makeFrame` in cellPlanner.ts.
 * Do not remove either: on a starved box a pure time budget never fills the
 * near ring. */
import * as THREE from 'three';
import { EV, frameRec } from '../../debug/frameRec';
import { edgeLog } from '../../debug/edgeLog';
import { hideFromSeaPass, registerSeaPassReach, type SeaPassTier } from '../shared/seaPassHidden';
import type { ScatterKindTuning } from '../../config/scatterKinds';
import type { ScatterSwitches } from '../../config/scatterSwitches';
import type { FrameBudget } from '../../core/frameBudget';
import { reachPrefix } from '../../world/scatter/reach';
import { CellCache } from './cellCache';
import { CellPlanner, type Bucket } from './cellPlanner';
import { fadeBandM, farFadeLo } from '../shared/vegFade';
import { frameEdges, type BucketSelector } from './lodBuckets';
import type { CellScatter, ModelSize } from '../../world/scatter/scatter';

/** One draw: a variant at one LOD, with its own instance buffer. `cap` is the
 * records the buffer holds; the stream grows it by asking the hook for a fresh
 * geometry (three caches the instance ceiling on the old object). */
export interface BucketDraw {
  mesh: THREE.Mesh;
  geo: THREE.InstancedBufferGeometry;
  data: Float32Array;
  ib: THREE.InstancedInterleavedBuffer;
}

/** The fields a scatter system reports; `Params.scatter` and `Params.bush` both
 * satisfy this, so the stats object is the params entry itself. */
export interface StreamStats {
  instances: number;
  draws: number;
  cells: number;
  ms: number;
  streaming: boolean;
  nearDone: boolean;
  /** worker queue depth / lifetime counters. Only written when `remoteGen` is
   * wired; absent on the synchronous path. */
  outstanding?: number;
  requested?: number;
  requeued?: number;
  dropped?: number;
  /** cells requested and not yet answered (pending map entries). */
  pending?: number;
  /** metres to the nearest ring the last plan did NOT complete (Infinity = none);
   * a hole inside the settle radius is exactly `holeM < settleM`. */
  holeM?: number;
}

export interface CellStreamOptions {
  /** Group name in the scene tree, e.g. 'scatter' / 'bush'. */
  name: string;
  scene: THREE.Scene;
  /** The kind's tuning; edited in place by the GUI, so read per frame. */
  cfg: ScatterKindTuning;
  /** The shared switches (SCATTER_V1 today, a per-kind override later). */
  globals: () => ScatterSwitches;
  /** `?veg=test`: freeze a patch around the first camera position. */
  vegTest: boolean;
  /** null while the assets are still loading. */
  scatter: () => CellScatter | null;
  /** Model/variant sizes in metres, for the far-crumb rule. */
  sizes: () => readonly ModelSize[];
  /** Build one (variant, LOD) draw holding `cap` records, attributes attached. */
  makeBucket: (variant: number, lod: number, cap: number) => BucketDraw;
  /** WebGPU destroys a buffer at submit time; defer a grown bucket's old geometry
   * for a few frames so an in-flight draw cannot reference a destroyed buffer. */
  deferDispose?: boolean;
  /** Start WebGPU buckets at this capacity so a hot geometry swap (which makes
   * three destroy the old GPU buffers mid-submit) cannot happen during a walk. */
  minBucketCap?: number;
  /** LODs per variant in the bucket index, which is `variant * lods + lod`
   * (default 2 = mesh + card; the P2a tree3d path runs 3 mesh buckets). */
  lodsPerVariant?: number;
  /** Which buckets one record draws in (default `lodBuckets`). A kind whose LODs
   * are not mesh/card picks its own set from the same two edges the default
   * reads, so the ring walk and the cap logic stay shared. */
  selectBuckets?: BucketSelector;
  /** SC1-S2: the two LOD edges come from this profile, not from `lodM`+`crossfadeM`. */
  profileId?: () => string;
  /** Push the camera into the material's uniforms before the buffers are rebuilt;
   * `fadeLo/fadeHi` are the draw-distance pair (start of the fade, its width) at
   * THIS frame's distance scale, and `scale` is that scale (1 = the full `drawM`)
   * for a kind whose own bands are built from `drawM` in its material. */
  onRebuild: (camX: number, camZ: number, fadeLo: number, fadeHi: number, scale: number) => void;
  /** Metres of LOD crossfade: inside `[lodM, lodM + crossfadeM]` a record is
   * packed into BOTH draws so the two programs can fade against each other
   * (dither, so no sorting). Both callers read `cfg.lodCrossfadeM`: 0 for rocks,
   * whose two LODs are the same scan at two decimations and whose fade is the
   * draw edge; 20 m for shrubs, where lod 1 is the baked card. Read per frame,
   * so the GUI can move the band. */
  crossfadeM: () => number;
  stats: StreamStats;
  /** Whether the two offscreen sea passes may draw this stream. `'opaque'` for
   * the things a mirror is judged on - rocks, trees, palms; `'subTexel'` (the
   * default) for green stuff that is under one texel at the pass's 0.35
   * resolution - bushes, shrubs, debris. See `render/shared/seaPassHidden.ts`. */
  seaPassTier?: SeaPassTier;
  /** Hand whole-cell generation to the veg worker. When set, a cache miss marks
   * the cell PENDING (drawn empty) and the (ix, iz) pairs are handed to this
   * callback as one Int32Array per frame; the system lands them with `ingest`.
   * Absent = the old synchronous main-thread path. */
  remoteGen?: (keys: Int32Array) => void;
  /** The ONE shared rebuild budget of the frame. When set, a cache-miss stop
   * looks at min(this stream's own `cellBudgetMs` deadline, `deadline()`), so
   * five streams cannot each spend their budget on one frame. The progress
   * floor drops to `REBUILD_V1.floorCells` cells/frame so a starved box still
   * converges. */
  budget?: FrameBudget | undefined;
}

export class CellStream {
  private readonly group = new THREE.Group();
  private readonly cache = new CellCache();
  private readonly planner: CellPlanner;
  private readonly patch = { x: 0, z: 0, frozen: false };
  /** The sea-pass reach cut in metres squared, or null for the full packed set. */
  private reachR2: number | null = null;
  private lastX = Number.NaN;
  private lastZ = Number.NaN;
  private lastFx = 0;
  private lastFz = 1;
  private dirty = true;
  /** The grid the cache was built on: `cellM` is part of the cell KEY, so a GUI
   * change invalidates every cached cell rather than mixing two grids. */
  private lastCellM: number;
  private lastGen: number;
  private lastEnabled: boolean;
  /** true while the bench has this stream out of the scene draw. */
  private hidden = false;

  constructor(private readonly opts: CellStreamOptions) {
    const g = opts.globals();
    this.lastGen = g.resampleGen;
    this.lastEnabled = g.enabled;
    this.lastCellM = opts.cfg.cellM;
    this.group.name = opts.name;
    opts.scene.add(this.group);
    // The two offscreen sea passes re-render the frustum at 0.35 and are
    // GEOMETRY-bound, so this group's tier decides whether it pays: green stuff
    // is dropped, the sea-opaque scatter (rocks, trees, palms) stays so the
    // mirror still reads (shared/seaPassHidden.ts).
    hideFromSeaPass(this.group, opts.seaPassTier ?? 'subTexel');
    this.planner = new CellPlanner(opts, this.cache, this.group);
    // The pass reach is a property of the DRAW (the instance counts), so the
    // stream, not the scatter system, answers it.
    registerSeaPassReach(this);
  }

  /** The (variant, LOD) draw, created on first use. */
  bucket(variant: number, lod: number): Bucket {
    return this.planner.bucket(variant, lod);
  }

  /** TE1 sheet rig (planner 12:08): the cached records; a record IS "this kind stands here". */
  get cached(): ReadonlyMap<number, Float32Array> { return this.cache.cells; }

  /** Every (variant, LOD) draw with its packed records, read-only: the LOD probe
   * (debug/lodProbe.ts) reads which bucket an instance is in, exactly as drawn. */
  probeBuckets(): readonly (Bucket | undefined)[] {
    return this.planner.all();
  }

  /** The budget's share of this kind's draw distance (1 = the full `drawM`) and how
   * often the instance cap stopped a walk since boot. Read by the LOD probe; the
   * scale is also what the far fade in `onRebuild` is built from. */
  get scale(): number {
    return this.planner.reach.scale;
  }
  get capHits(): number {
    return this.planner.reach.capHits;
  }

  /** Plans the budget shrank the reach since boot, and its smallest scale. */
  get shrinkHits(): number {
    return this.planner.reach.shrinkHits;
  }

  get minScale(): number {
    return this.planner.reach.minScale;
  }

  /** Cells in the reach's history BAND after the last plan (lod/budgetScale.ts).
   * The P1b3 counter: the whole-disc memory starved the palm boot flood, so the
   * probe must be able to show in a RENDER that the memory is a band again. */
  get memCells(): number {
    return this.planner.reach.memCells;
  }

  /** Every draw mesh this stream owns right now, for the sun's depth pass
   * (`render/shadow/shadowCasters.ts`). A generator on purpose: cells stream in and out, so
   * the caster asks once per cascade and nothing is copied; an empty bucket costs one
   * zero-instance draw, and a hidden group is skipped by the renderer itself. */
  *drawMeshes(): Generator<THREE.Mesh> {
    for (const b of this.planner.all()) if (b) yield b.mesh;
  }

  /** Create every (variant, LOD) bucket now, so `render/shaderPreload.ts` can
   * compile all of this stream's programs before the loading screen ends.
   * Buckets stay empty until the first pack. */
  prewarmBuckets(): void {
    this.planner.prewarmBuckets();
  }

  /** Drop this stream from the scene draw for a window of frames so the bench
   * can price it. Per-bucket visibility is untouched, so un-hiding restores
   * exactly what the last rebuild packed. */
  setHidden(hide: boolean): void {
    this.hidden = hide;
    // the real state is (enabled AND not hidden); update() re-derives it next frame
    this.group.visible = !hide && this.lastEnabled;
  }

  /** Shorten every instanced draw to the records within `radiusM` of the camera,
   * for the duration of one offscreen sea pass; `null` restores the packed set.
   * Called by `applySeaPassReach` from the water system, never by the scatter
   * system itself. */
  setSeaPassReach(radiusM: number | null): void {
    this.reachR2 = radiusM === null ? null : radiusM * radiusM;
    // The packed buffers and their counts are still valid, so the cut is applied
    // straight to the instance counts instead of re-running the ring walk.
    this.applyReach();
  }

  /** Land worker-generated cells: fills cells still pending, in the request
   * order the worker echoed. */
  ingest(keys: Int32Array, offsets: Uint32Array, data: Float32Array): void {
    this.cache.ingest(keys, offsets, data);
    this.dirty = true; // a reply during a still pose must repack
  }

  /** Worker failed: drop the pending marks so the next plan generates those
   * cells locally instead of waiting forever. */
  requeue(keys: Int32Array): void {
    this.cache.requeue(keys);
    this.dirty = true;
  }

  /** The rebuild triggers: camera move/turn, a new cell grid or resample
   * generation, and the master switch. A new grid invalidates every cached
   * cell: `cellM` is part of the cell KEY, so mixing two grids draws cells
   * generated for a different one. */
  private markDirty(g: ScatterSwitches, camX: number, camZ: number, fwdX: number, fwdZ: number): void {
    if (frameRec.isOn() && frameRec.freezeRebuild()) return; // P2g suspect arm
    const cfg = this.opts.cfg;
    if (this.opts.vegTest && !this.patch.frozen) {
      this.patch.x = camX;
      this.patch.z = camZ;
      this.patch.frozen = true;
    }
    if (Number.isNaN(this.lastX)) this.dirty = true;
    else if (Math.hypot(camX - this.lastX, camZ - this.lastZ) > g.rebuildDistM) this.dirty = true;
    else if (fwdX * this.lastFx + fwdZ * this.lastFz < Math.cos((g.rebuildTurnDeg * Math.PI) / 180))
      this.dirty = true;
    if (cfg.cellM !== this.lastCellM || g.resampleGen !== this.lastGen) {
      this.lastGen = g.resampleGen;
      this.cache.clear();
      this.lastCellM = cfg.cellM;
      this.dirty = true;
    }
    if (g.enabled !== this.lastEnabled) {
      this.lastEnabled = g.enabled;
      this.dirty = true; // pack() re-hides the meshes on the next rebuild
    }
  }

  /** One frame: `fwdX/fwdZ` the normalized camera forward on the ground plane. */
  update(camX: number, camZ: number, fwdX: number, fwdZ: number): void {
    const o = this.opts;
    if (!o.scatter()) return;
    const g = o.globals();
    const cfg = o.cfg;
    this.markDirty(g, camX, camZ, fwdX, fwdZ);
    if (!g.enabled) {
      this.group.visible = false;
      // the GUI's off button must not stall the shot harness either
      o.stats.nearDone = true;
      return;
    }
    this.group.visible = !this.hidden;
    // The uniforms follow the camera even when the buffers do not change: the
    // cut blend (uCamXZ) and the dissolve (uFade) are both distance-driven, and
    // the look knobs are GUI-live.
    // The dissolve rides the SAME edge the walk drew to: the planner's scale is the
    // budget's share of `drawM` (lod/budgetScale.ts), and a cell is only allowed to
    // leave past that edge + one cell (lod/cellEdge.ts). If the shader kept its old
    // edge while the CPU shrank its reach, a cell would vanish at full strength -
    // a pop. `farFadeLo` keeps the band inside the edge and never before `lodM`.
    const scale = this.planner.reach.scale;
    const fadeW = fadeBandM(cfg.fadeM);
    o.onRebuild(camX, camZ, farFadeLo(cfg.lodM, cfg.drawM * scale, fadeW), fadeW, scale);
    if (!this.dirty) return;
    frameRec.mark(this.opts.name === 'tree' ? EV.REBUILD : EV.REBUILD_OTHER);

    const t0 = performance.now();
    const { cardOnSq, meshOffSq } = frameEdges(cfg, o.crossfadeM, o.profileId);
    const planned = this.planner.plan(camX, camZ, cardOnSq, meshOffSq, this.patch);
    this.planner.pack();
    this.repacked = true; // the next applyReach uploads; a sea-pass reach cut alone does not
    // `stats` describes the MAIN frame: the full packed set, before any pass cut.
    const frame = this.applyReach();
    const stats = o.stats;
    stats.instances = frame.instances;
    // TEMP(P2g step 2A): what did the far edge do on this rebuild?
    if (o.name === 'tree') edgeLog.tick(this.planner.reach.drawn, this.cache, cfg.cellM, camX, camZ, scale, cfg.drawM * scale + cfg.cellM, farFadeLo(cfg.lodM, cfg.drawM * scale, fadeW) + fadeW, stats.instances, cfg.maxInstances, planned.stopRing);
    stats.draws = frame.draws;
    stats.cells = this.cache.cells.size;
    stats.ms = performance.now() - t0;
    if (o.remoteGen) {
      stats.outstanding = this.cache.outstanding;
      stats.requested = this.cache.requestedTotal;
      stats.requeued = this.cache.requeuedTotal;
      stats.dropped = this.cache.droppedTotal;
      stats.pending = this.cache.pendingCount;
    }
    stats.holeM = (planned.stopRing - 0.5) * cfg.cellM;
    this.lastX = camX;
    this.lastZ = camZ;
    this.lastFx = fwdX;
    this.lastFz = fwdZ;
    this.dirty = planned.incomplete;
    stats.streaming = planned.incomplete;
    // The harness shoots when the NEAR ring is complete (settleM): a cell in
    // ring r is at least (r - 0.5) * cellM from the camera, so once the walk got
    // past that ring every instance the frame can resolve exists. The far field
    // keeps streaming behind it and never changes what the shot reads.
    stats.nearDone = (planned.stopRing - 0.5) * cfg.cellM > g.settleM;
    this.cache.evict(camX, camZ, cfg.cellM, cfg.drawM);
  }

  /** Set every bucket's drawn count: the whole packed set, or the part of it
   * inside the sea-pass reach. `update` calls it once per frame;
   * `setSeaPassReach` calls it again around a pass, so a pass never re-packs -
   * it only shortens the instance counts and puts them back. Returns the counts
   * for the caller's stats: the pass path ignores them and the main frame must
   * not see a pass's shortened set in reporting. */
  private readonly counted = { instances: 0, draws: 0 };
  /** True between pack() and the applyReach that follows it: only then did the records
   *  change. The sea passes call applyReach twice per frame (cut + restore); re-uploading
   *  every bucket each time was ~12 % of the main thread at the coast cam (fastshot 12-13). */
  private repacked = false;
  private applyReach(): typeof this.counted {
    const enabled = this.opts.globals().enabled;
    this.counted.instances = 0;
    this.counted.draws = 0;
    for (const b of this.planner.all()) {
      if (!b) continue;
      const k = this.reachR2 === null ? b.n : reachPrefix(b.dist, b.n, this.reachR2);
      b.geo.instanceCount = k;
      b.mesh.visible = k > 0 && enabled;
      if (b.n > 0) {
        // The upload covers the whole packed set: the reach cut is a COUNT, not
        // a different buffer, so restoring it after the pass costs nothing.
        // 12-29 walk hitch: only the n packed records, not the 4096-slot capacity (WebGPU
        // re-uploaded every 224 KB bucket on each repack, ~every 2 m, stalling the queue).
        if (this.repacked) { b.ib.clearUpdateRanges(); b.ib.addUpdateRange(0, b.n * b.ib.stride); b.ib.needsUpdate = true; }
        this.counted.instances += k;
        this.counted.draws++;
      }
    }
    this.repacked = false;
    return this.counted;
  }

  dispose(): void {
    this.planner.dispose();
    this.cache.dispose();
    this.opts.scene.remove(this.group);
  }
}

/** One-line factory (docs/CODE_RULES.md allows it): keeps the call sites of the
 * old closure API unchanged. */
export function createCellStream(opts: CellStreamOptions): CellStream {
  return new CellStream(opts);
}
