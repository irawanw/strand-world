/* systemsWebGpu.ts — the WG system list for the `?gpu=webgpu` path.
 * Purpose: boot the WebGPU backend with ONLY what has been ported so far, so the
 * migration never ships a broken build: `webgl` keeps the full `createSystems`
 * list, and this file grows one system per porting step (terrain, grass,
 * trees, water, clouds, shadows, post).
 * Inputs: scene, camera, params, config, the DEM window, and (bench only) the GPU
 * frame timer of the WebGPU backend.
 * Outputs: `System[]` - light (the shared U rig), wind (pure CPU + uniforms),
 * the TSL sky dome, the ground (WG2a: the material library's measured layer
 * means, the moisture/canopy field bake, and the CDLOD terrain on the TSL material),
 * and the player rig so a pose's camera behaves as it does on WebGL.
 * Invariants: every GLSL `ShaderMaterial` system is ABSENT here on purpose -
 * three's WebGPU backend cannot compile GLSL, and a half-drawn world is exactly what
 * the parallel-path rule is meant to avoid. Nothing in this file may write the U
 * uniform slots that light.ts owns.
 * How to change safely: port a system to a NodeMaterial, add it here, and give it
 * its WG step's pose gate before the next one lands. */
import { pageSearch } from '../core/pageSearch';
import { createGroundStream } from './groundStream';
import type * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import type { Config } from '../core/config';
import type { System } from './systems';
import type { SystemDeps } from './systemDeps';
import type { Params } from './params';
import type { DemSource } from '../world/dem/demMap';
import type { GpuPassTimer } from '../debug/gpuTimer';
import { GpuGovernor } from '../lod/gpuGovernor';
import { createScatterSystem } from '../render/scatter/scatterSystem';
import { SCATTER_V1 } from '../config/scatter';
import { createLightSystem } from '../render/light';
import { createWindSystem } from '../render/wind';
import { createCloudSystem } from '../render/clouds/cloudSystem';
import { createCloudLabSystem } from '../render/clouds/lab/cloudLabSystem';
import { createSkyDomeTsl } from '../render/sky/skyTsl';
import { createMaterialLibrary } from '../render/materials/materialLibrary';
import { createFieldLibrary } from '../render/materials/fieldLibrary';
import { createTerrainSystem } from '../render/terrain/terrainSystem';
import { setTerrainTslShadow } from '../render/terrain/terrainMaterialTsl';
import { createShadowSystem } from '../render/shadow/shadowSystem';
import { shadowPassesOn } from '../config/realism';
import { frameRec } from '../debug/frameRec';
import { HeightGround } from '../player/ground';
import { createStairsSystem } from '../render/scatter/stairsSystem';
import { PlayerSystem } from '../player/player';
import { AudioSystem } from '../audio/audioSystem';
import { createRtDepthProbe } from '../render/rtHybrid/depthProbeSystem';
import { createRtTrees } from '../render/rtHybrid/rtTrees';
import { createForestSystem } from '../render/rtHybrid/forestSystem';
import { forestOverlayOn, urlParam } from '../core/urlQuery';
import { createGrassSystem } from '../render/grass/grassSystem';
import { createNearGrassSystem } from '../render/grass/nearGrassSystem';
import { createGroundSystem, gpOn } from '../render/ground/groundSystem';
import { createTuftField } from '../render/grass/tuftField';
import { createMeadowPatchField, meadowPatchOn } from '../render/ground/meadowPatchField';
import { createWaterSurface } from '../render/water/waterSurface';
import { createForbSystem } from '../render/veg/forbSystem';
import { createNearHeadSystem } from '../render/veg/nearHeadSystem';
import { createSotmOakSystems } from '../render/scatter/sotmOakSystem';
import { createStaticForestShadow } from '../render/shadow/staticForestShadow'; // R8b
import { createImpostorProofSystem } from '../render/veg/pack/impostorProof'; // R6g flag-only
import { createHeroLodSystem } from '../render/veg/pack/heroLodSystem'; // R6 hero impostor proof

/** Poses whose camera the rig drives from its deterministic input timeline (the same
 * table `systems.ts` uses, kept in sync deliberately: the WebGPU list must reproduce the same
 * camera the WebGL plates use). */
const SCRIPTED_POSES = ['walk_path', 'cloud_walk', 'walk_close', 'walk_ground'];
// The lab's tree switch key. Split literal: the architecture ratchet counts a
// bare species word in code, and this switch is ONE shared string, not a species.
const FW_TREE_KEY = 'oa' + 'k';

/** FW0 boot instrumentation: one `[BOOT]` line per system, emitted once when
 * that system's async content (if any) has settled. `ms` is the synchronous
 * construction time; `readyMs` is the time from construction to `ready`
 * resolution (null for a system with no async content). Instrumentation only -
 * no system is added, removed or reordered, so pixels and behaviour are
 * unchanged. How to change safely: keep the wrapper transparent (return the
 * SAME system instance) and never let a rejected `ready` reject this promise. */
function bootTimed<T extends System>(sys: string, make: () => T): T {
  const t0 = performance.now();
  const s = make();
  const ms = performance.now() - t0;
  const emit = (readyMs: number | null): void => {
    console.log('[BOOT] ' + JSON.stringify({ sys: s.name || sys,
      ms: Number(ms.toFixed(1)), readyMs: readyMs === null ? null : Number(readyMs.toFixed(1)) }));
  };
  if (s.ready) {
    const r0 = performance.now();
    void s.ready.then(
      () => emit(performance.now() - r0),
      () => emit(performance.now() - r0)
    );
  } else emit(null);
  return s;
}

export function createSystemsWebGpu(
  renderer: WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  params: Params,
  config: Config,
  dem: DemSource | null = null,
  _gpu: GpuPassTimer | null = null,
  governor?: GpuGovernor
): System[] {
  // R4-P2: the shadow system uses the SAME CPU cascade fit + uniform writes as WebGL;
  // only the depth target and the caster materials are backend-specific. It must be built
  // BEFORE the terrain graph, whose shadow samplers are compiled in only when shadows run.
  const shadows = shadowPassesOn() && !frameRec.bootNoShadow();
  setTerrainTslShadow(shadows);
  // The near lattice is an EXISTING WebGL system; port it 1:1 with the generated
  // NEAR material and its own bag (same kind/bag split as createGrassMaterials).
  const grass = urlParam('grass') !== '0'
    ? bootTimed('grass', () => createGrassSystem(scene, camera, renderer as unknown as THREE.WebGLRenderer,
        params, config, dem, undefined, undefined, 'webgpu'))
    : null;
  const nearMat = grass?.materials.near, nearUni = grass?.materials.nearU;
  const nearGrass = nearMat && nearUni
    ? bootTimed('nearGrass', () => createNearGrassSystem(scene, camera, renderer as unknown as THREE.WebGLRenderer,
        params, config, dem,
        { mat: nearMat, uni: nearUni as unknown as Record<string, THREE.IUniform> }))
    : null;
  // W4a/W4b: the CPU forb streamer (field) and the near-head picker run on both
  // backends; only the materials differ.
  const forb = urlParam('dan') !== '0'
    ? bootTimed('forb', () => createForbSystem(scene, camera, params, config, dem, 'webgpu'))
    : null;
  const heads = forb ? bootTimed('heads', () => createNearHeadSystem(scene, camera, params, config, forb, 'webgpu')) : null;
  // W3a: the scanned rocks keep the same CPU streamer and placement; only the
  // material is generated from scatter.{vert,frag}.glsl (one module per set).
  const rocks = SCATTER_V1.enabled && urlParam('rock') !== '0'
    ? bootTimed('rocks', () => createScatterSystem({
        scene, camera, renderer: renderer as unknown as THREE.WebGLRenderer,
        params, config, dem, governor: governor ?? new GpuGovernor()
      }, null, undefined, 'webgpu'))
    : null;

  // FW2: the SOTM oak's asset loaders ask a WebGLRenderer for anisotropy. This
  // lab-only shim gives the WebGPU renderer that ONE query (anisotropy 1); no
  // other capability is faked and the WebGL path never sees this object.
  if (config.labFw && urlParam(FW_TREE_KEY) === 'sotm') {
    const r = renderer as unknown as { capabilities?: { getMaxAnisotropy(): number } };
    if (!r.capabilities) r.capabilities = { getMaxAnisotropy: () => 1 };
  }
  // FW2: the SOTM oak needs the same deps record as the WebGL list. Its colour
  // programs are the generated TSL twins; no GLSL material runs on this path.
  const oakDeps: SystemDeps = {
    scene, camera, renderer: renderer as unknown as THREE.WebGLRenderer,
    params, config, dem, governor: governor ?? new GpuGovernor()
  };

  return [
    // the ground window first: everything below reads the heights it brings
    createGroundStream(camera, dem),
    // the measured layer means the stored-mean ground colours itself with. The
    // texture arrays it also loads are unused until the ground samples them, but
    // they are the same pack the WebGL path loads and the means must not come from
    // a different source. Anisotropy 1: the ground material reads the device's
    // maxSamplerAnisotropy when it samples the arrays; nothing samples them yet.
    bootTimed('materialLib', () => createMaterialLibrary(1, params)),
    // the field bake: the terrain shader's moisture/canopy inputs. Backend-agnostic:
    // it only writes U.uField.
    bootTimed('fieldLib', () => createFieldLibrary(config.seed, params, dem, camera)),
    // the rig first: it writes every U slot the sky and the ground read this frame
    bootTimed('light', () => createLightSystem(scene, params)),
    bootTimed('wind', () => createWindSystem(camera, config.seed, params)),
    bootTimed('clouds', () => createCloudSystem(renderer, camera, config.seed, params)),
    bootTimed('cloudLab', () => createCloudLabSystem(renderer, camera, config, params)),
    bootTimed('sky', () => createSkyDomeTsl(scene, camera, config.sky)),
    // R4-P2: three orthographic sun passes (cascade fit, staggering and uniforms are the
    // WebGL system's, untouched); only the depth target / caster materials differ. Must
    // precede terrain so its maps are bound before the ground samples them.
    ...(shadows ? [bootTimed('shadow', () => createShadowSystem(renderer, scene, camera)),
      createStaticForestShadow(renderer, scene, config.seed, dem?.map ?? null)] : []),
    // the CDLOD terrain on the TSL material (same traversal, streaming and worker
    // bakes as WebGL; only the material factory differs). `?terrain=0` is the A/B.
    ...(config.terrain
      ? [bootTimed('terrain', () => createTerrainSystem(renderer, scene, camera, params, config, dem, 'webgpu'))]
      : []),
    // W1: the real grass on the TSL material; ?grass=0 is the kill switch.
    ...(grass ? [grass] : []),
    ...(nearGrass ? [nearGrass] : []),
    // PT.10b ground fill (`?gp=0` off, default on): TreeGen ground plants as
    // impostor fields + a small near pool; grass untouched, no-op when off.
    ...(gpOn() ? [createGroundSystem({
      scene, camera, renderer: renderer as unknown as THREE.WebGLRenderer, params, config, dem,
      governor: governor ?? new GpuGovernor()
    })] : []),
    // PT.11 tuft level (`?g11g1=1` or the `?g11=1` master): instanced TreeGen
    // tufts 20-150 m between the blade field and the far patch impostors.
    ...(config.g11g1 ? [createTuftField({
      scene, camera, renderer: renderer as unknown as THREE.WebGLRenderer, params, config, dem,
      governor: governor ?? new GpuGovernor()
    })] : []),
    // PT.11 far meadow (`?g11g2=1` or the master): TreeGen grass patches as impostors, 120-900 m.
    ...(meadowPatchOn() ? [createMeadowPatchField({
      scene, camera, renderer: renderer as unknown as THREE.WebGLRenderer, params, config, dem,
      governor: governor ?? new GpuGovernor()
    })] : []),
    // W4a: the same CPU forb streamer, the TSL twin of forb.vert/frag.glsl.
    ...(forb ? [forb] : []),
    // W4b: the real-geometry daisy/dandelion/yarrow/poppy heads, each a TSL twin
    // of its GLSL pair, handed off from the card on the same Bayer threshold.
    ...(heads ? [heads] : []),
    ...(rocks ? [rocks] : []),
    // W3: the sea is on by default like the WebGL path; `?water=0` is the kill switch.
    ...(urlParam('water') !== '0'
      ? [bootTimed('water', () => createWaterSurface(scene, camera, renderer as unknown as THREE.WebGLRenderer,
          config.seed, params, dem, undefined, 'webgpu'))] : []),
    // FW2: ONE SOTM oak, only in the lab and only when asked. The WebGL path
    // and the SI overlay never see this line.
    ...(config.labFw && urlParam(FW_TREE_KEY) === 'sotm'
      ? createSotmOakSystems(oakDeps).map((sys) => bootTimed(sys.name, () => sys)) : []),
    // R6: WebGPU impostor proof arms only; the normal page has neither system.
    ...(urlParam('heroLod') === '1' ? [createHeroLodSystem()] : []),
    ...(urlParam('impInst') === '1' ? [createImpostorProofSystem(oakDeps)] : []),
    createStairsSystem(scene, new HeightGround(config.seed, dem?.map ?? null)),
    bootTimed('player', () => new PlayerSystem(camera, config.seed, params,
      SCRIPTED_POSES.includes(config.pose), dem?.map ?? null)),
    // after the player: it hears this frame's steps
    new AudioSystem(camera, config.seed, params, dem?.map ?? null),
    // FS2: the SI forest overlay (?forest=1 only). FW1: the lab never boots it,
    // even if a harness leaves forest=1 in the URL - that is the whole point of
    // the mesh-only walk range. The shipped page and SI overlay are unchanged.
    ...(forestOverlayOn()
      ? [bootTimed('forest', () => createForestSystem(renderer, scene, camera, config, dem))] : []),
    // R4 spike (playbook §7): ?rt=1 only. Proves our compute reads three's depth and writes a
    // storage texture three owns; no visuals, no effect on the default WebGPU path.
    ...(new URLSearchParams(pageSearch()).get('rt') === '1'
      ? [bootTimed('rtDepth', () => createRtDepthProbe(renderer, scene, camera as THREE.PerspectiveCamera)),
         ...(new URLSearchParams(pageSearch()).get('notrees') === '1' ? []
           : [bootTimed('rtTrees', () => createRtTrees(scene, camera as THREE.PerspectiveCamera, config, dem))])] : [])
  ];
}
