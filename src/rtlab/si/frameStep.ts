// frameStep.ts - M5: one frame advance. Every mutable slot/fade/wood value lives in FrameState;
// no closure-local is reassigned across frames, so the old closure-copy bug cannot recur.

import type { FrameState } from './frameState';
import { pickSlot as pickSlotFn, type PickScene } from './slotPicker';
import { updateFade, type FadeCtx } from './fadeState';
import type { SiForest } from './forestModule';

export interface StepCtx {
  device: GPUDevice;
  globals: (prev?: Float32Array) => Float32Array;
  debug: number; aoRays: number;
  bG: GPUBuffer; bTaaCfg: GPUBuffer;
  bPlants: GPUBuffer; bSlotTree: GPUBuffer; bLeafCfgF: GPUBuffer; bFade: GPUBuffer; bTreeFade: GPUBuffer;
  state: FrameState;
  baseMD: number[]; guardState: { meshScale: number };
  camF: number[]; pickScene: PickScene;
  /** forest mesh slots: move lab meshes onto the nearest forest trees before the fade update */
  forestSlots: { update: (cam: number[], treeA: ArrayLike<number>) => void } | null;
  /** FS1: preferred forest slot move (module API); forestSlots is the legacy fallback. */
  forest?: SiForest;
  slot: boolean; live: boolean; slotsMulti: boolean;
  treeFade: FadeCtx['treeFade']; boxDist: (ti: number, x: number, z: number, y?: number) => number;
  lamDist: boolean; fadeForce: number | null; nanite: number; origVertCount: number;
  result: Record<string, unknown>;
  nt: number; woodOn: boolean; cullTris: number[];
  selectWood: (tree: number, f: number) => void;
  rw: number; rh: number;
  mark: (k: string, t: number) => void;
  encode: (enc: GPUCommandEncoder, f: number, gg: Float32Array) => void;
  timer: { poll: (cb: (m: Record<string, number>) => void) => void;
    collect: () => Promise<Record<string, number>> } | null;
  hudMs: Record<string, number>; gpuSamples: number[]; cpuAcc: Record<string, number>;
}

export function makeStep(o: StepCtx): (f: number, stillN: number, prevG?: Float32Array) => Promise<Float32Array> {
  return async (f, stillN, prevG) => {
    const d = o.device;
    const tStep = performance.now();
    const gg = o.globals(prevG);
    new Uint32Array(gg.buffer).set([stillN, o.debug, f, o.aoRays], 6 * 4);
    d.queue.writeBuffer(o.bG, 0, gg.buffer as ArrayBuffer);
    for (let ti = 0; ti < o.state.treeMD.length; ti++) o.state.treeMD[ti] = o.baseMD[ti]! * o.guardState.meshScale;
    if (o.forest) o.forest.update(o.camF, tStep); else o.forestSlots?.update(o.camF, o.state.treeA);
    pickSlotFn(o.state, o.camF, o.pickScene);
    if (o.slot) {
      updateFade({ device: d, state: o.state, baseMD: o.baseMD, guardState: o.guardState,
        camF: o.camF, pickSlot: (cam: number[]) => pickSlotFn(o.state, cam, o.pickScene),
        slot: o.slot, live: o.live, slotsMulti: o.slotsMulti,
        treeFade: o.treeFade, boxDist: o.boxDist, result: o.result, nt: o.nt,
        budget: o.pickScene.budget, lamDist: o.lamDist, fadeForce: o.fadeForce,
        nanite: o.nanite, origVertCount: o.origVertCount,
        bPlants: o.bPlants, bSlotTree: o.bSlotTree, bLeafCfgF: o.bLeafCfgF,
        bFade: o.bFade, bTreeFade: o.bTreeFade, debug: o.debug, aoRays: o.aoRays }, gg, f);
    }
    if (o.woodOn && o.state.rasterSlotOn) {
      if (o.slotsMulti) {
        for (let s = 0; s < o.state.treeA.length; s++) if (o.state.treeA[s]! > 0) o.selectWood(s, f);
      } else o.selectWood(o.state.rasterTree, f);
    }
    d.queue.writeBuffer(o.bTaaCfg, 0, new Uint32Array([f === 0 ? 1 : 0, stillN, o.rw, o.rh]));
    o.mark('globals', tStep);
    const tEnc0 = performance.now();
    const enc = d.createCommandEncoder();
    o.encode(enc, f, gg);
    o.mark('rasterEnc', tEnc0);
    o.mark('encode', tEnc0);
    d.queue.submit([enc.finish()]);
    const tColl = performance.now();
    if (o.timer) {
      if (o.live) o.timer.poll((m) => {
        o.hudMs.shadow = (m.shadow || 0); o.hudMs.vis = (m.raster || 0);
        o.hudMs.raster = o.hudMs.shadow + o.hudMs.vis;
        o.hudMs.trace = (m.trace || 0) + (m.taa || 0);
        o.hudMs.fsunNear = (m.fsunNear || 0); o.hudMs.fsunFar = (m.fsunFar || 0);
        if (typeof o.gpuSamples !== 'undefined') o.gpuSamples.push(o.hudMs.vis + o.hudMs.shadow + o.hudMs.trace + o.hudMs.resolve);
      });
      else {
        const m = await o.timer.collect();
        o.hudMs.shadow = (m.shadow || 0); o.hudMs.vis = (m.raster || 0);
        o.hudMs.raster = o.hudMs.shadow + o.hudMs.vis;
        o.hudMs.trace = (m.trace || 0) + (m.taa || 0);
        o.hudMs.fsunNear = (m.fsunNear || 0); o.hudMs.fsunFar = (m.fsunFar || 0);
      }
    } else await d.queue.onSubmittedWorkDone();
    o.mark('collect', tColl);
    o.cpuAcc.frames++;
    return gg;
  };
}
