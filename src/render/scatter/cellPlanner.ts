/* cellPlanner.ts - decide which cells this frame draws and pack their instances.
 *
 * Purpose: the counting/writing half of cell streaming. `plan` walks the cell grid
 * nearest-ring-first, generates (or requests) missing cells, applies the instance-level
 * rejects and counts what each (variant, LOD) bucket must draw; `pack` writes exactly
 * those records into the bucket buffers. The bucket registry (create/grow/prewarm)
 * lives here too, because a bucket only exists as a target of those two passes.
 * Inputs: the stream options (cfg, globals, scatter, sizes, makeBucket, budget, remoteGen), the shared CellCache, and the scene group the meshes join.
 * Outputs: bucket `data`/`dist`/`n` and, after the stream's reach pass, `geo.instanceCount`;
 * the returned { total, incomplete, stopRing } drives StreamStats.
 * Invariants:
 * - `plan` and `pack` run the SAME reject through `forEachBucket`, so a bucket's count
 *   is exactly what its buffer holds. Do not fork the loop.
 * - Over the instance cap the DISTANCE moves, the drawn set does not: the walk asks
 *   `BudgetReach` (budgetScale.ts) per cell; the cap is a counted safety net.
 * - The per-frame generation budget is two rules on purpose (a progress FLOOR plus a
 *   wall-clock cap) - see `makeFrame`; the walk-break must not unpack (cellRepair.ts).
 * - A grown bucket gets a NEW geometry object (three caches the instance ceiling on
 *   the old one) and the mesh node itself never changes.
 * How to change safely: the visit order is the request order - the worker echoes it
 *   and the settle test reads stopRing. Keep `plan`/`pack`/repair in lockstep on any
 *   new reject rule, or counts and buffers disagree (dangling instances). */
import type { BufferGeometry, Group } from 'three';
import { REBUILD_V1 } from '../../config/perf';
import type { ScatterSwitches } from '../../config/scatterSwitches';
import type { FrameBudget } from '../../core/frameBudget';
import { walkRing } from '../../core/gridRing';
import { repairPacked } from './cellRepair';
import {
  INSTANCE_STRIDE,
  I_MODEL,
  I_SCALE,
  keepsInstance,
  type CellScatter
} from '../../world/scatter/scatter';
import { EMPTY_CELL, keyOf, PENDING, stampBirth, type CellCache } from './cellCache';
import type { BucketDraw, CellStreamOptions } from './cellStream';
import { hzEdgeM, hzKeepCfg, hzStreamKind } from '../../lod/horizonRule';
import { BudgetReach } from '../../lod/budgetScale';
import { EV, frameRec } from '../../debug/frameRec';
import { ctxFor, lodBuckets, type BucketSelector } from './lodBuckets';
import { habitatLabHide } from '../../config/habitatLab';
import { packGroveExcludes, pocExcludesArmed, understoryRestored } from '../../config/worldPoc';
/** One draw's state between rebuilds: the buffer, its fill, and the per-record
 * squared distance (pack order) that the sea-pass reach cut reads. */
export interface Bucket extends BucketDraw {
  variant: number;
  lod: number; // index inside the kind's LOD set
  cap: number;
  n: number;
  dist: Float32Array;
}

/** Everything the ring walk needs, fixed for one frame by `plan`. */
interface FrameState {
  camX: number;
  camZ: number;
  cardOnSq: number;
  meshOffSq: number;
  cellM: number;
  cx0: number;
  cz0: number;
  patchSq: number;
  scatter: CellScatter;
  g: ScatterSwitches;
  /** Wall-clock cap on this frame's synchronous generation. */
  deadline: number;
  /** Progress floor in cells/frame, capped by the shared rebuild allowance. */
  floor: number;
  generated: number;
  total: number;
  incomplete: boolean;
  /** Nearest ring holding a PENDING cell: pending counts as not-settled. */
  minPendingRing: number;
  budget: FrameBudget | undefined;
  remoteGen: ((keys: Int32Array) => void) | undefined;
}

export interface PlanResult {
  total: number;
  incomplete: boolean;
  /** The ring the walk stopped in (Infinity if it finished): every cell it did
   * NOT look at lies in a ring at least this far out, which is the exact
   * statement the harness's settle test needs. */
  stopRing: number;
}

export class CellPlanner {
  private readonly buckets: (Bucket | undefined)[] = [];
  private readonly scratch: Float32Array;
  /** The ONE owner of this stream's distance: scale, cell edges, last plan's cells. */
  readonly reach = new BudgetReach();
  private readonly counts = new Map<number, number>();
  /** (ix, iz) pairs collected by one `plan` pass and handed to `remoteGen`. */
  private readonly wanted: number[] = [];
  private readonly bucketIds: number[] = [];
  private f: FrameState | null = null;
  /** The frozen `?veg=test` patch centre, handed in by `plan` per frame. */
  private patch: { x: number; z: number } = { x: 0, z: 0 };
  /** `?hz=1` (lod/horizonRule.ts) owns this kind's far edge; the crumb table it keeps by */
  private readonly hz: boolean;
  private readonly keepCfg: CellStreamOptions['cfg'];
  private readonly lods: number; // bucket index multiplier (2 = mesh + card)
    private frame = 0;
  private readonly pending: { geo: BufferGeometry; due: number }[] = [];

  constructor(
    private readonly opts: CellStreamOptions,
    private readonly cache: CellCache,
    private readonly group: Group
  ) {
    this.scratch = new Float32Array(opts.cfg.maxPerCell * INSTANCE_STRIDE);
    this.hz = hzStreamKind(opts.name);
    this.keepCfg = hzKeepCfg(this.hz, opts.cfg);
    this.lods = opts.lodsPerVariant ?? 2;
  }

  all(): readonly (Bucket | undefined)[] { // index = variant * lodsPerVariant + lod
    return this.buckets;
  }

  /** The (variant, LOD) draw, created on first use. */
  bucket(variant: number, lod: number): Bucket {
    const at = variant * this.lods + lod;
    const found = this.buckets[at];
    if (found) return found;
    const drawn = this.opts.makeBucket(variant, lod, 0);
    const b: Bucket = { ...drawn, variant, lod, cap: 0, n: 0, dist: new Float32Array(0) };
    this.buckets[at] = b;
    // The draw enters the scene graph exactly once, here; `ensure` later swaps the GEOMETRY
    // of this same mesh when the bucket grows - the node three.js draws is always this one.
    // A stream that builds meshes without adding them keeps records, instanceCount and
    // visible=true, renderer.info counts the draw - and NOTHING appears. cellStream.test.ts.
    this.group.add(drawn.mesh);
    return b;
  }

  /** The bucket for a packed index: one a plan named but nobody built is created here
   * rather than dropped, so the counts and the buffers stay consistent. */
  private bucketOf(at: number): Bucket {
    return this.buckets[at] ?? this.bucket(Math.floor(at / this.lods), at % this.lods);
  }

  /** Grow a bucket: a NEW geometry, because three caches the ceiling on the old. */
  private ensure(b: Bucket, need: number): void {
    if (need <= b.cap) return;
    frameRec.mark(this.opts.name === 'tree' ? EV.GROW : EV.GROW_OTHER); // P2g column
    const cap = Math.max(this.opts.minBucketCap ?? 64, Math.ceil(need * 1.25));
    const old = b.geo;
    const fresh = this.opts.makeBucket(b.variant, b.lod, cap);
    if (this.opts.deferDispose) this.pending.push({ geo: old, due: this.frame + 3 });
    else old.dispose();
    b.geo = fresh.geo;
    b.mesh.geometry = fresh.geo;
    b.data = fresh.data;
    b.ib = fresh.ib;
    // `pack` rewrites every record's distance each frame, so the grown buffer needs no
    // copy of the old one - only the same length as the instance data.
    b.dist = new Float32Array(cap);
    b.cap = cap;
  }
  /** Create every (variant, LOD) bucket once, so the programs exist before
   * `renderer.compileAsync` runs at boot AND the preload's forced render draws each
   * one. ANGLE builds the Vulkan pipeline at the first REAL draw and skips 0-instance
   * draws, so every bucket carries one all-zero record: nothing rasterises, the
   * pipeline builds, and the first `pack` sets the true count. */
  prewarmBuckets(): void {
    const n = this.opts.sizes().length;
    for (let v = 0; v < n; v++) {
      for (let lod = 0; lod < this.lods; lod++) {
        const b = this.bucket(v, lod);
        this.ensure(b, 1);
        b.geo.instanceCount = 1;
      }
    }
  }

  /** Instance-level rejects, shared by `plan` and `pack` so the counts and the
   * written buffers cannot disagree: past `crumbCutoffM` an instance under
   * `crumbAcrossM` across is not drawn - a 0.4 m stone at 40 m is a couple of
   * pixels, and a field of those reads as noise. */
  private keepInstance(rec: Float32Array, o: number, camX: number, camZ: number): boolean {
    const x = rec[o]!, z = rec[o + 1]!;
    // WORLD-POC: old scatter inside the proof square is removed; new pack veg replaces it (P2+).
    if (pocExcludesArmed(x, z) && !understoryRestored('bush')) return false;
    // The pack grove replaces old scatter trees in the disc the spawn sees; pack
    // impostors stand there, so a live tree at the same spot would be a double.
    if (this.opts.name === 'tree' && packGroveExcludes(x, z)) return false;
    const across = this.acrossOf(rec, o);
    // the habitat lab: past plot + fade a discrete object is simply not an instance
    return !habitatLabHide(x, z) && keepsInstance(x, z, camX, camZ, across, this.keepCfg);
  }

  private acrossOf(rec: Float32Array, o: number): number {
    return rec[o + I_SCALE]! * (this.opts.sizes()[rec[o + I_MODEL]!]?.acrossM ?? 0);
  }

  /** One pass over a cell's KEPT records: the shared body of `plan` and `pack`.
   * Calls `cb` once per (bucket, record) with the squared camera distance. */
  private forEachBucket(
    rec: Float32Array,
    f: FrameState,
    cb: (at: number, o: number, dSq: number) => void
  ): void {
    const select: BucketSelector = this.opts.selectBuckets ?? lodBuckets;
    for (let o = 0; o < rec.length; o += INSTANCE_STRIDE) {
      if (!this.keepInstance(rec, o, f.camX, f.camZ)) continue;
      const rx = rec[o]! - f.camX;
      const rz = rec[o + 1]! - f.camZ;
      const dSq = rx * rx + rz * rz;
      select(rec[o + I_MODEL]!, dSq, f.cardOnSq, f.meshOffSq, this.bucketIds, ctxFor(select, rec, o));
      for (const at of this.bucketIds) cb(at, o, dSq);
    }
  }

  /** Freeze this frame's walk parameters: the two generation-budget rules and
   * the reject radii. See the comment at the deadline/floor pair. */
  private makeFrame(camX: number, camZ: number, cardOnSq: number, meshOffSq: number): FrameState {
    const o = this.opts;
    const cfg = o.cfg;
    const g = o.globals();
    const cellM = cfg.cellM;
    // Two budget rules, because a wall-clock budget alone cannot make progress:
    // when every thread is starved, `cellBudgetMs` of deadline buys one or two
    // cells and the near ring would take minutes. `cellsPerFrame` is a PROGRESS
    // FLOOR - on a 3060 that is 12 x 0.05 ms = 0.6 ms of real work per frame -
    // and `cellBudgetMs` caps the hitch once the floor is met, which is what
    // bounds a frame on a contended box instead of stretching it to the deadline.
    // With a shared FrameBudget the own cap is additionally clamped by the
    // frame's SHARED deadline, so the ground-cover streams never each spend
    // their budget on the same frame.
    const budget = o.budget;
    this.reach.begin(cfg.drawM, cellM); // this frame's two edges, at the last scale
    return {
      camX,
      camZ,
      cardOnSq,
      meshOffSq,
      cellM,
      cx0: Math.floor(camX / cellM),
      cz0: Math.floor(camZ / cellM),
      patchSq: g.testPatchM * g.testPatchM,
      scatter: o.scatter()!,
      g,
      deadline: budget
        ? Math.min(performance.now() + cfg.cellBudgetMs, budget.deadline())
        : performance.now() + cfg.cellBudgetMs,
      floor: budget ? Math.min(cfg.cellsPerFrame, REBUILD_V1.floorCells) : cfg.cellsPerFrame,
      generated: 0,
      total: 0,
      incomplete: false,
      minPendingRing: Number.POSITIVE_INFINITY,
      budget,
      remoteGen: o.remoteGen
    };
  }

  /** One cell of the walk; false stops the walk (budget, queue, instance cap). */
  private visit(ix: number, iz: number): boolean {
    const f = this.f!;
    const cfg = this.opts.cfg;
    const px = (ix + 0.5) * f.cellM;
    const pz = (iz + 0.5) * f.cellM;
    const dx = px - f.camX;
    const dz = pz - f.camZ;
    const key = keyOf(ix, iz);
    const dSq = dx * dx + dz * dz;
    if (!this.reach.wants(key, dSq)) return true; // two edges: joins at `drawM * scale`, leaves 1 cell later (lod/cellEdge.ts)
    if (this.opts.vegTest && (px - this.patch.x) ** 2 + (pz - this.patch.z) ** 2 > f.patchSq) return true;
    let rec = this.cache.get(key);
    if (rec === undefined) {
      const got = this.obtainCell(key, ix, iz);
      if (got === null) return false; // budget/queue spent; next frame continues
      rec = got;
    }
    if (rec === PENDING) {
      this.reach.remember(key); // asked for, so it may draw next plan: it keeps its place
      const r = Math.max(Math.abs(ix - f.cx0), Math.abs(iz - f.cz0)); if (r < f.minPendingRing) f.minPendingRing = r;
      return true;
    }
    if (rec.length === 0) return true; // nothing to draw, so NO place in the history memory (lod/budgetScale.ts)
    const inst = rec.length / INSTANCE_STRIDE;
    if (f.total + inst > cfg.maxInstances) {
      this.reach.capHit(); // net only: `reach.end` shrinks the reach, so this stays 0
      return false;
    }
    f.total += inst;
    this.reach.add(key);
    this.forEachBucket(rec, f, (at) => {
      this.counts.set(at, (this.counts.get(at) ?? 0) + 1);
    });
    return true;
  }

  /** Produce the record set for a cache miss: synchronously (near ring or
   * worker-failed cell) or by handing the cell to the veg worker (PENDING).
   * null = this frame stops: the wall-clock cap or the worker queue is spent. */
  private obtainCell(key: number, ix: number, iz: number): Float32Array | null {
    const f = this.f!;
    const cfg = this.opts.cfg;
    const t0 = performance.now();
    /* Past the shared cap, extra cells come out of the frame's AGGREGATE floor
     * allowance (core/frameBudget.ts) - a cell costs 5-11 ms on a boundary
     * frame, so five streams paying their own floor each frame measured a 52 ms
     * worst frame. Below the floor count the allowance buys progress; at/above
     * it the stream stops for the frame. */
    const floorLeft = f.budget ? f.budget.floorLeft() : Number.POSITIVE_INFINITY;
    if (t0 >= f.deadline && (f.generated >= f.floor || floorLeft <= 0)) {
      f.incomplete = true;
      return null; // cap spent (and no shared floor left); next frame continues
    }
    const overCap = t0 >= f.deadline;
    const forceLocal = this.cache.wantsLocal(key);
    const r = Math.max(Math.abs(ix - f.cx0), Math.abs(iz - f.cz0));
    // THE NEAR RING IS NEVER QUEUED. A cell inside `nearSyncM` is generated
    // here, so the ground the camera stands in is complete every frame at any
    // speed - a worker reply is one+ frames late, and flight traces showed the
    // near ring empty seconds after arrival. Only cells beyond it stream.
    if (f.remoteGen && !forceLocal && (r + 0.5) * f.cellM > cfg.nearSyncM) {
      // BACKPRESSURE: the synchronous path paced itself (a cell cost main-
      // thread ms, so the budget rules were real). A request costs nothing, so
      // the cap is the worker's queue: `cfg.queueCells` per stream. Too small
      // a queue starves the worker of batch (round-trip bound); unbounded lets
      // four streams queue past the camera itself.
      if (this.cache.outstanding + this.wanted.length / 2 >= cfg.queueCells) {
        f.incomplete = true;
        return null; // the queue is full; the next frame continues
      }
      f.generated++;
      this.cache.markPending(ix, iz);
      this.wanted.push(ix, iz);
      if (r < f.minPendingRing) f.minPendingRing = r;
      if (overCap) f.budget?.chargeFloor(performance.now() - t0);
      return PENDING;
    }
    const n = f.scatter.generateCell(ix, iz, this.scratch, 0);
    f.generated++;
    this.cache.markLocalDone(key);
    const rec = n === 0 ? EMPTY_CELL : this.scratch.slice(0, n * INSTANCE_STRIDE);
    stampBirth(rec); // the arrival reveal, see cellCache.stampBirth
    this.cache.cells.set(key, rec);
    if (overCap) f.budget?.chargeFloor(performance.now() - t0);
    return rec;
  }

  /** Decide this frame's cells (nearest-first, within budget) and count the
   * instances each bucket must draw. `patch` is the frozen `?veg=test` centre. */
  plan(camX: number, camZ: number, cardOnSq: number, meshOffSq: number, patch: {
    x: number; z: number
  }): PlanResult {
    this.frame++;
    for (let i = this.pending.length - 1; i >= 0; i--) {
      if (this.pending[i]!.due <= this.frame) {
        this.pending[i]!.geo.dispose();
        this.pending.splice(i, 1);
      }
    }
    this.patch = patch;
    const f = (this.f = this.makeFrame(camX, camZ, cardOnSq, meshOffSq));
    this.counts.clear();
    let stopRing = Number.POSITIVE_INFINITY;
    // +1 ring covers the hysteresis band (`drawM * scale` + one cell)
    const rMax = Math.ceil(this.opts.cfg.drawM / f.cellM) + 1;
    for (let ring = 0; ring <= rMax; ring++) {
      if (!walkRing(ring, f.cx0, f.cz0, (ix, iz) => this.visit(ix, iz))) {
        stopRing = ring;
        break;
      }
    }
    // P2g far-edge flash: a budget-stopped walk left packed cells UNPACKED - the last row
    // blinked mid-shrink (f<=0.186 at 559 m). Re-pack what it missed; memory rides (cellRepair.ts).
    if (f.incomplete && !this.opts.vegTest)
      repairPacked(this.reach.memory, this.reach.drawn, this.cache, f.cellM, f.camX, f.camZ, this.reach.leaveEdgeSq,
        (key, inst) => {
          if (f.total + inst > this.opts.cfg.maxInstances) return;
          f.total += inst;
          this.reach.add(key);
          this.forEachBucket(this.cache.get(key)!, f, (at) => this.counts.set(at, (this.counts.get(at) ?? 0) + 1));
        });
    if (this.wanted.length > 0 && f.remoteGen) {
      this.cache.outstanding += this.wanted.length / 2; this.cache.requestedTotal += this.wanted.length / 2;
      f.remoteGen(new Int32Array(this.wanted.splice(0)));
    }
    // A PENDING near-ring cell is a missing near-ring cell: the harness must
    // keep waiting (`nearDone`) even though the ring walk itself never stopped.
    if (f.minPendingRing < stopRing) stopRing = f.minPendingRing;
    this.reach.end(f.total, this.opts.cfg.maxInstances); // distance for the NEXT plan
    return { total: f.total, incomplete: f.incomplete, stopRing };
  }

  /** Write the planned records into their buckets, in the plan's walk order. */
  pack(): void {
    const f = this.f!;
    for (const b of this.buckets) if (b) b.n = 0;
    // Size every bucket from the plan first: the write loop never reallocates.
    for (const [at, n] of this.counts) this.ensure(this.bucketOf(at), n);
    for (const key of this.reach.drawn) {
      const rec = this.cache.cells.get(key)!;
      this.forEachBucket(rec, f, (at, o, dSq) => {
        const bk = this.bucketOf(at);
        const w = bk.n * INSTANCE_STRIDE;
        for (let k = 0; k < INSTANCE_STRIDE; k++) bk.data[w + k] = rec[o + k]!;
        // horizon rule: the model slot (unread by the rock shader) carries the far edge
        if (this.hz) bk.data[w + I_MODEL] = hzEdgeM(this.acrossOf(rec, o), this.opts.cfg);
        bk.dist[bk.n] = dSq;
        bk.n++;
      });
    }
  }

  dispose(): void {
    for (const b of this.buckets) {
      if (!b) continue;
      this.group.remove(b.mesh);
      b.geo.dispose();
    }
    this.buckets.length = 0;
  }
}
