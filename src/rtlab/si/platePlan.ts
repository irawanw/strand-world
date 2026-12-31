// platePlan.ts - M6b: all non-live run modes (motion dolly, walk/fade/slot sweeps, static plate
// loop). One dispatch point; the sweep implementations live in motionBench/slotBench.

import { runWalkPath } from './motionBench';
import { runSlotBench } from './slotBench';
import type { FrameState } from './frameState';

export interface PlateCtx {
  motion: boolean; motionN: number; motionStep: number; camZ0: number;
  camF: number[];
  step: (f: number, stillN: number, prevG?: Float32Array) => Promise<Float32Array>;
  finish: (f: number) => Promise<string>;
  plates: string[]; say: (s: string) => void; result: Record<string, unknown>;
  state: FrameState; treeOffsets: number[][]; width: number; height: number;
  pickSlot: (cam: number[]) => void;
  cfg: { walkPath: boolean; fadePath: boolean; slotPath: boolean; fswalk: boolean;
    w0: number; w1: number; ws: number; wp: number; wpitch: number };
  /** world offset of the forest tree the MS2F walk approaches (lab-tree offset otherwise). */
  walkOffset: number[];
  frames: number; shadowRenders: () => number; rasterOn: () => boolean;
}

export interface PlateOutcome { stepMs: number; plate: string }

export async function runPlateModes(o: PlateCtx): Promise<PlateOutcome> {
  const { motion: MOTION, motionN: MOTION_N, motionStep: MOTION_STEP, camZ0: CAM_Z0,
    camF, step, finish, plates: motionPlates, say, result, state,
    width: W, height: H, pickSlot, cfg, frames, walkOffset,
    shadowRenders, rasterOn } = o;
  const A = { treeOffsets: o.treeOffsets };
  let stepMs = -1, plate = '';
  const tS = performance.now();
    if (MOTION) {
      let prevG: Float32Array | undefined;
      for (let f = 0; f < MOTION_N; f++) {
        camF[2] = CAM_Z0 - f * MOTION_STEP;
        prevG = await step(f, 0, prevG);
        motionPlates.push(await finish(f));
        say(`motion frame ${f}`);
      }
      plate = motionPlates[0] ?? '';
    } else {
      const tS = performance.now();
      if (cfg.walkPath) {
        const walk = await runWalkPath({ treeOffset: A.treeOffsets[2]!,
          startM: cfg.w0, endM: cfg.w1, stepM: cfg.ws, plateEveryM: cfg.wp, pitchDeg: cfg.wpitch,
          width: W, height: H, camF, pickSlot, step, finish, plates: motionPlates, result,
          budgetSlot: () => state.budgetSlot, fadeA: () => state.fadeA });
        stepMs = walk.stepMs; plate = walk.plate;
      } else if (cfg.fadePath) {
        const o = A.treeOffsets[2]!;
        const rows: Array<Record<string, number>> = [];
        let prevGpu: Float32Array | undefined, prevPx: Uint8Array | null = null;
        const want = new Set([46, 45, 44, 43]);
        const bx0 = Math.floor(W * 0.25), bx1 = Math.ceil(W * 0.75);
        const by0 = Math.floor(H * 0.05), by1 = Math.ceil(H * 0.95);
        for (let k = 0; k < 41; k++) {
          const d = 50 - k * 0.25;
          camF[0] = o[0]!; camF[1] = 1.7; camF[2] = o[2]! + d; camF[3] = 0; camF[4] = 20;
          pickSlot(camF);
          prevGpu = await step(k, 0, prevGpu);
          const png = await finish(k);
          const bin = atob(png), cur = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) cur[i] = bin.charCodeAt(i);
          let jump = 0;
          if (prevPx && prevPx.length === cur.length) {
            for (let y = by0; y < by1; y++) for (let x = bx0; x < bx1; x++) {
              const q0 = (y * W + x) * 4;
              for (let c = 0; c < 3; c++) {
                const v = Math.abs(cur[q0 + c]! - prevPx[q0 + c]!);
                if (v > jump) jump = v;
              }
            }
          }
          prevPx = cur; // only one frame retained
          if (want.has(d)) motionPlates.push(png);
          rows.push({ d: Number(d.toFixed(2)), slot: state.budgetSlot, a: Number(state.fadeA.toFixed(3)),
            phase: state.fadePhase === 'none' ? 0 : (state.fadePhase === 'out' ? 1 : 2), jump });
        }
        (result as Record<string, unknown>).fadePathRows = rows;
        console.error('[C14B] fadePath', JSON.stringify(rows));
        stepMs = 0; plate = motionPlates[0] ?? '';
      } else       if (cfg.slotPath) {
        const sweep = await runSlotBench({ treeOffset: A.treeOffsets[2]!, camF, pickSlot,
          step, finish, plates: motionPlates, say, result, startedMs: tS,
          slot: () => state.budgetSlot, rasterOn: () => state.rasterSlotOn,
          shadowRenders: () => shadowRenders(), treeA: state.treeA });
        stepMs = sweep.stepMs; plate = sweep.plate;
      } else if (cfg.fswalk) {
        // MS2F.3: 20->2 m toward a forest tree, one plate every 2 m (10 plates). A mesh handover
        // pop shows up as a spike in the max per-pixel frame-to-frame jump.
        const tr = walkOffset, rows: Array<Record<string, number>> = [];
        let prevGpu: Float32Array | undefined, prevPx: Uint8Array | null = null;
        for (let k = 0; k <= 72; k++) {
          const d = 20 - k * 0.25;
          camF[0] = tr[0]!; camF[1] = 1.7; camF[2] = tr[2]! + d; camF[3] = 0; camF[4] = 10;
          pickSlot(camF);
          prevGpu = await step(k, 0, prevGpu);
          const png = await finish(k);
          if (k % 8 === 0) motionPlates.push(png);
          const bin = atob(png), cur = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) cur[i] = bin.charCodeAt(i);
          let jump = 0, sum = 0, cnt = 0;
          if (prevPx && prevPx.length === cur.length)
            for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
              const q = (y * W + x) * 4;
              for (let c = 0; c < 3; c++) { const v = Math.abs(cur[q + c]! - prevPx[q + c]!); if (v > jump) jump = v; sum += v; cnt++; }
            }
          prevPx = cur;
          rows.push({ d: Number(d.toFixed(2)), jump, mad: cnt ? Number((sum / cnt).toFixed(3)) : 0,
            a: Number(Math.max(...state.treeA).toFixed(3)) });
        }
        (result as Record<string, unknown>).fswalkRows = rows;
        console.error('[MS2F] fswalk', JSON.stringify(rows));
        stepMs = 0; plate = motionPlates[0] ?? '';
      } else {
        for (let f = 0; f < frames; f++) { await step(f, f); say(`frame ${f} submitted`); }
        stepMs = (performance.now() - tS) / frames;
        plate = await finish(frames - 1);
      }
    }
  return { stepMs, plate };
}
