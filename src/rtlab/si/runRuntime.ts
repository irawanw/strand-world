// runRuntime.ts - M6e: builds the per-frame closures (plate finish, wood selector, command
// encoder, step) and dispatches the live / plate / legacy run modes. All mutable state is in the
// passed context objects; returns the outputs main() needs for its final result record.

import { cfg } from './siConfig';
import { resolveAndSharpen, readPlate, type TaaResources } from './taaResolve';
import { selectWoodLevels, type WoodSelectOptions } from './woodSelect';
import { makeEncoder } from './frameEncode';
import { makeStep } from './frameStep';
import { runLive } from './liveRunner';
import { runPlateModes } from './platePlan';
import { runLegacyAsync } from './legacyAccum';
import type { FrameState } from './frameState';
import type { GuardState } from './liveGuard';
import type { PickScene } from './slotPicker';
import type { TaaTargets } from './taaTargets';
import type { WoodLodData } from './woodLod';
import type { buildAccel } from './accel';
import type { SiForest } from './forestModule';

export interface RuntimeCtx {
  device: GPUDevice;
  gpu: { ctx: GPUCanvasContext; format: GPUTextureFormat; hasTs: boolean };
  globals: (prev?: Float32Array) => Float32Array;
  tonemap: (hdr: Float32Array, count: number) => string;
  say: (s: string) => void;
  result: Record<string, unknown>;
  width: number; height: number; renderW: number; renderH: number;
  camF: number[]; eye: number; camZ0: number;
  sunF: number[]; debug: number; aoRays: number; frames: number;
  ss: number; lod: number; treeSize: string[];
  taaOn: boolean; taa: TaaTargets | null;
  liveFlag: boolean; guardFlag: boolean; slot: boolean; slotsMulti: boolean;
  naniteView: number; fadeForce: number | null; lamDistTree: boolean;
  woodOn: boolean; woodForce: number; woodLod: WoodLodData | null;
  noShmap: boolean; shadowEvery: boolean; forestNear: number; forestCount: number;
  hero: number; heroPartOffset: number;
  motion: boolean; motionN: number; motionStep: number;
  budget: { fpsGuard: { intervalMs: number; window: number; highMs: number; lowMs: number;
    minScale: number; stepDown: number; stepUp: number; growCooldownMs: number };
    fadeMs: number; fadeBand: number; budget: number };
  state: FrameState; guardState: GuardState;
  baseMD: number[]; treeFade: import('./treeFade').TreeFade;
  boxDist: (ti: number, x: number, z: number, y?: number) => number;
  pickScene: PickScene; pickSlot: (cam: number[]) => void;
  /** FS1: the forest module owns slot moves and the cull/sun/vis pass recording. */
  forest: SiForest;
  pack: import('./mtree').MtreePack; accel: ReturnType<typeof buildAccel>;
  buffers: { bAcc: GPUBuffer; bG: GPUBuffer; bWoodLodX: GPUBuffer; bPlants: GPUBuffer;
    bSlotTree: GPUBuffer; bLeafCfgF: GPUBuffer; bFade: GPUBuffer; bTreeFade: GPUBuffer;
    p5ModeBuf: GPUBuffer };
  passes: { bPlanes: GPUBuffer | null; bCountsCull: GPUBuffer | null; bVisCfg: GPUBuffer;
    bFView: GPUBuffer; bFCullCam: GPUBuffer; pipe: GPUComputePipeline; bg: GPUBindGroup;
    cullGroups: number; cullTrisPerInst: number[]; passCounts: import('./rasterSetup').RasterPasses['passCounts'];
    shadowEncode: ((enc: GPUCommandEncoder, tw?: GPURenderPassTimestampWrites) => void) | undefined;
    rasterEncode: ((enc: GPUCommandEncoder, tw?: GPURenderPassTimestampWrites) => void) | undefined;
    forestCull: ((enc: GPUCommandEncoder) => void) | null;
    forestEncode: (enc: GPUCommandEncoder, tw?: GPURenderPassTimestampWrites) => void;
    forestSun: { update: (cam: number[]) => void; encode: (enc: GPUCommandEncoder) => void } | null;
    forestSlots: import('./forestSlots').ForestSlots | null };
  timer: { slot: (s: string) => GPURenderPassTimestampWrites | undefined;
    resolve: (enc: GPUCommandEncoder) => void; poll: (cb: (m: Record<string, number>) => void) => void;
    collect: () => Promise<Record<string, number>>; throttle: () => Promise<void> } | null;
  hudMs: Record<string, number>; gpuSamples: number[];
  origVertCount: number; origTreeCount: number;
}

export interface RuntimeOutcome {
  t0: number; cpuAcc: Record<string, number>; stepMs: number; plate: string;
  hdrCenter: number[]; hdrCorner: number[]; motionPlates: string[];
}

export async function runRuntime(o: RuntimeCtx): Promise<RuntimeOutcome> {
  const { device: d, gpu, globals, tonemap, say, result,
    width: W, height: H, renderW: RW, renderH: RH, camF, eye: EYE, camZ0: CAM_Z0,
    sunF, debug, aoRays, frames, ss, lod, treeSize, taaOn, taa,
    liveFlag: LIVE, guardFlag: GUARD,
    slot: SLOT, slotsMulti: SLOTS_MULTI,
    naniteView: NANITE_VIEW, fadeForce: FADE_FORCE, lamDistTree: LAM_DIST_TREE,
    woodOn: WOOD_LOD_ON, woodForce: WOOD_LOD_FORCE, woodLod,
    noShmap: NOSHMAP, shadowEvery: SHADOW_EVERY, forestNear: FOREST_NEAR, forestCount: FN,
    hero: HERO, heroPartOffset, motion: MOTION, motionN: MOTION_N, motionStep: MOTION_STEP,
    budget: BUDGET_CFG, state, guardState, baseMD, treeFade, boxDist, pickScene, pickSlot,
    forest, pack, accel: A, buffers: B, passes: P, timer: hudTimer, hudMs, gpuSamples,
    origVertCount, origTreeCount: NT } = o;
  const cpuAcc: Record<string, number> = { globals: 0, rasterEnc: 0, encode: 0, collect: 0, resolve: 0, raf: 0, frames: 0 };
  const { bAcc, bG, bWoodLodX, bPlants, bSlotTree, bLeafCfgF, bFade, bTreeFade, p5ModeBuf } = B;
  const { bPlanes, bCountsCull, bVisCfg, bFView, bFCullCam, pipe, bg,
    cullGroups, cullTrisPerInst, passCounts, shadowEncode, rasterEncode, forestCull, forestEncode,
    forestSun } = P;
  const mark = (k: string, t: number): void => { cpuAcc[k] = (cpuAcc[k] || 0) + (performance.now() - t); };
  const t0 = performance.now(); let stepMs = -1;
  const zero = new Float32Array(RW * RH * 4); d.queue.writeBuffer(bAcc, 0, zero.buffer as ArrayBuffer);
  let plate: string, hdrCenter = [0, 0, 0, 0], hdrCorner = [0, 0, 0, 0];
  const motionPlates: string[] = [];
  if (taaOn) {
    d.queue.writeBuffer(p5ModeBuf, 0, new Uint32Array([1, 0, 0, 0]));
    const taaRes: TaaResources = { device: d, width: W, height: H,
      resolvePipe: taa!.pipeResolve, sharpenPipe: taa!.pipeSharpen, dispTex: taa!.dispTex,
      finalTex: taa!.finalTex, resolveCfg: taa!.bResolveCfg, sharpenCfg: taa!.bSharpenCfg };
    const finish = async (lastF: number): Promise<string> => {
      const enc = d.createCommandEncoder();
      resolveAndSharpen(taaRes, enc, taa!.hist[1 - (lastF & 1)]!.createView());
      return readPlate(taaRes, enc);
    };
    const woodNG = Math.max(1, woodLod?.groups.length ?? 1);
    const woodSelOpts: WoodSelectOptions = { device: d, woodLod, heroByTree: A.heroByTree,
      slotOtw: P.forestSlots ? (t: number): Float32Array => P.forestSlots!.slotOtw(t) : undefined,
      instances: A.instances, camF, height: H, force: WOOD_LOD_FORCE,
      buffer: bWoodLodX, x: state.woodX, groups: woodNG, sel: state.woodSel, result };
    const selectWood = (tree: number, f: number): void => selectWoodLevels(woodSelOpts, tree, f);
    const encoder = makeEncoder({ device: d, width: RW, height: RH, camF,
      forest, sunKey: sunF.join(','), noShadowMap: NOSHMAP, shadowEvery: SHADOW_EVERY, slot: SLOT,
      rasterSlotOn: state.rasterSlotOn, forestNear: FOREST_NEAR, forestCount: FN, noCull: !cfg.fcullpass,
      skipDraw: !cfg.fdraw, cullGroups, heroPartOffset, timer: hudTimer,
      shadowEncode, rasterEncode, forestCull, forestEncode, forestSun,
      planesBuf: bPlanes!, countsBuf: bCountsCull!, visCfgBuf: bVisCfg,
      forestViewBuf: bFView, forestCullBuf: bFCullCam,
      tracePipe: pipe, traceBg: bg, taaPipe: taa!.pipeTaa, taaBg: taa!.bgTaa });
    const step = makeStep({ device: d, globals, debug, aoRays,
      bG, bTaaCfg: taa!.bTaaCfg, bPlants, bSlotTree, bLeafCfgF, bFade, bTreeFade,
      state, baseMD, guardState, camF, pickScene, forestSlots: P.forestSlots, forest,
      slot: SLOT, live: LIVE, slotsMulti: SLOTS_MULTI,
      treeFade, boxDist, lamDist: LAM_DIST_TREE, fadeForce: FADE_FORCE,
      nanite: NANITE_VIEW, origVertCount, result, nt: NT, woodOn: WOOD_LOD_ON,
      cullTris: cullTrisPerInst, selectWood,
      rw: RW, rh: RH, mark, encode: encoder.encode,
      timer: hudTimer, hudMs, gpuSamples, cpuAcc });
    if (LIVE) await runLive({ device: d, gpu, width: W, height: H, camF, eye: EYE,
      state, guardState, budget: BUDGET_CFG, result,
      countsCull: bCountsCull, passCounts, cullGroups, cullTrisPerInst, step,
      taaRes, taa, timer: hudTimer, hudMs, cpuAcc, mark,
      maxFrames: cfg.maxFrames, moveCam: cfg.moveCam, fly: cfg.fly,
      guard: GUARD, gpuSamples, slot: SLOT,
      trees: pack.trees, treeOffsets: A.treeOffsets, hero: HERO, treeSize, ss, lod });
    const fswalkOffset = [A.instances[cfg.fswalkRow * 36 + 28] ?? 0,
      A.instances[cfg.fswalkRow * 36 + 29] ?? 0, A.instances[cfg.fswalkRow * 36 + 30] ?? 0];
    (result as Record<string, unknown>).fswalkOffset = fswalkOffset;
    const outcome = await runPlateModes({ motion: MOTION, motionN: MOTION_N,
      motionStep: MOTION_STEP, camZ0: CAM_Z0, camF, step, finish,
      plates: motionPlates, say, result, state, treeOffsets: A.treeOffsets,
      width: W, height: H, pickSlot, cfg, frames,
      walkOffset: cfg.fswalk ? fswalkOffset : A.treeOffsets[2]!,
      shadowRenders: () => encoder.shadowRenders(), rasterOn: () => state.rasterSlotOn });
    stepMs = outcome.stepMs; plate = outcome.plate;
  } else {
    const legacy = await runLegacyAsync({ device: d, globals, bufferG: bG, pipe, bg,
      accBuf: bAcc, width: RW, height: RH, frames, debug, aoRays, say, result, tonemap });
    plate = legacy.plate; hdrCenter = legacy.hdrCenter; hdrCorner = legacy.hdrCorner;
  }
  return { t0, cpuAcc, stepMs, plate, hdrCenter, hdrCorner, motionPlates };
}
