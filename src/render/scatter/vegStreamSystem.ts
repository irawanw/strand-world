/* vegStreamSystem.ts - one System class for every streamed scatter kind
 * (rocks, shrubs, trees, palms, and any future kind).
 *
 * The lifecycle is identical for all kinds and lives here once:
 *   build the CPU probe -> create the cell stream (cellStream.ts) -> load the
 *   kind's assets -> build its materials, sizes and placement rules -> hand
 *   cell generation to the veg worker -> create every bucket -> report.
 *   Per frame: sync the kind's switches, stream around the camera.
 * What differs per kind is a VegKindSpec (assets, materials, rules, bucket
 * geometry, look sync). Adding a kind = writing one spec; nothing here changes.
 * A spec object (strategy) is used instead of subclass hooks on purpose: hooks
 * called from a base constructor run before the subclass's fields exist.
 * Failure: a load that throws disables the kind, records the reason in its
 *   params block and sets nearDone, so harnesses never wait for it. */
import * as THREE from 'three';
import { SCATTER_V1 } from '../../config/scatter';
import { habitatLabOn, habitatLabPlotName } from '../../config/habitatLab';
import { realOn } from '../../config/realism';
import type { ScatterKindTuning } from '../../config/scatterKinds';
import type { ScatterSwitches } from '../../config/scatterSwitches';
import { WATER_V1 } from '../../config/water';
import type { FrameBudget } from '../../core/frameBudget';
import type { System } from '../../app/systems';
import { createHeightField } from '../../world/height/createField';
import { MaterialFields } from '../../world/materials/fields';
import { I_BIRTH, I_MODEL, I_SCALE, I_STAMP, I_X, I_Z, INSTANCE_STRIDE, type CellScatter, type ModelSize, type ScatterProbe } from '../../world/scatter/scatter';
import type { VariantIds } from '../../world/scatter/trees';
import { createCellStream, type BucketDraw, type CellStream, type CellStreamOptions, type StreamStats } from './cellStream';
import type { Bucket } from './cellPlanner';
import type { SeaPassTier } from '../shared/seaPassHidden';
import { createVegRemote, type VegPool } from './vegRemote';
import { armVegKindShadowCaster, type VegKindShadowCaster } from './vegKindShadowCast';
import type { VegKind } from '../../workers/vegJob';
import type { SystemDeps } from '../../app/systemDeps';
import type { BucketSelector } from './lodBuckets';

/** Shared constructor inputs of every veg system. */
export interface VegDeps extends SystemDeps {
  /** shared placement worker; null keeps the synchronous path */
  veg: VegPool | null;
  /** the frame's shared rebuild budget */
  budget: FrameBudget | undefined;
}

/** What one (variant, LOD) draw is made of. */
export interface BucketSource {
  geometry: THREE.BufferGeometry;
  name: string;
  /** undefined = three's default material (a species with no material bag) */
  material: THREE.Material | undefined;
  /** optional per-vertex attributes to copy when the source has them */
  extra?: readonly string[];
  /** index-unit drawRange [start, count] on the instanced copy (P2a tree3d: the
   * three buckets are prefixes of one rank order on ONE geometry) */
  drawRange?: readonly [number, number];
}

/** Everything that makes one kind different from the others. */
export interface VegKindSpec<A extends { dispose(): void }, M extends { dispose(): void }> {
  /** System name and scene group name ('bush'); also the worker kind */
  name: string;
  workerKind: VegKind;
  cfg: ScatterKindTuning;
  stats: StreamStats & { ready: boolean; reason: string; nearDone: boolean };
  seaPassTier?: SeaPassTier;
  /** this kind's own switch (AND-ed with SCATTER_V1.enabled); omitted = SCATTER_V1 as is */
  enabled?: () => boolean;
  /** params reason when `enabled()` is false at boot */
  offReason?: string;
  crossfadeM: () => number;
  /** Called after each update, for backend-specific per-frame uniform sync. */
  afterUpdate?: () => void;
  load(deps: VegDeps): Promise<A>;
  materials(a: A): M;
  /** Called once for every mesh of the kind. */
  onMesh?: (mesh: THREE.Mesh) => void;
  sizes(a: A): ModelSize[];
  modelCount(a: A): number;
  /** TE1 (planner 07:25 decision 1): variants PER SPECIES, species-major - the prefix
   * sum of these is the `aModel` index space, because an ez-tree slot carries 3 or 6
   * shipped presets instead of v1's fixed 2. Absent = the worker's own default. */
  variantCounts?: (a: A) => readonly number[];
  /** SC1-S3d: the variant ids behind the model index (see `vegJob`'s init). */
  variantIds?: (a: A) => VariantIds | undefined;
  scatter(seed: number, n: number, sizes: ModelSize[], probe: ScatterProbe): CellScatter;
  bucket(a: A, m: M, variant: number, lod: number): BucketSource;
  /** LODs per variant in the (variant, lod) bucket index (default 2 =
   * variant*2 + lod; the P2a tree3d path uses 3 mesh buckets, no billboard) */
  lodsPerVariant?: number;
  /** Bucket selection override for `cellPlanner.forEachBucket` (default
   * `lodBuckets`); the tree3d path picks near/mid/far from its own edges. */
  selectBuckets?: BucketSelector;
  /** SC1-S2: the LOD profile this kind's edges come from; see CellStreamOptions. */
  profileId?: () => string;
  /** The camera and the distance bands, once per frame. `fadeLo/fadeHi` is the far
   * dissolve already at this frame's scale; `scale` is the budget's share of
   * `cfg.drawM` (lod/budgetScale.ts), and a kind whose own bands come from
   * `drawM` must multiply its FAR edge by it - a shader that keeps the old edge
   * draws cells the walk has stopped packing (a pop). */
  onRebuild(m: M, camX: number, camZ: number, fadeLo: number, fadeHi: number, scale: number): void;
  /** params counters + one console.info line once the assets landed */
  report(a: A): void;
  /** RL1 CP1.4: the LODs of this kind that draw into the sun's depth maps, if any.
   * Empty/undefined = the kind never casts (a live page never registers one at all). */
  shadowCaster?: readonly VegKindShadowCaster[];
}

/** Instanced geometry for one bucket: the source's vertex attributes plus the
 * shared 14-float instance record (aXZ, aCuts, aRotTilt, aParams, aBirth, aStamp). */
export function vegBucketGeometry(src: BucketSource, ib: THREE.InstancedInterleavedBuffer): THREE.InstancedBufferGeometry {
  const s = src.geometry;
  const geo = new THREE.InstancedBufferGeometry();
  geo.name = src.name;
  geo.index = s.index;
  geo.setAttribute('position', s.getAttribute('position')!);
  geo.setAttribute('normal', s.getAttribute('normal')!);
  geo.setAttribute('uv', s.getAttribute('uv')!);
  for (const name of src.extra ?? []) {
    const a = s.getAttribute(name);
    if (a) geo.setAttribute(name, a);
  }
  geo.setAttribute('aXZ', new THREE.InterleavedBufferAttribute(ib, 2, 0));
  geo.setAttribute('aCuts', new THREE.InterleavedBufferAttribute(ib, 3, 2));
  geo.setAttribute('aRotTilt', new THREE.InterleavedBufferAttribute(ib, 4, 5));
  geo.setAttribute('aParams', new THREE.InterleavedBufferAttribute(ib, 3, 9));
  geo.setAttribute('aBirth', new THREE.InterleavedBufferAttribute(ib, 1, I_BIRTH));
  // SC1-S2g: the stamped form change the fade plays (world/scatter/scatter.ts I_STAMP).
  geo.setAttribute('aStamp', new THREE.InterleavedBufferAttribute(ib, 1, I_STAMP));
  if (src.drawRange) geo.setDrawRange(src.drawRange[0], src.drawRange[1]);
  geo.instanceCount = 0;
  return geo;
}

export class VegStreamSystem<A extends { dispose(): void }, M extends { dispose(): void }> implements System {
  readonly name: string;
  readonly ready: Promise<void>;
  readonly late = true; // cells fade in (vegArrive)
  private assets: A | null = null;
  private mats: M | null = null;
  private scatter: CellScatter | null = null;
  private sizes: ModelSize[] = [];
  private readonly probe: ScatterProbe;
  private readonly fwd = new THREE.Vector3();
  /** this kind's switches, refreshed from SCATTER_V1 every frame */
  private readonly globals: ScatterSwitches;
  private readonly streamOpts: CellStreamOptions;
  private readonly stream: CellStream;

  constructor(private readonly deps: VegDeps, private readonly spec: VegKindSpec<A, M>) {
    this.name = spec.name;
    const height = createHeightField(deps.config.seed, deps.dem?.map ?? null);
    this.probe = { height, fields: new MaterialFields(deps.config.seed, height), seaLevelM: WATER_V1.seaLevelM };
    this.globals = spec.enabled
      ? { resampleGen: 0, enabled: false, testPatchM: 0, settleM: 0, rebuildDistM: 0, rebuildTurnDeg: 0 }
      : SCATTER_V1;
    this.streamOpts = this.streamOptions();
    this.stream = createCellStream(this.streamOpts);
    // CP1.4: the kind's own casters, once, before any cell exists (the provider re-reads
    // the stream every pass, so an empty bucket list now is fine).
    if (spec.shadowCaster) for (const c of spec.shadowCaster) armVegKindShadowCaster(this.stream, c);
    const on = spec.enabled?.() ?? true;
    this.ready = on ? this.loadAssets() : Promise.resolve();
    if (!on) {
      spec.stats.reason = spec.offReason ?? 'off';
      spec.stats.nearDone = true;
    }
  }

  private streamOptions(): CellStreamOptions {
    const { spec, deps } = this;
    const wg = (deps.renderer as unknown as { isWebGPURenderer?: boolean }).isWebGPURenderer === true;
    const opts: CellStreamOptions = {
      name: spec.name,
      scene: deps.scene,
      cfg: spec.cfg,
      globals: () => this.globals,
      vegTest: deps.config.veg === 'test',
      scatter: () => this.scatter,
      sizes: () => this.sizes,
      stats: spec.stats,
      budget: deps.budget,
      crossfadeM: spec.crossfadeM,
      makeBucket: (variant, lod, cap) => this.makeBucket(variant, lod, cap),
      onRebuild: (camX, camZ, lo, hi, scale) => spec.onRebuild(this.mats!, camX, camZ, lo, hi, scale),
      ...(wg ? { deferDispose: true, minBucketCap: 4096 } : {})
    };
    if (spec.seaPassTier) opts.seaPassTier = spec.seaPassTier;
    if (spec.lodsPerVariant) opts.lodsPerVariant = spec.lodsPerVariant;
    if (spec.selectBuckets) opts.selectBuckets = spec.selectBuckets;
    if (spec.profileId) opts.profileId = spec.profileId;
    return opts;
  }

  private makeBucket(variant: number, lod: number, cap: number): BucketDraw {
    const src = this.spec.bucket(this.assets!, this.mats!, variant, lod);
    const data = new Float32Array(cap * INSTANCE_STRIDE);
    const ib = new THREE.InstancedInterleavedBuffer(data, INSTANCE_STRIDE);
    const geo = vegBucketGeometry(src, ib);
    const mesh = new THREE.Mesh(geo, src.material);
    this.spec.onMesh?.(mesh);
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.matrixAutoUpdate = false;
    return { mesh, geo, data, ib };
  }

  /** Load -> materials -> rules -> worker -> buckets -> report. */
  private loadAssets(): Promise<void> {
    const { spec, deps } = this;
    return spec.load(deps).then((loaded) => {
      this.assets = loaded;
      this.mats = spec.materials(loaded);
      this.sizes = spec.sizes(loaded);
      const n = spec.modelCount(loaded);
      // Read once, spread below: a possibly-undefined value must never become an
      // explicit `field: undefined` (exactOptionalPropertyTypes), because the worker
      // reads a MISSING field as "use my own default".
      const variantCounts = spec.variantCounts?.(loaded);
      const variantIds = spec.variantIds?.(loaded);
      this.scatter = spec.scatter(deps.config.seed, n, this.sizes, this.probe);
      // from here the worker generates cells (until then: the synchronous path)
      if (deps.veg) {
        this.streamOpts.remoteGen = createVegRemote(deps.veg, this.stream, () => ({
          kind: spec.workerKind, seed: deps.config.seed, modelCount: n, sizes: this.sizes, cfg: SCATTER_V1,
          // TE1: the same species-major counts the local scatter uses, so the worker
          // and the main thread cannot disagree about the model index. Spread, because
          // exactOptionalPropertyTypes: no spec -> no field -> the worker's own default.
          ...(variantCounts ? { variantCounts } : {}),
          ...(variantIds ? { variantIds } : {}),
          /* The lab this session opened, mirrored to the worker (docs/G13_HABITAT.md 5
           * H5c): the SHRUB's density comes from the composition, and the worker is
           * what places the shrubs, so both sides must be looking at the same plot.
           * Closed lab -> `on: false` -> the worker never arms and the shrub keeps
           * the density rule it has always had. */
          habitat: { on: habitatLabOn(), plot: habitatLabPlotName() },
          // RL0.1: this page's realism answer (docs/realism/README.md 5)
          real: realOn()
        }));
      }
      const lods = spec.lodsPerVariant ?? 2;
      for (let v = 0; v < n; v++) {
        for (let l = 0; l < lods; l++) this.stream.bucket(v, l);
      }
      spec.report(loaded);
      spec.stats.ready = true;
    }).catch((e: unknown) => {
      spec.stats.reason = e instanceof Error ? e.message : String(e);
      console.warn(`[${spec.name}] disabled:`, spec.stats.reason);
      spec.stats.nearDone = true; // nothing is coming: harnesses must not wait
    });
  }

  private syncGlobals(): void {
    if (!this.spec.enabled) return; // the stream reads SCATTER_V1 itself
    const g = this.globals;
    g.resampleGen = SCATTER_V1.resampleGen;
    g.enabled = SCATTER_V1.enabled && this.spec.enabled();
    g.testPatchM = SCATTER_V1.testPatchM;
    g.settleM = SCATTER_V1.settleM;
    g.rebuildDistM = SCATTER_V1.rebuildDistM;
    g.rebuildTurnDeg = SCATTER_V1.rebuildTurnDeg;
  }

  /** This kind's draw meshes, for a caster registration (`shadow/shadowCasters.ts`).
   * The stream owns them, so the system hands over the iterator rather than a list. */
  /** Debug: the packed draws for debug/lodProbe.ts (read-only), plus the two
   * stream-level decisions the per-instance timeline cannot explain on its own:
   * how far this kind reaches right now (`scale`) and whether its instance cap
   * ever stopped a walk (`capHits`, target 0). */
  lodProbe(): {
    kind: string; buckets: readonly (Bucket | undefined)[];
    scale: number; capHits: number; shrinkHits: number; minScale: number; memCells: number;
  } {
    return {
      kind: this.name, buckets: this.stream.probeBuckets(),
      scale: this.stream.scale, capHits: this.stream.capHits,
      shrinkHits: this.stream.shrinkHits, minScale: this.stream.minScale,
      memCells: this.stream.memCells
    };
  }

  /** TE1 sheet rig (planner 12:08, "the nearest instance at eye level, so the
   * plant fills ~60 % of the frame"): the nearest planted instances of grove/shrub
   * kind `name` to (x, z). `name` is matched the way `?ezSolo=` matches it - the
   * preset FILE name, lower-case, spaces as underscores - and the height returned
   * is the PLANTED height (the variant's mesh height times the instance's own
   * scale), which is what the sheet tool needs to pick a camera distance.
   * Costs nothing in the frame: harness-only, and the cache walk is a few thousand
   * records once per call. */
  nearestPlace(
    name: string, x: number, z: number, limit = 4
  ): { x: number; z: number; scale: number; h: number; name: string; d: number }[] {
    const variants = (this.assets as unknown as
      | { variants?: readonly { name: string; heightM: number }[] }
      | null)?.variants;
    if (!variants) return [];
    const key = name.trim().toLowerCase().replace(/ /g, '_');
    const want = new Map<number, { name: string; h: number }>();
    variants.forEach((v, i) => {
      // PREFIX match, like `?ezSolo=`: `oak` asks for every oak variant, and the
      // empty key asks for every kind the stream loaded (the height audit the TE1
      // scale check needs: v1 preset names vs ez preset names, same call).
      if (v.name.toLowerCase().replace(/ /g, '_').startsWith(key)) want.set(i, { name: v.name, h: v.heightM });
    });
    if (want.size === 0) return [];
    const out: { x: number; z: number; scale: number; h: number; name: string; d: number }[] = [];
    for (const rec of this.stream.cached.values()) {
      for (let o = 0; o + INSTANCE_STRIDE <= rec.length; o += INSTANCE_STRIDE) {
        const m = want.get(Math.trunc(rec[o + I_MODEL] ?? -1));
        if (!m) continue;
        const px = rec[o + I_X]!;
        const pz = rec[o + I_Z]!;
        const s = rec[o + I_SCALE] ?? 1;
        out.push({ x: px, z: pz, scale: s, h: m.h * s, name: m.name, d: Math.hypot(px - x, pz - z) });
      }
    }
    out.sort((a, b) => a.d - b.d);
    return out.slice(0, limit);
  }

  drawMeshes(): Iterable<THREE.Mesh> {
    return this.stream.drawMeshes();
  }

  benchHide(hide: boolean): void {
    this.stream.setHidden(hide);
  }

  /** Build every bucket before the boot shader preload (no mid-flight compile). */
  prewarm(): void {
    if (this.assets === null || this.mats === null) return;
    this.stream.prewarmBuckets();
  }

  update(): void {
    this.syncGlobals();
    const cam = this.deps.camera;
    cam.getWorldDirection(this.fwd);
    const fl = Math.hypot(this.fwd.x, this.fwd.z) || 1;
    this.stream.update(cam.position.x, cam.position.z, this.fwd.x / fl, this.fwd.z / fl);
    this.spec.afterUpdate?.();
  }

  dispose(): void {
    this.stream.dispose();
    this.mats?.dispose();
    this.assets?.dispose();
  }
}
