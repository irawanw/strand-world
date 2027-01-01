/* fieldTexture.ts - the baked moisture/canopy field as a GPU texture.
 * Purpose: wrap what workers/fieldJob.ts bakes in a THREE.DataTexture the terrain
 * shader can sample by world position, and provide the stand-in that keeps the
 * sampler valid before the bake lands.
 * Inputs: a `FieldBake` (n, RGBA8 bytes) from the field worker.
 * Outputs: `createFieldTexture()` (the real field) and `createFieldStandIn()`
 * (1x1: moisture 0.5, canopy 0), bound into `U.uField` by fieldLibrary.ts.
 * Layout: texel (i, j) covers the world point
 * `(-half + (i + 0.5) * size/n, -half + (j + 0.5) * size/n)` with j increasing
 * with +Z; DataTexture does not flip rows, so v = (z + half)/size reads it back
 * directly. r = moisture, g = canopy (before the slope cut), b = drainage lines,
 * a = land paint (128 = none).
 * Invariants: 8-bit UNORM values, so a sampler reading it can never see NaN;
 * ClampToEdge because the world ends at +-half and a wrapped field would paste
 * the far shore onto the near one. Mipmaps on: the far rings sample this texture
 * from kilometres away and an un-mipped 16 m texel would alias into the splat
 * choice, which is far more visible than the blur mipmaps cost.
 * How to change safely: the channel order belongs to fieldJob.ts; changing one
 * means changing the other and the shader, in one commit. */

import * as THREE from 'three';
import type { FieldBake } from '../../workers/fieldJob';

export function createFieldTexture(bake: FieldBake): THREE.DataTexture {
  const t = new THREE.DataTexture(bake.data, bake.n, bake.n, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = THREE.NoColorSpace; // data, not art: no sRGB decode anywhere
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; // the map wraps round the player (core/wrap.ts)
  t.needsUpdate = true;
  return t;
}

/** The neutral field: half-damp, treeless. With canopy 0 the leaf-litter layer
 * scores nothing, so the world is plain grass until the bake arrives - a dull
 * first frame, never a black or NaN one. */
export function createFieldStandIn(): THREE.DataTexture {
  const t = new THREE.DataTexture(
    new Uint8Array([128, 0, 0, 128]),
    1,
    1,
    THREE.RGBAFormat,
    THREE.UnsignedByteType
  );
  t.colorSpace = THREE.NoColorSpace;
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}
