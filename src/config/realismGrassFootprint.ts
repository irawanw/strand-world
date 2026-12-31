/* config/realismGrassFootprint.ts - the two FOOTPRINT fades that stop a minified blade
 * from sparkling (docs/realism/R2_FIX.md "RL2.13 Smooth grass").
 *
 * Purpose: real mode's sward measured CRISPER than live at the user's cam - the
 * high-frequency instrument (tools/hf_box.py: mean abs 4-neighbour Laplacian / mean grey
 * over the u3crisp box) reads live 0.284, real 0.432, and the user's words are "crisp not
 * smooth grass compare with live, really not comfortable in eye even antialiasing and
 * resolution set to max". Two per-pixel terms are high frequency BY CONSTRUCTION on a
 * blade smaller than a pixel:
 *   SPEC_FADE_PX  - a Blinn highlight is a function of the normal, and the pixels of a
 *     hairline blade each carry a slightly different one (the rounding, the wind, the
 *     per-blade tilt), so the lobe is a per-pixel coin flip. A real blade narrower than
 *     the eye's resolution reflects its whole width as ONE value: the lobe averages out.
 *   STRIP_FADE_K  - the baked blade strip is 256x32 texels on a blade a centimetre wide;
 *     past a few metres one screen pixel covers several texels and the blade samples an
 *     arbitrary PHASE of a pattern no eye can resolve. A mip level of that tile is its
 *     mean, so the contrast rides down to the strip's own mean as the level rises.
 * Both are footprint fades, not feature switches: near look is untouched, and the far
 * blade keeps the AVERAGE of what it used to flicker between.
 *
 * Inputs: none (constants). Outputs: two numbers, read by render/grass/grassLight.ts and
 * render/grass/grassMaterial.ts and consumed as `uSpecFade` / `uStripFade`
 * (shaders/grass/bladeFootprint.glsl).
 * Invariants: both are REAL-only. The live program never declares either uniform (the
 * shader reads them under `REAL_SPEC` / `REAL_GRASS_STRIP`), so a live page is
 * byte-identical and the live golden stays 0.000. STRIP_FADE_K 0 and SPEC_FADE_PX (0, 0)
 * are the identities: the build is then bit-for-bit the pre-RL2.13 build.
 * How to change safely: the two gates pull against each other. Widening SPEC_FADE_PX's
 * upper bound dims the LIT TIPS of near blades, which is CP2.5's p98 window - check p98,
 * not just HF. Raising STRIP_FADE_K flattens the midrib/vein detail, which is the near
 * box's veins gate - check the c1 near crop, not just HF. Both live in docs/TUNING.md. */

/** The lobe footprint window, in PIXELS OF BLADE WIDTH (lo, hi): at or below `lo` the
 * specular and tip-sheen lobes are gone, at or above `hi` they are whole, between them a
 * smoothstep. The brief's own numbers: a blade 1 px wide owns no highlight. */
export const SPEC_FADE_PX = [1.0, 3.0] as const;

/** The strip contrast KEPT per mip level of minification: 1.0 = a full mip chain's worth,
 * so two levels leave a quarter of the rib and five leave a thirty-secondth; 0.5 (what the
 * first round shipped) left enough of the rib on a hairline blade to read as a CHAIN OF
 * PALE DOTS along the stem - the dotted threads in the u3crisp crop, owned by `?rk=STRIP`
 * and by nothing else (MINPX and TNORMAL leave them). 0 = never fade. */
export const STRIP_FADE_K = 1.0;
