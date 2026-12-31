// renderSetup.ts - M6d: all GPU render resources built once after the assets exist: the trace
// pipeline, the two uniform buffers, the raster passes, the forest pass and the main bind group.
// Returns one object; the caller never assembles these bindings by hand.

import { FOREST_SHADOW_V1 } from '../../config/forestShadow';
import { GpuTimer } from '../gpu';
import { cfg, impConstants } from './siConfig';
import { buildMainPipeline } from './mainPipeline';
import { createForestPass } from './forestPass';
import { createForestSunPass } from './forestSunPass';
import { withSlotRows } from './forestSlots';
import { buildRasterPasses } from './rasterSetup';
import { buildMainBindGroup } from './mainBindings';
import cameraSrc from '../shaders/si/camera.wgsl?raw';
import heroRasterSrc from '../shaders/si/heroRaster.wgsl?raw';
import type { buildAccel } from './accel';
import type { Cwbvh } from './cwbvh';
import type { WoodLodData } from './woodLod';
import type { GpuBuffers } from './gpuBuffers';

export interface SetupCtx {
  device: GPUDevice;
  makeBuffer: (data: ArrayBufferView, usage: GPUBufferUsageFlags) => GPUBuffer;
  gpu: { hasTs: boolean };
  globals: () => Float32Array;
  sunViewProj: (centre: number[], radius: number, sun: number[]) => Float32Array;
  shaders: { src: string; forestSrc: string; forestCullSrc: string };
  result: Record<string, unknown>;
  pack: import('./mtree').MtreePack;
  accel: ReturnType<typeof buildAccel>;
  tlasCw: Cwbvh;
  woodLod: WoodLodData | null;
  buffers: GpuBuffers;
  atlas: { albedo: GPUTexture; nd: GPUTexture; vis: GPUTexture; samp: GPUSampler };
  buffers2: { bLeafCfgU: GPUBuffer; bLeafCfgF: GPUBuffer; rankTex: GPUTexture; bImps: GPUBuffer; bPlants: GPUBuffer };
  renderW: number; renderH: number;
  slot: boolean; hero: number; naniteView: number; h1: boolean; raster: boolean;
  noShmap: boolean; forestNear: number; treeCount: number; taaOn: boolean;
  sunF: number[];
  hostOutput?: boolean;
  forestShadowMaps?: [GPUTexture, GPUTexture];
}

/** World AABB [minX,minY,minZ,maxX,maxY,maxZ] of 8-float tree boxes [mn xyz, _, mx xyz, _]. */
function boxesBounds(b: Float32Array): number[] {
  const r = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 7 < b.length; i += 8) {
    for (let k = 0; k < 3; k++) { r[k] = Math.min(r[k]!, b[i + k]!); r[3 + k] = Math.max(r[3 + k]!, b[i + 4 + k]!); }
  }
  return b.length >= 8 ? r : [0, 0, 0, 0, 0, 0];
}

export async function buildRenderSetup(o: SetupCtx) {
  const { device: d, makeBuffer: mk, gpu, globals, sunViewProj, shaders, result,
    pack, accel: A, tlasCw, woodLod, buffers: gb, atlas, buffers2,
    renderW: RW, renderH: RH, slot: SLOT, hero: HERO, naniteView: NANITE_VIEW,
    h1: H1, raster: RASTER, noShmap: NOSHMAP, forestNear: FOREST_NEAR,
    treeCount: NT, taaOn, sunF } = o;
  const { gNodeData, origVertCount, extT, bAcc, bNodes, bBoxes, bVerts, bIdx,
    bVisMeta, bWoodLodX, slotData } = gb;
  const { albedo: atlasAlbedo, nd: atlasND, vis: atlasVis, samp } = atlas;
  const { bLeafCfgU, bLeafCfgF, rankTex, bImps, bPlants } = buffers2;
  const bNrms = mk(A.normals, GPUBufferUsage.STORAGE);
  const bInst = mk(withSlotRows(A.instances, cfg.FSLOT_K * 4), GPUBufferUsage.STORAGE), bMesh = mk(A.meshInfo, GPUBufferUsage.STORAGE);
  const bTlNodes = mk(tlasCw.nodes, GPUBufferUsage.STORAGE), bSeeds = mk(A.seeds, GPUBufferUsage.STORAGE);
  const bG = d.createBuffer({ size: 288, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }); // FS3: 18 vec4
  const g0 = globals(); d.queue.writeBuffer(bG, 0, g0.buffer as ArrayBuffer);
  const bSz = mk(new Uint32Array([RW, RH, pack.meshes.length - 1, A.boxes.length / 8]), GPUBufferUsage.UNIFORM);
  const bInfo = mk(new Uint32Array([A.staticCount, 0, 0, 0]), GPUBufferUsage.UNIFORM);
  const mainConstants = { TRACE_ONLY: cfg.traceOnly ? 1 : 0, PROBE: cfg.probe, RASTER: H1 ? 1 : 0,
    FOREST_ON: A.forestRows.length > 0 && cfg.fcomp ? 1 : 0, FSUN: cfg.fsun ? 1 : 0, DBG_FMISS: cfg.fmiss,
    FOREST_NEAR: FOREST_NEAR > 0 ? FOREST_NEAR : 1.0e9, SELF_BIAS: cfg.sbias,
    SUN_BIAS_M: FOREST_SHADOW_V1.biasM, SUN_BIAS_TEXELS: FOREST_SHADOW_V1.biasTexels,
    ...impConstants(cfg, cfg.dsteps) };
  const { module, pipe } = await buildMainPipeline(d, shaders.src, mainConstants);
  const bufs: Array<[number, GPUBuffer]> = [[1, bAcc], [2, bNodes], [3, bBoxes], [4, bVerts], [5, bIdx],
    [6, bInst], [7, bMesh], [8, bTlNodes], [9, bG], [10, bSeeds], [11, bSz], [12, bNrms], [14, bInfo]];
  const visTex = d.createTexture({ size: RASTER ? [RW, RH] : [1, 1], format: 'rg32uint',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
  const LIVE = cfg.live, GUARD = cfg.guard;
  const hudTimer = LIVE && gpu.hasTs ? new GpuTimer(d, 12) : null;
  const hudMs: Record<string, number> = { raster: 0, vis: 0, shadow: 0, trace: 0, resolve: 0 };
  const gpuSamples: number[] = []; // C2.2: live fps guard samples
  result.hudMs = hudMs;
  const SHADOW_EVERY = cfg.SHADOW_EVERY, SUN_RES = H1 ? 2048 : 1;
  const heroPartOffset = HERO >= 0 ? pack.trees.slice(0, HERO).reduce((n, t) => n + t.parts.length, 0) : 0;
  const rp = buildRasterPasses({ device: d, makeBuffer: mk,
    renderW: RW, renderH: RH, slot: SLOT, hero: HERO, nanite: NANITE_VIEW,
    origVertCount, raster: RASTER, noShadowMap: NOSHMAP, woodLod: woodLod as never,
    sunRes: SUN_RES, sunF, treeCount: NT, heroPartOffset, meshCount: pack.meshes.length,
    accel: A, nodeData: gNodeData, slotData, extT,
    verts: bVerts, instances: bInst, globalsBuf: bG,
    leafCfgU: bLeafCfgU, leafCfgF: bLeafCfgF, visMeta: bVisMeta, woodLodX: bWoodLodX,
    rankTex, visTex, cameraSrc, visShader: heroRasterSrc, sunViewProj, result });
  const { bVisCfg, bVisWH, bFade, bTreeFade, bSlotTree, list, treeShadowDraws,
    bPlanes, bCountsCull, cullGroups, cullTrisPerInst, rasterEncode, passCounts } = rp;
  const sunShadowTex = rp.sunShadowTex, shadowEncode = rp.shadowEncode;
  // ONE sun view-proj buffer (binding 33): hero layers 0..NT-1, forest cascades NT and NT+1. Without
  // the hero shadow map it is created here once; the forest pass writes it and the main shader reads it
  // (two separate fallback buffers left the forest cascades unread: no forest shadow at all).
  const bSunVP = rp.bSunVP ?? d.createBuffer({ size: 64 * (NT + 2), usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  // I3: one f32 per forest tree; the game rewrites it each frame from the shared handoff rule.
  const keepBuf = d.createBuffer({ size: Math.max(4, A.forestRows.length * 4),
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  d.queue.writeBuffer(keepBuf, 0, new Float32Array(A.forestRows.length).fill(1));
  const forest = await createForestPass({ device: d, rows: A.forestRows, boxes: A.forestBoxes,
    makeBuffer: mk, inst: bInst, globals: bG, sz: bSz, imps: bImps, plants: bPlants,
    atlasAlbedo, atlasND, atlasVis, sampler: samp, shader: shaders.forestSrc, cullShader: shaders.forestCullSrc,
    constants: { ...impConstants(cfg, cfg.fsteps), FV_NOMARCH: cfg.fnomarch ? 1 : 0, FV_CHECK: cfg.fmiss === 3 ? 1 : 0,
      DBG_HOLE: cfg.DBG_HOLE ? 1 : 0 },
    cullMode: cfg.fcull, size: [RW, RH, 1], treeFade: bTreeFade, keepBuf });
  const FN = forest.count, fIdTex = forest.idTex, fTTex = forest.tTex;
  const bFView = forest.viewBuffer, bFCullCam = forest.cullCameraBuffer;
  const forestCull = forest.cull, forestEncode = forest.encode;
  const forestSun = await createForestSunPass({ device: d, shader: shaders.forestSrc,
    constants: { ...impConstants(cfg, cfg.fsteps), FV_NOMARCH: cfg.fnomarch ? 1 : 0, FV_CHECK: cfg.fmiss === 3 ? 1 : 0 },
    draw: forest.sunDraw, inst: bInst, globals: bG, imps: bImps, plants: bPlants,
    keepBuf: forest.keepBuf,
    atlasAlbedo, atlasND, atlasVis, sampler: samp,
    sunVPBuf: bSunVP,
    treeCount: NT, forestCount: FN, enabled: cfg.fsun, sunF, timer: hudTimer,
    forestBounds: boxesBounds(A.forestBoxes),
    ...(o.forestShadowMaps ? { externalMaps: o.forestShadowMaps } : {}) });
  const mainBind = buildMainBindGroup(d, pipe, {
    bAcc, bNodes, bBoxes, bVerts, bIdx, bInst, bMesh, bTlNodes, bG, bSeeds, bSz, bNrms, bInfo,
    atlasAlbedo, atlasND, atlasVis, sampler: samp, imps: bImps, plants: bPlants,
    visTex, rankTex, sunShadowTex, sunVP: bSunVP, fIdTex, fTTex,
    forestSunTex: forestSun.map, forestSunSamp: forestSun.samp, forestSunFarTex: forestSun.farMap,
    visCfg: bVisCfg, fade: bFade, leafCfgU: bLeafCfgU, leafCfgF: bLeafCfgF, treeFade: bTreeFade,
    taa: taaOn, renderW: RW, renderH: RH, ...(o.hostOutput ? { hostOutput: true } : {}) });
  const { bg, p5ModeBuf, curTexView } = mainBind;
  return { bNrms, bInst, bMesh, bTlNodes, bSeeds, bG, g0, bSz, bInfo, module, pipe, bufs,
    visTex, LIVE, GUARD, hudTimer, hudMs, gpuSamples, SHADOW_EVERY, SUN_RES, heroPartOffset,
    bVisCfg, bVisWH, bFade, bTreeFade, bSlotTree, list, treeShadowDraws, bPlanes, bCountsCull,
    cullGroups, cullTrisPerInst, rasterEncode, passCounts, sunShadowTex, bSunVP, shadowEncode,
    FN, fIdTex, fTTex, bFView, bFCullCam, forestCull, forestEncode, forestSun,
    keepBuf: forest.keepBuf, bSlotForest: forest.slotBuffer,
    bg, p5ModeBuf, curTexView };
}
