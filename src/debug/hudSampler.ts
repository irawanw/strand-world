/* hudSampler.ts - one second's worth of everything the perf HUD line and the
 * copied report show (see hud.ts for the line, the URL and the clipboard).
 * Purpose: own the fps window (frames + worst dt since the last sample), read
 * the harness record `__STRAND.info()` - the SAME record the shot/bench
 * harnesses read, so the HUD shows what a report contains - and memoize the
 * UNMASKED_RENDERER probe.
 * Inputs: App (bus, params, renderer, backend). Outputs: `sample()` -> Fields.
 * Invariants: call sample() at 1 Hz; it closes and reopens the fps window, so
 * a second caller would steal the first one's frames. Timing comes from the
 * bus 'frame' event (dev.ts rule: never its own rAF).
 * How to change safely: the cam field order must stay parseCam's order; a
 * mismatch sends a copied URL to the wrong camera (hudReport.ts writes it). */
import * as THREE from 'three';
import type { App } from '../app/App';
import type { CamSpec } from '../core/config';

/** One second's worth of everything the line and the report show: the cam
 * record (same six numbers and order as the URL, see CamSpec) plus perf. */
export interface Fields extends CamSpec {
  fps: number;
  worstMs: number;
  cpuMs: number;
  /** 'ok' | 'off' | 'unsupported' - the main segment is only real when 'ok'. */
  gpuTimer: string;
  gpuMain: number;
  gpuSea: number;
  canvasW: number;
  canvasH: number;
  dpr: number;
  renderer: string;
}

/** UNMASKED_RENDERER: read once, lazily (the GL context exists after the first
 * rendered frame; the WebGPU backend has no GL context on the canvas). */
function readUnmaskedRenderer(app: App): () => string {
  let rendererName = 'pending';
  return (): string => {
    if (rendererName !== 'pending') return rendererName;
    try {
      const gl = app.backend === 'webgl' ? (app.renderer as THREE.WebGLRenderer).getContext() : null;
      const ext = gl?.getExtension('WEBGL_debug_renderer_info');
      rendererName =
        ext && gl
          ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL))
          : app.backend === 'webgpu'
            ? 'webgpu'
            : 'masked';
    } catch {
      rendererName = 'error';
    }
    return rendererName;
  };
}

/** Subscribe to the frame bus and return the 1 Hz sampler. */
export function createHudSampler(app: App): () => Fields {
  /* frame timing (bus 'frame' = wall-clock dt after render, see core/loop.ts) */
  let frames = 0;
  let worstS = 0;
  let windowStart = performance.now();
  app.bus.on('frame', ({ dt }) => {
    frames++;
    if (dt > worstS) worstS = dt;
  });
  const readRenderer = readUnmaskedRenderer(app);

  /* the 1 Hz sample: close the fps window and read everything else. */
  return (): Fields => {
    const now = performance.now();
    const spanMs = now - windowStart;
    const fps = spanMs > 0 && frames > 0 ? (frames * 1000) / spanMs : 0;
    const worstMs = worstS * 1000;
    frames = 0;
    worstS = 0;
    windowStart = now;

    // 12-16: the HUD reads the CHEAP live fields directly. It used to call
    // `__STRAND.info()` once a second - a full scene walk (triangleCensus) plus the
    // world/terrain reports - which made a 100 ms hitch every second (walk_fps on
    // the 3060: p95 50 -> 100 ms, fps -10..20 % under ?debug=1). The harnesses still
    // read info(); the copied line uses the same camera fields info() reports.
    const cam = app.camera;
    const t = app.timer;
    const gpu = (t?.average() ?? {}) as Record<string, number>;
    const gpuSea = Object.entries(gpu)
      .filter(([k]) => k.startsWith('sea.'))
      .reduce((a, [, v]) => a + v, 0);
    return {
      x: cam.position.x,
      z: cam.position.z,
      y: cam.position.y,
      yaw: cam.rotation.y,
      pitch: cam.rotation.x,
      tHours: app.params.timeOfDay * 24,
      fps,
      worstMs,
      cpuMs: +app.frameStats.cpuFrameMs.toFixed(2),
      gpuTimer: t === null ? 'off' : t.available ? 'ok' : 'unsupported',
      gpuMain: gpu['main'] ?? 0,
      gpuSea,
      canvasW: app.renderer.domElement.width,
      canvasH: app.renderer.domElement.height,
      dpr: window.devicePixelRatio,
      renderer: readRenderer()
    };
  };
}
