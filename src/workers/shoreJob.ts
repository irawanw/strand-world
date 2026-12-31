/* shoreJob.ts - the shore bake that runs in a worker.
 * Purpose: breakers and swash need two float4 fields (signed distance to the coast,
 * eikonal travel time, shoaling) over a 2 km window. The height sampling and the
 * fast-sweeping solver together are ~0.5 s of CPU, which is a freeze if it happens on
 * the render thread, so it happens here. The math is in `world/depth/shoreMap.ts` and
 * the vendored `third_party/ultra-water/ShoreMap.ts` (both Node-testable); this file
 * only turns a request into that bake.
 * Inputs: `ShoreRequest` (seed, sea line, centre, extent, the height lattice `depthN`
 * and the texture's texel edge `size`) plus the elevation window the worker was
 * bootstrapped with (`dem:set`, `workers/demChannel.ts`) - the same field the chunks,
 * the material splat and the depth window use, so the surf zone sits on the ground the
 * player sees.
 * Outputs: the two fields as RGBA16F bytes (the exact contents of the two textures)
 * plus the centre they were baked for, and `hasCoast: false` (with no arrays) when the
 * window holds no coastline.
 * Invariants: deterministic for a given (seed, dem, centre, extent, depthN, size); no
 * three.js, no DOM; the result is self-describing, so a bake that lands after the
 * camera moved is uploaded with ITS OWN centre or dropped, never mixed with another
 * window. The height lattice is deliberately coarser than the texture: the EDT and the
 * sweeps run at `size`, so the fronts are smooth even when the coast is rounded to
 * `extent/depthN` metres. Packing to half-float happens HERE, not on the render thread:
 * 2 M conversions would be a 20-30 ms hitch on every re-bake.
 * How to change safely: both byte arrays must stay transferable (posted as
 * `[shore.buffer, travel.buffer]`); if the request grows, mirror it in
 * `shore.worker.ts`'s envelope. Keep the coast gate BEFORE `bakeShore`, that is the
 * whole point of running the height lattice first. */
import { createHeightField } from '../world/height/createField';
import { bakeDepthWindow } from '../world/depth/depthField';
import { bakeShore, coastInWindow, packShore } from '../world/depth/shoreMap';
import type { DemMap } from '../world/dem/demMap';

export interface ShoreRequest {
  /** World seed: selects the height field, same convention as every other bake. */
  seed: number;
  /** The water line, metres (WATER_V1.seaLevelM). */
  seaLevelM: number;
  /** Window centre, world metres. Published back as `uShoreCentre`. */
  centreX: number;
  centreZ: number;
  /** Window edge length, metres. Both fields cover exactly this square. */
  extentM: number;
  /** Texel edge of the HEIGHT lattice (the expensive sampling). */
  depthN: number;
  /** Texel edge of the two output fields (the expensive sweeps). 512 -> 4 m texels. */
  size: number;
  /** Least height above the sea line that counts as dry land, metres: the gate. */
  coastDepthM: number;
}

/** One bake result. `hasCoast` false means both fields are absent and the caller must
 * fall back to the "no coast" sentinel textures. */
export interface ShoreJobResult {
  centreX: number;
  centreZ: number;
  extentM: number;
  size: number;
  hasCoast: boolean;
  /** `size*size*4` half-float bits, the shader's (height, sdf, dsdf/dx, dsdf/dz). */
  shore?: Uint16Array;
  /** `size*size*4` half-float bits, the shader's (tau/8, dir x, dir z, shoal). */
  travel?: Uint16Array;
  /** Worker-side bake time, ms (telemetry only). */
  ms: number;
  /** The window's shallowest/deepest point, metres of water: reported through
   * `hasCoast`, kept here so `__STRAND.info()` can say WHY there is no surf. */
  minDepthM: number;
  maxDepthM: number;
}

/** One synchronous bake: height lattice -> coast gate -> shore fields. */
export function runShoreJob(req: ShoreRequest, dem: DemMap | null): ShoreJobResult {
  const field = createHeightField(req.seed, dem);
  const depth = bakeDepthWindow(
    field,
    req.seaLevelM,
    req.centreX,
    req.centreZ,
    req.extentM,
    req.depthN
  );
  const coast = coastInWindow(depth, req.coastDepthM);
  if (!coast.hasCoast) {
    return {
      centreX: req.centreX,
      centreZ: req.centreZ,
      extentM: req.extentM,
      size: req.size,
      hasCoast: false,
      ms: 0,
      minDepthM: coast.minDepthM,
      maxDepthM: coast.maxDepthM
    };
  }
  const fields = packShore(bakeShore(depth, req.size));
  return {
    centreX: req.centreX,
    centreZ: req.centreZ,
    extentM: req.extentM,
    size: req.size,
    hasCoast: true,
    shore: fields.shore,
    travel: fields.travel,
    ms: 0,
    minDepthM: coast.minDepthM,
    maxDepthM: coast.maxDepthM
  };
}
