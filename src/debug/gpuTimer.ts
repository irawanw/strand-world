/* gpuTimer.ts - GPU time per render segment via EXT_disjoint_timer_query_webgl2.
 * Purpose: SwiftShader numbers are meaningless for perf work, so this is only used
 * on the real-GPU bench (?bench=1). The cost sweep needs the GPU ms of
 * EVERY segment of the frame, not one number for the whole frame: terrain, grass,
 * the scatter streams, the sea's FFT, its two offscreen passes, the sky, the main
 * scene draw. So a frame may open many queries, one per segment.
 *
 * Inputs: `begin(name)` / `end()` around any block of GL work (segments must not
 * nest - one query is live at a time, a nested begin is ignored). Outputs:
 * `average()`, mean ms per name over every landed query, and `collect()`, the ms of
 * the queries that landed since the last call.
 *
 * Invariants: at most one active query; a query is only polled once it is
 * `READBACK_FRAMES` frames old, because asking a young query for its result makes
 * the driver synchronise with the GPU (that is the stall this file exists to
 * avoid); disjoint results are dropped; `cancel()` at the end of a frame closes any
 * segment the frame left open so the next frame starts clean.
 *
 * How to change safely: keep the readback delayed and non-blocking; keep names
 * stable (the bench table keys on them). To price a whole system inside the single
 * main scene draw, name the query by the hidden-system state (`main:grass`) - see
 * App.ts's gpuSweep, which reads those names back as a cost table. */
import type * as THREE from 'three';

interface StampedQuery {
  name: string;
  query: WebGLQuery;
  /** value of `frameNo` when the query was closed */
  frame: number;
}

/* not in TS lib.dom: the two enum tokens we use */
interface TimerQueryExt {
  TIME_ELAPSED_EXT: 0x88bf;
  GPU_DISJOINT_EXT: 0x88f0;
}

/** The view systems get: wrap a block of GL work in a named GPU segment. A null
 * instance (no `?bench=1`) is passed as `null`, so callers use `gpu?.begin(..)`. */
export interface GpuPassTimer {
  begin(name: string): void;
  end(): void;
}

/** Frames a query must age before we ask for its result. One frame is enough for
 * the result to exist on a GPU-bound box, but asking early is what makes ANGLE
 * synchronise, so three. */
const READBACK_FRAMES = 3;
/** Frames after which a query that still refuses to answer is dropped. A driver may
 * never mark a query available (seen on SwiftShader under load); holding one forever
 * would leak a WebGLQuery per segment for the life of the run. */
const MAX_AGE_FRAMES = 240;

export class GpuTimer implements GpuPassTimer {
  private ext: TimerQueryExt | null;
  private gl: WebGL2RenderingContext;
  private active: StampedQuery | null = null;
  private pending: StampedQuery[] = [];
  private totals: Record<string, number> = {};
  private counts: Record<string, number> = {};
  private lost = 0;
  private frameNo = 0;

  constructor(renderer: THREE.WebGLRenderer) {
    this.gl = renderer.getContext() as WebGL2RenderingContext;
    this.ext = this.gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerQueryExt | null;
  }

  get available(): boolean {
    return this.ext !== null;
  }
  /** Names `begin` accepts; null = every name. A hide-sweep bench restricts the frame
   * to the ONE main-draw query: a timer query is not free (each pair costs ANGLE a
   * barrier of its own), and with six a frame the measured span is dominated by that
   * overhead - the first hide-sweep table showed a ~55 ms floor in every state, including the
   * ones whose hidden system drew nothing at all. */
  private allow: ((name: string) => boolean) | null = null;

  setFilter(allow: ((name: string) => boolean) | null): void {
    this.allow = allow;
  }

  begin(name: string): void {
    if (!this.ext || this.active || (this.allow !== null && !this.allow(name))) return;
    const query = this.gl.createQuery();
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, query);
    this.active = { name, query, frame: this.frameNo };
  }

  end(): void {
    if (!this.ext || !this.active) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.pending.push(this.active);
    this.active = null;
  }

  /** Close a segment the frame left open (a begin with no end is a bug, but it must
   * not poison every later frame by keeping `active` set). */
  cancel(): void {
    this.end();
  }

  /** One frame of GL work has been submitted. */
  frame(): void {
    this.frameNo++;
  }

  /** Non-blocking poll of the queries old enough to answer; returns ms summed per
   * segment name for the queries that landed since the last call. */
  collect(): Record<string, number> {
    const out: Record<string, number> = {};
    if (!this.ext) return out;
    const disjoint = this.gl.getParameter(this.ext.GPU_DISJOINT_EXT) as boolean;
    this.pending = this.pending.filter((s) => {
      if (this.frameNo - s.frame < READBACK_FRAMES) return true;
      if (!this.gl.getQueryParameter(s.query, this.gl.QUERY_RESULT_AVAILABLE)) {
        if (this.frameNo - s.frame <= MAX_AGE_FRAMES) return true;
        this.gl.deleteQuery(s.query);
        this.lost++;
        return false;
      }
      if (!disjoint) {
        const ms = this.gl.getQueryParameter(s.query, this.gl.QUERY_RESULT) / 1e6;
        out[s.name] = (out[s.name] ?? 0) + ms;
        this.totals[s.name] = (this.totals[s.name] ?? 0) + ms;
        this.counts[s.name] = (this.counts[s.name] ?? 0) + 1;
      }
      this.gl.deleteQuery(s.query);
      return false;
    });
    return out;
  }

  /** Mean ms per query per segment since the last reset. */
  average(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const name of Object.keys(this.totals)) {
      out[name] = +(this.totals[name]! / this.counts[name]!).toFixed(3);
    }
    return out;
  }

  /** Queries whose result has not landed yet (a sweep must not end before they do). */
  outstanding(): number {
    return this.pending.length;
  }

  /** Queries dropped unanswered since the last reset: a driver that stops answering
   * shows up here instead of silently shrinking the table. */
  lostQueries(): number {
    return this.lost;
  }

  reset(): void {
    this.totals = {};
    this.counts = {};
    this.lost = 0;
  }

  dispose(): void {
    for (const s of this.pending) this.gl.deleteQuery(s.query);
    this.pending = [];
    this.active = null;
  }
}
