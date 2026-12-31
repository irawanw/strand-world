/* shoreMap.ts - the shore bake, CPU side: depth window in, two float4 fields out.
 * Purpose: `shaders/lib/shore.glsl` draws travelling breakers and the beach swash from
 * two textures - (height above the sea line, signed distance to the coast, d sdf/dx,
 * d sdf/dz) and (travel time tau, front direction, shoaling). The algorithm is vendored
 * (`third_party/ultra-water/ShoreMap.ts`: Felzenszwalb-Huttenlocher EDT, Godunov
 * fast-sweeping eikonal, Green's law + ray-tube shoaling); this file is the two- line
 * adapter that feeds it OUR height field and the gate that decides whether a window is
 * worth baking at all.
 * Inputs: a `DepthWindow` from `world/depth/depthField.ts` (already baked for
 * `cascadeDamp`), i.e. metres of water over the bed on a square lattice centred on
 * `centreX/centreZ`, plus the shore texture's texel edge.
 * Outputs: the vendored `ShoreBake` - two `size*size*4` float32 arrays in the shader's
 * channel order - or `{ hasCoast: false }` when the window holds no coastline.
 * Invariants: the bake's frame is the DEPTH WINDOW's frame, not the camera's: the
 * caller must publish `uShoreCentre` = the window's centre, or the outer ring of the
 * map (where the depth data is clamped at the window border) would put a coastline
 * where there is none. Texel centres are at `((i + 0.5)/size - 0.5) * extent` offsets
 * from that centre, which is the mapping shore.glsl's `shoreUv` inverts; the depth
 * window is a CORNER lattice (`depthStep` = extent/(n-1)), so the two are sampled
 * through different uv formulas on purpose - do not "unify" them.
 * How to change safely: the channel order and the signs are a contract with
 * `shaders/lib/shore.glsl`; `shoreMap.test.ts` pins them (sdf > 0 offshore, tau > 0
 * offshore, tau < 0 on land, tau ~ 0 at the waterline). Raising `size` costs the
 * fast-sweeping solver roughly quadratically in the texel count, not the height bake. */
import { bakeShoreMap, type ShoreBake } from '../../third_party/ultra-water/ShoreMap';
import { floatToHalf } from '../../core/half';
import { depthAt, type DepthWindow } from './depthField';

/** What the window said about land and water. */
export interface CoastCheck {
  /** True when the window holds both dry ground and water, i.e. a coastline to break on. */
  hasCoast: boolean;
  /** Shallowest point in the window, metres of water (negative = above the sea line). */
  minDepthM: number;
  /** Deepest point in the window, metres. */
  maxDepthM: number;
}

/** Is there a coastline in this depth window?
 * `coastDepthM` is the least height above the sea line that counts as dry land (a
 * window of 3 cm puddles is not a coast, and re-baking on one would churn the fade).
 * The scan walks the window with `stride` texels (default every texel: 65 k reads is
 * ~0.1 ms, less than 1 % of the bake it protects); a stride of 2 or 4 is safe because
 * the window is 2 km wide and a 16 m-wide sliver of coast is not worth a surf zone.
 * Both ends are required: a window that is all land (hiking inland) and one that is
 * all sea (a ship 20 km out) both cost a full EDT + 12 sweep iterations to produce a
 * texture that every gate in shore.glsl then rejects. */
export function coastInWindow(w: DepthWindow, coastDepthM = -2, stride = 1): CoastCheck {
  let min = Infinity;
  let max = -Infinity;
  for (let k = 0; k < w.data.length; k += stride) {
    const d = w.data[k]!;
    if (d < min) min = d;
    if (d > max) max = d;
  }
  return { hasCoast: min <= coastDepthM && max >= 0, minDepthM: min, maxDepthM: max };
}

/** The shore pair for a baked depth window, in the window's own frame.
 * `size` is the shore texture's texel edge and may differ from the depth window's:
 * the height is re-sampled bilinearly, which rounds the coastline to the depth
 * lattice but keeps the fronts smooth at the finer pitch (the EDT and the sweeps run
 * at `size`, so the wave geometry is not limited by the depth texel size). */
export function bakeShore(w: DepthWindow, size: number): ShoreBake {
  // depth = sea level - ground height, so height ABOVE the sea line is -depth.
  const cx = w.centreX;
  const cz = w.centreZ;
  return bakeShoreMap((x, z) => -depthAt(w, cx + x, cz + z), w.extentM, size);
}

/** Travel time is stored in the RGBA16F texture divided by this. `tau` runs to ~120 s
 * (a front crossing 1 km of shallow water at the capped celerity), where one half has
 * 0.0625 s of resolution - 0.06 rad of phase error on a 7 s swell, already finer than a
 * texel. Dividing by 8 buys another 8x for the price of one multiply in the shader
 * (`travelSample` in shaders/lib/shore.glsl), which is why this is not stored raw.
 * The other channels need no scale: height +-60 m, sdf +-2 km (only its near-coast
 * values matter), dsdf and shoal are O(1). */
export const SHORE_TRAVEL_SCALE = 8;

/** One bake, encoded as the bytes of the two RGBA16F textures. */
export interface ShoreFields {
  /** `size*size*4` half-float bits: (height m, sdf m, dsdf/dx, dsdf/dz). */
  shore: Uint16Array;
  /** `size*size*4` half-float bits: (tau/SHORE_TRAVEL_SCALE s, dir x, dir z, shoal). */
  travel: Uint16Array;
}

/** Encode a bake for upload. Kept on the CPU side of the contract so the packing is
 * Node-testable (and so the render thread never runs 2 M conversions): the worker posts
 * these bytes straight into the `DataTexture` images. */
export function packShore(bake: ShoreBake): ShoreFields {
  const shore = new Uint16Array(bake.shore.length);
  for (let k = 0; k < bake.shore.length; k++) shore[k] = floatToHalf(bake.shore[k]!);
  const travel = new Uint16Array(bake.travel.length);
  for (let k = 0; k < bake.travel.length; k += 4) {
    travel[k] = floatToHalf(bake.travel[k]! / SHORE_TRAVEL_SCALE);
    travel[k + 1] = floatToHalf(bake.travel[k + 1]!);
    travel[k + 2] = floatToHalf(bake.travel[k + 2]!);
    travel[k + 3] = floatToHalf(bake.travel[k + 3]!);
  }
  return { shore, travel };
}
