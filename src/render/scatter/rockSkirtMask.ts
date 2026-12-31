/* rockSkirtMask.ts - the rock's ring as a window the shaders can read
 * (docs/G13_HABITAT.md 4 H4b).
 *
 * Purpose: the skirt is 0.5-1.5 m wide, and the world's baked field texture is
 * METRES per texel, so the ring cannot live in it. What can carry it is a small
 * camera-following window at 0.5 m/texel - the window the forb field already uses
 * to cut the sward under a rosette (shared/maskWindow.ts) - filled from
 * `world/habitat/skirt.ts` over the rock index, so the taller grass and the
 * darker soil stand on the SAME ring the flower bake uses. One number, three
 * readers, no second opinion.
 *
 * Inputs: a `RockSkirtShape` (the composition's ring numbers plus the distance
 * field from `rockIndex.ts`), handed in by `habitatRockIndex.ts`.
 * Outputs: `texture` - the R8 DataTexture bound to `U.uSkirtMask`, and the window
 * (`originX`, `originZ`, `sizeM`) that `U.uSkirtWin` carries to the shaders.
 *
 * Invariants: nothing is written when no shape is armed: the texture stays all
 * zero, `uSkirtRaise`/`uSkirtSoil` are 0, and the shipped ground and sward are
 * untouched. The fill is 64x64 = 4096 memoised distance lookups, and it runs only
 * when the camera has walked out of the middle half of the window - standing
 * still costs nothing. Unlike the forb mask, this class's OWNER does write its
 * window uniform (`U.uSkirtWin` in habitatRockIndex.ts), so the shader samples
 * where the bytes actually are.
 *
 * How to change safely: texel size and window extent live in shared/maskWindow.ts
 * only; the shaders read them from `uSkirtWin`. If the ring ever needs
 * sub-decimetres, raise the resolution there, and re-measure the gate with
 * `tools/hab_skirt.mjs` - the CPU bake is still the number the gate is stated on. */
import { hashString } from '../../core/rng';
import { skirtInfluence, type RockSkirtShape } from '../../world/habitat/skirt';
import { MASK_TEXELS, MaskWindow, maskCentreX, maskCentreZ } from '../shared/maskWindow';

/** the noise's identity: a purpose string, not a number (core/rng.ts seeds it) */
const FOOT_NOISE = 'rockFootRing';
/** R2e: the second hash, the one that opens the sward back into the foot. */
const FOOT_BREAK = 'rockFootBreak';
/** a stable 0..1 hash of one texel, in WORLD terms (the texel grid is fixed) */
function hash(purpose: string, i: number, j: number): number {
  return hashString(`${purpose}:${i}:${j}`) / 0xffffffff;
}

export class RockSkirtMask extends MaskWindow {
  constructor() {
    /* R2 (planner 00:16): the shelter ring (taller sward, more flowers) is metres
     * wide and the FOOT ring (trodden dirt at the stone) is a metre - two shapes,
     * so this window carries four bytes a texel: R = shelter, G = foot. */
    super('rock_skirt', 4);
  }

  /** Write both rings for this window. Cheap per texel: `skirtInfluence` returns
   * 0 the moment the distance is past the ring, and the distance is memoised.
   * Without a foot the G channel repeats R, so a composition that names no foot
   * ring keeps the ground term it had before this channel existed. */
  fill(
    shape: RockSkirtShape,
    foot?: { readonly ringMinM: number; readonly ringMaxM: number; readonly jitterFrac: number; readonly breakFrac: number }
  ): void {
    /* the foot ring is MUTATED per texel - one object, no allocation in the loop -
     * because its outer border is ragged (R2b, planner 01:17: "ragged noise on its
     * outer border, not a circle"). A trodden foot is not a compass stroke; a
     * perfect circle around every stone is the tell that reads as a decal. The
     * jitter is a hash of the texel, so the raggedness is in WORLD space and does
     * not crawl when the window slides. */
    const footShape: { distance: RockSkirtShape['distance']; ringMinM: number; ringMaxM: number } | null =
      foot ? { distance: shape.distance, ringMinM: foot.ringMinM, ringMaxM: foot.ringMaxM } : null;
    const jitter = foot ? foot.jitterFrac : 0;
    const brk = foot ? foot.breakFrac : 0;
    /* `breakFrac` 0 is OFF, not "multiply by the noise": the ring is then the
     * shape's own weight, byte for byte (the unit tests and any caller that has
     * no opinion about the sward depend on that). */
    const span = 1 - brk;
    for (let j = 0; j < MASK_TEXELS; j++) {
      const z = maskCentreZ(this.originZ, j);
      for (let i = 0; i < MASK_TEXELS; i++) {
        const x = maskCentreX(this.originX, i);
        const o = (j * MASK_TEXELS + i) * this.channels;
        this.data[o] = Math.round(skirtInfluence(shape, x, z) * 255);
        if (footShape) {
          footShape.ringMaxM = foot!.ringMaxM * (1 + jitter * (hash(FOOT_NOISE, i, j) - 0.5));
          /* R2e (planner 02:56): "broken by sward rather than a solid band". A
           * second hash, blocked to 2x2 texels (1 m clumps), so the foot is a
           * broken line of soil with grass growing back into it: below `breakFrac`
           * the texel is meadow, above it the weight ramps over the rest. */
          const n = hash(FOOT_BREAK, i >> 1, j >> 1);
          const open = brk <= 0 ? 1 : Math.min(1, Math.max(0, (n - brk) / span));
          this.data[o + 1] = Math.round(skirtInfluence(footShape, x, z) * open * 255);
        } else {
          this.data[o + 1] = this.data[o]!;
        }
      }
    }
  }
}
