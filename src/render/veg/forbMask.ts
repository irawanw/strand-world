/* forbMask.ts - the short-sward mask window the forb field splats for grass.
 * Purpose: flowers must sit TUCKED in the sward, not vanish behind a 30 cm
 * turf or stand in a mown clearing: every rosette splats a soft disc into a
 * camera-following R8 window, and grass.vert.glsl draws the blades under it at
 * a reduced height.
 * Inputs: rosette world positions from the forb system's picked cells.
 * Outputs: `texture` - the 64x64 R8 DataTexture bound to `U.uForbMask`, plus the
 * window (`originX`, `originZ`, `sizeM`) that `U.uForbMaskWin` carries to the
 * shader. The window itself is shared with the rock skirt's ring
 * (shared/maskWindow.ts, which owns the texel grid and the snapping); what lives
 * here is only what gets written into it.
 * Invariants: the window origin snaps to whole texels, so the mask is static in
 * WORLD space: a moving camera shifts the window contents coherently and the
 * shader's edge fade hides the shift (no-pop rule). `clear()` before a splat
 * pass, `upload()` after. With the forb field off nothing splats, the
 * mask stays zero and no grass is cut.
 * KNOWN BREAKAGE (executor 11-08, reported, NOT fixed here): nobody writes
 * `U.uForbMaskWin`, so the shader still believes the window sits at world
 * (0,0)..(32,32) while this class re-anchors it on the camera. The tuck therefore
 * only lands for grass inside that square - i.e. nowhere in the field, whose
 * plots sit thousands of metres out. The one-line fix lives in the forb system,
 * not here, and it MOVES the shipped world (the sward shortens around every
 * dandelion), so it is the planner's call, not a drive-by.
 * How to change safely: texel size and window extent live in shared/maskWindow.ts
 * only; the shader reads them from `uForbMaskWin`. */
import { smoothstep } from '../../core/math';
import { MASK_TEXELS, MASK_TEXEL_M, MaskWindow, maskCentreX, maskCentreZ } from '../shared/maskWindow';

/** The disc a rosette cuts, in texels: the CLUMP, not the plant. */
const SPLAT_RADIUS_TEXELS = 2;

export class ForbMask extends MaskWindow {
  constructor() {
    super('forb_short_sward');
  }

  /** Max-blend one CLUMP disc (world point) into the window. The disc covers the
   * whole clump, not just the rosette: the plants of a clump spread over
   * ~1.2 m (clumpSigmaM 0.4-0.5), and a tuck that stops at the rosette leaves
   * the heads standing in an uncut wall. */
  splatRosette(px: number, pz: number): void {
    const tx = Math.floor((px - this.originX) / MASK_TEXEL_M);
    const tz = Math.floor((pz - this.originZ) / MASK_TEXEL_M);
    for (let j = tz - SPLAT_RADIUS_TEXELS; j <= tz + SPLAT_RADIUS_TEXELS; j++) {
      if (j < 0 || j >= MASK_TEXELS) continue;
      for (let i = tx - SPLAT_RADIUS_TEXELS; i <= tx + SPLAT_RADIUS_TEXELS; i++) {
        if (i < 0 || i >= MASK_TEXELS) continue;
        const dx = maskCentreX(this.originX, i) - px;
        const dz = maskCentreZ(this.originZ, j) - pz;
        const v = 1 - smoothstep(0.25, 0.7, Math.hypot(dx, dz));
        if (v <= 0) continue;
        const k = j * MASK_TEXELS + i;
        const b = Math.round(v * 255);
        if (b > (this.data[k] ?? 0)) this.data[k] = b;
      }
    }
  }
}
