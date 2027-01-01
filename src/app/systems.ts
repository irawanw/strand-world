/* systems.ts - the System contract + the concrete systems list.
 * Purpose: everything that ticks per frame lives here behind one interface so
 * App stays a dumb assembler; ordering in createSystems() IS execution order.
 * Every system that bakes ground takes the elevation window from
 * createSystems(); nothing below fetches it on its own.
 * Invariants: update(dt) gets the fixed 60 Hz dt; render(alpha) runs after
 * all updates with the interpolation fraction; systems must not create DOM UI
 * (debug/dev.ts owns UI); a `ready` promise delays __STRAND.ready.
 * How to change safely: new system = new factory below + one line in
 * createSystems(); never import a system from elsewhere. */
import { pageSearch } from '../core/pageSearch';
import * as THREE from 'three';
import { createTerrainSystem } from '../render/terrain/terrainSystem';
import { PlayerSystem } from '../player/player';
import { createLightSystem } from '../render/light';
import { createSkyDome } from '../render/sky/skyDome';
import { createWaterSurface } from '../render/water/waterSurface';
import { createWindSystem } from '../render/wind';
import { createMaterialLibrary } from '../render/materials/materialLibrary';
import { createFieldLibrary } from '../render/materials/fieldLibrary';
import { createCloudSystem } from '../render/clouds/cloudSystem';
import { createCloudLabSystem } from '../render/clouds/lab/cloudLabSystem';
import { createRainSystem } from '../render/weather/rainSystem';
import { createScatterSystem } from '../render/scatter/scatterSystem';
import { createBushSystem } from '../render/scatter/bushSystem';
import { createTreeSystem } from '../render/scatter/treeSystem';
import { createPalmSystem } from '../render/scatter/palmSystem';
import { createHeroSystem, heroOn } from '../render/scatter/heroSystem';
import { createSotmOakSystem, sotmOakOn } from '../render/scatter/sotmOakSystem';
import { createGroundSystem, gpOn } from '../render/ground/groundSystem';
import { createTuftField } from '../render/grass/tuftField';
import { createPackGroveSystem } from '../render/veg/pack/packGrove';
import { createGrassPatchFieldSystem } from '../render/veg/pack/grassPatchFieldSystem';
import { createHeroLodSystem } from '../render/veg/pack/heroLodSystem';
import { realMode } from '../config/worldPoc';
import { createGrassSystem } from '../render/grass/grassSystem';
import { bootBladeStrip } from '../render/grass/bladeStripBake';
import { publishAerialAlbedo } from '../render/shared/aerialAlbedo';
import { bootPlumeCard } from '../render/veg/plumeCardBake';
import { createNearGrassSystem } from '../render/grass/nearGrassSystem';
import { createForbSystem } from '../render/veg/forbSystem';
import { createNearHeadSystem } from '../render/veg/nearHeadSystem';
import { armVegShadowCasters } from '../render/veg/vegShadowCast';
import { createVegPool } from '../workers/vegPool';
import type { Config } from '../core/config';
import type { SeamStats } from '../render/terrain/seamCheck';
import type { AliasStats } from '../render/terrain/aliasing';
import type { DemSource } from '../world/dem/demMap';
import type { MacroField } from '../world/macro/macroMap';
import type { GpuPassTimer } from '../debug/gpuTimer';
import { GpuGovernor } from '../lod/gpuGovernor';
import type { FrameBudget } from '../core/frameBudget';
import type { Params } from './params';
import type { SystemDeps } from './systemDeps';
import type { LodProbeBucket } from '../debug/lodProbe';
import { createShadowSystem } from '../render/shadow/shadowSystem';
import { createStaticForestShadow } from '../render/shadow/staticForestShadow'; // R8b static tree sun map
import { shadowPassesOn } from '../config/realism';
import { frameRec } from '../debug/frameRec';
/** What `System.streamStats()` answers. `byLevel` keys are the node level
 * numbers, so a level whose tiles never bake is visible as its own row. */
export interface TerrainStreamStats {
  /** resident nodes */
  total: number;
  baked: number;
  /** requested/created, no textures yet (the placeholder is on screen) */
  pending: number;
  /** result arrived, waiting for the per-frame upload budget */
  queued: number;
  /** age in ms of the OLDEST tile that is not baked (0 when everything is) */
  oldestPendingMs: number;
  queuedResults: number;
  /** tasks the worker pool holds (queued + in flight) and its slot count */
  poolPending: number;
  poolSlots: number;
  /** tasks handed to a worker so far, and responses handled */
  poolDispatched: number;
  poolCompleted: number;
  /** node materials created so far, and drops by cause (LRU / cancelled predecessor) */
  spawned: number;
  dropLru: number;
  dropCancel: number;
  byLevel: Record<string, { baked: number; pending: number; queued: number }>;
}

/** One drawn terrain node, for diagnostics (see System.nodes). */
export interface DrawnNodeInfo {
  level: number;
  /** West/north corner of the node's XZ square, metres. */
  x: number;
  z: number;
  /** Square edge length, metres. */
  size: number;
  /** Morph blend 0..1 toward the parent lattice. */
  morph: number;
  /** GPU height range of the chunk, metres. */
  y0: number;
  y1: number;
}

export interface System {
  name: string;
  update(dt: number): void;
  /** R3e: `update()` ignores dt (streaming/upkeep). Such a system runs ONCE per
   *  rendered frame from App.renderFrame instead of once per fixed sim step;
   *  repeating dt-free work in a catch-up frame cannot change its result. */
  perFrame?: boolean;
  render?(alpha: number): void;
  dispose?(): void;
  /** Bench-only cost probe. The main scene draw is ONE
   * `renderer.render` call, so the only honest way to price a system inside it is to
   * remove its draws for a window of frames and read the GPU query back. `hide(true)`
   * must make the system contribute NOTHING to the scene draw; its own offscreen
   * passes may keep running, since they are timed by their own named segments. Only
   * systems that draw into the scene answer this. */
  benchHide?(hide: boolean): void;
  /** Re-seat this system after the camera teleported (`App.setPose`). The
   * player rig answers: a pose must place the WALKER, not just the camera -
   * before this the rig kept the boot spawn and W walked/flew from there.
   * Only the player answers. */
  teleportPose?(): void;
  /** The player arrived in another part of the Earth: put away what belongs to the old habitat and build
   * the new one's. Resolves when it stands. Called behind the flight picture (app/travel.ts). */
  renew?(landed: Promise<void>): Promise<void>;
  /** Debug readback of a baked field value at world (x, z)
   * for the harness (`__STRAND.seaProbe`). Only the sea answers. */
  depthProbe?(x: number, z: number): Record<string, unknown> | undefined;
  /** Debug: this system's streamed draws for the LOD probe (debug/lodProbe.ts). */
  lodProbe?(): { kind: string; buckets: readonly (LodProbeBucket | undefined)[] };
  /** The sun's last fit, one entry per cascade (camera, slice centre, radius) for the
   * harness (`__STRAND.shadowProbe`, RL1 CP1.3b). Only the shadow system answers. */
  shadowFit?(): Record<string, unknown>[];
  /** The terrain's pool-aliasing tile audit for the harness
   * (`__STRAND.terrainScan`). Only the terrain answers. */
  debugTileScan?(): { key: string }[];
  /** harness only: list up to `limit` drawn plants of one forb species (see
   * `__STRAND.forbDump`), so a missing species traces to bake vs draw. */
  debugForbDump?(species: number, limit: number): Record<string, unknown>[];
  /** Bench positive-control for the seam gate: force one grass LOD TIER
   * invisible for one walk step (a harness pops a far tier and checks the
   * changed-pixel metric fires at that step). Only the grass answers. */
  benchHideTier?(tierIndex: number, hidden: boolean): void;
  /** Seam-gate square-block probe: track each drawn patch's per-instance draw
   * fields across rebuilds (`benchPatchLog(true)`) and drain the list of patches
   * whose fields changed since the last drain (`benchPatchDiff`). Lets the walk
   * gate attribute a colour change seen while walking to the field that flipped.
   * Only the grass answers. */
  benchPatchLog?(on: boolean): void;
  benchPatchDiff?(): unknown[];
  /** Seam-gate reproduction hook: force the next frame to rebuild the grass
   * buckets, so a walk triggers the tier re-bucket deterministically. Only the
   * grass answers. */
  forceRebuild?(): void;
  /** True when the system opens its own named GPU segments inside `render()` (the sea).
   * App then leaves it unwrapped, because one GPU query is live at a time and a nested
   * begin would be ignored (GpuTimer). */
  benchSelfTimed?: boolean;
  /** The world may be entered before this system is `ready`: what it brings fades in by itself. */
  readonly late?: boolean;
  /** Optional: __STRAND.ready waits for this too (async scene content). */
  ready?: Promise<void>;
  /** Build this system's lazily-created draw buckets so
   * `render/shaderPreload.ts` can compile every program before the first frame.
   * Called once, after every system's `ready` resolved. */
  prewarm?(): void;
  /** Do this system's FIRST real render at boot, behind
   * the loading screen: the sea's first FFT bake and its offscreen passes cost
   * the first time: `r:water` 833 ms on the first
   * flight frame, `three` 440-850 ms when the first pass drew into a fresh RT.
   * Called once after `prewarm`, immediately before the preload's forced draw;
   * the system must leave no state that breaks the normal first frame. */
  prewarmRender?(): void;
  /** Terrain tile-stream census (the terrain system answers): how many tiles are
   * baked, never streamed, or queued behind the upload budget, per LOD level, plus the
   * age of the oldest tile that is still not baked. A plate's quads are either streamed
   * differently or they are not: this is the number that decides it. */
  streamStats?(): TerrainStreamStats;
  /** Nodes drawn last frame (the terrain system answers). The shot harness
   * logs them so a stray or missing surface in a screenshot traces back to a
   * quadtree node instead of a guess. */
  nodes?(): DrawnNodeInfo[];
  /** Worst shading discontinuity across the shared edges of the drawn terrain
   * partition, read back from the uploaded normal buffers (the ring-crease
   * metric; only the terrain system answers). */
  seamStats?(): SeamStats;
  /** Residual lattice aliasing of the drawn terrain near the camera (the
   * ridge-sawtooth metric; only the terrain system answers). */
  aliasStats?(): AliasStats;
}

/** Tag dt-free systems (R3e: checked one by one): `update.length === 0` means the
 *  method declares no dt parameter, so it cannot integrate time and repeating it
 *  inside one frame only redoes streaming/upkeep work. dt-integrating systems
 *  (player, light, water, rain, forb fade, nearGrass telemetry, oak LOD) declare
 *  dt and stay on the fixed step. Function arity is the single source of truth. */
export function markPerFrame(systems: System[]): System[] {
  for (const s of systems) if (s.update.length === 0) s.perFrame = true;
  return systems;
}

/** Poses whose camera the rig drives from its deterministic input timeline
 * (walk_path, cloud_walk) instead of the keyboard, so a shot of a walk is
 * reproducible. These are also the poses captured at `frames` milestones, which is
 * why the rig must own the camera: a static eye at a fixed absolute y would sit
 * tens of metres inside the slope it is meant to photograph. */
const SCRIPTED_POSES = ['walk_path', 'cloud_walk', 'walk_close', 'walk_ground'];

/** Atmosphere and surface: the systems that must tick before the ground cover.
 * The pack binds the textures the terrain shaders sample, the sky and sea own
 * the horizon, and the terrain defines the surface everything else stands on.
 * Ordering inside the list IS execution order. */
function createWorldSystems(deps: SystemDeps, gpu: GpuPassTimer | null): System[] {
  const { renderer, scene, camera, params, config, dem } = deps;
  return [
    // the ground pack first: it only writes two texture uniforms, but it must
    // have bound them before the terrain material's first draw
    createMaterialLibrary(renderer.capabilities.getMaxAnisotropy(), params),
    // the field bake next: it only writes one texture uniform, but the ground
    // shader reads it, so a shot wants it bound before the first drawn frame
    createFieldLibrary(config.seed, params, dem),
    createLightSystem(scene, params),
    createWindSystem(camera, config.seed, params), // the one wind, after the clock
    createCloudSystem(renderer, camera, config.seed, params), // reads clock + wind
    // Volumetric cloud layer: bakes Cloud Lab's 3D fields on the same context and
    // writes U.uCloudLabTex before the dome/sea/fog shaders sample it this frame.
    createCloudLabSystem(renderer, camera, config, params),
    createSkyDome(scene, camera, config.sky), // draws the sky U describes
    // the sun's depth passes, BEFORE the terrain: render() must run before the main draw
    // (Recipe D step 2). Real mode only, so live mode never allocates a target
    // (config/realism.ts shadowPassesOn); the maps are empty until CP1.4 registers casters.
    ...(shadowPassesOn() && !frameRec.bootNoShadow() ? [createShadowSystem(renderer, scene, camera),
      createStaticForestShadow(renderer, scene, config.seed, dem?.map ?? null)] : []),
    // `?terrain=0` skips it entirely, so a bench row can price the ground alone
    ...(config.terrain
      ? [createTerrainSystem(renderer, scene, camera, params, config, dem, 'webgl')]
      : []),
    // the sea over every sub-sea basin, driven by the FFT ocean state and by
    // the CPU depth window that damps the waves in the shallows
    createWaterSurface(scene, camera, renderer, config.seed, params, dem, gpu)
  ];
}

/** Ground cover: every kind shares the one placement worker (`veg`), the one
 * CPU height field and the one rebuild budget, and each is ordered after the
 * systems whose state it reads. */
function createCoverSystems(
  deps: SystemDeps,
  veg: ReturnType<typeof createVegPool>,
  budget: FrameBudget | undefined,
  /** the App's macro bake getter for the horizon cull (`?gHorizon=1`) */
  macro: () => MacroField | null
): System[] {
  const { scene, camera, renderer, params, config, dem } = deps;
  // built first so the near-head system can read its instance buffers; the
  // UPDATE order below is what matters (the head filter runs on fresh ones).
  const forb = createForbSystem(scene, camera, params, config, dem);
  const heads = createNearHeadSystem(scene, camera, params, config, forb);
  // CP1.6: the flowers cast into the sun's maps (render/veg/vegShadowCast.ts); a no-op unless
  // `?real=1`, and the pass itself owns the layer bit and the depth-material swap.
  armVegShadowCasters(forb, heads);
  // CP2.3 R2: the blade albedo strip, baked into a 256x32 texture before the first
  // frame (render/grass/bladeStripBake.ts) so the blade pass can read detail with one
  // fetch instead of computing it. `?rk=STRIP` skips the bake; a live URL never runs it.
  bootBladeStrip(renderer);
  // checker 21:23: the ORIGINAL construction order is golden-pinned; the array is
  // built up to the palms, grass lands in its old slot after them, and the CP2.8
  // clump-card bake runs in the gap before the rest is pushed.
  const systems = [
    // the ground cover after the terrain it stands on and the sea it must not
    // stand in; it reads the same CPU height field, never the mesh
    createScatterSystem(deps, veg, budget),
    createBushSystem(deps, veg, budget),
    // the forest after the shrubs: one species library, the same cell stream,
    // and the far silhouette the vista pose is judged on
    createTreeSystem(deps, veg, budget),
    // the shore palms after the forest: the same stream and the same tree
    // shaders, a sand-band density rule, and a cheaper mesh instead of a billboard
    createPalmSystem(deps, veg, budget),
  ];
  // Grass and moss tufts after the rocks: the same probe, the same rings, and the
  // same drawn-height rule, so a blade and a stone cannot disagree about where the
  // ground is. RP4 (planner 08:45): the clump-card atlas + crossed-quad cards are
  // DELETED (no 2D grass faraway); the 3D blades run whole to their own farM.
  const grass = createGrassSystem(scene, camera, renderer, params, config, dem, budget, macro);
  // FIX.1c: what colour the ground's aerial (uAir) terms pull to - the shipped
  // default (the atlas that used to feed the lit-tip read is gone).
  publishAerialAlbedo(renderer);
  bootPlumeCard(renderer); // CP2.6: real-only, < 5 ms
  systems.push(
    grass,
    // the wrapped near lattice - fixed 40 k-slot window that fills the reading
    // distance the patch ring leaves bare inside 4.5 m
    // (render/grass/nearGrassSystem.ts; `?near=0` is its GPU-ms A/B)
    createNearGrassSystem(scene, camera, renderer, params, config, dem),
    // PT.10b ground fill (`?gp=0` off, default on): TreeGen ground plants as
    // impostor fields + a small near pool; grass untouched, no-op when off.
    ...(gpOn() ? [createGroundSystem(deps)] : []),
    // PT.11 tuft level (`?g11g1=1` or the `?g11=1` master): instanced TreeGen
    // tufts 20-150 m between the blade field and the far patch impostors.
    ...(deps.config.g11g1 ? [createTuftField(deps)] : []),
    // forb field (render/veg/forbSystem.ts; `?dan=0` is its A/B)
    forb,
    // the real-geometry daisy head within a few metres (`?nh=1`,
    // render/veg/nearHeadSystem.ts): a filter of the forb instances and a
    // complementary half of their head dissolve, so it runs right after them.
    heads,
    // TB1: the hero pair (`?hero=1`, render/scatter/heroSystem.ts) LAST: the
    // construction order is golden-pinned and the hero is off on every live
    // URL, so this push cannot move a single shipped draw.
    ...(heroOn() ? [createHeroSystem(deps)] : []),
    // OAK3-G1-hero: the reviewed SOTM oak at the hero slot - ON only in the /preview build or on
    // `?oak=sotm` (render/scatter/sotmOakSystem.ts), so no live URL builds it.
    ...(sotmOakOn() ? [createSotmOakSystem(deps)] : []),
    // The experimental pack grove is OPT-IN (`?packgrove=1`). The reviewer's eye rejected the
    // extra impostor trees on the bare hillsides: one on the left, then another on the right
    // after the retry loop re-picked a site. The hero LOD above is independent of this switch.
    ...(realMode() ? [createHeroLodSystem()] : []),
    ...(realMode() && new URLSearchParams(pageSearch()).get('packgrove') === '1'
      ? [createPackGroveSystem(deps)] : []),
    // C9 (opt-in `?grassimp=1`): the far grass field as ONE instanced pack-impostor draw.
    ...(realMode() && new URLSearchParams(pageSearch()).get('grassimp') === '1'
      ? [createGrassPatchFieldSystem(deps)] : [])
  );
  return systems;
}

export function createSystems(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  params: Params,
  config: Config,
  dem: DemSource | null = null,
  /** App's GPU segment timer (null outside `?bench=1`); the sea wraps its own
   * passes in named segments when it is present. */
  gpu: GpuPassTimer | null = null,
  /** The ONE shared per-frame rebuild budget for the ground-cover streams
   * (core/frameBudget.ts); App resets it every frame. */
  budget?: FrameBudget,
  /** App's macro bake getter for the horizon cull (the field lands async; grass reads it per rebuild) */
  macro: () => MacroField | null = () => null,
  /** OAK4-H: the one shared screen-error scale (App drives it from frame times). */
  governor: GpuGovernor = new GpuGovernor()
): System[] {
  // ONE placement worker shared by the four ground-cover kinds; every
  // message carries its own idempotent init, so the pool needs no per-system
  // state. The tiny owner system at the end only exists to dispose it.
  const veg = createVegPool(dem);
  const deps: SystemDeps = { scene, camera, renderer, params, config, dem, governor };
  return [
    ...createWorldSystems(deps, gpu),
    ...createCoverSystems(deps, veg, budget, macro),
    // rain after the sea (it stamps rings on it) and after light+wind (it reads
    // their U slots for the streak colour and the slant)
    createRainSystem(scene, camera, renderer, params, config),
    new PlayerSystem(
      camera,
      config.seed,
      params,
      SCRIPTED_POSES.includes(config.pose),
      dem?.map ?? null
    ),
    {
      name: 'vegPool',
      update: () => {},
      dispose: () => veg.dispose()
    }
  ];
}
