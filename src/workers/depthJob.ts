/* depthJob.ts - the CPU depth-window bake that runs in a worker.
 * Purpose: `cascadeDamp` (the sea's shallow-water energy loss) needs
 * `seaLevelM - heightAt(x, z)` over a square window around the camera. That is
 * 65 536 multi-octave evaluations, which is a frame hitch on the main thread, so it
 * runs here. All the math is in `world/depth/depthField.ts` (Node-testable); this
 * file only turns a request into that bake.
 * Inputs: `DepthRequest` (seed, sea line, centre, extent, texel count) plus the
 * decoded elevation window the worker was bootstrapped with (`dem:set`,
 * `workers/demChannel.ts`) - the same window the chunk and field bakes use, so the
 * sea's depth and the drawn ground are the same surface.
 * Outputs: `DepthBake` - the centre it was baked for (echoed back so the caller can
 * publish the matching uniforms with the bytes) and `n*n` float32 depths.
 * Invariants: deterministic for a given (seed, dem, centre, extent, n); no three.js,
 * no DOM; the result carries the centre, so a stale bake that arrives after the
 * camera moved is still self-describing and can be dropped or uploaded safely.
 * How to change safely: keep the payload transferable (the worker posts
 * `data.buffer`); if the request grows, add the fields to the worker's envelope in
 * `depth.worker.ts` too. */
import { wrapAxis } from '../core/wrap';
import type { HeightField } from '../world/height/height';
import { createHeightField } from '../world/height/createField';
import { bakeDepthWindow } from '../world/depth/depthField';
import type { DemMap } from '../world/dem/demMap';

export interface DepthRequest {
  /** World seed: selects the height field, same convention as every other bake. */
  seed: number;
  /** The water line, metres (WATER_V1.seaLevelM). */
  seaLevelM: number;
  /** Window centre, world metres. */
  centreX: number;
  centreZ: number;
  /** Window edge length, metres. */
  extentM: number;
  /** Texel edge count. */
  n: number;
  /** The map repeats (core/wrap.ts): texel centres on the frame's own lattice. */
  wrap?: boolean;
}

export interface DepthBake {
  centreX: number;
  centreZ: number;
  extentM: number;
  n: number;
  /** `n*n` float32 depths, metres of water (negative = land). */
  data: Float32Array;
  /** Worker-side bake time, ms (telemetry only). */
  ms: number;
}

/** One synchronous bake. `dem` null = the pure procedural field (DEM_V1 off). */
export function runDepthJob(req: DepthRequest, dem: DemMap | null): DepthBake {
  const field = createHeightField(req.seed, dem);
  if (req.wrap) return wrapped(req, field);
  const w = bakeDepthWindow(field, req.seaLevelM, req.centreX, req.centreZ, req.extentM, req.n);
  return {
    centreX: w.centreX,
    centreZ: w.centreZ,
    extentM: w.extentM,
    n: w.n,
    data: w.data,
    ms: 0
  };
}

function wrapped(req: DepthRequest, field: HeightField): DepthBake {
  const { n, extentM, centreX, centreZ } = req, xs = wrapAxis(n, extentM, centreX), zs = wrapAxis(n, extentM, centreZ);
  const data = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) data[j * n + i] = req.seaLevelM - field.heightAt(xs[i]!, zs[j]!);
  return { centreX, centreZ, extentM, n, data, ms: 0 };
}
