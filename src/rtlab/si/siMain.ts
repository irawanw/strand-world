/* siMain.ts - P2 page: SmartImposter's flags/camera/globals exactly, our P2 WGSL kernel.
 * URL: ?cam=x,y,z,yaw,pitch &frames=N &debug=N &lod=M &size=WxH &sun=az,el &ao=N &ss=S
 * The camera basis and Globals are verbatim from main.rs 234-239 and 634-680. Output is
 * the tonemapped PNG plate (__SI.plate) so it can be compared pixel-for-pixel with SI.
 * Mesh path only (--lod 400); raw plates stay on the 3060. */
import { initGpu, GpuTimer } from '../gpu';
import { setSahMaxDepth } from '../bvhSah';
import { encodeCwbvh } from './cwbvh';
import impSrc from '../shaders/si/impostor.wgsl?raw';
import mipSrc from '../shaders/si/mipTex.wgsl?raw';
import bakeSrc from '../shaders/si/bake.wgsl?raw'; // X8 step 2: bake our .mtree at boot
import taaSrc from '../shaders/si/taa.wgsl?raw';
import resolveSrc from '../shaders/si/resolve.wgsl?raw';
import sharpenSrc from '../shaders/si/sharpen.wgsl?raw';
import src0 from '../shaders/si/siMain.wgsl?raw';
import forestSrc0 from '../shaders/si/forestRaster.wgsl?raw';
import forestCullSrc from '../shaders/si/forestCull.wgsl?raw';
import cameraSrc from '../shaders/si/camera.wgsl?raw';
import forestSunSrc from '../shaders/si/forestSun.wgsl?raw';
import impShadeSrc from '../shaders/si/impostorShade.wgsl?raw';
import { slotInstSrc, withSlotN } from './slotShader';
import { cfg } from './siConfig';
// MS2F: S = 4*FSLOT_K slots; bake the count into slotInst.wgsl and forestRaster.wgsl.
const SLOT_N = cfg.FSLOT_K * 4;
// R2: one camera projection + one primary ray, included in every module that needs them.
const src = src0.replace('// __CAMERA_FUNCTIONS__', cameraSrc + '\n' + forestSunSrc) + '\n' + impSrc + '\n' + impShadeSrc + '\n' + slotInstSrc(SLOT_N);
const forestSrc = withSlotN(forestSrc0.replace('// __IMPOSTOR_FUNCTIONS__', impSrc)
  .replace('// __CAMERA_FUNCTIONS__', cameraSrc), SLOT_N);
import { readMtree } from './mtree';
import { makePolicyScene } from '../scene';
import { buildAccel, blasKey } from './accel';
import { cacheGet, cachePut, hashArrays } from './buildCache';
import { CLUSTER_CFG } from './clusterLod';
import type { Bvh } from '../bvh';
import { buildWoodLod, WOOD_LOD_VERSION, type WoodLodData } from './woodLod';
import { impConstants, impostorStages } from './siConfig';
import { viewProjFromGlobals, frustumPlanesFromGlobals } from './camera';
import { createForestPass } from './forestPass';
import heroRasterSrc from '../shaders/si/heroRaster.wgsl?raw';
import { createHeroRaster } from './heroRaster';
import { loadAtlases } from './atlas';
import { loadScene } from './sceneLoad';
import { buildLeafRank, logLeafRankCheck } from './leafRank';
import { packImpRecords } from './impRecords';
import { buildGpuBuffers } from './gpuBuffers';
import { buildMainPipeline } from './mainPipeline';
import { selectWoodLevels, type WoodSelectOptions } from './woodSelect';
import { makeEncoder } from './frameEncode';
import { resolveAndSharpen, readPlate, type TaaResources } from './taaResolve';
import { createSunShadow } from './sunShadow';
import { TreeFade } from './treeFade';
import { CameraInput, setupLiveView } from './liveLoop';
import { updateGuard, type GuardState } from './liveGuard';
import { formatHud } from './liveHud';
import { runWalkPath } from './motionBench';
import { runLegacyAsync } from './legacyAccum';
import { runPickPath } from './pickPath';
import { runSlotBench } from './slotBench';
import { probeOcc } from './occStat';
import { makeFrameState } from './frameState';
import { updateFade } from './fadeState';
import { pickSlot as pickSlotFn, type PickScene } from './slotPicker';
import { buildMainBindGroup } from './mainBindings';
import { buildTaa, type TaaTargets } from './taaTargets';
import { buildRasterPasses } from './rasterSetup';
import { makeStep } from './frameStep';
import { runLive } from './liveRunner';
import { runPlateModes } from './platePlan';
import { buildGpuAssets } from './gpuAssets';
import { buildRenderSetup } from './renderSetup';
import { runRuntime } from './runRuntime';
import { bootSi } from './siBoot';

// R1: every query value is parsed once in siConfig.ts. The names below are the local aliases
// the rest of this file already used, so no behaviour (and no pixel) changes.
// Default start = far view of all 4 trees at human eye height (1.7 m, flat ground y = 0).
const EYE = 1.7;
const {
  cam: camF, SLOT, FADE_FORCE, LEAF_HALVE, WOOD_LOD_FORCE, NANITE_VIEW, LAM_DIST_TREE, LOD_BIAS,
  MESH_IN, MESH_KEEP, MOTION, MOTION_N, MOTION_STEP, frames, debug, FOREST_N, FOREST_NEAR,
  lod, size, sunF, aoRays, exposure, taaOn, ss, sharpness,
} = cfg;
const CAM_Z0 = camF[2]!;
// C1.2: budget config (metres). Slot = nearest tree whose horizontal trunk distance is inside
// its size band. One tree is the default budget; nothing here changes rendering yet.
// C1.6: one tree becomes the real mesh only when the camera is <= 4 m from its trunk AND
// facing it (or under its crown); a 2 m fade band (4->6 m) keeps the switch pop-free.
const BUDGET_CFG = { meshDist: { small: 12, medium: 12, big: 12 }, hysteresis: 1,
  fadeBand: 3, fadeMs: 800, coneSlackDeg: 15, keepSlackDeg: 30, underCrownFrac: 0.5,
  budget: cfg.budget,
  fpsGuard: { highMs: 25, lowMs: 20, window: 30, intervalMs: 500, minScale: 0.3, stepDown: 0.9, stepUp: 1.02, growCooldownMs: 3000 } };
const W = size[0]!, H = size[1]!;
// P5 target 1: SI's --dlss off path (TAA + 1.5x supersample resolve + CAS 0.5). Opt-in ?taa=1
// keeps every legacy P2-P4 gate byte-identical. SI render_extent = round(display_extent * ss).
const RW = taaOn ? Math.max(1, Math.round(W * ss)) : W;
const RH = taaOn ? Math.max(1, Math.round(H * ss)) : H;
const result: Record<string, unknown> = { done: false };
(window as unknown as Record<string, unknown>).__SI = result;
const say = (s: string): void => { (document.getElementById('out')!).textContent = s; console.log('[SI]', s); };

function norm(v: number[]): number[] { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); }
function cross(a: number[], b: number[]): number[] { return [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!]; }
function dot3(a: number[], b: number[]): number { return a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!; }
function matMul(a: Float32Array, b: Float32Array): Float32Array {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
    o[c * 4 + r] = a[r]! * b[c * 4]! + a[4 + r]! * b[c * 4 + 1]! + a[8 + r]! * b[c * 4 + 2]! + a[12 + r]! * b[c * 4 + 3]!;
  return o;
}
/** WebGPU ortho (depth 0..1) + lookAt, column-major, framing the hero for its sun shadow map. */
function sunViewProj(centre: number[], radius: number, sun: number[]): Float32Array {
  const z = sun.slice(); // sun direction = view +z (camera sits up-sun looking toward the tree)
  const x = norm(cross([0, 1, 0], z)), y = cross(z, x);
  const eye = centre.map((c, k) => c + z[k]! * radius * 3);
  const view = new Float32Array([x[0]!, y[0]!, z[0]!, 0, x[1]!, y[1]!, z[1]!, 0, x[2]!, y[2]!, z[2]!, 0,
    -dot3(x, eye), -dot3(y, eye), -dot3(z, eye), 1]);
  const n = 0.1, f = radius * 7, r = radius;
  const proj = new Float32Array([1 / r, 0, 0, 0, 0, 1 / r, 0, 0, 0, 0, 1 / (n - f), 0, 0, 0, n / (n - f), 1]);
  return matMul(proj, view);
}

function globals(prev?: Float32Array): Float32Array {
  const yaw = camF[3]! * Math.PI / 180, pitch = camF[4]! * Math.PI / 180;
  const fwd = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
  const right = norm(cross(fwd, [0, 1, 0])), up = cross(right, fwd);
  // Aspect is the DISPLAY aspect (SI cam_now: right.w = tanHalf*aspect). Ray spread comes from
  // the render height (SI cam_fwd.w = 2*tanHalf/rh), which is RH when supersampling.
  const tanHalf = Math.tan(30 * Math.PI / 180), aspect = W / H;
  const az = sunF[0]! * Math.PI / 180, el = sunF[1]! * Math.PI / 180;
  const sun = norm([Math.cos(el) * Math.sin(az), Math.sin(el), -Math.cos(el) * Math.cos(az)]);
  const g = new Float32Array(18 * 4); // FS3: +2 host-light vec4s (zero on the SI page)
  const set = (o: number, v: number[]): void => { g.set(v, o * 4); };
  set(0, [camF[0]!, camF[1]!, camF[2]!, lod]); set(1, [...right, tanHalf * aspect]);
  set(2, [...up, tanHalf]); set(3, [...fwd, 2 * tanHalf / RH]);
  set(4, [...sun, 4.6]); set(5, [0, 0, exposure, 4]);
  new Uint32Array(g.buffer).set([0, debug, 0, aoRays], 6 * 4);
  set(7, [12, 100, 24, 4]);
  // prev* = previous frame's basis for TAA reprojection; still camera => identical to now.
  if (prev) { g.set(prev.slice(0, 16), 32); } else { g.set(g.slice(0, 16), 32); }
  set(12, [1, 8000, 0, 0]); set(13, [0, 0, 0, 0]);
  return g;
}
function aces(x: number): number { return Math.min(1, Math.max(0, (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14))); }
function tonemap(hdr: Float32Array, count: number): string {
  const bytes = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    for (let k = 0; k < 3; k++) {
      const v = hdr[i * 4 + k]! / count;
      const c = debug !== 0 ? Math.min(1, Math.max(0, v)) : Math.pow(aces(v * exposure), 1 / 2.2);
      bytes[i * 4 + k] = Math.round(c * 255);
    }
    bytes[i * 4 + 3] = 255;
  }
  let s = ''; for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]!);
  return btoa(s);
}

async function main(): Promise<void> {
  const gpu = await initGpu(document.getElementById('c') as HTMLCanvasElement);
  const d = gpu.device;
  // C1.4c: surface device loss / uncaptured GPU errors in the headless console + result.
  d.lost.then((info) => { console.error('[DEVICE LOST]', info.reason, info.message); (result as Record<string, unknown>).deviceLost = info.message; }).catch(() => {});
  d.addEventListener?.('uncapturederror', ((e: Event) => { const msg = (e as { error?: Error }).error?.message ?? String(e);
    console.error('[UNCAPTURED]', msg); (result as Record<string, unknown>).uncaptured = msg; }) as EventListener);
  console.log('[SI] stage const mk = (data:');
  const mk = (data: ArrayBufferView, usage: GPUBufferUsageFlags): GPUBuffer => {
    const b = d.createBuffer({ size: Math.max(16, Math.ceil(data.byteLength / 4) * 4), usage: usage | GPUBufferUsage.COPY_DST });
    d.queue.writeBuffer(b, 0, data.buffer as ArrayBuffer, data.byteOffset, data.byteLength); return b;
  };
  // FS2: ONE shared build for the SI page and the game's forest system (siBoot.ts).
  const X8Q = new URLSearchParams(location.search);
  const NOSHMAP = cfg.NOSHMAP; const OCCSTAT = cfg.OCCSTAT;
  const SLOTS_MULTI = cfg.SLOTS_MULTI; const FADE_WALK = cfg.FADE_WALK;
  const boot = await bootSi({ device: d, makeBuffer: mk, gpu, globals, sunViewProj,
    shaders: { src, forestSrc, forestCullSrc, mipSrc, taa: taaSrc, resolve: resolveSrc, sharpen: sharpenSrc },
    result, say, sahDepth: cfg.sahDepth, forestN: FOREST_N, forestNear: FOREST_NEAR,
    slot: SLOT, labTrees: cfg.labTrees, motion: MOTION, hero: cfg.hero, raster: cfg.raster, shadowMap: cfg.shadowMap,
    camF, lod, meshDist: BUDGET_CFG.meshDist, slotK: cfg.FSLOT_K, searchM: MESH_KEEP + 2,
    atlas: cfg.atlas, woodForce: WOOD_LOD_FORCE, leafHalve: LEAF_HALVE, lamDist: LAM_DIST_TREE,
    lodBias: LOD_BIAS, meshIn: MESH_IN, meshKeep: MESH_KEEP, live: cfg.live, fadeWalk: FADE_WALK,
    naniteView: NANITE_VIEW, noShmap: NOSHMAP, fcullpass: cfg.fcullpass, fdraw: cfg.fdraw,
    renderW: RW, renderH: RH, width: W, height: H, taaOn, sunF, exposure, sharpness, debug,
    ...(X8Q.get('bake') === '1' ? { bake: { bakeSrc, variant: 0 } } : {}),
    ...(X8Q.get('mtree') ? { mtreeUrl: X8Q.get('mtree')! } : {}),
    sharedAtlas: X8Q.get('sharedatlas') === '1' });
  const { scene, state, treeFade, assets, rs, forest, taa, RASTER, HERO } = boot;
  const { pack, A, treeHeight, trunkXZ, treeBox, boxDist, treeSize, baseMD, NT } = scene;
  const { gNodeData, origVertCount, woodLod, WOOD_LOD_ON, bAcc, bWoodLodX, bPlants, bLeafCfgF } = assets;
  const { bG, g0, pipe, visTex, LIVE, GUARD, hudTimer, hudMs, gpuSamples,
    SHADOW_EVERY, heroPartOffset, bVisCfg, bFade, bTreeFade, bSlotTree, bPlanes, bCountsCull,
    cullGroups, cullTrisPerInst, rasterEncode, passCounts, shadowEncode, FN, bFView, bFCullCam,
    forestCull, forestEncode, forestSun, bg, p5ModeBuf, curTexView } = rs;
  const guardState: GuardState = { guardAt: 0, lastShrinkMs: -1e9, meshScale: 1 };
  const pickScene: PickScene = { trunkXZ, boxDist, budget: BUDGET_CFG, width: W, height: H };
  const pickSlot = (cam: number[]): void => pickSlotFn(state, cam, pickScene);
  console.error('[SI] budget cfg', JSON.stringify({ sizes: treeSize, md: state.treeMD, budget: BUDGET_CFG.budget }));
  console.error('[SI] depths', JSON.stringify(A.stats));
  console.log('[SI] stage say(`tracing ${frames}'); say(`tracing ${frames} frame(s) ${W}x${H}…`);
  // M6e: per-frame closures and all run modes live in runRuntime.ts.
  const rt = await runRuntime({ device: d, gpu, globals, tonemap, say, result,
    width: W, height: H, renderW: RW, renderH: RH, camF, eye: EYE, camZ0: CAM_Z0,
    sunF, debug, aoRays, frames, ss, lod, treeSize, taaOn, taa,
    liveFlag: LIVE, guardFlag: GUARD, slot: SLOT, slotsMulti: SLOTS_MULTI,
    naniteView: NANITE_VIEW, fadeForce: FADE_FORCE, lamDistTree: LAM_DIST_TREE,
    woodOn: WOOD_LOD_ON, woodForce: WOOD_LOD_FORCE, woodLod,
    noShmap: NOSHMAP, shadowEvery: SHADOW_EVERY, forestNear: FOREST_NEAR, forestCount: FN,
    hero: HERO, heroPartOffset, motion: MOTION, motionN: MOTION_N, motionStep: MOTION_STEP,
    budget: BUDGET_CFG, state, guardState, baseMD, treeFade, boxDist, pickScene, pickSlot,
    forest, pack, accel: A,
    buffers: { bAcc, bG, bWoodLodX, bPlants, bSlotTree, bLeafCfgF, bFade, bTreeFade, p5ModeBuf },
    passes: { bPlanes, bCountsCull, bVisCfg, bFView, bFCullCam, pipe, bg, cullGroups,
      cullTrisPerInst, passCounts, shadowEncode, rasterEncode, forestCull, forestEncode, forestSun, forestSlots: forest.slots },
    timer: hudTimer, hudMs, gpuSamples, origVertCount, origTreeCount: NT });
  const { t0, cpuAcc, stepMs, plate, hdrCenter, hdrCorner, motionPlates } = rt;
  if (OCCSTAT && RASTER) {
    await probeOcc({ device: d, visTex, width: RW, height: RH,
      instances: A.instances, heroByMesh: A.heroByMesh, triCount: gNodeData.triCount, result });
  }
  (result as Record<string, unknown>).cpuAcc = cpuAcc;
  console.error('[C10A] cpuAcc', JSON.stringify(cpuAcc));
  if (cfg.pickPath) {
    const ti = treeHeight.indexOf(Math.max(...treeHeight));
    runPickPath({ treeOffset: A.treeOffsets[ti]!, camF, pickSlot,
      slot: () => state.budgetSlot, dist: () => state.budgetDist, meshDist: () => state.budgetMD,
      sizes: treeSize, result });
  }
  const dispatchMs = performance.now() - t0;
  Object.assign(result, { done: true, W, H, plate, frames, budget: { slot: state.budgetSlot, dist: state.budgetDist, meshDist: state.budgetMD }, debug, lod, parts: A.stats.parts,
    hdrCenter, hdrCorner, stepMs, renderSize: [RW, RH], taa: taaOn, ss, sharpness,
    motionPlates: (MOTION || cfg.slotPath || cfg.fadePath || cfg.walkPath || cfg.fswalk) ? motionPlates : undefined, motionN: (MOTION || cfg.slotPath || cfg.fadePath || cfg.walkPath || cfg.fswalk) ? motionPlates.length : 0,
    dispatchMs, msPerFrame: dispatchMs / frames, staticCount: A.staticCount,
    globalsDbg: [...new Uint32Array(g0.buffer).slice(24, 28)], szDbg: [W, H, pack.meshes.length - 1, A.boxes.length / 8], gFwd: [...g0.slice(12, 16)], gRight: [...g0.slice(4, 8)] });
  say('DONE');
}
main().catch((e: unknown) => { result.error = String((e as Error)?.stack || e).slice(0, 600); say('ERROR ' + String(e).slice(0, 200)); });
