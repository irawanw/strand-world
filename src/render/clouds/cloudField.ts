/* cloudField.ts - the baked cloud field as a GPU texture.
 * Purpose: turn world/cloudNoise.ts's deterministic RGBA bands into one
 * mipmapped, wrapping DataTexture, so the sky shader pays one fetch per pixel
 * instead of an fbm (the guide's speed rule for a 3060).
 * Inputs: (seed, size). The bake is pure and deterministic, so the same seed
 * uploads the same bytes on every box and in every screenshot.
 * Outputs: a THREE.DataTexture the caller must dispose; the caller also owns
 * assigning it to `U.uCloudTex` (see cloudSystem.ts).
 * Model: RGBA8, RepeatWrapping in both axes (the field is periodic, so the
 * wrap is seamless), trilinear with generated mipmaps - the far horizon covers
 * kilometres of layer per pixel and without mips that region would shimmer.
 * Invariants: `colorSpace` stays NoColorSpace: these bytes are a data field, and
 * an sRGB decode of them would make `cover` mean something different on every
 * colour-managed path. Size must be a power of two (mip chain) and must match
 * CLOUD_TEXELS in shaders/lib/clouds.glsl, which uses it for the LOD footprint.
 * How to change safely: to add a band, extend the bake in cloudNoise.ts and the
 * band blend in clouds.glsl together; to change the size, change
 * CLOUD_V1.textureSize and CLOUD_TEXELS together, then re-pin the texel values in
 * world/cloudNoise.test.ts. */
import * as THREE from 'three';
import { bakeCloudField } from '../../world/cloudNoise';

export function createCloudTexture(seed: number, size: number): THREE.DataTexture {
  const tex = new THREE.DataTexture(bakeCloudField(seed, size), size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  // raw data, not a picture: flipping it on upload would mirror the field and
  // break the parity with sampleCloudBand() that cloudSystem's telemetry needs
  tex.flipY = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}
