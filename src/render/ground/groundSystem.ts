/* groundSystem.ts - PT.10b: the ground-fill POC (default on, ?gp=0 kills it).
 * Purpose: fill the bald ground past the 100 m grass end with TreeGen ground
 * plants (Tufted Hairgrass, Common Heather, Common Hazel) drawn as impostor
 * fields plus a small near-mesh pool - "keep our grass but less dense, fill
 * ground habitat using tree gen". Grass is never widened here; this system
 * only ADDS plants on top of the existing grass.
 * Inputs: Deps (scene, camera, renderer, config, dem), the habitat's `plants` (config/habitat/regions.ts).
 * Outputs: per species one impostor field mesh (mountFieldImpostor with a baked
 * pack + streamed records), near instanced meshes and per-tile site records.
 * Invariants:
 * - inert only behind `?gp=0`: the constructor returns before any worker,
 *   bake or scene object is created, so the off arm is unchanged;
 * - sites stream by 256 m tiles inside a species ring (no fixed centre, H2):
 *   tiles are cached, requested once, and the field is re-mounted only when
 *   the ring's tile set changes;
 * - PT.13 CP2: ONE mesh + ONE material per species for the life of the system.
 *   The first mount builds it; every later tile crossing refills its instance
 *   attributes in place (no material, no proto, no sun caster, no culler) and
 *   at most ONE species remounts per frame;
 * - PT.13 CP3/CP3b: the near pool is real TreeGen L0/L1/L2 in distance tiers
 *   (row lodM bands, meshM outer edge, overflow to the coarser tier) sharing the
 *   species' one near material pair, capped per tier by a TRIS budget
 *   (GROUND_NEAR_TRIS_BUDGET; cheap species run one tier). The impostor hole is
 *   DYNAMIC: after each slam it covers only to the reach actually meshed, so a
 *   site is always meshed or impostor, never neither, and no card draws at the
 *   feet inside the covered reach;
 * - PT.13 CP3.0: every species' near tiers (at boot) and field mesh (at first
 *   mount) are warm-compiled via renderer.compileAsync, one build in flight at
 *   a time and the next started on the following requestAnimationFrame, so the
 *   first-mount TSL compiles never land on a walked frame;
 * - PT.13 CP4: fields fade with flight height (row flyFadeM bands): refills
 *   hash-thin by hk, hk==0 hides instead of refilling, and a >40 m band change
 *   requeues the remount - from altitude the fields cost no draw at all;
 * - the bake runs after the oak's (kicked from the first update, never the
 *   constructor), one pack per species, and the PT worker builds are shared
 *   between the impostor and the near mesh;
 * - no shadow casters except hazel (playbook H4: hazel FAR_CASCADES only -
 *   for the POC hazel simply casts; tussock/heather cast none).
 * How to change safely: species rows live in config/habitat/compositions/
 * groundCover.ts; this file owns streaming + draw only.
 */
import { pageSearch } from '../../core/pageSearch';
import { openSiteWorker, RoughTiles, type SiteReply } from '../../workers/siteWorker';
import * as THREE from 'three';
import { forgetDraws } from '../shared/forgetDraws';
import type { System } from '../../app/systems';
import type { SystemDeps } from '../../app/systemDeps';
import { habitatOf, type Habitat } from '../../config/habitat/regions';
import { GROUND_TILE_M, groundKeepAt, type GroundSpeciesSpec } from '../../config/habitat/compositions/groundCover';
import { PT_SPECIES_PRESETS } from '../../catalog/trees';
import { isCard } from 'threejs-tree-gen';
import { groundRecipe } from '../../veg/pt/ptRecipe';
import { buildPtAssets } from '../../veg/pt/ptBuild';
import type { PtMaterials } from '../../veg/pt/ptMaterials';
import type { PtBuildResult } from '../../veg/pt/ptBuild';
import type { PlantMesh } from '../../veg/pt/plantMesh';
import { bakeFar, driveGroundPlants, fadesTiers, nearMaterialsOf, setFarLook, treeScaleOf } from './groundTrees';
import { mountFieldImpostor, fieldPlacementsInto, packCenter, type FieldMountOpts } from '../scatter/fieldForestSetup';
import { refillImpostorInstances } from '../veg/pack/impostorInstances';
import { createBlobShadowMesh, hideEmptyTiers, makeNearTiers, slamNearTiers, oneTierOf, tierCapsOf, type NearTierDeps } from './groundNearTiers';
import { WarmCompileQueue } from './warmCompileLog';
import { terrainTslShadowOn } from '../terrain/terrainMaterialTsl';
import { setImpostorNearHole } from '../veg/pack/impostorBlendTsl';
import { woodBaseRadius } from '../../world/scatter/slopeSeat';
import { ringTilesFor } from '../shared/tileRing';
import { OCC_HALF_M, rasterPlantOcc, occStats, uOccOn } from './plantOccMask';
import { createHeightField } from '../../world/height/createField';
import { trailShapeOf } from '../../world/habitat/trail';
import { trailBayFromStyle } from '../../world/habitat/trailBay';
import { MEADOW_SLOPE_V1 } from '../../config/habitat/compositions/meadowSlope';
import { MEADOW_TRAIL_STYLE } from '../../config/habitat/compositions/meadowSlopeTrail';
import { tintPetals } from './petalTint';

/** Per-species state: streamed tiles, the mounted field, the near pool. */
interface SpState {
  readonly spec: GroundSpeciesSpec;
  /** index into the habitat's `plants` (the worker's species id; NOT the filtered index) */
  readonly idx: number;
  readonly tiles: Map<string, Float32Array>;
  readonly pending: Set<string>;
  mounted: THREE.Mesh | null;
  owned: Array<{ dispose(): void }>;
  /** the baked pack's disposer: lives as long as the system (remounts must not free it) */
  packOwned: Array<{ dispose(): void }>;
  /** PT.13 CP3: near LOD tiers [L0, L1, L2], wood+leaf per tier, one shared nearMat pair */
  nearTiers: Array<{ wood: PlantMesh; leaf: PlantMesh }>;
  /** per-tier wood+leaf triangle counts of the built LODs (budgetping: near tris) */
  tierTris: [number, number, number];
  /** PT.13 CP3b: cheap-geometry species run a single near tier (see oneTierOf) */
  oneTier: boolean;
  /** instances drawn x tierTris, refreshed by every slamNear of this species */
  nearTris: number;
  nearMat: PtMaterials | null;
  lastTile: string;
  lastSlam: THREE.Vector3;
  /** tiles the current ring wants but the cache/pending does not have yet */
  queue: string[];
  /** PT.13 CP2: the field draw's base radius + atlas centre, read once from the pack */
  baseR: number;
  bc: [number, number, number] | null;
  /** a remount is queued for this species (one per frame, staggered) */
  queued: boolean;
  /** PT.13 CP4: 40 m flight-height band the field was last faded for (NaN = unset) */
  fadeBand: number;
  /** PT.14 CP3: slice offset in the shared blob mesh (-1 = no blobs) */
  blobStart: number;
  blobPlaced: number;
}

export const gpOn = (): boolean => new URLSearchParams(pageSearch()).get('gp') !== '0';

export function createGroundSystem(deps: SystemDeps): System {
  let now = new GroundSystem(deps);
  return {
    name: 'groundFill', perFrame: true, update: () => now.update(), dispose: () => now.dispose(),
    async renew() {
      await now.planted;
      while (now.mounting) await new Promise((r) => setTimeout(r, 50));
      now.dispose();
      now = new GroundSystem(deps);
      await now.planted;
    }
  };
}

/** Frames every near tier stays drawn after boot, so main and shadow passes have built its shader. */
const EMPTY_TIER_AFTER = 240;
/** Every far species is mounted once its picture is baked, with one plant far underground until its sites come:
 *  its shader (~0.8 s) is then built behind the loading screen, not when the player first walks up to one. */
const STAND_IN = new Float32Array([0, -5000, 0, 0, 1, 0]);

class GroundSystem {
  /** Every species has its models and pictures. */
  readonly planted: Promise<void>;
  private bootDone: () => void = () => undefined;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly deps: SystemDeps;
  private readonly height: ReturnType<typeof createHeightField>;
  private readonly trailShape: ReturnType<typeof trailShapeOf>;
  private readonly states: SpState[];
  private readonly habitat: Habitat;
  /** PT.13: deps handed to groundNearTiers (built once the states exist) */
  private readonly nearDeps: NearTierDeps;
  /** PT.14 CP3: root/impostor shade + blob shadows on this boot */
  private readonly groundShadeOn: boolean;
  private worker: Worker | null = null;
  private readonly rough = new Map<SpState, RoughTiles>();
  private nextId = 1;
  private readonly reqOf = new Map<number, { st: SpState; key: string }>();
  private started = false;
  private gone = false;
  private booted = false;
  private drawnFrames = 0;
  /** PT.13 CP1: fly-hitch counters for bench/remote/walk_fps.mjs (`window.__GP`):
   * refill count + total ms (refillImpostorInstances only, planner review fix 3),
   * near-slam count + total ms, and the current near-pool triangle total.
   * Plain numbers, reset per load. */
  readonly gp = {
    remounts: 0, remountMs: 0, slams: 0, slamMs: 0, nearTris: 0, occMs: 0,
    /** PT.13 CP3b: per species {candidates in disc, placed meshed, covered reach} */
    near: {} as Record<string, { cand: number; placed: number; reach: number }>
  };
  /** PT.13 CP2: at most ONE species remounts per frame (a tile crossing queues all 12) */
  private readonly remountQueue: SpState[] = [];
  private remountBusy = false;
  /** A first mount is on its way: its mesh is not in the books yet. */
  get mounting(): boolean { return this.remountBusy; }
  /** refill scratch: stride-6 placements of the species being remounted */
  private placeBuf = new Float32Array(0);
  /** PT.13 CP3.0: warm-compile queue. One compileAsync in flight at a time; the next
   *  starts only on the requestAnimationFrame after the previous resolves, so the
   *  ~700-800 ms JS shader-node build chunks land one per frame on live frames
   *  instead of piling up together. Each build logs its wall ms and target. */
  private readonly warm: WarmCompileQueue;
  /** PT.15 CP1b-occ: occupancy raster gate (?gocc) + last raster spot/time;
   *  occDirty is set by every tile arrival (onReply) so a still camera re-rasters
   *  once its tiles land instead of keeping the empty boot-time mask. */
  private occOn = true;
  private readonly lastOcc = new THREE.Vector3(1e9, 0, 0);
  private lastOccT = 0;
  private occDirty = false;

  constructor(deps: SystemDeps) {
    this.planted = new Promise((ok) => { this.bootDone = ok; });
    this.deps = deps;
    this.scene = deps.scene;
    this.camera = deps.camera;
    this.renderer = deps.renderer as THREE.WebGLRenderer;
    this.warm = new WarmCompileQueue(deps.renderer, deps.camera, deps.scene);
    const dem = deps.dem ?? null;
    this.height = createHeightField(deps.config.seed, dem?.map ?? null);
    const t = MEADOW_SLOPE_V1.trail;
    const polys = [{ path: t.path, ...(t.fadeInM !== undefined ? { fadeInM: t.fadeInM } : {}) },
      ...(t.chain ?? []).map((c) => ({ path: c.path, ...(c.fadeOutM !== undefined ? { fadeOutM: c.fadeOutM } : {}) }))];
    this.trailShape = trailShapeOf(polys, { ...t, bay: trailBayFromStyle(MEADOW_TRAIL_STYLE) }, deps.config.seed);
    const q = new URLSearchParams(pageSearch());
    const on = (s: GroundSpeciesSpec): boolean => s.optIn ? q.get(s.arm) === '1' : q.get(s.arm) !== '0';
    this.habitat = habitatOf(dem?.map);
    this.states = this.habitat.plants.map((spec, idx) => ({ spec, idx }))
      .filter(({ spec }) => on(spec)).map(({ spec, idx }) => ({
      spec, idx, tiles: new Map(), pending: new Set(), mounted: null, owned: [], packOwned: [],
      nearTiers: [], tierTris: [0, 0, 0], oneTier: false, nearTris: 0, nearMat: null, lastTile: '', lastSlam: new THREE.Vector3(1e9, 0, 0),
      queue: [], baseR: 0, bc: null, queued: false, fadeBand: NaN, blobStart: -1, blobPlaced: 0
    }));
    this.nearDeps = {
      scene: this.scene, heightAt: (x, z) => this.height.heightAt(x, z), gp: this.gp, states: this.states,
      blob: null
    };
    // PT.14 CP3: cheap plant shadows only with the arm on AND live shadow samplers.
    this.groundShadeOn = deps.config.gshShadow === 1 && terrainTslShadowOn();
    // PT.15 CP1b-occ: grass occupancy mask (?gocc=0 kills it; texture stays zeroed).
    this.occOn = deps.config.gocc === 1;
    uOccOn.value = this.occOn ? 1 : 0;
  }

  update(): void {
    if (!this.started) {
      this.started = true;
      // The PT materials are TSL node materials: three's WebGL fallback has no
      // path for them (it throws in program link). Stay inert there, like ?gp=0.
      const be = (this.renderer as unknown as { backend?: { isWebGPUBackend?: boolean } }).backend;
      if (be?.isWebGPUBackend !== true) {
        console.warn('[gp] ground fill needs the WebGPU renderer - inert on the WebGL fallback');
        this.bootDone();
        return;
      }
      void this.boot().catch((e) => { if (!this.gone) console.error('[gp] boot failed', e); }).finally(() => this.bootDone());
      return;
    }
    // PT.13 CP3.0: one staggered warm compile at a time (even before booted -
    // boot enqueues as each species' tiers/bake land).
    this.warm.pump();
    if (!this.booted) return;
    driveGroundPlants(this.states);
    for (let i = 0; i < this.states.length; i++) this.stream(i);
    if (++this.drawnFrames > EMPTY_TIER_AFTER) hideEmptyTiers(this.states);
    // PT.13 CP2: one species remounts per frame, and never while one is awaiting its
    // first mount (the mount path imports modules and builds the pack's proto once).
    if (!this.remountBusy && this.remountQueue.length > 0) {
      const st = this.remountQueue.shift()!;
      st.queued = false;
      this.remountBusy = true;
      void this.remount(st).catch((e) => console.error(`[gp] ${st.spec.name}: remount failed`, e))
        .finally(() => { this.remountBusy = false; });
    }
  }

  /** Worker builds + bakes, once. Runs from the first update (after the oak bake). */
  private async boot(): Promise<void> {
    this.worker = openSiteWorker(this.deps.dem, (r) => this.onReply(r));
    for (const st of this.states)
      this.rough.set(st, new RoughTiles(this.deps.dem, GROUND_TILE_M, () => { st.lastTile = ''; }));
    const t0 = performance.now();
    // PT.13 CP1: the hitch counters (walk_fps prints them); the system handle stays as __GPSYS.
    (window as unknown as { __GP?: unknown }).__GP = this.gp;
    (window as unknown as { __GPSYS?: unknown }).__GPSYS = this; // debug handle (fastshot evalJs)
    // PT.10d step 3: one worker per build (buildPtAssets owns it) - run every
    // species at once. PT.10f step 3: the BAKES below stay strictly serial
    // (for + await, one at a time) - a bake borrows the renderer's target/
    // clear state and a module-global radius, so overlapping bakes race.
    // PT.13 CP3: all three LODs (lowestLod dropped) - L0 feeds the near tier at
    // point-blank range and the impostor bake reads full detail now.
    // PT.15 CP1: card kinds (flower/fern presets) grow REAL petals/fronds at
    // 'closeup' (TreeGen isPatchMesh) - L0 real, L1/L2 cards, impostor far.
    // Grass presets are cards too but isPatchMesh excludes 'grass', so they
    // stay cards either way; woody presets are not cards -> 'balanced'.
    const recipes = this.states.map((st) => {
      const preset = PT_SPECIES_PRESETS[st.spec.species as keyof typeof PT_SPECIES_PRESETS] ?? st.spec.species;
      const r = { ...groundRecipe(this.deps.config.seed, preset, st.spec.heightM, isCard(preset), st.spec.tree),
        ...(st.spec.plume && { plume: st.spec.plume }), ...(st.spec.lightL2 && { lightL2: true, l2LeafFromL1: false }) };
      // ?gpL2Leaf=0: TreeGen's own thinned L2 leaves (the pre-12-17 bush L2, for A/B)
      return new URLSearchParams(pageSearch()).get('gpL2Leaf') === '0' ? { ...r, l2LeafFromL1: false } : r;
    });
    const tB = performance.now();
    // allSettled: one species that fails to build must not sink the other eleven
    const builtAll = await Promise.allSettled(recipes.map((r) => buildPtAssets(r, { cache: true })));
    const buildMs = performance.now() - tB;
    // A bake draws in one go and then waits a frame or more for its readback, so the next one starts
    // meanwhile (renderer state and the shared bake uniforms are only used before that wait).
    const tK = performance.now(), ready: Promise<void>[] = [];
    for (let i = 0; i < this.states.length; i++) {
      const st = this.states[i]!;
      const res = builtAll[i]!;
      if (res.status === 'rejected') { console.error(`[gp] ${st.spec.name}: build failed`, res.reason); continue; }
      ready.push(this.finishSpecies(st, res.value, recipes[i]!.l2LeafFromL1 === true));
      await new Promise((r) => setTimeout(r, 0));
    }
    await Promise.all(ready);
    const bakeMs = performance.now() - tK;
    // PT.14 CP3: one shared blob mesh; per-species slices sized by the tier caps.
    if (this.groundShadeOn) {
      let total = 0;
      for (const st of this.states) {
        if (st.spec.tree) continue; // a tree casts real shadows
        const caps = tierCapsOf(st.spec, st.tierTris, st.oneTier);
        st.blobStart = total;
        total += caps[0] + caps[1] + caps[2];
      }
      if (total > 0) this.nearDeps.blob = createBlobShadowMesh(this.scene, total);
    }
    for (const st of this.states) if (this.packs.get(st)) this.queueRemount(st);
    this.booted = true;
    console.info(`[gp] ground fill ready: builds ${buildMs.toFixed(0)} ms wall (parallel), bakes ${bakeMs.toFixed(0)} ms` +
      ` (total ${(performance.now() - t0).toFixed(0)} ms), ${this.states.length} species`);
  }

  /** One built species: near materials and tiers, far bake, its first shader warm-up. */
  private async finishSpecies(st: SpState, built: PtBuildResult, sameL2Leaf: boolean): Promise<void> {
    if (st.spec.petalTint) for (const l of built.lods) if (l) tintPetals(l.leaf, st.spec.petalTint);
    const ms = built.ms;
    console.info(`[gp] ${st.spec.name}: build ${ms.grow.toFixed(0)}+${ms.lods.toFixed(0)}+${ms.maps.toFixed(0)} ms` +
      ' (grow+lods+maps)');
    st.tierTris = [0, 1, 2].map((t) => {
      const l = built.lods[t]; return l ? l.woodTris + l.leafTris : 0;
    }) as [number, number, number];
    st.oneTier = oneTierOf(st.tierTris, sameL2Leaf);
    console.info(`[gp] ${st.spec.name}: tris L0 ${st.tierTris[0]} / L1 ${st.tierTris[1]} / L2 ${st.tierTris[2]}` +
      (ms.stems ? ` (per head L0/stems ${(st.tierTris[0] / ms.stems).toFixed(0)})` : ''));
    // the same assets feed the near pool's materials
    st.nearMat = nearMaterialsOf(st.spec, built, this.groundShadeOn);
    // PT.10d: a near-only row (streamRadiusM 0) has no far field, so no bake.
    if (st.spec.streamRadiusM > 0) {
      const baked = await bakeFar(this.renderer, st.spec, built);
      console.info(`[gp] ${st.spec.name}: bake ${baked ? 'ok' : 'FAILED'}`);
      if (baked) st.packOwned.push({ dispose: () => baked.dispose() });
      this.packs.set(st, baked?.pack ?? null);
      // the tile worker seats every site with this radius, so it must exist before the first request
      if (baked) st.baseR = woodBaseRadius(baked.pack.wood.getAttribute('position')!.array as Float32Array);
    }
    if (st.spec.meshM > 0) {
      this.makeNear(st, built.lods);
      // tiles may already have arrived while this species was building (the
      // sites worker runs in parallel): their replies found no mesh to slam,
      // so slam once now - later arrivals re-slam through onReply.
      this.slamNear(st, this.camera.position);
      // PT.13 CP3.0: enqueue this species' near warms. Only tier0's pair: all
      // tiers share the one bark/leaf material pair, so its pipelines are the
      // ones first draws would compile; warming every tier re-queued the same
      // programs 3x (measured h100 stayed 25-34 with the full set).
      if (st.nearTiers[0]) this.warm.push(st.nearTiers[0].wood, st.nearTiers[0].leaf);
    }
  }

  private readonly packs = new Map<SpState, NonNullable<FieldMountOpts['packOverride']> | null>();

  /** Near-mesh pools live in groundNearTiers.ts (tiers, tris caps, dynamic hole). */
  private makeNear(st: SpState, lods: ReadonlyArray<{ wood: THREE.BufferGeometry; leaf: THREE.BufferGeometry }>): void {
    makeNearTiers(this.scene, st, lods);
  }

  private stream(i: number): void {
    const st = this.states[i]!;
    const cam = this.camera.position;
    const tile = `${Math.floor(cam.x / GROUND_TILE_M)}:${Math.floor(cam.z / GROUND_TILE_M)}`;
    if (tile !== st.lastTile) {
      st.lastTile = tile;
      // near-only rows still need their meshM disc of tiles even with no ring
      const ring = this.ringTiles(cam, Math.max(st.spec.streamRadiusM, st.spec.meshM));
      const inRing = new Set(ring);
      // evict cached tiles that left the ring (else a long walk grows forever)
      for (const key of [...st.tiles.keys()]) if (!inRing.has(key)) st.tiles.delete(key);
      st.queue = ring.filter((key) => (!st.tiles.has(key) || this.rough.get(st)?.wants(key)) && !st.pending.has(key));
    }
    // one worker: a few tiles in flight, fed from the ring queue every update
    while (st.queue.length > 0 && st.pending.size < 6) this.request(st, st.queue.shift()!);
    if (cam.distanceTo(st.lastSlam) > (fadesTiers(st.spec) ? 1 : 4)) this.slamNear(st, cam);
    // PT.13 CP4: re-fade the field when the flight-height band (40 m) changes.
    const band = Math.floor((cam.y - this.height.heightAt(cam.x, cam.z)) / 40);
    if (band !== st.fadeBand) {
      st.fadeBand = band;
      if (st.mounted) this.queueRemount(st);
    }
  }

  /** Tiles whose 256 m square intersects the species ring around the camera. */
  private ringTiles(cam: THREE.Vector3, r: number): string[] {
    return ringTilesFor(cam.x, cam.z, r, GROUND_TILE_M);
  }

  private request(st: SpState, key: string): void {
    const w = this.worker;
    if (!w) return;
    const [k, j] = key.split(':').map(Number);
    const id = this.nextId++;
    this.reqOf.set(id, { st, key });
    st.pending.add(key);
    w.postMessage({
      kind: 'groundSites', id, species: st.idx, habitat: this.habitat.name, seed: this.deps.config.seed,
      trailShape: this.trailShape, baseR: st.baseR,
      extent: [k! * GROUND_TILE_M, j! * GROUND_TILE_M, (k! + 1) * GROUND_TILE_M, (j! + 1) * GROUND_TILE_M]
    });
  }

  private onReply(m: SiteReply): void {
    if (m.kind !== 'groundSites-result' || m.id === undefined) return;
    const req = this.reqOf.get(m.id);
    if (!req) return;
    this.reqOf.delete(m.id);
    const st = req.st;
    st.pending.delete(req.key);
    if (m.error || !m.records) { console.warn('[gp] tile failed', req.key, m.error); return; }
    st.tiles.set(req.key, new Float32Array(m.records));
    this.rough.get(st)?.landed(req.key, m.at);
    this.occDirty = true; // PT.15 CP1b-occ: new sites change the occupancy mask too
    st.lastSlam.set(1e9, 0, 0); // new sites: re-slam the near pool (a still camera never moves 4 m)
    if (st.pending.size === 0 && st.queue.length === 0) this.queueRemount(st);
  }

  /** PT.13 CP2: queue a field remount (deduplicated - a species has one field). */
  private queueRemount(st: SpState): void {
    if (st.queued) return;
    st.queued = true;
    this.remountQueue.push(st);
  }

  /** PT.13 CP4: flight-height keep factor in [0,1] - full to flyFadeM[0] metres
   *  above the terrain, gone at flyFadeM[1] (smoothstep between). Sub-pixel
   *  ground plants cost full draw from altitude; the fade thins, then hides. */
  private flyHk(st: SpState): number {
    const band: readonly [number, number] = st.spec.flyFadeM ??
      (st.spec.heightM >= 0.8 ? [150, 450] : [60, 250]);
    const cam = this.camera.position;
    const h = cam.y - this.height.heightAt(cam.x, cam.z);
    if (h <= band[0]) return 1;
    if (h >= band[1]) return 0;
    const t = (h - band[0]) / (band[1] - band[0]);
    return 1 - t * t * (3 - 2 * t);
  }

  /** Concatenate the ring's tiles (stable key order) and mount or REFILL the field.
   *  PT.13 CP2: the first mount builds the mesh, its ONE material and the baked proto;
   *  every later remount writes the same stride-6 placements straight into that mesh's
   *  instance attributes - a tile crossing never creates a material again. */
  private async remount(st: SpState): Promise<void> {
    const pack = this.packs.get(st);
    if (!pack) return;
    // PT.13 CP4: fully faded => hide the field instead of refilling (no seat,
    // no placements, no upload - the fly frame pays nothing for ground plants).
    const hk = this.flyHk(st);
    if (st.mounted && hk === 0) { st.mounted.visible = false; return; }
    if (st.bc === null) st.bc = packCenter(pack);
    const keys = [...st.tiles.keys()].sort();
    let n = 0;
    for (const k of keys) n += st.tiles.get(k)!.length;
    const rec = new Float32Array(n);
    let o = 0;
    for (const k of keys) { const t = st.tiles.get(k)!; rec.set(t, o); o += t.length; }
    const spec = st.spec;
    if (st.mounted) {
      // PT.13 CP2: refill in place. No culler (cull:false at mount) means nothing else
      // repacks these attributes, so the whole ring draws exactly as before.
      const m = rec.length / 6;
      if (this.placeBuf.length < m * 6) this.placeBuf = new Float32Array(Math.ceil(m * 1.6) * 6);
      const cnt = fieldPlacementsInto(this.placeBuf, rec, {
        heightAt: (x, z) => this.height.heightAt(x, z),
        scales: [treeScaleOf(spec)], baseR: [st.baseR], bcs: [st.bc], seat: false,
        // PT.13 CP4: thinned by the flight-height factor (hash-keep per site).
        keepFrac: hk
      });
      // Planner review 06:20 fix 3: remountMs times ONLY the refill itself
      // (no concat, no awaits) - mean per refill is the CP2 gate (< 4 ms).
      const t0 = performance.now();
      refillImpostorInstances(st.mounted, this.placeBuf, cnt);
      st.mounted.visible = hk > 0;
      this.gp.remounts++;
      this.gp.remountMs += performance.now() - t0;
      return;
    }
    // species keep curve: full to fullFrac x ring, fading to 0 at the ring edge
    const den = {
      fullM: spec.streamRadiusM * spec.fullFrac, edgeM: spec.streamRadiusM * 0.85, vistaM: spec.streamRadiusM,
      midKeep: 0.35, beyondKeep: 0, bucketM: 64, scaleCap: 1.6,
      // PT.13 CP4: the same flight-height factor scales the keep curve.
      keep: (d: number) => groundKeepAt(d, spec.streamRadiusM, spec.fullFrac) * hk
    };
    const imp = await mountFieldImpostor({
      scene: this.scene, owned: st.owned, packRoot: '', packVariant: 0,
      packOverride: pack, recordsOverride: n > 0 ? rec : STAND_IN, seated: true, // the tile worker seated them
      heightAt: (x, z) => this.height.heightAt(x, z),
      seaLevel: 0, cut: () => false, treeScale: treeScaleOf(spec), standParams: 1,
      density: den,
      // PT.10f: never claim the singleton far-shade map (tree crowns only) -
      // a ground field's bake replaced it and erased the oak groves' shadows.
      farShade: false,
      // PT.14 CP3: root shade on this field's impostors (trees never set this).
      groundShade: this.groundShadeOn && !spec.tree,
      // PT.13 CP2: the field is refilled in place and has no mesh pool driving a
      // cullUpdate; a culler here only registered a duplicate sun caster + material.
      // Planner review fix 2: cull:false therefore ALSO drops installFieldSunCaster
      // (fieldCuller.ts:203) for ground fields - accepted for now (their cullUpdate
      // was never driven, and the caster's base arrays would go stale on refill);
      // PT.14 CP3 brings plant shadows back the cheap way.
      cull: false
    });
    st.mounted = imp;
    setFarLook(spec, imp);
    // ?gpImpShade=<f> (DIAGNOSTIC): re-measure the ground impostor relight (impostorLook.ts)
    const shadeQ = Number(new URLSearchParams(pageSearch()).get('gpImpShade'));
    const shadeU = (imp?.material as THREE.ShaderMaterial | undefined)?.uniforms?.uShade;
    if (shadeU && shadeQ > 0) shadeU.value = shadeQ;
    // PT.13 CP4: a field first mounted from altitude starts hidden (band-change
    // requeues refill+unhide it on descent; refills thin by hk meanwhile).
    if (imp) imp.visible = hk > 0;
    // First mount is not a refill: __GP.remountMs covers refills only (fix 3).
    if (imp && spec.meshM > 10) {
      // PT.13 CP3: no impostor inside meshM-10 (dithers in over the last 10 m) -
      // the near tiers own that disc. The material persists across CP2 refills,
      // so this is set once, here at first mount.
      setImpostorNearHole(imp.material as THREE.Material, spec.meshM - 10, spec.meshM);
    }
    if (imp) {
      // Warm BEFORE first draw: hide until the compile lands, so the live render
      // cannot synchronously build the same material in parallel.
      if (imp.visible) imp.visible = false;
      this.warm.pushFront(imp, () => { if (st.mounted === imp) imp.visible = this.flyHk(st) > 0; }, true);
    }
  }

  /** Near pool slam delegates to groundNearTiers.ts (tiers, caps, dynamic hole). */
  private slamNear(st: SpState, cam: THREE.Vector3): void {
    slamNearTiers(this.nearDeps, st, cam);
    // PT.15 CP1b-occ: re-raster the grass occupancy mask on slams when the
    // camera moved >= 4 m, or when tiles landed since the last raster (throttled
    // 120 ms so arrival bursts do not raster per reply) - never per frame.
    if (this.occOn) {
      const now = performance.now();
      if (cam.distanceTo(this.lastOcc) > 4 || (this.occDirty && now - this.lastOccT > 120)) {
        const keys = ringTilesFor(cam.x, cam.z, OCC_HALF_M * 1.42, GROUND_TILE_M);
        rasterPlantOcc(cam.x, cam.z, this.states, keys);
        this.gp.occMs = occStats.ms;
        this.lastOcc.copy(cam);
        this.lastOccT = now;
        this.occDirty = false;
      }
    }
  }

  dispose(): void {
    this.gone = true;
    this.worker?.terminate();
    for (const r of this.rough.values()) r.dispose();
    const blob = this.nearDeps.blob?.mesh;
    if (blob) { this.scene.remove(blob); blob.geometry.dispose(); (blob.material as THREE.Material).dispose(); blob.dispose(); }
    for (const st of this.states) {
      if (st.mounted) { this.scene.remove(st.mounted); forgetDraws(st.mounted); }
      for (const d of [...st.owned, ...st.packOwned]) d.dispose();
      for (const tier of st.nearTiers) for (const m of [tier.wood, tier.leaf]) { this.scene.remove(m); m.geometry.dispose(); }
      st.nearMat?.dispose();
    }
  }
}
