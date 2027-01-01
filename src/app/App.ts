/* App.ts - composition root: build renderer, camera and systems, drive the
 * loop, apply poses. main.ts is a two-line bootstrap.
 *
 * Boot order (constructor; the order matters - each step is one method):
 *   initRenderer backend + pixel ratio + tone mapping; createTimer GPU pass
 *   timer (`?bench=1`/`?debug=1`); initCamera 70 deg capped in wide windows,
 *   far 20 km, yaw-pitch order; the pose (`?cam=` beats `?pose=`, `?t/rain/wind`
 *   beat every pose); applyUrlOverrides (switches that must precede material
 *   builds); startMacroBake (progress -> loading screen); buildSystems (WebGL
 *   world, or the ported subset on WebGPU); bootReady (first frame + every
 *   system ready + macro + shader preload); startLoop (fixed-step simulate
 *   (SimClock) + renderFrame); createStrandApi() -> window.__STRAND.
 * Parts: poses.ts, appParams.ts, urlOverrides.ts, simClock.ts, programWatch.ts, gpuSweep.ts, renderSplit.ts, strandApi.ts, infoReport.ts.
 * Invariants: `ready` resolves only after the first real frame, every system's
 *   `ready`, the macro bake and the shader preload; the loading screen is removed
 *   before it resolves (shots never see it). Yaw is around +Y (0 = -Z), pitch rad.
 * How to change safely: scene content goes into a System, never into App. */
import { pageSearch } from '../core/pageSearch';
import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import { tileProfile } from '../debug/tileProfile';
import { clampToWorld } from '../core/math';
import { WORLD_REACH_M } from '../config/terrain';
import { WORLD_REACH } from '../lod/worldReach';
import { PLAYER_V1 } from '../config/player';
import { WIND_V1 } from '../config/wind';
import { REBUILD_V1 } from '../config/perf';
import { HeightGround } from '../player/ground';
import { FIXED_DT, startLoop } from '../core/loop';
import { GpuGovernor } from '../lod/gpuGovernor';
import { Bus } from '../core/events';
import type { Config } from '../core/config';
import { createFrameBudget, SpeedShare } from '../core/frameBudget';
import { createSystems, markPerFrame, type System } from './systems';
import { createSystemsWebGpu } from './systemsWebGpu';
import { U } from '../render/shared/uniforms';
import { applyPlaceLook } from '../render/terrain/placeLook';
import { refreshTextureFlips } from '../render/tsl/textureNodeFastUpdate';
import { verifyGroundTablesPrograms } from '../render/materials/groundTablesLayout';
import { basePixelRatio, createRenderer, useAntialias, type Backend, type RendererHandle } from '../render/backend';
import { applyPreMaterialArms } from './groundArms';
import { cappedFovDeg, perfLook } from '../config/perfLook';
import { easeZoom, ZOOM_V1 } from '../config/zoom';
import { armPoc, POC_CAMS, pocOn, realMode } from '../config/worldPoc';
import { armReal } from '../config/realism';
import { installDrawWhenBuilt, type BuildGate } from '../render/drawWhenBuilt';
import { preloadGpuTemplate, preloadShaders } from '../render/shaderPreload';
import { checkLinkCensus, installLinkCensus, markBootBaseline } from '../render/linkCensus';
import { GpuTimer } from '../debug/gpuTimer';
import { installMeanWatch } from '../debug/meanWatch';
import { installAttributeUploadWatch } from '../debug/attributeUploadWatch';
import { WebGpuFrameTimer } from '../debug/webgpuFrameTimer';
import { hq0Probe } from '../debug/hq0Probe';
import type { PassTimer } from '../debug/passTimer';
import { createFrameProfile, type FrameProfile } from '../debug/frameProfile';
import { bakeMacroMap, createMacroPool } from '../workers/macroPool';
import type { WorkerPool } from '../workers/pool';
import type { MacroBake, MacroProgress } from '../workers/macroJob';
import { describeDem, type DemSource } from '../world/dem/demMap';
import { allReady, enterWorld } from './boot';
import { attachLoadingScreen, bootTasks, trackBoot } from './loading';
import { createAppParams } from './appParams';
import { EYE, POSES, WIND_BOOT, poseFromCam, type Pose, placePose } from './poses';
import { applyUrlOverrides } from './urlOverrides';
import { SimClock } from './simClock';
import { ProgramWatch } from './programWatch';
import { GpuSweepController } from './gpuSweep';
import { drawMainFrame, type MainFrame } from './postDraw';
import { createStrandApi } from './strandApi';

export type { Pose } from './poses';
export type { StrandAPI } from './strandApi';

/** Pose overrides from the URL; null = use the pose's own value. */
interface PoseOverrides {
  timeOfDay: number | null;
  rain: number | null;
  windMps: number | null;
  windDirDeg: number | null;
}

export class App {
  readonly bus = new Bus();
  /** boot overlay; removed synchronously when `ready` resolves */
  readonly loader = attachLoadingScreen(document.body);
  /** WebGLRenderer on the GLSL path, WebGPURenderer on the TSL path */
  readonly renderer: THREE.WebGLRenderer | WebGPURenderer;
  /** the backend that ACTUALLY runs, never the one the URL asked for */
  readonly backend: Backend;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private baseFovDeg = 70;
  /** OAK4-G: held-key zoom multiplier on the base fov (1 = normal, 15/70 = telephoto). */
  private zoom = 1;
  private zoomHeld = false;
  readonly systems: System[];
  readonly params = createAppParams();
  readonly ready: Promise<void>;
  /** the elevation window the world was built on, or null (procedural) */
  readonly dem: DemSource | null;
  readonly config: Config;
  /** `?prof=1` per-system frame timing; a no-op otherwise */
  readonly prof: FrameProfile;
  /** GPU pass timer (bench / debug), else null */
  readonly timer: PassTimer | null;
  /** OAK4-H: one shared screen-error scale, fed by real frame times. */
  readonly governor = new GpuGovernor();
  /** the CPU height field, to stand a pose without `y` on the ground */
  readonly ground: HeightGround;
  readonly clock = new SimClock((dt) => this.advanceSystems(dt));
  readonly programs = new ProgramWatch();
  readonly sweep: GpuSweepController;
  /** draw stats of the last MAIN scene render (renderer.info is reset by every
   * render() call, including the sea's offscreen passes, so it is snapshotted) */
  readonly frameStats = { calls: 0, triangles: 0, frame: 0, appFrames: 0, cpuFrameMs: 0, cpuRenderMs: 0 };
  macroField: MacroBake | null = null;
  readonly macro: Promise<MacroBake | null>;
  private readonly macroPool: WorkerPool<MacroBake, MacroProgress>;
  private readonly rebuildBudget = createFrameBudget(new SpeedShare(REBUILD_V1.fullToMps, REBUILD_V1.leastShare));
  private readonly overrides: PoseOverrides;
  private currentPose: Pose;
  /** true between the profiler's beginFrame and endFrame */
  private profOpen = false;
  private lastFrameNow = 0; private lastProfSteps = 0;
  private gate: BuildGate | null = null;
  private readonly mainFrame: MainFrame; // the main draw's inputs (postDraw.ts)

  /** The harness' capture path uses the SAME draw as rAF (post path included),
   *  so a plate shows what the user sees - not a bare render() that skips the
   *  composite. Called only by strandApi.captureFrame. */
  captureDraw(): void { drawMainFrame(this.mainFrame, U.uExposure.value); }
  private gpuChecked = false;
  private gpuTries = 0;
  private resolveFirstFrame: () => void = () => {};
  private bootFirstFrameLogged = false;

  /** Build the App (async because WebGPURenderer.init is). */
  static async create(config: Config, dem: DemSource | null = null): Promise<App> {
    return new App(config, dem, await createRenderer(config, dem));
  }

  constructor(config: Config, dem: DemSource | null = null, gpu: RendererHandle | null = null) {
    // Real is the default experience on every URL; only ?real=0 boots the old game.
    // Arming here (browser only) leaves the pure config default false for the Node tests.
    armReal(realMode());
    this.dem = dem;
    this.ground = new HeightGround(config.seed, dem?.map ?? null);
    this.prof = createFrameProfile(config.prof, config.profSlowMs);
    tileProfile.enabled = config.prof; // R3c: per-tile stopwatches, inert without ?prof=1
    this.params.dem = dem ? describeDem(dem) : 'procedural';
    this.macroPool = createMacroPool(dem);
    this.config = config;
    const handle = this.initRenderer(gpu);
    this.backend = handle.backend;
    this.renderer = handle.renderer;
    this.timer = this.createTimer(handle); this.scene.name = 'main'; // PT.9a GPU label
    if (this.backend === 'webgpu') this.gate = installDrawWhenBuilt(this.renderer, this.scene);
    if (config.bench) { installMeanWatch(); installAttributeUploadWatch(this.renderer); hq0Probe.start(); }
    applyPreMaterialArms(config);
    this.camera = this.initCamera();
    this.mainFrame = { renderer: handle.renderer, scene: this.scene, camera: this.camera, post: handle.post ?? null, timer: this.timer, split: config.split, splitFrame: 0 };
    this.currentPose = config.cam !== null ? poseFromCam(config.cam) : (POSES[config.pose] ?? POSES['default']!);
    this.overrides = {
      timeOfDay: config.timeHours === null ? null : config.timeHours / 24,
      rain: config.rain,
      windMps: config.windMps,
      windDirDeg: config.windDirDeg
    };
    applyUrlOverrides(config);
    // WORLD-POC: arm the square exclusion flag BEFORE systems build, and park the walker at the
    // named ?pocCam (or the first judge cam). The square is empty of old veg (P1) until P2 lands.
    if (pocOn()) {
      armPoc();
      // FW1: the mesh-only lab keeps the REAL world content (POC square, systems,
      // seed) but spawns at the lab's pinned u1 stand edge, not the game's meadow
      // cam. Only the WebGPU lab skips this camera override; ?real / WebGL and
      // the SI overlay are byte-for-byte unchanged.
      // X10SEA_R3 R3a: an explicit `?cam=` link must reproduce on BOTH backends - the
      // POC spawn used to replace it on WebGL only (real=1 ignored the cam link).
      if (config.cam === null && (!config.labFw || this.backend !== 'webgpu')) {
        const pc = new URLSearchParams(pageSearch()).get('pocCam');
        // real mode ships a forest-edge spawn with meadow foreground (planner 18:45)
        const pose = (pc && POC_CAMS[pc]) || POC_CAMS[realMode() ? 'poc_real' : 'poc_meadow']!;
        this.currentPose = { ...pose };
      }
    }
    this.params.timeOfDay = this.overrides.timeOfDay ?? this.currentPose.timeOfDay;
    this.applyPose((this.currentPose = placePose(this.ground, this.currentPose, config.cam !== null)));
    applyPlaceLook(dem?.map ?? null, this.ground.heightAt(this.camera.position.x, this.camera.position.z));
    this.macro = this.startMacroBake();
    this.systems = this.buildSystems();
    this.sweep = new GpuSweepController(this.systems, this.timer);
    this.ready = this.bootReady();
    this.bus.on('frame', (f) => this.governor.update(f.dt * 1000));
    startLoop({ bus: this.bus, simulate: (dt) => this.clock.step(dt), render: (a) => this.renderFrame(a) });
    window.addEventListener('resize', () => this.onResize());
    // OAK4-G: hold the zoom key to narrow the fov; the pixel rule and macro set follow it.
    window.addEventListener('keydown', (e) => { if (e.code === ZOOM_V1.key) { e.preventDefault(); this.zoomHeld = true; } });
    window.addEventListener('keyup', (e) => { if (e.code === ZOOM_V1.key) this.zoomHeld = false; });
    window.__STRAND = createStrandApi(this);
    // WORLD-POC P2a: `?bakepack=oak` runs the offline pack bake on the borrowed renderer and
    // publishes the output files on window.__PACK_BAKE for the 3060 harness to collect.
    if (this.backend === 'webgl' && new URLSearchParams(pageSearch()).get('bakepack'))
      void import('../render/veg/pack/bakePack').then((m) => m.bakePacks(this));
    // WORLD-POC P2a: `?packview=oak/0` parks the camera at the L0 | L1 | atlas review stage.
    if (new URLSearchParams(pageSearch()).has('packview')) {
      // Boot loads dem/textures/atlas over many requests; let it settle before fetching packs.
      setTimeout(() => {
        void import('../render/veg/pack/packView')
          .then((m) => m.mountPackView(this))
          .catch((e) => console.error('[packview] failed:', e));
      }, 5000);
    }
    // Harness hook for the cost probe / fps gate (both run `?bench=1`): benchHide + renderBufferDirect.
    if (config.bench) (window as unknown as { __APP?: App }).__APP = this;
  }

  /** the pose last applied (harness `info().pose`) */
  get pose(): Pose {
    return this.currentPose;
  }

  /** Teleport to a named or explicit pose. Releases the harness hold, clears
   * slow frames, re-seats the rig (a walking harness walks FROM the pose). */
  setPose(p: Pose | string): void {
    this.currentPose = typeof p === 'string' ? (POSES[p] ?? this.currentPose) : p;
    this.applyPose(this.currentPose);
    for (const s of this.systems) s.teleportPose?.();
    this.clock.release();
    this.prof.clear();
  }

  /** Wait until the GPU queries in flight have landed (bounded by maxFrames). */
  drainGpu(maxFrames = 120): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>();
    if (this.timer === null) { resolve(); return promise; }
    let frames = 0;
    const poll = (): void => {
      this.timer?.collect();
      frames++;
      if (this.timer === null || this.timer.outstanding() === 0 || frames >= maxFrames) resolve();
      else requestAnimationFrame(poll);
    };
    poll();
    return promise;
  }

  private initRenderer(gpu: RendererHandle | null): RendererHandle {
    const config = this.config;
    // a direct `new App(...)` (tests, tools) gets the URL's default WebGL renderer
    const handle = gpu ?? {
      renderer: new THREE.WebGLRenderer({ antialias: useAntialias(config) }),
      backend: 'webgl' as Backend,
      webgpu: null,
      fallbackReason: null
    };
    if (handle.backend === 'webgl') installLinkCensus(handle.renderer as THREE.WebGLRenderer, config.prof);
    if (config.gpu === 'webgpu' && handle.backend !== 'webgpu') {
      // loud on purpose: a silent fallback would hide the migration's state
      console.error(`[WG] ?gpu=webgpu fell back to WebGL: ${handle.fallbackReason}`);
    }
    const r = handle.renderer;
    r.setPixelRatio(basePixelRatio(config) * config.res);
    r.setSize(window.innerWidth, window.innerHeight);
    // CP1.10: with the post pass armed the composite owns the curve (postDraw.ts).
    r.toneMapping = handle.post === undefined ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
    document.body.appendChild(r.domElement);
    return handle;
  }

  /** GPU queries exist under `?bench=1` (both backends) and `?debug=1` (WebGL only), unless `?notimer=1`. */
  private createTimer(handle: RendererHandle): PassTimer | null {
    const c = this.config;
    const wants = (c.bench || c.debug) && !c.notimer;
    if (!wants) return null;
    // 12-16: WebGPU timestamps exist only under ?bench=1 (backend.ts trackTimestamp);
    // under ?debug=1 alone the timer wrapped every render/compute call and its label
    // maps grew without ever draining - pure fps cost with no GPU ms to show.
    if (handle.webgpu !== null) return c.bench ? new WebGpuFrameTimer(handle.webgpu) : null;
    return new GpuTimer(this.renderer as THREE.WebGLRenderer);
  }

  private initCamera(): THREE.PerspectiveCamera {
    // far 20 km: the sea quad reaches it; fog is 99.9 % there
    const p = new URLSearchParams(pageSearch());
    /* `?labFov=<deg>` (docs/G10_FLOWERS.md): a lab-only telephoto. At the
     * shipped 70 deg vertical a 5.5 cm flower head is 6 % of a 1920 plate even
     * at the 0.3 m near plane, too small to judge petal shape; the arm is read
     * HERE and nowhere else, and only with `?flowerLab=1`, so a normal boot -
     * and every golden plate - keeps 70. */
    const lab = p.get('flowerLab') === '1' ? Number.parseFloat(p.get('labFov') ?? '') : NaN;
    const fov = Number.isFinite(lab) && lab >= 4 && lab <= 70 ? lab : 70;
    this.baseFovDeg = fov;
    const cam = new THREE.PerspectiveCamera(fov, window.innerWidth / window.innerHeight, 0.3, WORLD_REACH.ground);
    cam.fov = cappedFovDeg(fov, cam.aspect, perfLook.hFovMaxDeg);
    cam.updateProjectionMatrix();
    cam.rotation.order = 'YXZ';
    return cam;
  }

  /** Refit the camera to the window and the horizontal view cap. */
  fitCamera(): void {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.fov = cappedFovDeg(this.baseFovDeg * this.zoom, this.camera.aspect, perfLook.hFovMaxDeg);
    this.camera.updateProjectionMatrix();
  }

  /** Bake the macro field off-thread; progress reaches the loading screen.
   * A failed bake resolves null (it must not hang `ready`). */
  private startMacroBake(): Promise<MacroBake | null> {
    return bakeMacroMap(this.macroPool, this.config.seed, undefined, (p) =>
      this.bus.emit('progress', { stage: 'macro map', done: p.rowsDone, total: p.n })
    ).then(
      (bake) => {
        this.macroField = bake;
        this.params.macroMs = bake.ms;
        this.params.macroReady = true;
        // what is left until `ready` is the terrain stream converging
        this.bus.emit('progress', { stage: 'terrain stream', done: 85, total: 100 });
        return bake;
      },
      (err: unknown) => {
        console.error('macro bake failed', err);
        return null;
      }
    );
  }

  /** The WebGL world, or on WebGPU only the systems ported so far (so the
   * migration can never ship a half-drawn world by accident). */
  private buildSystems(): System[] {
    const { config, scene, camera, params, dem, timer } = this;
    return markPerFrame(this.backend === 'webgpu'
      ? createSystemsWebGpu(this.renderer as WebGPURenderer, scene, camera, params, config, dem, timer, this.governor)
      : createSystems(this.renderer as THREE.WebGLRenderer, scene, camera, params, config, dem, timer, this.rebuildBudget, () => this.macroField, this.governor));
  }

  /** WebGPU: enter early, the rest follows (boot.ts). WebGL: every program compiled behind the loading screen. */
  private bootReady(): Promise<void> {
    const { promise: firstFrame, resolve } = Promise.withResolvers<void>();
    this.resolveFirstFrame = resolve;
    if (this.gate) return enterWorld(this.loader, this.gate, firstFrame, this.macro, this.systems)
      .then(() => allReady(this.systems)).then(() => preloadGpuTemplate(this.renderer as WebGPURenderer, this.scene, this.camera));
    return trackBoot(this.loader, bootTasks(firstFrame, this.macro, this.systems)).then(async () => {
      const gl = this.renderer as THREE.WebGLRenderer;
      await preloadShaders(gl, this.scene, this.camera, this.systems);
      this.programs.markBoot(gl);
      markBootBaseline(gl); // everything linked after this is a prewarm miss
      await this.loader.complete();
      this.loader.finish(); // removed before ready resolves: shots never see it
    });
  }

  /** One fixed simulation step of every system (called by SimClock). */
  private advanceSystems(dt: number): void {
    const updateStart = hq0Probe.active ? performance.now() : 0;
    this.rebuildBudget.beginFrame(REBUILD_V1.budgetMs, REBUILD_V1.floorBudgetMs, this.camera.position, dt);
    this.profFrame();
    for (const s of this.systems) {
      if (s.perFrame) continue; // R3e: dt-free upkeep runs once from renderFrame
      this.prof.seg(s.name);
      s.update(dt);
    }
    if (hq0Probe.active) hq0Probe.recordUpdate(performance.now() - updateStart);
    // OAK4-G: ease the fov toward the held zoom target. The pixel rule reads camera.fov
    // every frame, so LOD bands and the macro set widen automatically — no per-tier case.
    const z = easeZoom(this.zoom, this.zoomHeld, dt);
    if (z !== this.zoom) {
      this.zoom = z;
      this.camera.fov = cappedFovDeg(this.baseFovDeg * z, this.camera.aspect, perfLook.hFovMaxDeg);
      this.camera.updateProjectionMatrix();
    }
    // `?pan=<deg/s>`: turn the camera after every system ran (exercises the
    // camera-motion paths at a still pose)
    if (this.config.panDegS !== null) {
      this.camera.rotation.y += ((this.config.panDegS * Math.PI) / 180) * dt;
    }
  }

  /** Open this frame's profile window (no-op unless `?prof=1`). */
  private profFrame(): void {
    if (!this.prof.enabled) return;
    if (this.backend === 'webgl') checkLinkCensus(this.renderer as THREE.WebGLRenderer);
    if (!this.profOpen) {
      this.prof.beginFrame();
      this.profOpen = true;
    }
  }

  /** The render half of the loop: each system's own passes, then the main draw. */
  private renderFrame(alpha: number): void {
    const frameNow = performance.now();
    const f = this.frameStats;
    const rafMs = frameNow - this.lastFrameNow;
    if (this.lastFrameNow !== 0) f.cpuFrameMs += (rafMs - f.cpuFrameMs) * 0.05;
    this.lastFrameNow = frameNow;
    if (this.backend === 'webgl') this.programs.watch(this.renderer as THREE.WebGLRenderer);
    this.gate?.beginFrame();
    this.profFrame(); // R3e: a zero-step frame still needs an open profile window
    // Refresh cached texture flip-Y uniforms once per frame, before any system's
    // passes (shadow cascades, sea mirror and refraction) draw with them.
    refreshTextureFlips();
    // R3e: dt-free systems run ONCE here, after the last sim step and before any
    // render, so a catch-up frame cannot multiply their streaming work.
    for (const s of this.systems) {
      if (!s.perFrame) continue;
      this.prof.seg(s.name);
      s.update(FIXED_DT);
    }
    this.renderSystems(alpha);
    this.prof.seg('three');
    this.sweep.tick();
    this.timer?.begin(this.sweep.mainSegment());
    drawMainFrame(this.mainFrame, U.uExposure.value); // post path or the old one (postDraw.ts)
    this.timer?.end();
    this.prof.seg('tail');
    this.checkGpuLayout();
    this.timer?.cancel(); // a segment left open must not poison the next frame
    this.timer?.collect(); // non-blocking: only queries 3+ frames old are polled
    this.timer?.frame();
    this.recordDraw();
    const renderMs = performance.now() - frameNow;
    f.cpuRenderMs += (renderMs - f.cpuRenderMs) * 0.05;
    hq0Probe.recordRender(renderMs, rafMs);
    if (hq0Probe.active && this.prof.enabled)
      hq0Probe.recordFrame(this.clock.steps - this.lastProfSteps, this.prof.lastSegments());
    this.lastProfSteps = this.clock.steps;
    this.prof.endFrame();
    this.profOpen = false;
    // FW0: absolute time (ms since navigation start) of the first drawn frame on
    // the WebGPU path; the harness reads this instead of guessing from wall time.
    if (this.backend === 'webgpu' && !this.bootFirstFrameLogged) {
      this.bootFirstFrameLogged = true;
      console.log('[BOOT] ' + JSON.stringify({ sys: 'firstFrame', ms: Number(performance.now().toFixed(1)) }));
    }
    this.resolveFirstFrame(); // first frame only; later calls are no-ops
  }

  /** Each system's render(): one profile + GPU segment each, except systems
   * that open their own GPU segments (one query is live at a time). */
  private renderSystems(alpha: number): void {
    for (const s of this.systems) {
      if (s.render === undefined) continue;
      this.prof.seg(`r:${s.name}`);
      const selfTimed = s.benchSelfTimed === true;
      if (!selfTimed) this.timer?.begin(`r:${s.name}`);
      s.render(alpha);
      if (!selfTimed) this.timer?.end();
    }
  }

  /** `?gpucheck=1`: prove the LINKED program's GroundTables layout equals the
   * CPU pack (a wrong stride compiles and shades with neighbours' bytes).
   * Waits for a frame that drew terrain; retries up to 5 frames. */
  private checkGpuLayout(): void {
    if (!this.config.gpuCheck || this.gpuChecked || this.params.drawn <= 0) return;
    const check = verifyGroundTablesPrograms(this.renderer as THREE.WebGLRenderer);
    this.gpuTries++;
    if (!check.ready && this.gpuTries < 5) return;
    this.gpuChecked = true;
    this.params.gpuLayout = check.error ? check.error : check.ready ? 'ok' : `no program reads the block: ${check.detail}`;
    if (this.params.gpuLayout !== 'ok') console.error(`GroundTables layout: ${this.params.gpuLayout}`);
  }

  /** Snapshot this frame's draw stats (the two backends name fields differently:
   * WebGPU has per-frame `drawCalls` and no `frame`). */
  private recordDraw(): void {
    const d = this.renderer.info.render as { calls: number; triangles: number; frame?: number; drawCalls?: number };
    const f = this.frameStats;
    f.calls = d.drawCalls ?? d.calls;
    f.triangles = d.triangles;
    f.frame = d.frame ?? f.appFrames + 1;
    this.sweep.recordCalls(d.calls);
    f.appFrames++;
  }

  private onResize(): void {
    this.fitCamera();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  /** Place the camera and set time/weather/wind for a pose. A pose without `y`
   * STANDS on the ground (eye height above the CPU height field). */
  private applyPose(p: Pose): void {
    PLAYER_V1.eyeM = p.eyeM ?? EYE; // a pose may crouch (walk_ground: 0.8 m)
    const x = clampToWorld(p.x, WORLD_REACH_M, 0), z = clampToWorld(p.z, WORLD_REACH_M, 0);
    const y = p.y ?? this.ground.heightAt(x, z) + PLAYER_V1.eyeM;
    this.camera.position.set(x, y, z);
    this.camera.rotation.set(p.pitch, p.yaw, 0);
    const o = this.overrides;
    this.params.timeOfDay = o.timeOfDay ?? p.timeOfDay;
    this.params.rainAmount = o.rain ?? p.rain ?? 0;
    // the wind IS the sea's spectrum: set before systems read WIND_V1
    WIND_V1.speedMps = o.windMps ?? p.windMps ?? WIND_BOOT.speedMps;
    WIND_V1.dirDeg = o.windDirDeg ?? p.windDirDeg ?? WIND_BOOT.dirDeg;
  }
}
