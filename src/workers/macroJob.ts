/* macroJob.ts - pure macro-map bake for the worker.
 * Purpose: turn (seed, grid) into the macro field and report row progress,
 * without touching worker or DOM APIs, so vitest runs it in Node exactly as the
 * worker thread does.
 * Inputs: `MacroRequest` (world seed, optional grid edge and world size) and the
 * optional survey window (`dem`, the DEM) the elevation is measured against.
 * Outputs: `MacroBake` — the `MacroField` plus the worker-side bake time in ms;
 * progress callbacks are `MacroProgress` rows 1..n.
 * Invariants: deterministic per seed (it is `macroMap.buildMacroField`);
 * progress is monotone and its last callback has `rowsDone === n`; the result
 * owns exactly one buffer, which the worker entry *transfers* (never copies).
 * No mid-bake abort: one 1024² bake is ~0.42 s in Node, so cancelling a bake
 * just drops its response in the pool - cheaper than checking a flag per row.
 * How to change safely: keep the payload one transferable buffer and the
 * progress shape stable; `docs/ARCHITECTURE.md` "Worker messages" lists both. */
import { LOD_V1 } from '../config/terrain';
import { MACRO_N, buildMacroField, type MacroField } from '../world/macro/macroMap';
import type { DemMap } from '../world/dem/demMap';

export interface MacroRequest {
  seed: number;
  /** grid edge in cells (default MACRO_N = 1024) */
  n?: number;
  /** world edge in metres (default LOD_V1.worldSizeM = 16384) */
  worldSizeM?: number;
}

export interface MacroProgress {
  rowsDone: number;
  n: number;
}

/** Worker response: the baked field plus bake time in ms, measured worker-side
 * so it excludes queueing and the buffer transfer. */
export interface MacroBake extends MacroField {
  readonly ms: number;
}

export function runMacroJob(
  req: MacroRequest,
  onProgress: (p: MacroProgress) => void,
  dem: DemMap | null = null
): MacroField {
  const n = req.n ?? MACRO_N;
  return buildMacroField(
    req.seed,
    n,
    req.worldSizeM ?? LOD_V1.worldSizeM,
    (rowsDone, total) => onProgress({ rowsDone, n: total }),
    dem
  );
}
