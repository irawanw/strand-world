/* backend.ts — which renderer this run boots (WG migration, PLAN.md "WG").
 * Purpose: one place that turns `?gpu=` into a renderer instance, so App never
 * knows whether it got `WebGLRenderer` (GLSL path, default until WG10) or
 * `WebGPURenderer` (TSL path, being ported system by system).
 * Inputs: Config (gpu + quality + bench).
 * Outputs: `renderer` (the WebGLRenderer | WebGPURenderer union), `backend` (what
 * was ACTUALLY created — never what was asked for), and `webgpu` (the narrow type
 * when it is the WebGPU one).
 * Invariants: a `webgpu` request never silently becomes a WebGL run: a failed
 * WebGPU init logs `console.error` (which the shot harness records) and returns
 * `backend: 'webgl'`, so `info().gpuBackend.actual` and the bench row tell the
 * truth. `trackTimestamp` is on only under `?bench=1`, the same rule the WebGL
 * timer follows (a query pair is not free).
 * `debug.checkShaderErrors` is OFF by default. Three's
 * per-program first-use check (three.module.js:7025 - getProgramInfoLog x3 +
 * LINK_STATUS) is a synchronous GetProgramiv, and one such call behind a full
 * command ring drained the whole queue for 319 ms in the 11-02 flight trace
 * (8 links at flight s 0-3.3). Shader errors are then found by the shot/bench
 * harness (black-frame checks) instead; `?bench=1`, `?dbg=<n>` or `?gpucheck=1`
 * put the check back for debugging. */
import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { installUniformUploads } from './tsl/uniformUploads';
import { installTextureNodeFastUpdate } from './tsl/textureNodeFastUpdate';
import type { Config } from '../core/config';
import { forestOverlayOn } from '../core/urlQuery';
import { REAL_V1, horizonCompiled } from '../config/realism';
import { bakeMacroField } from './materials/macroTexture';
import {
  bakeHorizonField,
  HORIZON_DEBUG_VIEW,
  HORIZON_SKY_DEBUG_VIEW
} from './shadow/horizonBake';
import { PostSystem, postArmed } from './post/postSystem';
import { PostSystemWebGpu } from './post/postSystemWebGpu';
import type { PostPath } from '../app/postDraw';
import type { DemSource } from '../world/dem/demMap';

export type Backend = 'webgl' | 'webgpu';

export interface RendererHandle {
  renderer: THREE.WebGLRenderer | WebGPURenderer;
  /** the backend that was actually created */
  backend: Backend;
  /** set only when `backend === 'webgpu'`, so callers do not cast blindly */
  webgpu: WebGPURenderer | null;
  /** why a `webgpu` request fell back to WebGL (null when it did not) */
  fallbackReason: string | null;
  /** CP1.10: the post pass, built here because the pass decides the canvas MSAA at
   * context-creation time. Absent (not null) when the arm is off - which is every
   * live page - so App keeps its ACESFilmicToneMapping path untouched. */
  readonly post?: PostPath | undefined;
}

/** Create the renderer for this config. Async because WebGPU init is. */
/** trap 3, in three's own code: the FIRST `requestAdapter()` after page load can
 * return null while the GPU process finishes bringing Dawn up, and three's
 * WebGPUBackend requests the adapter exactly ONCE - a null there makes it log
 * "WebGPU is not available" and silently run its internal WebGL2 backend. One
 * throwaway warm-up request (retried for up to ~2.5 s) is what turns that into a
 * hardware run; the adapter itself is discarded, three requests its own. */
async function warmUpAdapter(): Promise<boolean> {
  // `navigator.gpu` is SecureContext-gated (trap 1) and its WebGPU typings are not
  // in the TS lib set, so the shape used here is written out.
  type Adapter = unknown;
  const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<Adapter | null> } }).gpu;
  if (!gpu) return false;
  for (let i = 0; i < 10; i++) {
    const adapter = await gpu.requestAdapter().catch(() => null);
    if (adapter) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

/** a: under `?bench=1`, keep every WGSL module the device compiles so
 * a bench run can dump the generated shader and count what TSL actually emitted (TSL
 * inlines a node at EVERY use, so one expression used N times is code N times). The
 * prototype must be patched BEFORE `renderer.init()` creates the device. */
function captureWgsl(): void {
  type Dev = { prototype: { createShaderModule(d: { code: string }): unknown } };
  const D = (globalThis as { GPUDevice?: Dev }).GPUDevice;
  if (!D) return;
  const orig = D.prototype.createShaderModule as Dev['prototype']['createShaderModule'] & {
    wgslCapture?: boolean;
  };
  if (orig.wgslCapture) return;
  const wrapped = function (this: unknown, d: { code: string }): unknown {
    const g = globalThis as { __wgsl?: string[] };
    (g.__wgsl ??= []).push(d.code);
    return orig.call(this, d);
  } as unknown as Dev['prototype']['createShaderModule'] & { wgslCapture?: boolean };
  wrapped.wgslCapture = true;
  D.prototype.createShaderModule = wrapped;
}

export async function createRenderer(config: Config, dem: DemSource | null = null): Promise<RendererHandle> {
  if (config.gpu === 'webgpu') {
    try {
      if (!(await warmUpAdapter())) throw new Error('no WebGPU adapter after 10 attempts');
      if (config.bench) captureWgsl();
      // FS2: the SI forest needs the adapter's MAX storage limits (initGpu asks for
      // them). three's default device would reject its bind groups; only pay for
      // this on ?forest=1 so every other WebGPU run keeps the shipped device.
      let forestLimits: Record<string, number> | undefined;
      if (forestOverlayOn() && navigator.gpu) {
        const adapter = await navigator.gpu.requestAdapter();
        if (adapter) forestLimits = {
          maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
          maxBufferSize: adapter.limits.maxBufferSize,
          maxComputeWorkgroupStorageSize: adapter.limits.maxComputeWorkgroupStorageSize,
          maxStorageBuffersPerShaderStage: adapter.limits.maxStorageBuffersPerShaderStage
        };
      }
      installTextureNodeFastUpdate({ check: config.tncheck }); // sampled clones: no uv matrix, no per-object update
      const renderer = new WebGPURenderer({
        ...(forestLimits ? { requiredLimits: forestLimits } : {}),
        antialias: useAntialias(config),
        // GPU ms from WEBGPU TIMESTAMP QUERIES is the only cross-backend metric
        // three requests the device feature and
        // resolves it through `renderer.backend.resolveTimestampsAsync('render')`.
        trackTimestamp: config.bench,
        // NO powerPreference: `high-performance` returns a NULL adapter on this
        // box's single-GPU setup (finding), and three does not retry.
        forceWebGL: false
      });
      await renderer.init();
      // three's WebGPURenderer hides a second fallback: with no adapter it boots its
      // own WebGL2 backend and logs a warning. That is a WebGL run wearing a WebGPU
      // hat, so it is reported (and treated) as one.
      const backend = renderer.backend as unknown as { isWebGPUBackend?: boolean };
      if (backend.isWebGPUBackend !== true) throw new Error('three fell back to its WebGL2 backend');
      installUniformUploads(backend);
      const post = postArmed() ? new PostSystemWebGpu(renderer as WebGPURenderer) : null;
      return { renderer, backend: 'webgpu', webgpu: renderer, fallbackReason: null,
        ...(post ? { post } : {}) };
    } catch (e) {
      const reason = String((e as Error)?.message ?? e).slice(0, 200);
      console.error(`[WG] WebGPU init failed (${reason}) - running WebGL`);
      const renderer = new THREE.WebGLRenderer({ antialias: useAntialias(config) });
      return webglHandle(renderer, config, reason, dem);
    }
  }
  const renderer = new THREE.WebGLRenderer({ antialias: useAntialias(config) });
  renderer.debug.checkShaderErrors = config.bench || config.debugView > 0 || config.gpuCheck;
  return webglHandle(renderer, config, null, dem);
}

/** The renderer pixel ratio before the `?res=` scale: 1 at low quality, else the
 * screen's own, capped at 2. Shared by App and the debug panel's resolution knob. */
export function basePixelRatio(config: Config): number {
  return config.quality === 'low' ? 1 : Math.min(window.devicePixelRatio, 2);
}

/** MSAA on the drawing buffer: on at medium/high, off at low or with `?aa=0`
 * (the cost A/B the ledger needs - every covered pixel pays for the extra
 * coverage samples and the resolve). */
export function useAntialias(config: Config): boolean {
  // CP1.10: when the SCENE TARGET carries the samples (`post.msaaSamples`), the
  // canvas must not also multisample. The scene resolve then happens once, into the
  // half-float target, and the composite writes single-sampled pixels to a plain
  // canvas - asking for both pays for two resolves and one of them is thrown away.
  if (postArmed() && REAL_V1.post.msaaSamples > 0) return false;
  return config.quality !== 'low' && config.gAA;
}

/** The WebGL half of createRenderer: the handle plus the boot work that must
 * exist before the first material draws - the macro colour field
 * (macroTexture.ts, `?macro=0` keeps the compute path, byte-identical), the
 * CP1.8 skyline map (horizonBake.ts, real mode only, `?rk=HORIZON` skips it) and
 * the CP1.10 post pass (post/postSystem.ts, real mode only, `?rk=POST` skips it). */
function webglHandle(
  renderer: THREE.WebGLRenderer,
  config: Config,
  fallbackReason: string | null,
  dem: DemSource | null
): RendererHandle {
  if (config.macroBake) bakeMacroField(renderer);
  // CP1.8b: the skyline bake is boot work, 8-15 ms warm / 127 ms cold, so it must not
  // run when nothing reads it. Its readers: `enabled` (the sun shade, CP1.9 parked),
  // `skyAo` > 0 (CP1.9s, the sky-visibility ambient - the one that ships today) and the
  // two ?dbg= views - all still real-mode only, since bakeHorizonField keeps its own
  // realGroupArmed('HORIZON') arm, which is also what ?rk=HORIZON disarms.
  // CP1.9s adds a reader: the sky-visibility ambient (lib/horizon.glsl horizonSkyVis)
  // wants the same two textures, so `skyAo` on its own runs the bake as well.
  const dbgHorizon =
    config.debugView === HORIZON_DEBUG_VIEW || config.debugView === HORIZON_SKY_DEBUG_VIEW;
  if (dbgHorizon || horizonCompiled()) {
    bakeHorizonField(renderer, dem?.map ?? null, dbgHorizon);
  }
  // CP1.10: the post pass exists before the first frame so the renderer can be put
  // on NoToneMapping while the materials are still uncompiled (a mid-frame switch
  // would recompile every program). `postArmed()` is false on live: no target, no
  // composite, no define - the live frame is the same code path it has always been.
  const post = postArmed() ? new PostSystem(renderer) : null;
  return { renderer, backend: 'webgl', webgpu: null, fallbackReason, ...(post ? { post } : {}) };
}
