/* grassSystem.ts - stream the grass field and draw it.
 *
 * Purpose: decide WHICH patches exist this frame, in what order they are paid
 *   for, and how their ground samples reach the GPU. The blade RULES (position,
 *   size, density, survival) live in shaders/grass.vert.glsl and its CPU twin
 *   world/scatter/grass.ts; no blade is ever stored or sent (a patch is 14 floats).
 * Parts (one concept per file):
 *   GrassPatchCache  ring walk, patch sampling, atlas blocks   grassPatchCache.ts
 *   GrassBucketer    frustum test + tier choice + records      grassBucket.ts
 *   KindDraw/TierDraw  one instanced mesh per kind per tier    grassKinds.ts, grassTierDraw.ts
 * Per frame: per-frame uniforms always (camera XZ, px/m, density, sea gate,
 *   share curve); a rebuild only when the camera moved rebuildDistM or turned
 *   rebuildTurnDeg, the patch grid changed, or the last walk was incomplete.
 * How to change safely: the instance layout lives in grassTierDraw.ts and the
 *   shader together; a new kind is a config block + material + makeKind call. */
import * as THREE from 'three';
import type { GrassKindTuning } from '../../config/grass';
import { nearGain } from '../../config/grass/nearDensity';
import { habitatGrass } from '../../config/habitatLab';
import { bladeLookFor, creaseArm } from '../../config/grass/bladeDetail';
import { labBladeArms } from '../../config/grass/bladeArms';
import { WATER_V1 } from '../../config/water';
import { hairlineArm } from './hairlineArm'; // RL2 FIX.2 hairline: real arms it, live and `?rk=MINPX` do not (render/grass/hairlineArm.ts)
import { createHeightField } from '../../world/height/createField';
import { MaterialFields } from '../../world/materials/fields';
import type { GrassProbe } from '../../world/scatter/grass';
import type { DemSource } from '../../world/dem/demMap';
import type { MacroField } from '../../world/macro/macroMap';
import type { Config } from '../../core/config';
import type { FrameBudget } from '../../core/frameBudget';
import type { System } from '../../app/systems';
import type { Params } from '../../app/params';
import { createGrassAtlas, type GrassAtlas } from './grassAtlas';
import { makeAtlasRowWriter } from './atlasGpuWrite';
import { urlParam } from '../../core/urlQuery';
import { createGrassMaterials, type GrassMaterialSet } from './grassMaterial';
import { createGrassMaterialsTsl, syncGrassTsl } from './grassMaterialTsl';
import { layoutParams, tierMarginM } from './grassLayout';
import { sliceMeanCol } from '../materials/materialLibrary';
import { hideFromSeaPass } from '../shared/seaPassHidden';
import { ChurnMeter } from './grassChurn';
import { LayerMeans } from './grassLayerMeans';
import { GrassPatchCache, keyOf } from './grassPatchCache';
import { GrassBucketer, type PatchChange } from './grassBucket';
import { PatchStats, eyeCover } from './grassPatchStats';
import { applyTierCut, makeKind, thinKind, type KindDraw } from './grassKinds';
import { toneFor } from '../../config/grass/tone';

/** Camera state the rebuild trigger compares against. */
interface LastRebuild {
  x: number; y: number;
  z: number;
  fx: number;
  fz: number;
  /** ...and full 3D forward: the bucket culls with the 3D frustum, so the
   * turn trigger compares the 3D vector (pitch too). */
  dx: number;
  dy: number;
  dz: number;
  cellM: number;
  gen: number;
  enabled: boolean;
}

export class GrassSystem implements System {
  readonly name = 'grass';
  readonly ready = Promise.resolve();
  /** the grass tuning WITH the lab composition's structure on top; unarmed
   * this IS GRASS_V1 (config/habitatLab.ts habitatGrass, docs/G13_HABITAT.md 4 H3). */
  private readonly cfg = habitatGrass();
  /** `?gDens` arm multiplier for uDensityScale (1 = off). */
  private readonly densArm: number;
  private readonly group = new THREE.Group();
  private readonly atlas: GrassAtlas;
  private readonly mats: GrassMaterialSet;
  private readonly kinds: KindDraw[];
  readonly grassKind: KindDraw; // public: the CP2.8 clump atlas bakes through it
  /** The material set, shared with nearGrassSystem on the WebGPU path. */
  get materials(): GrassMaterialSet { return this.mats; }
  private readonly cache: GrassPatchCache;
  private readonly bucketer: GrassBucketer;
  private readonly means: LayerMeans;
  private readonly churn = new ChurnMeter();
  private readonly stats = new PatchStats();
  private coverAt = -Infinity; // last publishCover, ms (performance.now)
  private readonly probe: GrassProbe;
  private readonly onRestore = (): void => this.atlas.invalidate();
  private readonly fwd = new THREE.Vector3();
  private last: LastRebuild;
  private dirty = true;
  private hidden = false;
  /** the moss tufts' borrowed ground slice has resolved */
  private grainOn = false;
  /** `?veg=test`: the frozen test patch centre */
  private testCentre: { x: number; z: number } | null = null;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly renderer: THREE.WebGLRenderer,
    private readonly params: Params,
    private readonly config: Config,
    dem: DemSource | null,
    budget?: FrameBudget,
    /** the App's macro bake getter for the horizon cull (null until it lands); read per rebuild */
    private readonly macro: () => MacroField | null = () => null,
    private readonly materialBackend: 'webgl' | 'webgpu' = 'webgl'
  ) {
    const cfg = this.cfg;
    // `?gDens` (PT.10a): multiplies densityScale (in-place keep; count unchanged).
    this.densArm = config.gDens;
    this.group.name = 'grass';
    scene.add(this.group);
    // the offscreen sea passes draw at 0.35 scale, where a blade is sub-texel
    hideFromSeaPass(this.group);
    const height = createHeightField(config.seed, dem?.map ?? null);
    this.probe = { height, fields: new MaterialFields(config.seed, height), seaLevelM: WATER_V1.seaLevelM };
    this.atlas = createGrassAtlas();
    // 12-29 walk hitch: WebGPU uploads only the dirty atlas rows (?gAtlasDirect=0 = old full upload)
    if (urlParam('gAtlasDirect') !== '0') this.atlas.useDirectWrites(makeAtlasRowWriter(renderer));
    // a context restore re-creates the atlas textures empty: re-upload it all
    renderer.domElement.addEventListener('webglcontextrestored', this.onRestore);
    // `?gNearD=1` scales the blade kind's slot counts; the MATERIAL must see
    // the same numbers (uBladesNear is the rank gate) or the extra instances
    // rank-discard and the arm draws nothing (measured: byte-identical plates).
    // `?gThin` (PT.10a): fewer blades, same width - the material sees the same
    // bladesNear (rank gate) or the thinned instances would rank-discard.
    const bladeTuning = thinKind(nearGain(cfg.grass, config.gNearD > 0), config.gThin);
    // R1a: a lab plot may WEAR the blade look (config/grass/bladeArms.ts); the live page reads
    // zeros here, so Math.max leaves the URL flags in charge and the blades are today's.
    const arms = labBladeArms();
    this.mats = (this.materialBackend === 'webgpu' ? createGrassMaterialsTsl : createGrassMaterials)(this.atlas, {
      tuftK: config.gTuft,
      lodOn: config.gLod > 0,
      shadeOn: config.gShade > 0,
      nearBoostV: config.gNear > 0 ? cfg.nearBoost : null,
      tonePullK: config.gTone > 0 ? toneFor(config.gTone).bladePullK : null,
      creaseK: creaseArm(Math.max(config.gCrease, arms.crease)),
      look: bladeLookFor({ spread: Math.max(config.gSpread, arms.spread), back: Math.max(config.gBack, arms.back), vein: Math.max(config.gVein, arms.vein), kink: Math.max(config.gKink, arms.kink), hair: Math.max(config.gHair, arms.hair, hairlineArm()) })
    }, bladeTuning);
    const q = cfg.qualityScale[config.quality];
    // ground shell (`?gShell=1`, `?gFar=1`, `?gUnder=1`, real cards CP2.10): the
    // shell replaces the blade field past the cut (20 m, far.cutM, or the card
    // hand-over): the ring stops there, far tiers never build. `?gNear` NEVER
    // cuts the field (a 25 m cut plus shell lamp-lights the far grass, user).
    const realShellM: number = 0; // RP4 (planner 08:45): clump cards deleted -> the pre-CP2.10 path, the shell runs only on the ?g* flags
    const shellOn = config.gShell > 0 || config.gFar > 0 || config.gUnder > 0 || realShellM > 0;
    const shellCutM = realShellM > 0 ? realShellM : config.gFar > 0 ? cfg.far.cutM : 20;
    const shellCut = (c: GrassKindTuning): GrassKindTuning =>
      shellOn
        ? { ...c, farM: Math.min(c.farM, shellCutM), tiers: c.tiers.filter((t) => t.distM <= shellCutM) }
        : c;
    // `?gNear=1` is a VERTEX-shader boost (uNearBoost, nearBoost.ts): height and
    // width grow only inside the camera taper - no data-side rebuild, no pop.
    this.grassKind = makeKind(shellCut(bladeTuning), this.mats.grass, 'blade', q, this.group, config.gTuft);
    const moss = makeKind(cfg.moss, this.mats.moss, 'tuft', q, this.group);
    const turf = makeKind(shellCut(cfg.turf), this.mats.turf, 'turf', q, this.group, config.gTuft);
    // `?turf=0`, `?tuft=0`, `?blades=0` drop one kind from the draw list (A/B)
    this.kinds = (config.turf ? [this.grassKind, moss, turf] : [this.grassKind, moss])
      .filter((k) => config.tuft || k !== moss)
      .filter((k) => config.blades || k !== this.grassKind);
    // `?gTierCut=0.3` (bench only): price one tier's triangles per frame
    applyTierCut(this.kinds, config.gTierCut, config.gTierCutSlots);
    this.means = new LayerMeans(config.bench);
    this.cache = new GrassPatchCache(cfg, this.probe, this.atlas, this.churn, budget);
    this.bucketer = new GrassBucketer(cfg, this.atlas, moss);
    this.last = { x: Number.NaN, y: 0, z: Number.NaN, fx: 0, fz: 1, dx: 0, dy: 0, dz: 1, cellM: cfg.patchM, gen: cfg.resampleGen, enabled: cfg.enabled };
  }

  /** Bench cost probe: drop the grass from the scene draw; streaming continues. */
  benchHide(hide: boolean): void {
    this.hidden = hide;
    this.group.visible = !hide && this.cfg.enabled;
  }

  /** Seam-gate positive control: force one grass tier invisible for a step.
   * `tierIndex` indexes the blade kind's tier ladder (kindGrass: 0..3, the
   * far tier is the last). `commit()` respects the flag, so it survives the
   * per-frame rebuild the walk triggers. */
  benchHideTier(tierIndex: number, hidden: boolean): void {
    const t = this.grassKind.tiers[tierIndex];
    if (t) t.hidden = hidden;
  }

  /** Seam-gate square-block probe: record which per-patch draw field flips
   * between rebuilds (tier / quality / normal / curv / atlas-slot). */
  benchPatchLog(on: boolean): void {
    this.bucketer.benchPatchLog(on);
  }

  /** Drain the changed-patch list gathered since the last call. */
  benchPatchDiff(): PatchChange[] {
    return this.bucketer.benchPatchDiff();
  }

  /** Seam-gate repro: force the next frame to rebuild (walk triggers re-tier). */
  forceRebuild(): void {
    this.dirty = true;
  }

  /** Boot preload: upload the atlas now (first upload in a render was a
   * 346 ms frame) and give every tier one instance to compile its pipeline. */
  prewarm(): void {
    if (!this.cfg.enabled) return;
    this.renderer.initTexture?.(this.atlas.texA);
    this.renderer.initTexture?.(this.atlas.texB);
    for (const k of this.kinds) for (const t of k.tiers) t.prewarm();
  }

  update(): void {
    const g = this.params.grass;
    if (!this.cfg.enabled) {
      this.group.visible = false;
      g.nearDone = true;
      g.streaming = false;
      g.draws = 0;
      g.blades = 0;
      g.done = true;
      return;
    }
    this.group.visible = !this.hidden;
    const nowMs = performance.now();
    // the drift log only means something AFTER boot: the pack publish lands
    // with the first rebuild, so the first window is skipped (bench error fix,
    // docs/G6_GRASS_POC.md "Open").
    if (this.churn.roll(nowMs)) this.means.logDrift(nowMs);
    this.churn.publish(g);
    const camX = this.camera.position.x;
    const camZ = this.camera.position.z;
    if (this.config.veg === 'test' && this.testCentre === null) this.testCentre = { x: camX, z: camZ };
    this.camera.getWorldDirection(this.fwd);
    const fl = Math.hypot(this.fwd.x, this.fwd.z) || 1;
    const fx = this.fwd.x / fl;
    const fz = this.fwd.z / fl;
    this.checkDirty(camX, camZ, fx, fz, this.fwd);
    this.updateUniforms(camX, camZ);
    if (this.dirty) this.runRebuild(camX, camZ, fx, fz, this.fwd);
  }

  /** Mark a rebuild when the camera moved/turned enough or the grid changed.
   * The turn test uses the FULL 3D forward: the bucket culls with the 3D
   * frustum - ignoring pitch kept now-visible patches culled (near pop, 11-06). */
  private checkDirty(camX: number, camZ: number, fx: number, fz: number, fwd: THREE.Vector3): void {
    const cfg = this.cfg;
    const l = this.last;
    if (Number.isNaN(l.x)) this.dirty = true;
    else if (Math.hypot(camX - l.x, this.camera.position.y - l.y, camZ - l.z) > cfg.rebuildDistM) this.dirty = true;
    else if (fwd.x * l.dx + fwd.y * l.dy + fwd.z * l.dz < Math.cos((cfg.rebuildTurnDeg * Math.PI) / 180)) this.dirty = true;
    if (cfg.patchM !== l.cellM || cfg.resampleGen !== l.gen) {
      // the patch grid is part of the key AND of each block's world size
      l.gen = cfg.resampleGen;
      this.cache.clear();
      l.cellM = cfg.patchM;
      this.dirty = true;
    }
    if (cfg.enabled !== l.enabled) {
      l.enabled = cfg.enabled;
      this.dirty = true;
    }
  }

  /** Uniforms that move with the camera or a GUI slider, every frame. */
  private updateUniforms(camX: number, camZ: number): void {
    const cfg = this.cfg;
    const mats = this.mats;
    const u = mats.u;
    u.uCamXZ.value.set(camX, camZ);
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    u.uPxPerMetre.value = Math.max(1e-3, (size.y * this.camera.projectionMatrix.elements[5]!) / 2);
    u.uDensityScale.value = cfg.densityScale * this.densArm;
    u.uMossGrainScale.value = 1 / Math.max(0.05, cfg.moss.grainTileM);
    // the sea gate: the cheap twin of the CPU shore ramp (both read WATER_V1.shore)
    const shoreY = this.probe.seaLevelM + WATER_V1.shore.vegFootM;
    if (this.materialBackend === 'webgl') {
      mats.grass.uniforms.uMinY!.value = shoreY;
      mats.moss.uniforms.uMinY!.value = shoreY;
      for (const [mat, kind] of [[mats.grass, cfg.grass], [mats.moss, cfg.moss]] as const) {
        const l = layoutParams(kind);
        mat.uniforms.uBladeCover!.value.set(l.r0, kind.farM, kind.fadeM); // CP2.5c: was uRankR0
        mat.uniforms.uRankSMin!.value = l.sMin;
        mat.uniforms.uSparseHeightGain!.value = kind.sparseHeightGain;
      }
    } else {
      // TSL: the same per-kind numbers live on the shared bag, then the TSL
      // uniform nodes are refreshed once per frame.
      const w = u as unknown as {
        uMinY: { value: number };
        uBladeCover: { value: { set: (a: number, b: number, c: number) => void } };
        uRankSMin: { value: number };
        uSparseHeightGain: { value: number };
      };
      w.uMinY.value = shoreY;
      const l = layoutParams(cfg.grass);
      w.uBladeCover.value.set(l.r0, cfg.grass.farM, cfg.grass.fadeM);
      w.uRankSMin.value = l.sMin;
      w.uSparseHeightGain.value = cfg.grass.sparseHeightGain;
      syncGrassTsl();
    }
    if (!this.grainOn) this.resolveMossGrain();
  }

  /** The moss grain slice exists only after the material pack published:
   * retry until it answers (a pack without it keeps the plain palette). */
  private resolveMossGrain(): void {
    const u = this.mats.u;
    const mean = sliceMeanCol(u.uMossSlice.value);
    if (!mean) return;
    u.uMossGrainNorm.value.set(1 / Math.max(mean.x, 1e-3), 1 / Math.max(mean.y, 1e-3), 1 / Math.max(mean.z, 1e-3));
    u.uMossGrain.value = 1;
    this.grainOn = true;
    this.params.grass.mossGrain = `${this.cfg.moss.grainAsset} slice ${u.uMossSlice.value}`;
  }

  private runRebuild(camX: number, camZ: number, fx: number, fz: number, fwd: THREE.Vector3): void {
    const g = this.params.grass;
    const l = this.last;
    const t0 = performance.now();
    const r = this.rebuild(camX, camZ);
    g.ms = performance.now() - t0;
    // a still camera must not keep retrying an empty cull forever
    const still = !Number.isNaN(l.x) && Math.hypot(camX - l.x, camZ - l.z) < 0.5 && Math.hypot(fx - l.fx, fz - l.fz) < 1e-3;
    l.x = camX;
    l.y = this.camera.position.y; // straight down too: from high up no blade is near enough to draw
    l.z = camZ;
    l.fx = fx;
    l.fz = fz;
    l.dx = fwd.x;
    l.dy = fwd.y;
    l.dz = fwd.z;
    g.done = r.stopRing === Number.POSITIVE_INFINITY;
    // a full walk that drew nothing with candidates = no valid view yet: retry
    this.dirty = r.incomplete || (r.drawn === 0 && r.candidates > 0 && !(still && !this.atlas.hasPending()));
    g.streaming = r.incomplete;
    // a patch in ring k is at least (k - 0.5) * patchM away
    g.nearDone = (r.stopRing - 0.5) * this.cfg.patchM > this.cfg.settleM;
  }

  /** This frame's patch set: walk, bucket per kind per tier, commit, publish. */
  private rebuild(camX: number, camZ: number): { incomplete: boolean; stopRing: number; drawn: number; candidates: number } {
    const cfg = this.cfg;
    if (this.means.refresh()) {
      // the material pack swapped: every cached block was coloured by the old one
      this.cache.clear();
      this.churn.count.resamples++;
    }
    const farM = Math.max(cfg.grass.farM, cfg.moss.farM);
    const walkMargin = tierMarginM(
      cfg.rebuildDistM + cfg.bakeWalkM,
      Math.max(cfg.grass.clumpCellM, cfg.moss.clumpCellM, cfg.turf.clumpCellM),
    );
    this.cache.evictFar(camX, camZ, farM);
    this.stats.reset();
    const w = this.cache.walk({ camX, camZ, farM, walkMargin, testCentre: this.testCentre }, this.means.rgb);
    this.bucketer.setCamera(this.camera);
    this.bucketer.setHorizon(this.config.gHorizon > 0 ? this.macro() : null);
    const drawn = this.bucketer.bucket(this.cache.visible, this.kinds, camX, camZ, this.stats, this.camera.position.y, this.config.gHorizon > 0);
    this.commit(drawn);
    this.publishCover(camX, camZ);
    this.churn.count.rebuilds++;
    return { incomplete: w.incomplete, stopRing: w.stopRing, drawn, candidates: this.cache.visible.length };
  }

  /** Publish every tier's records, flush the atlas once, and the counters. */
  private commit(drawn: number): void {
    const g = this.params.grass;
    let blades = 0;
    let fanBlades = 0;
    let draws = 0;
    for (const kind of this.kinds) {
      for (const t of kind.tiers) {
        if (t.commit()) {
          // SUBMITTED slots: the bucket the patch landed in, not the full
          // ladder - this is what the GPU actually vertex-shades.
          blades += t.submitted;
          // a moss dome is one blade whatever its geometry fans; a
          // blade/turf slot costs its fans (K under `?gTuft=K`).
          fanBlades += t.submitted * (kind.form === 'tuft' ? 1 : t.fans);
          draws += t.bucketsDrawn;
        }
      }
    }
    this.atlas.flush();
    g.patches = this.cache.patches.size;
    g.drawn = drawn;
    g.blades = blades;
    g.fanBlades = fanBlades;
    g.draws = draws;
    g.atlasUsed = this.atlas.inUse();
    g.atlasUploadKB = this.atlas.lastUploadBytes() / 1024;
    this.stats.publish(g, drawn);
    g.candidates = this.cache.visible.length;
    g.horizonCulled = this.stats.horizonCulled;
  }

  /** "Is the ground hidden within 20 m" (grassPatchStats.eyeCover): read only by
   * the dev panel (?debug=1) and it hashes every near slot on the main thread: 14 ms a
   * time on a walk, so a normal game never runs it, and the panel gets it at 4 Hz. */
  private publishCover(camX: number, camZ: number): void {
    const now = performance.now();
    if (!this.config.debug || now - this.coverAt < 250) return;
    this.coverAt = now;
    const cfg = this.cfg;
    const eye = this.cache.patches.get(keyOf(Math.floor(camX / cfg.patchM), Math.floor(camZ / cfg.patchM)));
    eyeCover(eye?.patch, camX, camZ, cfg, this.grassKind.tiers[0]!.blades, this.params.grass.cover);
  }

  dispose(): void {
    for (const kind of this.kinds) {
      for (const t of kind.tiers) {
        for (const m of t.meshes) this.group.remove(m);
        t.dispose();
      }
    }
    this.kinds.length = 0;
    this.cache.patches.clear();
    this.atlas.dispose();
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onRestore);
    this.mats.dispose();
    this.scene.remove(this.group);
  }
}

/* Factory kept for systems.ts; signature = the class's own, so the
 * dependency preamble is declared once. */
export function createGrassSystem(...args: ConstructorParameters<typeof GrassSystem>): GrassSystem {
  return new GrassSystem(...args);
}
