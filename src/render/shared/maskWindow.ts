/* maskWindow.ts - the camera-following R8 window the habitat masks share
 * (docs/G13_HABITAT.md 4 H2/H4b).
 *
 * Purpose: two features need the same thing - a small window of ground, centred
 * on the camera, at a resolution fine enough to carry a metre-scale shape that
 * the baked world textures (metres per texel) cannot: the forb system cuts the
 * sward under a rosette (render/veg/forbMask.ts) and a rock's skirt raises the
 * grass and darkens the soil around a stone (render/scatter/rockSkirtMask.ts).
 * This file owns the WINDOW - the texture, the texel grid, and the rule that keeps
 * a sliding camera from making a mask swim under the ground. What the window
 * CONTAINS is each mask's own business.
 *
 * Inputs: a texture name, and the camera's world XZ from whoever owns the mask.
 * Outputs: `texture` (an R8 `DataTexture` bound to a `U.u*Mask` uniform), `data`
 * (the 0..255 bytes to write), `originX`/`originZ`/`sizeM` (the window, which a
 * `U.u*Win` uniform carries to the shader as origin x,z + size in metres).
 *
 * Invariants: the origin snaps to WHOLE TEXELS, so the mask is static in WORLD
 * space: a moving camera slides the window contents coherently and each shader's
 * own edge fade hides the shift (the no-pop rule). `upload()` after writing, and
 * a window nobody wrote to is all zero, which every reader treats as "off".
 *
 * How to change safely: texel size and window extent live HERE only - both
 * shaders read them from their `u*Win` uniform, so a finer mask costs memory and
 * fill time, nothing else. A third mask should extend this file's callers, not
 * copy it: `structure_check`'s dupBlocks rule is what says so. */
import * as THREE from 'three';
import { configureBakedTile } from './dataTexture';

/** window side, in texels */
export const MASK_TEXELS = 64;
/** metres per texel: 32 m across, fine enough for a 0.5 m rosette or a 1.5 m ring */
export const MASK_TEXEL_M = 0.5;
/** window extent, metres (the third component of every `u*Win` uniform) */
export const MASK_SIZE_M = MASK_TEXELS * MASK_TEXEL_M;

/** Ground centre of texel column `i` / row `j`, world metres. */
export function maskCentreX(originX: number, i: number): number {
  return originX + (i + 0.5) * MASK_TEXEL_M;
}

export function maskCentreZ(originZ: number, j: number): number {
  return originZ + (j + 0.5) * MASK_TEXEL_M;
}

export class MaskWindow {
  readonly texture: THREE.DataTexture;
  /** the mask's bytes, 0..255; write them, then `upload()` */
  readonly data: Uint8Array;
  /** window origin (world x) - always a whole number of texels */
  originX = 0;
  /** window origin (world z) - always a whole number of texels */
  originZ = 0;
  /** window extent, metres - the third component of the `u*Win` uniform */
  readonly sizeM = MASK_SIZE_M;

  /** One channel (R8) is the norm; a mask that carries two shapes in one window
   * asks for four (RGBA8) and owns the meaning of the extra bytes. */
  constructor(name: string, readonly channels: 1 | 4 = 1) {
    this.data = new Uint8Array(MASK_TEXELS * MASK_TEXELS * channels);
    this.texture = new THREE.DataTexture(
      this.data,
      MASK_TEXELS,
      MASK_TEXELS,
      channels === 1 ? THREE.RedFormat : THREE.RGBAFormat
    );
    this.texture.name = name;
    configureBakedTile(this.texture);
  }

  /** True when the camera has walked out of the middle half of the window, i.e.
   * the ground it is standing on is no longer covered with room to spare. Callers
   * that only re-fill on this test cost nothing while the camera stands still. */
  needsReanchor(camX: number, camZ: number): boolean {
    const q = MASK_SIZE_M * 0.25;
    const xLo = this.originX + q;
    const xHi = this.originX + MASK_SIZE_M - q;
    const zLo = this.originZ + q;
    const zHi = this.originZ + MASK_SIZE_M - q;
    return camX < xLo || camX > xHi || camZ < zLo || camZ > zHi;
  }

  /** Re-anchor the window on the camera, snapped to whole texels. */
  reanchor(camX: number, camZ: number): void {
    this.originX = Math.floor(camX / MASK_TEXEL_M) * MASK_TEXEL_M - MASK_SIZE_M * 0.5;
    this.originZ = Math.floor(camZ / MASK_TEXEL_M) * MASK_TEXEL_M - MASK_SIZE_M * 0.5;
  }

  /** Forget every previous write (start a splat or fill pass). */
  clear(): void {
    this.data.fill(0);
  }

  /** Ship this window's bytes to the GPU. */
  upload(): void {
    this.texture.needsUpdate = true;
  }

  dispose(): void {
    this.texture.dispose();
  }
}
