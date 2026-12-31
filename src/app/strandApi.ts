/* strandApi.ts - `window.__STRAND`, the contract the shot, golden and bench
 * harnesses drive the app through.
 *
 * Every method is a thin call into an App part (SimClock, GpuSweepController,
 * infoReport, the flight/capture helpers), so the harness contract lives in one
 * file and App itself stays composition.
 * How to change safely: harnesses depend on these names - extend, never rename. */
import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import { GRASS_V1 } from '../config/grass';
import { WATER_V1 } from '../config/water';
import { flyPath, sampleFrames, type FlightResult } from '../debug/flight';
import { readWebGpuFrame, readWebGlFrame, rgbaToPngDataUrl } from '../render/canvasCapture';
import { U } from '../render/shared/uniforms';
import type { App } from './App';
import { infoReport } from './infoReport';
import { appSplitTrace, traceNextFrame } from '../debug/appSplit';
import { POSES, type Pose } from './poses';
import { activeLabPlot, habitatLabFovDeg, habitatLabOn, habitatLabPlotName } from '../config/habitatLab';
import { trailUniformDebug } from '../render/terrain/trailUniforms';
import { skirtProbe as skirtProbeApi } from './strandSkirtProbe';
import { groveDumpApi, type GroveDump } from './strandGroveProbe';
import { dumpShaderUniforms } from '../debug/uniformDump';
import { sceneInventory } from '../debug/sceneDump';
import { shadowProbe } from '../debug/shadowProbe';
import { installLodProbe } from '../debug/lodProbe';
import { frameRec } from '../debug/frameRec';
import { seaDump as dumpSeaTarget } from '../render/water/seaParity';
import { hq0Probe, memReport, type Hq0CpuReport } from '../debug/hq0Probe';
import { attributeUploads, type AttributeUploadReport } from '../debug/attributeUploadWatch';
import { tileProfile, type TileKindReport } from '../debug/tileProfile';

/** The slice of GPUDevice `captureFrame` needs (@types/three ships GPUDevice empty). */
type GpuDeviceLike = Parameters<typeof readWebGpuFrame>[1];

export interface StrandAPI {
  ready: Promise<void>;
  setPose(p: Pose | string): void;
  /** Advance the simulation synchronously to absolute step `steps` (fixed
   * FIXED_DT steps), leaving rendering free to keep streaming. The shot
   * harness uses this to capture a scripted-walk milestone at an exact
   * position while the LOD stream converges there. */
  stepTo(steps: number): void;
  /** Step to EXACTLY `steps` and freeze the world there:
   * every later `step()` is a no-op, so the render loop keeps drawing the SAME
   * sim state and two runs of one build capture pixel-identical plates. The
   * seed-stability gate needs this: `stepTo` alone leaves the rAF loop
   * stepping to whatever step the wall clock reaches before the screenshot
   * (measured: 27-36 % pixel diff between two runs of ONE build at
   * stepTo(300)). No system implements `render(alpha)`, so a frozen sim
   * renders deterministically. */
  holdAt(steps: number): void;
  /** undo `holdAt` - `step()` resumes. The hold freezes
   * EVERY step-driven system (tile streaming, ground-cover rebuild), so a plate
   * captured while frozen shows the cover field as of the freeze: after a pose
   * change that is the PREVIOUS field, and the fresh render draws its domes over
   * the new view (the white-plate artifact, bench/shots/2026-11-03_a2x_churn).
   * A harness freezes to fast-forward, releases to drain the rebuild queues
   * live, then refreezes for the capture. */
  releaseHold(): void;
  /** freeze at the CURRENT step (equivalent to `holdAt(simSteps)`). */
  freezeNow(): void;
  /** force the ground-cover cache to re-sample everything
   * (bumps `GRASS_V1.resampleGen`; grassSystem drops every cached patch on the
   * next rebuild pass). A patch samples its ground colours from the CPU tile
   * data AT BUILD TIME, so a patch built while its tile was still baking keeps
   * stale colours until the next full-cache resample. A deterministic plate
   * must resample AFTER the streams converged, or the atlas colours depend on
   * worker arrival order (the run-to-run blade-colour diff, a2x_g14/g15). */
  resampleGrass(): void;
  /** Forget the recorded slow frames. A harness calls this once the pose has
   * CONVERGED, so `info().slowFrames` describes the sampled window and not the
   * pose-change frame behind it (streams, program compiles, the sea's first bake). */
  clearSlowFrames(): void;
  /** unproject a screen fraction (u, v from top-left, 0..1)
   * onto the sea plane and read back the depth-field bytes the sea's shader samples
   * there, via the water system's `depthProbe`. Null when the ray misses the sea.
   * Harness/debug only - the lens-patch hunt. */
  seaProbe(u: number, v: number): Record<string, unknown> | null;
  /** TE1 sheet rig: where kind `name` stands nearest, + the sun and fov to frame it (see strandGroveProbe). */
  groveDump(name: string, x: number, z: number, limit?: number): GroveDump;
  /** the terrain's pool-aliasing tile audit (one row per streamed tile). Harness/debug only. */
  terrainScan(): Record<string, unknown>[];
  /** harness/debug: where the field actually planted one forb species (world x,z,y) */
  forbDump(sp: number, limit?: number): Record<string, unknown>[];
  /** the CPU height field at one world point. The walk-test
   * harness projects a named WORLD patch into each frame's camera and needs the
   * patch's ground Y; the harness contract is "extend, don't rename". */
  heightAt(x: number, z: number): number;
  /** R2d (planner 02:35): the rock skirt read end to end in the live page - the
   * window uniform, the gains, the mask's own brightest bytes, whether every
   * material holds THE SAME uniform object as `U`, and where three streamed rocks
   * sit against the CPU ground (the sink, measured). Read-only. */
  skirtProbe(): Record<string, unknown>;
  /** harness/debug (R-F2i, planner 09:09): every ShaderMaterial uniform in the
   * scene, flattened to text, so a lab-vs-live diff names the lost value. */
  uniformDump(): Record<string, unknown>[];
  sceneDump(): Record<string, unknown>[];
  /** RL1 CP1.3b: the sun's cascade-0 matrix three ways - the shared uniform, the CPU
   * projection of the ground point under the screen centre through it, and the object a
   * live terrain material holds - so a rejected shadow split separates into "bad fit"
   * (the CPU number is outside [0,1]) vs "bad upload" (the number is fine, the material
   * holds another object). Plain numbers only; see debug/shadowProbe.ts. */
  shadowProbe(): Record<string, unknown>;
  info(): Record<string, unknown>;
  /** Debug (`?split=1`): the NEXT frame's render calls, one row per `renderer.render`
   * with its bound target, camera kind and render-object count, then the rows. */
  splitTrace(): null | Array<{ pass: string; target: string; camera: string; objects: number }>;
  /** LINK_STATUS of every program the renderer compiled. A program that fails to
   * compile still leaves the app running: three logs once, ANGLE keeps the empty
   * program, and the affected material simply draws NOTHING. bed2224 shipped a far
   * forb program rejected on a comma operator - no cards, stems or leaves - and the
   * console showed 0 errors, so every plate looked merely "a bit sparse". The
   * harnesses call this and fail the run; see docs/TUNING.md TOOL TRAP 3. */
  glPrograms(): { total: number; failed: number; failedNames: string[] };
  runBench(seconds: number): Promise<FlightResult & { gpuMs: Record<string, number> }>;
  /** a PNG data URL of the CURRENT frame, rendered into an offscreen target and
   * read back. Needed because a WebGPU canvas is not presented (and therefore not
   * capturable) under the documented headless flag set - `--disable-vulkan-surface`
   * is what makes hardware WebGPU possible and is exactly what leaves the canvas
   * empty in a screenshot (measured: a raw WebGPU canvas cleared to red reads back
   * 0,0,0,0 and captures as the page background). Rendering into a target and reading
   * it back is the only honest plate on that backend, and using the same path on WebGL
   * makes the two plates comparable. */
  captureFrame(): Promise<string>;
  /** BASELINE: p50/p95/p99 of `seconds` of frames at a STILL camera, with this
   * window's mean GPU ms per segment. The caller sets the pose, waits for its streams
   * to converge, then samples - that is one row of the baseline table, and the same
   * row is the gate every WG step must beat on the same pose. */
  sampleFrames(seconds: number): Promise<FlightResult & { gpuMs: Record<string, number> }>;
  /** Ground cost probe: flat stored-mean ground past `flat` metres of view
   * depth (0 = off) and/or ONLY the ground stages in `mask` (0 = every stage;
   * bit table in render/shared/uniformTypes.ts `uStageMask`). Runtime switch, so
   * the cost probe prices a whole band/stage matrix in ONE boot. */
  costProbe(flat: number, mask: number): void;
  /** Seam-gate positive control: force one grass LOD tier invisible for the
   * next frames. The walk harness pops a far tier at one step and checks the
   * changed-pixel metric fires there; it clears it on the step after. */
  benchHideTier(tierIndex: number, hidden: boolean): void;
  /** Seam-gate square-block probe: `benchPatchLog(true)` makes the grass
   * remember each drawn patch's per-instance draw fields; `benchPatchDiff()`
   * drains the patches whose fields changed since the last call (world centre +
   * the field that flipped), so a colour change seen while walking is attributed
   * to tier / quality / normal / curv / atlas-slot. */
  benchPatchLog(on: boolean): void;
  benchPatchDiff(): unknown[];
  /** Seam-gate reproduction hook: force the next frame to rebuild the grass
   * buckets so a walk triggers the tier re-bucket deterministically. */
  forceRebuild(): void;
  /** price every segment of the frame on the real GPU.
   * `startGpuSweep(perFrames)` hides one drawing system per window of that many
   * frames and names the main scene-draw query after the hidden system; `gpuReport`
   * returns the mean GPU ms per segment name, so `main` minus `main:<system>` is
   * that system's cost inside the single `renderer.render` call. */
  startGpuSweep(perFrames: number): string[];
  stopGpuSweep(): void;
  /** Raw per-frame GPU ms (WebGPU timestamps), for the in-page median/spread probe. */
  gpuSamples(): number[];
  /** HQ0 bench-only clocks: per-update / per-render / rAF ms and long-task count.
   *  Empty arrays when ?bench=1 was not set. */
  hq0Cpu(): Hq0CpuReport;
  /** Bench-only attribute upload census (`?bench=1`); reset clears the rows first. */
  attributeUploads(reset?: boolean): AttributeUploadReport;
  /** R3c: per-tile main-thread cost split (?prof=1 only). `reset` clears rows. */
  tileProfile(reset?: boolean): TileKindReport[];
  /** R3d: fixed steps/frame and per-system segment sums (`?prof=1&bench=1`). */
  hq0Profile(): { steps: number[]; segments: Array<Record<string, number>> };
  /** Zero the HQ0 CPU sample arrays at an arm boundary. */
  hq0Reset(): void;
  /** HQ0 bench-only scene byte census (attributes + indices + textures), with the
   *  Q1 crown chunk sizes split out. */
  hq0Mem(): Record<string, unknown>;
  gpuReport(): {
    segments: Record<string, number>;
    outstanding: number;
    lost: number;
    /** mean main-pass draw calls per hide state (`none` = everything drawn) */
    calls: Record<string, number>;
  };
  /** Zero the GPU segment averages, so a caller measures ONE window (a pose, a variant)
   * instead of everything since boot. */
  resetGpu(): void;
  /** P2g per-frame flash recorder (TEMP, debug/frameRec.ts): arm the crop + event
   * recorder for N rendered frames, then drain rows (+ strip PNG when keepRaw).
   * `frameRecSwitch` arms: freezeRebuild, noreflect, noshadow, notrees. */
  frameRecStart(o: { crops: { x: number; y: number; w: number; h: number }[]; maxFrames: number; keepRaw: boolean }): boolean;
  frameRecGet(): Promise<{ rows: unknown[]; stripPng: string | null }>;
  frameRecStop(): void;
  frameRecSwitch(name: 'freezeRebuild' | 'noreflect' | 'noshadow' | 'notrees', on: boolean): void;
  frameRec: typeof frameRec; // real-input probe: get(strip), hold(), crossDiff(), sheet()
  setTime(t: number): void;
  /** Debug-only parity readback of a named sea render target. */
  seaDump(name: string): Promise<{ name: string; width: number; height: number; channels: number; data: number[] }>;
}

declare global {
  interface Window {
    __STRAND: StrandAPI;
  }
}

/** Unproject a screen fraction onto the sea plane and read the sea's depth field there. */
function seaProbe(app: App, u: number, v: number): Record<string, unknown> | null {
  const o = app.camera.position;
  const p = new THREE.Vector3(u * 2 - 1, 1 - v * 2, 0.5).unproject(app.camera).sub(o);
  const t = (WATER_V1.seaLevelM - o.y) / p.y;
  if (!(t > 0)) return null;
  const x = o.x + p.x * t;
  const z = o.z + p.z * t;
  const probe = app.systems.map((s) => s.depthProbe?.(x, z)).find((r) => r !== undefined);
  return probe ? { hit: [+x.toFixed(2), +z.toFixed(2)], distM: +t.toFixed(1), ...probe } : null;
}

/** ONE extra render of the current state, read back as PNG (the pixels the
 * user sees, with the renderer's own tone mapping and colour space). */
async function captureFrame(app: App): Promise<string> {
  app.captureDraw();
  if (app.backend === 'webgpu') {
    const host = app.renderer as WebGPURenderer;
    const canvas = host.domElement as HTMLCanvasElement;
    const device = (host.backend as unknown as { device: GpuDeviceLike }).device;
    const bgra = (navigator as unknown as { gpu: { getPreferredCanvasFormat(): string } }).gpu
      .getPreferredCanvasFormat() === 'bgra8unorm';
    return rgbaToPngDataUrl(await readWebGpuFrame(canvas, device, bgra));
  }
  const gl = (app.renderer as THREE.WebGLRenderer).getContext() as WebGL2RenderingContext;
  const size = app.renderer.getDrawingBufferSize(new THREE.Vector2());
  return rgbaToPngDataUrl(readWebGlFrame(gl, Math.max(1, Math.floor(size.x)), Math.max(1, Math.floor(size.y))));
}

/** The bench / GPU-sweep half of the API. */
function benchApi(app: App): Pick<StrandAPI, 'runBench' | 'sampleFrames' | 'startGpuSweep' | 'stopGpuSweep' | 'resetGpu' | 'gpuReport' | 'gpuSamples'> {
  return {
    runBench: async (seconds) => {
      app.timer?.reset();
      const flight = await flyPath(app.camera, Object.values(POSES), app.bus, app.ground, seconds);
      await app.drainGpu();
      return { ...flight, gpuMs: app.timer?.average() ?? {} };
    },
    sampleFrames: async (seconds) => {
      // reset first: this window's GPU segments describe this pose alone
      app.timer?.reset();
      const res = await sampleFrames(app.bus, seconds);
      await app.drainGpu();
      return { ...res, gpuMs: app.timer?.average() ?? {} };
    },
    startGpuSweep: (perFrames) => app.sweep.start(perFrames),
    stopGpuSweep: () => app.sweep.stop(),
    resetGpu: () => {
      app.timer?.reset();
      app.sweep.resetCalls();
    },
    gpuSamples: () => (app.timer as unknown as { rawSamples?: () => number[] })?.rawSamples?.() ?? [],
    gpuReport: () => {
      app.timer?.collect();
      return {
        segments: app.timer?.average() ?? {},
        outstanding: app.timer?.outstanding() ?? 0,
        lost: app.timer?.lostQueries() ?? 0,
        calls: app.sweep.meanCalls()
      };
    }
  };
}

/** Every program the renderer has linked, and which of them did NOT link.
 * WebGPU (no GL context) reports total 0 so the harnesses stay silent there. */
export function glProgramStatus(app: App): { total: number; failed: number; failedNames: string[] } {
  const r = app.renderer as THREE.WebGLRenderer;
  if (typeof r.getContext !== 'function') return { total: 0, failed: 0, failedNames: [] };
  const gl = r.getContext();
  const progs = (r.info.programs ?? []) as unknown as { name?: string; program?: WebGLProgram }[];
  const failedNames: string[] = [];
  for (const p of progs) {
    if (p.program && !gl.getProgramParameter(p.program, gl.LINK_STATUS)) {
      failedNames.push(String(p.name ?? '?'));
    }
  }
  return { total: progs.length, failed: failedNames.length, failedNames: failedNames.slice(0, 6) };
}

  /* The HABITAT LAB handle (docs/G13_HABITAT.md 4): the shot tools drive the five
   * views and read the plot's census with no GUI. It exists only beside
   * `__STRAND`, and `ready` is true from the moment the systems exist - which is
   * when this runs. */
/** The HABITAT LAB handle (`window.__HAB`, docs/G13_HABITAT.md 4): the shot tools
 * drive the five views and read the plot's census with no GUI. Lives beside
 * `__STRAND`; `ready` is true from the moment the systems exist. */
function installHabApi(app: App, info: (a: App) => ReturnType<typeof infoReport>): void {
  const hab = activeLabPlot();
  const inPlot = (x: number, z: number): boolean =>
    Math.max(Math.abs(x - hab.centreX), Math.abs(z - hab.centreZ)) <= hab.halfSizeM;
  /** how many plants of one species stand inside the square (the bake, world x,z) */
  const countPlot = (sp: number): number =>
    app.systems.reduce(
      (a, s) =>
        a +
        (s.debugForbDump?.(sp, 6000) ?? []).filter((p) => inPlot(Number(p.x), Number(p.z))).length,
      0
    );
  (window as unknown as { __HAB?: unknown }).__HAB = {
    ready: true,
    plot: hab,
    views: Object.keys(hab.views),
    /* The view's own `fovDeg` (a preset field) is applied here, not at boot:
     * app/App.ts is at its line cap and the shot tools always call setView first. */
    setView: (name: string) => {
      const v = hab.views[name];
      if (!v) return null;
      app.setPose(`hab_${name}`);
      const fov = Math.min(hab.fovMaxDeg, Math.max(hab.fovMinDeg, v.fovDeg));
      app.camera.fov = fov;
      app.camera.updateProjectionMatrix();
      return v;
    },
    stats: () => {
      const i = info(app) as unknown as {
        forb: { cells: number; plants: number; species: number[] };
        calls: number;
        triangles: number;
        cpuFrameMs: number;
      };
      return {
        /* P3f (planner 01:45): the main-thread ms, so a speed order can be quoted in
         * ms and not only in fps - fps is what the player sees, this is what to fix. */
        cpuMs: i.cpuFrameMs,
        plot: {
          /* WHICH plot this plate is, and whether the lab is armed at all. A
           * review URL that named a plot the table does not have used to fall
           * back to the default in silence; the name is printed so a wrong plate
           * cannot pose as the thing it was meant to show. */
          armed: habitatLabOn(),
          name: habitatLabPlotName(),
          centre: [hab.centreX, hab.centreZ],
          sizeM: hab.sizeM,
          fadeM: hab.fadeOutM,
          fovDeg: habitatLabFovDeg()
        },
        forbs: {
          dandelion: countPlot(0),
          daisy: countPlot(1),
          yarrow: countPlot(2),
          poppy: countPlot(3)
        },
        forbDrawn: { cells: i.forb.cells, plants: i.forb.plants, species: i.forb.species },
        calls: i.calls,
        triangles: i.triangles,
        /* What the ground shader was handed for the worn path: 0 segments means
         * the lab armed no path, so a blank plate is a wiring bug, not a look. */
        trail: trailUniformDebug(),
        /* UNFINISHED (owed H1/H3): a blade COUNT inside the plot needs the grass
         * shader's per-texel instance budget, which is not a CPU number today. */
        grass: { bladesInPlot: null, note: 'needs the per-texel blade budget (H3)' }
      };
    }
  };
}

export function createStrandApi(app: App): StrandAPI {

  installHabApi(app, infoReport);
  installLodProbe(app.systems, app.camera, () => ({ time: U.uTime.value, revealS: U.uRevealS.value }));
  // P2g flash recorder: bus 'frame' fires once per rendered frame AFTER
  // renderFrame (core/loop.ts) - the pixels the canvas shows; free when off.
  app.bus.on('frame', () =>
    frameRec.afterFrame(app.camera.position, app.camera.rotation, app.clock.steps, app.frameStats.appFrames)
  );

  return {
    ready: app.ready,
    stepTo: (steps) => app.clock.stepTo(steps),
    holdAt: (steps) => app.clock.holdAt(steps),
    releaseHold: () => app.clock.release(),
    freezeNow: () => app.clock.freezeNow(),
    resampleGrass: () => {
      GRASS_V1.resampleGen++;
    },
    setPose: (p: Pose | string) => app.setPose(p),
    glPrograms: () => glProgramStatus(app),
    clearSlowFrames: () => app.prof.clear(),
    seaProbe: (u, v) => seaProbe(app, u, v),
    terrainScan: () => app.systems.flatMap((s) => s.debugTileScan?.() ?? []) as Record<string, unknown>[],
    /* harness/debug: where does species `sp` actually stand right now? */
    forbDump: (sp: number, limit = 8) =>
      app.systems.flatMap((s) => s.debugForbDump?.(sp, limit) ?? []) as Record<string, unknown>[],
    groveDump: (name, x, z, limit = 4) => groveDumpApi(app, name, x, z, limit),
    heightAt: (x, z) => app.ground.heightAt(x, z),
    skirtProbe: () => skirtProbeApi(app),
    sceneDump: () => sceneInventory(app.scene),
    uniformDump: () => dumpShaderUniforms(app.scene),
    shadowProbe: () => shadowProbe(app),
    info: () => infoReport(app),
    splitTrace: () => { traceNextFrame(); return appSplitTrace(); },
    captureFrame: () => captureFrame(app),
    costProbe: (flat, mask) => {
      U.uFlatPast.value = Math.max(0, flat);
      U.uStageMask.value = Math.max(0, Math.round(mask));
    },
    benchHideTier: (tierIndex, hidden) => {
      for (const s of app.systems) s.benchHideTier?.(tierIndex, hidden);
    },
    benchPatchLog: (on) => {
      for (const s of app.systems) s.benchPatchLog?.(on);
    },
    benchPatchDiff: () => {
      for (const s of app.systems) if (s.benchPatchDiff) return s.benchPatchDiff();
      return [];
    },
    forceRebuild: () => {
      for (const s of app.systems) s.forceRebuild?.();
    },
    frameRecStart: (o) => frameRec.start(app.renderer, o),
    frameRecGet: () => frameRec.get(),
    frameRecStop: () => frameRec.stop(),
    frameRec,
    frameRecSwitch: (name, on) => {
      if (name === 'noshadow' || name === 'notrees') {
        const want = name === 'noshadow' ? 'shadow' : 'tree';
        for (const s of app.systems) if (s.name === want) s.benchHide?.(on);
      } else {
        frameRec.switch(name, on);
      }
    },
    setTime: (t) => { U.uTime.value = t; },
    seaDump: (name) => dumpSeaTarget(name, app.renderer as never, app.backend === 'webgpu'),
    hq0Cpu: () => hq0Probe.report(),
    attributeUploads: (reset = false) => attributeUploads(reset),
    hq0Reset: () => hq0Probe.reset(),
    hq0Profile: () => hq0Probe.profileReport(),
    tileProfile: (reset = false) => { if (reset) tileProfile.reset(); return tileProfile.report(); },
    hq0Mem: () => memReport(app.scene),
    ...benchApi(app)
  };
}
