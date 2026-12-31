/* webgpuFrameTimer.ts — GPU ms for the WebGPU path from WEBGPU TIMESTAMP QUERIES.
 * Purpose: the WebGL path prices the frame with EXT_disjoint_timer_query_webgl2
 * (`gpuTimer.ts`), and PLAN.md "WG" requires the WebGPU path to use
 * WebGPU timestamp queries and nothing else - never gl.finish, never a wall clock -
 * because GPU ms is the only number comparable across the two backends.
 * Inputs: the WebGPURenderer (created with `trackTimestamp: true` under `?bench=1`,
 * see render/backend.ts).
 * Outputs: the same record shape as GpuTimer (`average()` → `{ main, 'pass.X',
 * 'compute.X' }`), so `__STRAND.info().gpu`, `gpuReport()` and the bench rows carry
 * both backends without a special case. `main` is the whole-frame render-context
 * total; the per-label rows split it (PT.9a).
 * Per-pass attribution (PT.9a): three r186 already timestamps EVERY render() call
 * (Backend.js uid 'r:<frameCalls>:<contextId>:f<frame>', Renderer.js increments
 * frameCalls just before) and every compute() call ('c:...' pool, ocean FFT / grass
 * compute). This timer wraps render/compute to label each call index as it happens
 * (passName ?? camera.name ?? scene.name ?? target texture name), then resolves
 * BOTH pools and splits each frame's durations by label. Labels key by
 * `${frame}:${call}` because three resets frameCalls every frame; entries are
 * pruned once consumed. A frame whose calls are not all labelled counts in
 * `lost` and contributes only its total (never a guessed split).
 * Invariants (HQ0/F5): every rendered frame's GPU ms lands in `samples`. three's
 * resolveQueriesAsync() answers only the LAST frame's total in a batch and de-dupes
 * concurrent resolves by returning the same pending promise, so "one resolve per
 * frame, guard with inFlight" yielded 2-8 samples per arm. We instead (a) call
 * resolve EVERY frame (never drop), and (b) split the pool's per-uid timestamps back
 * into per-frame totals, keeping a monotonic high-water frame number so a re-read of
 * a stale batch cannot double-count. A sample is pushed only when it is finite and
 * non-negative; anything else counts as `lostQueries()`.
 * How to change safely: name a pass by setting scene.name / camera.name /
 * scene.userData.passName at its site (one line); do not fake a split by dividing a
 * frame total - an unlabelled frame counts lost instead. */
import type { WebGPURenderer } from 'three/webgpu';
import type { PassTimer } from './passTimer';

/** The slice of three's WebGPU timestamp pool we read (not in @types/three). */
interface TimestampPoolLike {
  timestamps?: Map<string, number>;
  frames?: number[];
}
interface WebGpuBackendLike {
  trackTimestamp?: boolean;
  timestampQueryPool?: Record<string, TimestampPoolLike | undefined>;
}
/** The slice of the renderer the PT.9a wrapper touches (not fully in @types). */
interface WrapLike {
  render: (scene: unknown, cam: unknown) => unknown;
  _renderScene?: (scene: unknown, cam: unknown, ...a: never[]) => unknown;
  compute: (node: unknown, ...a: never[]) => unknown;
  info: { frame: number; render: { frameCalls: number }; compute: { frameCalls: number } };
  getRenderTarget: () => { texture?: { name?: string } } | null;
}

export interface UidParts { kind: 'r' | 'c'; call: number; frame: number }

/** Parse a pool uid 'r:<call>:<contextId>:f<frame>' (or 'c:...'). Null = foreign. */
export function parseUid(uid: string): UidParts | null {
  const m = /^(r|c):(\d+):.*:f(\d+)$/.exec(uid);
  return m === null ? null : { kind: m[1] as 'r' | 'c', call: Number(m[2]), frame: Number(m[3]) };
}

export interface FrameSplit {
  total: number;
  /** true iff every call in the frame carried a label (else: total only, no split) */
  complete: boolean;
  /** per-label sums for this frame, keys already prefixed ('pass.' / 'compute.') */
  perLabel: Map<string, number>;
}

/** Split one frame's (uid, ms) entries by call label. Pure — unit-tested below.
 * Labels key by `${frame}:${call}`: three RESETS frameCalls every frame
 * (Info.reset), so the call index alone repeats 1..N per frame and a plain
 * call-keyed map would be overwritten (and pruned) across frames. */
export function splitFrameDurations(
  entries: Iterable<readonly [string, number]>,
  labels: Map<string, string>,
  prefix: 'pass.' | 'compute.'
): FrameSplit {
  let total = 0, complete = true;
  const perLabel = new Map<string, number>();
  for (const [uid, dur] of entries) {
    if (!Number.isFinite(dur) || dur < 0) { complete = false; continue; }
    total += dur;
    const p = parseUid(uid);
    const label = p === null ? undefined : labels.get(`${p.frame}:${p.call}`);
    if (label === undefined) { complete = false; continue; }
    const key = prefix + label;
    perLabel.set(key, (perLabel.get(key) ?? 0) + dur);
  }
  if (!complete) perLabel.clear();
  return { total, complete, perLabel };
}

/** The label one render() call gets: pass name, camera name, scene name, target, call#.
 * Camera before scene: shadow/sea passes render the GAME scene through their own
 * named cameras, so scene.name ('main') must not mask 'shadow.c0' / 'sea.refr'. */
export function passLabel(
  scene: { name?: string; userData?: { passName?: unknown } } | null | undefined,
  camera: { name?: string } | null | undefined,
  targetName: string | undefined,
  call: number
): string {
  const named = scene?.userData?.passName;
  if (typeof named === 'string' && named !== '') return named;
  if (camera?.name) return camera.name;
  if (scene?.name) return scene.name;
  if (targetName) return targetName;
  return `call${call}`;
}

export class WebGpuFrameTimer implements PassTimer {
  private readonly renderer: WebGPURenderer;
  private samples: number[] = [];
  private lost = 0;
  /** Highest pool frame number already pushed. Monotonic across reset(): frame ids
   * increase for the whole page session, so a reset cannot re-admit an old batch. */
  private maxFrame = -1;
  private maxComputeFrame = -1;
  /** Resolves still awaiting mapAsync (for drainGpu's outstanding() poll). */
  private pending = 0;
  /** `${frame}:${call}` -> label (frameCalls resets per frame in three, so the
   * call index alone is not unique across frames). */
  private readonly labels = new Map<string, string>();
  private readonly clabels = new Map<string, string>();
  /** Running per-label sums + the complete-frame count each divides by. */
  private readonly labelSums = new Map<string, number>();
  private readonly clabelSums = new Map<string, number>();
  private labelFrames = 0;
  private clabelFrames = 0;
  private readonly origRender: WrapLike['render'];
  private readonly origCompute: WrapLike['compute'];
  /** true when _renderScene (not render) carries the wrapper */
  private readonly wrappedScene: boolean;
  private origScene: WrapLike['_renderScene'];

  constructor(renderer: WebGPURenderer) {
    this.renderer = renderer;
    const r = renderer as unknown as WrapLike;
    this.origRender = r.render.bind(renderer);
    this.origCompute = r.compute.bind(renderer);
    // PT.9a: label every render/compute call by the index its uid will carry.
    // Wrap _renderScene when present: three also renders INTERNALLY through it
    // (outputlayers at fixed call positions 17/38 measured at c1), bypassing the
    // public render() — wrapping render() alone left those calls unlabelled and
    // voided every frame's split. Public render() delegates to _renderScene once.
    this.wrappedScene = typeof r._renderScene === 'function';
    const label = (scene: unknown, cam: unknown): void => {
      const call = r.info.render.frameCalls + 1;
      const rt = r.getRenderTarget();
      this.labels.set(`${r.info.frame}:${call}`, passLabel(
        scene as { name?: string; userData?: { passName?: unknown } },
        cam as { name?: string },
        rt?.texture?.name, call));
    };
    if (this.wrappedScene) {
      const orig = r._renderScene!.bind(renderer);
      this.origScene = orig;
      r._renderScene = (scene: unknown, cam: unknown, ...a: never[]) => {
        label(scene, cam);
        return orig(scene, cam, ...a);
      };
    } else {
      this.origScene = undefined;
      r.render = (scene: unknown, cam: unknown) => {
        label(scene, cam);
        return this.origRender(scene, cam);
      };
    }
    r.compute = (node: unknown, ...a: never[]) => {
      const call = r.info.compute.frameCalls + 1;
      const name = (node as { name?: string } | null)?.name;
      this.clabels.set(`${r.info.frame}:${call}`, name ? name : 'compute');
      return this.origCompute(node, ...a);
    };
  }

  /** False = the device/backend refused timestamp queries, so every gpuMs row is
   * empty for a reason that is NOT "the frame got cheaper". */
  get available(): boolean {
    // `trackTimestamp` lives on the backend and is NOT in @types/three's Backend
    // declaration; reading it through a narrow shape keeps the check honest.
    const backend = this.renderer.backend as unknown as WebGpuBackendLike | undefined;
    return backend?.trackTimestamp === true;
  }

  // three records one timestamp pair per RENDER CONTEXT; the wrapper above labels
  // each context by call, so the segment API stays a no-op here.
  begin(): void {}
  end(): void {}
  cancel(): void {}
  frame(): void {}
  setFilter(): void {}

  private pool(name: 'render' | 'compute'): TimestampPoolLike | undefined {
    return (this.renderer.backend as unknown as WebGpuBackendLike | undefined)
      ?.timestampQueryPool?.[name];
  }

  /** Group one pool's uids by frame number. */
  private byFrame(pool: TimestampPoolLike | undefined): Map<number, [string, number][]> {
    const out = new Map<number, [string, number][]>();
    if (!pool?.timestamps) return out;
    for (const [uid, dur] of pool.timestamps) {
      const p = parseUid(uid);
      if (p === null) continue;
      const arr = out.get(p.frame);
      if (arr) arr.push([uid, dur]); else out.set(p.frame, [[uid, dur]]);
    }
    return out;
  }

  collect(): Record<string, number> {
    if (!this.available) return {};
    this.pending += 2;
    // Resolve every frame, both pools. three de-dupes an in-flight resolve itself
    // (returns the SAME promise), so attaching one handler per frame is safe; the
    // pools keep accumulating queries in the meantime and the next real resolve drains them.
    void this.renderer.resolveTimestampsAsync('render').then((ms) => {
      const pool = this.pool('render');
      const frames = this.byFrame(pool);
      if (frames.size > 0) {
        for (const [fr, entries] of frames) {
          if (fr <= this.maxFrame) continue;
          const split = splitFrameDurations(entries, this.labels, 'pass.');
          if (Number.isFinite(split.total) && split.total >= 0) this.samples.push(split.total);
          if (split.complete) {
            this.labelFrames++;
            for (const [k, v] of split.perLabel) this.labelSums.set(k, (this.labelSums.get(k) ?? 0) + v);
          } else {
            this.lost++;
          }
          // Prune labels this frame consumed (frame:call keys never repeat).
          for (const [uid] of entries) {
            const p = parseUid(uid);
            if (p !== null) this.labels.delete(`${p.frame}:${p.call}`);
          }
          this.maxFrame = fr;
        }
        // If no frame here is newer than maxFrame, we re-read a batch already
        // consumed (a shared pending promise); three's `ms` is then the same
        // stale lastValue, so there is nothing fresh to push - never duplicate.
      } else if (ms !== undefined && Number.isFinite(ms) && ms >= 0 && pool === undefined) {
        // Defensive only: a WebGPU backend always has a pool; if one is missing
        // three's own answer is the sole honest number available.
        this.samples.push(ms);
        this.maxFrame++;
      }
    }).catch(() => { this.lost++; }).finally(() => { this.pending--; });

    void this.renderer.resolveTimestampsAsync('compute').then(() => {
      const frames = this.byFrame(this.pool('compute'));
      for (const [fr, entries] of frames) {
        if (fr <= this.maxComputeFrame) continue;
        const split = splitFrameDurations(entries, this.clabels, 'compute.');
        if (split.complete) {
          this.clabelFrames++;
          for (const [k, v] of split.perLabel) this.clabelSums.set(k, (this.clabelSums.get(k) ?? 0) + v);
        } else if (entries.length > 0) {
          this.lost++;
        }
        for (const [uid] of entries) {
          const p = parseUid(uid);
          if (p !== null) this.clabels.delete(`${p.frame}:${p.call}`);
        }
        this.maxComputeFrame = fr;
      }
    }).catch(() => { this.lost++; }).finally(() => { this.pending--; });
    return {};
  }

  /** Per-frame GPU ms since the last reset, for the bench median/spread probe. */
  rawSamples(): number[] { return [...this.samples]; }

  /** Mean GPU ms per frame since the last reset: `main` plus per-label rows. */
  average(): Record<string, number> {
    if (this.samples.length === 0) return {};
    const out: Record<string, number> = {
      main: +(this.samples.reduce((a, b) => a + b, 0) / this.samples.length).toFixed(3)
    };
    if (this.labelFrames > 0) {
      for (const [k, v] of this.labelSums) out[k] = +(v / this.labelFrames).toFixed(3);
    }
    if (this.clabelFrames > 0) {
      for (const [k, v] of this.clabelSums) out[k] = +(v / this.clabelFrames).toFixed(3);
    }
    return out;
  }

  outstanding(): number {
    return this.pending;
  }

  lostQueries(): number {
    return this.lost;
  }

  reset(): void {
    this.samples = [];
    this.lost = 0;
    this.labelSums.clear();
    this.clabelSums.clear();
    this.labelFrames = 0;
    this.clabelFrames = 0;
    // maxFrame/maxComputeFrame stay monotonic on purpose (see field comment):
    // clearing them would re-admit the pool's last batch on the next resolve.
    // Label maps stay too (keyed by never-repeating call numbers; collect prunes).
  }

  dispose(): void {
    const r = this.renderer as unknown as WrapLike;
    if (this.wrappedScene && this.origScene) r._renderScene = this.origScene;
    else r.render = this.origRender;
    r.compute = this.origCompute;
    this.samples = [];
  }
}
