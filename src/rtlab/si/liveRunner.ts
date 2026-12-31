// liveLoop.ts - M6a: the full live demo loop. Runs WASD/QE input, the shared frame step, resolve
// and blit, the optional fps guard and the HUD until maxFrames. All mutable state is in the
// context objects (FrameState / GuardState); nothing is copied by value across frames.

import { setupLiveView, CameraInput } from './liveLoop';
import { resolveAndSharpen, type TaaResources } from './taaResolve';
import { formatHud } from './liveHud';
import { updateGuard, type GuardState } from './liveGuard';
import type { FrameState } from './frameState';

export interface LiveCtx {
  device: GPUDevice;
  gpu: { ctx: GPUCanvasContext; format: GPUTextureFormat; hasTs: boolean };
  width: number; height: number;
  camF: number[]; eye: number;
  state: FrameState; guardState: GuardState;
  budget: { fpsGuard: { intervalMs: number; window: number; highMs: number; lowMs: number;
    minScale: number; stepDown: number; stepUp: number; growCooldownMs: number };
    fadeMs: number; fadeBand: number };
  result: Record<string, unknown>;
  countsCull: GPUBuffer | null;
  passCounts: { vis: { calls: number; instances: number; tris: number };
    shadow: { calls: number; instances: number; tris: number }; submitted: number; afterCull: number } | null;
  cullGroups: number; cullTrisPerInst: number[];
  step: (f: number, stillN: number, prevG?: Float32Array) => Promise<Float32Array>;
  taaRes: TaaResources; taa: { hist: GPUTexture[]; finalTex: GPUTexture };
  guard: boolean; gpuSamples: number[]; slot: boolean;
  timer: { slot: (s: string) => GPURenderPassTimestampWrites | undefined;
    resolve: (enc: GPUCommandEncoder) => void; poll: (cb: (m: Record<string, number>) => void) => void;
    collect: () => Promise<Record<string, number>>; throttle: () => Promise<void> } | null;
  hudMs: Record<string, number>; cpuAcc: Record<string, number>;
  mark: (k: string, t: number) => void;
  maxFrames: number; moveCam: boolean; fly: boolean;
  trees: Array<{ bmin: [number, number, number]; bmax: [number, number, number] }>;
  treeOffsets: number[][]; hero: number; treeSize: string[];
  ss: number; lod: number;
}

export async function runLive(o: LiveCtx): Promise<void> {
  const { device: d, gpu, width: W, height: H, camF, eye: EYE, state, guardState,
    budget: BUDGET_CFG, result, countsCull: bCountsCull, passCounts, cullGroups, cullTrisPerInst,
    step, taaRes, taa, timer: hudTimer, hudMs, cpuAcc, mark,
    trees: packTrees, treeOffsets: A_OFFSET, hero: HERO, treeSize, ss, lod } = o;
  const cfg = { maxFrames: o.maxFrames, moveCam: o.moveCam, fly: o.fly };
  const A = { treeOffsets: A_OFFSET };
  const pack = { trees: packTrees };
  const GUARD = o.guard;
  const gpuSamples = o.gpuSamples;
  const SLOT = o.slot;
  const taaObj = { ...taaRes, hist: taa.hist, finalTex: taa.finalTex };
      // LIVE demo: WASD/QE move, drag to look, Shift = fast. Same kernels as the plates.
      const cv = document.getElementById('c') as HTMLCanvasElement; cv.width = W; cv.height = H;
      cv.style.cssText = 'display:block;position:fixed;inset:0;width:100vw;height:100vh;object-fit:contain;background:#000;cursor:grab';
      const ctx = gpu.ctx, cfmt = gpu.format;
      // S4: canvas/HUD/blit/input setup lives in liveLoop.ts.
      const { hud, pipe: blit, bg: bgBlit, input } = setupLiveView(d, cv, ctx, cfmt, taaObj.finalTex!, camF, EYE, cfg.fly);
      let f = 0, still = 0, prevG: Float32Array | undefined, last = performance.now(), acc = 0, n = 0, fps = 0;
      const MAXF = cfg.maxFrames, MOVE = cfg.moveCam;
      // C2.2: live-only fps guard - median of the last 30 GPU frame ms every 0.5 s.
      guardState.guardAt = performance.now() + BUDGET_CFG.fpsGuard.intervalMs;
      (result as Record<string, unknown>).meshScaleLog = [];
      // C0.9: refresh the post-cull instance/triangle counts from the GPU every 500 ms.
      if (bCountsCull && passCounts) {
        const stg = d.createBuffer({ size: cullGroups * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        setInterval(() => {
          if (stg.mapState === 'mapped') stg.unmap();
          if (stg.mapState !== 'unmapped') return;
          const ec = d.createCommandEncoder(); ec.copyBufferToBuffer(bCountsCull!, 0, stg, 0, cullGroups * 4); d.queue.submit([ec.finish()]);
          stg.mapAsync(GPUMapMode.READ).then(() => {
            const c = new Uint32Array(stg.getMappedRange().slice(0)); stg.unmap();
            let inst = 0, tris = 0; for (let g = 0; g < cullGroups; g++) { inst += c[g]!; tris += c[g]! * (cullTrisPerInst[g] || 0); }
            passCounts!.afterCull = inst; passCounts!.vis.tris = tris;
          }).catch(() => {});
        }, 500);
      }
      for (;;) {
        const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
        if (input.apply(dt)) { still = 0; } else still++;
        if (MOVE) camF[2]! -= 0.25;
        prevG = await step(f, Math.min(still, 255), prevG);
        const tRes = performance.now();
        const enc = d.createCommandEncoder();
        resolveAndSharpen(taaRes, enc, taaObj.hist[1 - (f & 1)]!.createView(),
          hudTimer?.slot('resolve'), hudTimer?.slot('sharpen'));
        const blitTw = hudTimer?.slot('blit');
        const rp = enc.beginRenderPass({ colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }],
          ...(blitTw ? { timestampWrites: blitTw } : {}) });
        rp.setPipeline(blit); rp.setBindGroup(0, bgBlit); rp.draw(3); rp.end();
        if (hudTimer) hudTimer.resolve(enc);
        d.queue.submit([enc.finish()]);
        if (hudTimer) hudTimer.poll((m) => { hudMs.resolve = (m.resolve || 0) + (m.sharpen || 0) + (m.blit || 0); });
        if (hudTimer) await hudTimer.throttle();
        mark('resolve', tRes);
        const tRaf = performance.now();
        await new Promise((r) => requestAnimationFrame(() => r(null)));
        mark('raf', tRaf);
        f++; acc += performance.now() - now; n++;
        updateGuard(BUDGET_CFG.fpsGuard, guardState, GUARD, gpuSamples,
          state.rasterSlotOn, state.fadeA, fps, result);
        if (acc > 500) { fps = n * 1000 / acc; acc = 0; n = 0; }
        if (MAXF > 0 && f >= MAXF) {
          (result as Record<string, unknown>).done = true;
          (result as Record<string, unknown>).finalHudMs = { ...hudMs };
          (result as Record<string, unknown>).finalFps = fps;
          console.error('[C14C] done', JSON.stringify({ frames: f, fps, hud: hudMs }));
          break;
        }
        hud.textContent = formatHud({ trees: pack.trees, treeOffsets: A.treeOffsets, camF,
          hero: HERO, timer: !!hudTimer, hudMs, passCounts, cpuAcc,
          meshScale: guardState.meshScale, slot: SLOT, rasterSlotOn: state.rasterSlotOn,
          budgetSlot: state.budgetSlot, budgetDist: state.budgetDist, budgetMd: state.budgetMD, budgetAngle: state.budgetAngle, treeSize,
          width: W, height: H, ss, lod, fps });
      }
}
