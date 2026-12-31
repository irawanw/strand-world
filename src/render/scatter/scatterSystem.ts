/* scatterSystem.ts - the rock renderer (PV-a): streams the cells the placement
 * core produced into instanced draws. The RULES are pure and tested in
 * world/scatter/scatter.ts + flora.ts; the streaming plumbing is shared with the
 * other ground-cover kinds through cellStream.ts; this file is the part that knows
 * about three.js, the scanned rock models and their material.
 *
 * Inputs: the scene/camera/renderer, `Params` (the GUI writes SCATTER_V1 in place),
 * the `Config` (seed, `?veg=test`), and the DEM map if one was loaded.
 * Outputs: one instanced draw per (rock model, LOD), `Params.scatter` stats, and
 * the `ready` promise the shot harness waits on.
 *
 * Layout: the instance record is 13 floats (aXZ, aCuts, aRotTilt, aParams,
 * aBirth), one interleaved run per bucket with five attribute views - see
 * world/scatter/scatter.ts. The record IS the GPU buffer, so the layout is a wire
 * format shared by scatter.ts, cellStream.ts and shaders/scatter.vert.glsl.
 *
 * Invariants:
 * - LOD choice is a CPU distance test against `cfg.lodM`, so a bucket holds only
 *   records that want that LOD and the shader needs no branch.
 * - `mesh.frustumCulled = false`: the instance roots spread over hundreds of
 *   metres, so three's base-model bounding sphere would cull the whole mesh once
 *   its origin leaves the frustum. The ring walk is the culler.
 * - The system is inert until the assets land; a load failure disables the group
 *   and still resolves `ready`, so a shot shows the reason instead of timing out.
 *
 * How to change safely: adding an instance field means a slot in the record
 * (world/scatter/scatter.ts), an attribute view in `makeBucket` here, and a
 * declaration in shaders/scatter.vert.glsl - all three at once. */
import { SCATTER_V1 } from '../../config/scatter';
import type { ModelSize } from '../../world/scatter/scatter';
import { habitatRockSink } from '../../config/habitat/labLayerScore';
import { createRockScatter } from '../../world/scatter/flora';
import { loadRockAssets, type RockAssets } from './rockAssets';
import { createScatterMaterials, updateMossColour, type ScatterMaterialSet } from './scatterMaterial';
import { createScatterMaterialsTsl, type ScatterTslSet } from './scatterMaterialTsl';
import type { FrameBudget } from '../../core/frameBudget';
import type { System } from '../../app/systems';
import type { Params } from '../../app/params';
import type { VegPool } from './vegRemote';
import { VegStreamSystem, type VegKindSpec } from './vegStreamSystem';
import { armHabitatRockIndex, updateHabitatSkirtMask } from './habitatRockIndex';
import type { SystemDeps } from '../../app/systemDeps';
import { ALL_CASCADES, depthMaterialFor, registerCaster } from '../shadow/shadowCasters';
import { REAL_V1, realOn } from '../../config/realism';
import { lodBuckets, stampedSelector } from './lodBuckets';
import { resolveGlsl } from '../shared/glslIncludes';
import shadowDepthSrc from '../../shaders/shadowDepth.frag.glsl?raw';
import * as THREE from 'three';

/** The depth-only fragment every rock draws with into the sun's maps: the same dissolve as
 * the colour pass, no colour (`shaders/shadowDepth.frag.glsl`). Resolved once at boot. */
const SHADOW_DEPTH_FRAG = resolveGlsl(shadowDepthSrc);

/** The scanned rock kind: lod 0 / lod 1 are the same scan at two decimations
 * (no crossfade: their fade is the draw edge). Boulders are the coastline's
 * silhouette in the sea's mirror, so they stay in the offscreen passes. Rocks
 * have no own switch: SCATTER_V1.enabled alone. */
function rockSpec(
  params: Params,
  backend: 'webgl' | 'webgpu',
  onMaterials: (m: ScatterMaterialSet) => void
): VegKindSpec<RockAssets, ScatterMaterialSet> {
  /* R2 (planner 00:16): the composition may sink its rocks deeper. Unarmed this
   * is SCATTER_V1.rock itself; armed it is a copy, and the sink is applied at
   * pack time, where it draws no rng number - same rocks, same places, deeper. */
  const cfg = habitatRockSink(SCATTER_V1.rock);
  const spec: VegKindSpec<RockAssets, ScatterMaterialSet> = {
    name: 'scatter',
    workerKind: 'rock',
    cfg,
    stats: params.scatter,
    seaPassTier: 'opaque',
    crossfadeM: () => cfg.lodCrossfadeM,
    load: (deps) => {
      // WebGL exposes it under capabilities; WebGPU's common Renderer exposes
      // getMaxAnisotropy() directly (its `.capabilities` is backend-internal).
      const r = deps.renderer as THREE.WebGLRenderer & { getMaxAnisotropy?: () => number };
      const aniso = typeof r.getMaxAnisotropy === 'function'
        ? r.getMaxAnisotropy() : r.capabilities.getMaxAnisotropy();
      return loadRockAssets(import.meta.env.BASE_URL, aniso);
    },
    materials: (a) => {
      const s = backend === 'webgpu' ? createScatterMaterialsTsl(a) : createScatterMaterials(a);
      onMaterials(s);
      return s;
    },
    sizes: (a) => a.models.map((m): ModelSize => ({ heightM: m.def.heightM, acrossM: 2 * m.def.radiusM })),
    modelCount: (a) => a.models.length,
    /* R2d (planner 02:35): the buckets are packed by THIS call until the worker
     * takes over, and the worker packs with `habitatRockSink(cfg.rock)` while this
     * was passing no config at all - so every rock in the first view, which is
     * exactly what a screenshot shows, was planted with the unarmed sink. The
     * composition is read here, at call time, the same way the worker reads it. */
    scatter: (seed, n, sizes, probe) => createRockScatter(seed, n, sizes, probe, habitatRockSink(SCATTER_V1.rock)),
    bucket(a, m, model, lod) {
      const def = a.models[model]!;
      // the rock kind has 2 LODs; `lod` is a number now (the bucket index widened
      // for the tree3d path), so clamp: a third lod was never built and never packed.
      const geo = def.lod[lod] ?? def.lod[0]!;
      return { geometry: geo, name: `${def.def.name}_lod${lod}`, material: m.materials.get(def.set.asset)! };
    },
    onRebuild(m, camX, camZ, fadeLo, fadeHi) {
      const u = m.u;
      u.uCamXZ.value.set(camX, camZ);
      // the rock has no own LOD band, so its dissolve IS the draw edge - and the
      // pair here is already that edge at this frame's distance scale (cellStream
      // builds it from `drawM * planner.scale`), which keeps the CPU reach and the
      // shader edge one number.
      u.uFade.value.set(fadeLo, fadeHi);
      u.uMossAmt.value = SCATTER_V1.mossAmount;
      u.uMossUp.value.set(SCATTER_V1.mossUpLo, SCATTER_V1.mossUpHi);
      u.uGrey.value.set(SCATTER_V1.greyMix, SCATTER_V1.greyGain);
      updateMossColour(u);
      /* the habitat lab's rock skirt follows the camera (docs/G13_HABITAT.md 4
       * H4b); this hook is exactly "the camera moved enough to stream new cells",
       * and the call is one test with the lab closed. */
      updateHabitatSkirtMask(camX, camZ);
    },
    report(a) {
      params.scatter.models = a.models.length;
      params.scatter.tris = a.tris.lod0 + a.tris.lod1;
      console.info(
        `[scatter] ${a.models.length} rocks (${a.manifest.resolution} maps), ` +
          `${a.tris.lod0}/${a.tris.lod1} tris per set`
      );
    }
  };
  applyRockOwnerSelector(spec);
  return spec;
}

/** SC1-S2 (planner 14:51): the stone's two forms are chosen by the owner (lod/owner.ts)
 * from the `rock` profile (lod/profiles.ts). This is the kind S1 described wrongly - it
 * has TWO forms and hands over at a POINT (`lodCrossfadeM: 0`), so the profile says
 * `transition: 'swap'` with `marginM: 0`, and the owner's hysteresis degenerates to the
 * plain threshold, which is what the stone does today (owner.test.ts pins both halves).
 * `stampedSelector` keeps `lodBuckets` for the buckets and falls back to it alone if the
 * id is wrong. */
function applyRockOwnerSelector(spec: VegKindSpec<RockAssets, ScatterMaterialSet>): void {
  spec.profileId = (): string => 'rock';
  spec.selectBuckets = stampedSelector('rock', lodBuckets); // lod 0 scan / 1 decimated scan
}

export function createScatterSystem(
  deps: SystemDeps,
  veg: VegPool | null = null,
  budget?: FrameBudget,
  backend: 'webgl' | 'webgpu' = 'webgl'
): System {
  /* the habitat lab wants a distance-to-rock field (docs/G13_HABITAT.md 4 H4);
   * a no-op unless the lab is open, so the shipped world never runs it. */
  armHabitatRockIndex(deps);
  let tslSet: ScatterTslSet | null = null;
  const spec = rockSpec(deps.params, backend, (m) => { tslSet = m as ScatterTslSet; });
  if (backend === 'webgpu') spec.afterUpdate = () => tslSet?.sync();
  const stream = new VegStreamSystem({ ...deps, veg, budget }, spec);
  /* CP1.3 (docs/realism/R1_light_shadow.md): the scanned stones are the world's first
   * shadow casters, and the first thing in this build that puts a dark shape on the ground.
   * Registered ONCE, at boot, behind `?real=1` and `REAL_V1.shadow.casters.rock`; the depth
   * material is made per main material and cached here for the life of the page (the shadow
   * pass swaps materials every frame, so the swap must not allocate), and the provider is the
   * stream's generator because cells stream in and out from under us. */
  if (realOn() && REAL_V1.shadow.casters.rock) {
    const depthCache = new Map<THREE.Material, THREE.Material>();
    /* WebGPU cannot compile the GLSL depth-only fragment; the NodeMaterial's
     * own graph is reused with colour writes off, so the shadow sees the same
     * silhouette and the same stone dissolve. */
    const depthFor = (m: THREE.Material): THREE.Material => {
      if (backend === 'webgl')
        return depthMaterialFor(m as THREE.ShaderMaterial,
          depthCache as Map<THREE.Material, THREE.ShaderMaterial>, SHADOW_DEPTH_FRAG, {});
      const dt = tslSet?.depthFor(m);
      if (dt) return dt;
      let d = depthCache.get(m);
      if (!d) { d = m.clone(); d.colorWrite = false; depthCache.set(m, d); }
      return d;
    };
    registerCaster({ provider: () => stream.drawMeshes(), depthFor, cascades: ALL_CASCADES });
  }
  return stream;
}
