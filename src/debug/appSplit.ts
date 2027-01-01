/* appSplit.ts - debug-only main-thread split of one frame, for the X10SEA_R3 sea-cost hunt.
 *
 * Purpose: `walk_fps` reports one number for the whole main thread, and S2's GPU
 * millisecond table could not say where it goes. This module prices, per frame as an
 * EWMA: `systems()` (the sea's two offscreen passes), `main` (drawMainFrame), the
 * renderer.render calls per frame split by PASS (main canvas / refraction / mirror),
 * and three's own per-render-object managers per pass (nodes, bindings, geometries,
 * pipelines, `_renderObjectDirect`). A per-camera rebuild shows up as calls per frame,
 * not a guess.
 * Inputs: the renderer (wrapped once), the main camera (to tell the passes apart), and
 * App's two clock marks per frame.
 * Outputs: `appSplitReport()` (also `__STRAND.info().split`).
 * Invariants: armed only on `?split=1` (was ?debug=1 until 12-16); without it nothing is wrapped and every mark is
 * an early return, so the shipped frame is untouched. The wrapped objects are three's
 * own private managers (r186); an absent one is skipped, never fatal, and every wrapper
 * calls through with the same `this` and arguments.
 * How to change safely: keep the wrappers additive; a missing counter must read 0. */
import { pageSearch } from '../core/pageSearch';
// 12-16: armed by `?split=1` only. It wraps three's per-render-object managers with
// performance.now() pairs (tens of thousands of calls a frame at the coast cam), which
// cost real fps; `?debug=1` (the HUD + panel) must run at the shipped frame rate.
const ARMED = typeof location !== 'undefined' && new URLSearchParams(pageSearch()).get('split') === '1';

const MANAGERS = ['nodes', 'bindings', 'geometries', 'pipelines', 'direct'] as const;
type Mgr = (typeof MANAGERS)[number];
/** Which scene render is running: the main canvas draw, the sea's refraction target,
 * or the sea's mirrored target. */
type Pass = 'main' | 'refr' | 'mirror';
const PASSES: readonly Pass[] = ['main', 'refr', 'mirror'];

interface SplitState {
  mainMs: number;
  frames: number;
  renders: Record<Pass, number>;
  mgrMs: Record<Pass, Record<Mgr, number>>;
  mgrCalls: Record<Pass, Record<Mgr, number>>;
}

const zeroMgr = (): Record<Mgr, number> => ({ nodes: 0, bindings: 0, geometries: 0, pipelines: 0, direct: 0 });
const st: SplitState = {
  mainMs: 0,
  frames: 0,
  renders: { main: 0, refr: 0, mirror: 0 },
  mgrMs: { main: zeroMgr(), refr: zeroMgr(), mirror: zeroMgr() },
  mgrCalls: { main: zeroMgr(), refr: zeroMgr(), mirror: zeroMgr() }
};

/** This frame's accumulators, folded into the EWMAs at endSplitFrame. */
const frame = {
  renders: { main: 0, refr: 0, mirror: 0 } as Record<Pass, number>,
  ms: { main: zeroMgr(), refr: zeroMgr(), mirror: zeroMgr() },
  calls: { main: zeroMgr(), refr: zeroMgr(), mirror: zeroMgr() }
};

const ewma = (prev: number, sample: number): number => prev + (sample - prev) * 0.1;

let mainCamera: unknown = null;
let curPass: Pass = 'main';

/** One captured render call: the pass, the target size (0 = canvas) and the number of
 * render objects it drew. `traceNextFrame()` fills it for exactly one frame. */
interface TraceRow {
  pass: Pass;
  target: string;
  objects: number;
  camera: string;
}
let tracing = false;
let trace: TraceRow[] = [];
let traceRows: TraceRow[] | null = null;

/** Capture the next frame's render calls (debug only). */
export function traceNextFrame(): void {
  if (!ARMED) return;
  trace = [];
  tracing = true;
}

/** Drain the captured rows (null when nothing was captured). */
export function appSplitTrace(): TraceRow[] | null {
  const out = traceRows;
  traceRows = null;
  return out;
}

/** The pass a render belongs to: canvas = main draw, the main camera into a target =
 * refraction, any other camera into a target = the mirrored pass. */
function passOf(renderer: { getRenderTarget?: () => unknown }, camera: unknown): Pass {
  if (typeof renderer.getRenderTarget !== 'function' || renderer.getRenderTarget() === null) return 'main';
  return camera === mainCamera ? 'refr' : 'mirror';
}

/** The bound target as a short label: 'canvas', or its pixel size. */
function targetLabel(renderer: { getRenderTarget?: () => unknown }): string {
  const t = typeof renderer.getRenderTarget === 'function' ? renderer.getRenderTarget() : null;
  if (t === null || t === undefined) return 'canvas';
  const tt = t as { width?: number; height?: number };
  return `${tt.width ?? '?'}x${tt.height ?? '?'}`;
}

function camLabel(camera: unknown): string {
  if (camera === mainCamera) return 'main';
  const c = camera as { isOrthographicCamera?: boolean; type?: string };
  return c.isOrthographicCamera ? 'ortho' : 'persp';
}

function wrapMgr(host: Record<string, unknown> | null, name: Mgr): void {  const orig = host?.updateForRender;
  if (!host || typeof orig !== 'function') return;
  host.updateForRender = function (this: unknown, ...args: unknown[]): unknown {
    const t0 = performance.now();
    const out = (orig as (...a: unknown[]) => unknown).apply(this, args);
    frame.ms[curPass][name] += performance.now() - t0;
    frame.calls[curPass][name]++;
    return out;
  };
}

let installed = false;

/** Install the wrappers once. `camera` is the app's main camera: the render wrapper
 * uses it to tell the refraction pass (main camera into a target) from the mirrored
 * one (any other camera into a target). */
export function armAppSplit(renderer: unknown, camera: unknown): void {
  mainCamera = camera;
  if (!ARMED || installed) return;
  installed = true;
  const r = renderer as {
    render?: (scene: unknown, camera: unknown) => void;
    getRenderTarget?: () => unknown;
    _nodes?: Record<string, unknown>;
    _bindings?: Record<string, unknown>;
    _geometries?: Record<string, unknown>;
    _pipelines?: Record<string, unknown>;
    _renderObjectDirect?: unknown;
  };
  const render = r.render;
  if (typeof render === 'function') {
    r.render = function (this: unknown, scene: unknown, camera: unknown): void {
      const prev = curPass;
      curPass = passOf(r, camera);
      frame.renders[curPass]++;
      const row: TraceRow | null = tracing
        ? { pass: curPass, target: targetLabel(r), objects: 0, camera: camLabel(camera) }
        : null;
      if (row) trace.push(row);
      (render as (s: unknown, c: unknown) => void).call(this, scene, camera);
      curPass = prev;
    };
  }
  wrapMgr(r._nodes ?? null, 'nodes');
  wrapMgr(r._bindings ?? null, 'bindings');
  wrapMgr(r._geometries ?? null, 'geometries');
  wrapMgr(r._pipelines ?? null, 'pipelines');
  const direct = r._renderObjectDirect;
  if (typeof direct === 'function') {
    r._renderObjectDirect = function (this: unknown, ...args: unknown[]): unknown {
      const t0 = performance.now();
      const out = (direct as (...a: unknown[]) => unknown).apply(this, args);
      frame.ms[curPass].direct += performance.now() - t0;
      frame.calls[curPass].direct++;
      if (tracing && trace.length) trace[trace.length - 1]!.objects++;
      return out;
    };
  }
}

/** App: the main scene draw has just finished. */
export function markMain(ms: number): void {
  if (ARMED) st.mainMs = ewma(st.mainMs, ms);
}

/** App: one frame is over - fold this frame's counters into the EWMAs. */
export function endSplitFrame(): void {
  if (!ARMED) return;
  st.frames++;
  if (tracing) {
    traceRows = trace;
    trace = [];
    tracing = false;
  }
  for (const p of PASSES) {
    st.renders[p] = ewma(st.renders[p], frame.renders[p]);
    for (const k of MANAGERS) {
      st.mgrMs[p][k] = ewma(st.mgrMs[p][k], frame.ms[p][k]);
      st.mgrCalls[p][k] = ewma(st.mgrCalls[p][k], frame.calls[p][k]);
      frame.ms[p][k] = 0;
      frame.calls[p][k] = 0;
    }
    frame.renders[p] = 0;
  }
}

export function appSplitReport(): Record<string, unknown> {
  if (!ARMED) return {};
  const round = (o: Record<string, number>): Record<string, number> =>
    Object.fromEntries(Object.entries(o).map(([k, v]) => [k, +v.toFixed(2)]));
  const byPass: Record<string, unknown> = {};
  for (const p of PASSES) {
    byPass[p] = {
      renders: +st.renders[p].toFixed(2),
      calls: round(st.mgrCalls[p]),
      ms: round(st.mgrMs[p])
    };
  }
  return { mainMs: +st.mainMs.toFixed(2), frames: st.frames, pass: byPass };
}
