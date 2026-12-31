/* siBoot.ts - FS2: the SI page's BUILD half, shared by siMain and the game's forest system.
 * Purpose: siMain used to own one long page-specific build (scene load -> accel -> GPU assets ->
 * render setup -> forest module -> TAA). The game needs the exact same forest pipeline, so the
 * build moves here and takes every switch as data in `opts` - no cfg, no URL, no window reads.
 * Inputs:an already-created GPUDevice plus data opts. Outputs: the scene, frame state, GPU assets,
 * render setup, forest module and TAA resources, all consumed unchanged by runRuntime/forestSystem.
 * Invariants: the sequence, arguments and log lines match siMain's old inline build byte-for-byte,
 * so the si_fs1 DEF/DENSE/NEEDLE plates stay bit-identical. How to change safely: add a new knob
 * to SiBootOpts and pass it from siMain; never import siConfig here. */
import { loadScene } from './sceneLoad';
import { buildGpuAssets } from './gpuAssets';
import { buildRenderSetup } from './renderSetup';
import { createSiForest, type SiForest } from './forestModule';
import { buildTaa } from './taaTargets';
import { TreeFade } from './treeFade';
import { makeFrameState } from './frameState';
import type { FrameState } from './frameState';

export interface SiBootOpts {
  device: GPUDevice;
  makeBuffer: (data: ArrayBufferView, usage: GPUBufferUsageFlags) => GPUBuffer;
  gpu: { ctx: GPUCanvasContext; format: GPUTextureFormat; hasTs: boolean };
  globals: (prev?: Float32Array) => Float32Array;
  sunViewProj: (centre: number[], radius: number, sun: number[]) => Float32Array;
  shaders: { src: string; forestSrc: string; forestCullSrc: string; mipSrc: string;
    taa: string; resolve: string; sharpen: string };
  result: Record<string, unknown>;
  say: (s: string) => void;
  sahDepth: number | null; forestN: number; forestNear: number;
  slot: boolean; labTrees: boolean; motion: boolean;
  hero: number | null; raster: boolean; shadowMap: boolean;
  camF: number[]; lod: number; meshDist: { small: number; medium: number; big: number };
  centreXZ?: [number, number]; groundY?: (x: number, z: number) => number; seaLevel?: number;
  slotK: number; searchM: number; atlas: string; woodForce: number;
  leafHalve: number; lamDist: boolean; lodBias: number;
  meshIn: number; meshKeep: number; live: boolean; fadeWalk: boolean;
  naniteView: number; noShmap: boolean; fcullpass: boolean; fdraw: boolean;
  renderW: number; renderH: number; width: number; height: number;
  taaOn: boolean; sunF: number[]; exposure: number; sharpness: number; debug: number;
  hostOutput?: boolean;
  /** X8 step 2: bake our .mtree into the atlas layers at boot instead of fetching PNGs. */
  bake?: { bakeSrc: string; variant: number };
  /** X8: one baked shape in all four SI atlas layers. */
  sharedAtlas?: boolean;
  /** X8 proof: fetch a different .mtree (our exported forest oak) from this URL. */
  mtreeUrl?: string;
  /** X8 I2: host-supplied stand boxes + tiny bounds JSON, instead of the 282k policy forest. */
  forestBoxes?: Float32Array;
  boundsUrl?: string;
  /** X8 I2c: per-tree row-major 3x4 xforms (12 floats) from the mesh stand's assignVariation. */
  forestXforms?: Float32Array;
  /** X8 diagnostic: grow the impostor raster proxy box by N metres. */
  forestBoxPad?: number;
  /** FS4: three-owned forest cascade depth textures (gpuTextureOf) to render into. */
  forestShadowMaps?: [GPUTexture, GPUTexture];
}

/** Pad the lab-tree metric arrays to S = 4*K slots (parked boxes stay faded out). */
function extendSlotArrays(s: number, nt: number, treeBox: number[][], trunkXZ: number[][],
  baseMD: number[], durMs: number[]): void {
  for (let k = nt; k < s; k++) {
    treeBox.push([1e7, 1e7, 1e7 + 1, 1e7 + 1, 1e7, 1e7 + 1]);
    trunkXZ.push([1e7, 1e7]);
    baseMD.push(baseMD[0] ?? 0);
    durMs.push(400);
  }
}

export async function bootSi(o: SiBootOpts): Promise<{
  scene: Awaited<ReturnType<typeof loadScene>>;
  state: FrameState;
  treeFade: TreeFade;
  assets: Awaited<ReturnType<typeof buildGpuAssets>>;
  rs: Awaited<ReturnType<typeof buildRenderSetup>>;
  forest: SiForest;
  taa: Awaited<ReturnType<typeof buildTaa>> | null;
  RASTER: boolean; HERO: number; H1: boolean; durMs: number[]; fIdTex: GPUTexture;
}> {
  const d = o.device;
  const scene = await loadScene({ sahDepth: o.sahDepth, forestN: o.forestN, forestNear: o.forestNear,
    slot: o.slot, labTrees: o.labTrees, motion: o.motion, hero: o.hero, raster: o.raster, shadowMap: o.shadowMap,
    camF: o.camF, lod: o.lod, meshDist: o.meshDist,
    ...(o.centreXZ ? { centreXZ: o.centreXZ } : {}),
    ...(o.groundY ? { groundY: o.groundY } : {}),
    ...(o.seaLevel !== undefined ? { seaLevel: o.seaLevel } : {}),
    ...(o.mtreeUrl ? { mtreeUrl: o.mtreeUrl } : {}),
    ...(o.forestBoxes ? { forestBoxes: o.forestBoxes } : {}),
    ...(o.forestXforms ? { forestXforms: o.forestXforms } : {}),
    ...(o.forestBoxPad ? { forestBoxPad: o.forestBoxPad } : {}),
    ...(o.boundsUrl ? { boundsUrl: o.boundsUrl } : {}),
    result: o.result, say: o.say });
  const { pack, A, crownR, treeBox, trunkXZ, baseMD, NT } = scene;
  const RASTER = o.slot || (o.raster && o.hero !== null && o.labTrees);
  const HERO = o.slot ? 2 : (o.hero ?? -1);
  const H1 = RASTER && o.shadowMap && o.labTrees;
  const rMin = Math.min(...crownR), rMax = Math.max(...crownR);
  const durMs = crownR.map((r) => Math.max(400, Math.min(600, 400 + 200 * (r - rMin) / Math.max(1e-6, rMax - rMin))));
  const SLOT_N = o.slotK * 4;
  extendSlotArrays(SLOT_N, NT, treeBox, trunkXZ, baseMD, durMs);
  const treeFade = new TreeFade(SLOT_N, { meshIn: o.meshIn, meshKeep: o.meshKeep, durMs,
    fadeBand: 3, live: o.live, fadeWalk: o.fadeWalk });
  const state = makeFrameState({ baseMD, treeA: treeFade.treeA, treeAT: treeFade.treeAT,
    treeAD: treeFade.treeAD, woodX: new Float32Array(0),
    woodSel: { perLevel: [0, 0, 0], drawnTris: 0, submittedTris: 0 } });
  (o.result as Record<string, unknown>).tlasBuilds = 1;
  o.say(`accel ${A.stats.parts} parts, leaf mesh ${pack.meshes.length - 1}`);
  const tAssets = performance.now();
  const assets = await buildGpuAssets({ device: d, makeBuffer: o.makeBuffer, mipSrc: o.shaders.mipSrc, atlasDir: o.atlas,
    pack, accel: A, raster: RASTER, hero: HERO, woodForce: o.woodForce,
    renderW: o.renderW, renderH: o.renderH, treeCount: NT, slotCount: SLOT_N,
    leafHalve: o.leafHalve, lamDist: o.lamDist, lodBias: o.lodBias, state, result: o.result,
    ...(o.bake ? { bake: o.bake } : {}), sharedAtlas: o.sharedAtlas === true });
  console.error('[FS2-BOOT]', JSON.stringify({ policySeatMs: Math.round(scene.policyMs),
    accelMs: Math.round(scene.accelMs), gpuAssetsMs: Math.round(performance.now() - tAssets),
    trees: scene.policyTreeCount }));
  const rs = await buildRenderSetup({ device: d, makeBuffer: o.makeBuffer, gpu: o.gpu,
    globals: o.globals, sunViewProj: o.sunViewProj,
    shaders: { src: o.shaders.src, forestSrc: o.shaders.forestSrc, forestCullSrc: o.shaders.forestCullSrc },
    result: o.result, pack, accel: A, tlasCw: assets.tlasCw, woodLod: assets.woodLod,
    buffers: assets.gb, atlas: { albedo: assets.atlasAlbedo, nd: assets.atlasND, vis: assets.atlasVis, samp: assets.samp },
    buffers2: { bLeafCfgU: assets.bLeafCfgU, bLeafCfgF: assets.bLeafCfgF, rankTex: assets.rankTex,
      bImps: assets.bImps, bPlants: assets.bPlants },
    renderW: o.renderW, renderH: o.renderH, slot: o.slot, hero: HERO, naniteView: o.naniteView,
    h1: H1, raster: RASTER, noShmap: o.noShmap, forestNear: o.forestNear,
    treeCount: NT, taaOn: o.taaOn, sunF: o.sunF,
    ...(o.hostOutput ? { hostOutput: true } : {}),
    ...(o.forestShadowMaps ? { forestShadowMaps: o.forestShadowMaps } : {}) });
  const forest = createSiForest(d, { slotOpts: o.slot && !o.labTrees && o.forestN > 0
    ? { device: d, instBuf: rs.bInst, slotBuf: rs.bSlotForest, instances: A.instances, seeds: A.seeds,
      forestRows: A.forestRows, forestBoxes: A.forestBoxes, treeOffsets: A.treeOffsets,
      treeBox, trunkXZ, treeCount: NT, k: o.slotK, searchM: o.searchM } : null,
    treeA: state.treeA, cull: rs.forestCull, encode: rs.forestEncode, sun: rs.forestSun,
    forestViewBuf: rs.bFView, forestCullBuf: rs.bFCullCam, height: o.renderH,
    forestCount: rs.FN, forestNear: o.forestNear, noCull: !o.fcullpass, skipDraw: !o.fdraw });
  const taa = o.taaOn ? await buildTaa({ device: d, renderW: o.renderW, renderH: o.renderH,
    width: o.width, height: o.height,
    shaders: { taa: o.shaders.taa, resolve: o.shaders.resolve, sharpen: o.shaders.sharpen },
    curTexView: rs.curTexView, globalsBuf: rs.bG, exposure: o.exposure,
    sharpness: o.sharpness, debug: o.debug }) : null;
  return { scene, state, treeFade, assets, rs, forest, taa, RASTER, HERO, H1, durMs, fIdTex: rs.fIdTex };
}
