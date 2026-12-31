/* grass/bladeWidth.glsl - stage 6: the leaf's frame on its stem, and the
 * blade's width.
 *
 * Writes: bl.leafRootFrac, bl.leafRoot (m), bl.lean (rad) - all 0 for a blade;
 *         bl.width - HALF-width at the root, metres.
 * Width chain, in order (each step is one named config key):
 *   population width (carpet uCarpetWidth / tussock uWidthRange)
 *   -> hard look limits uBladeMax (max width, max width:length) - perfLook.ts
 *   -> screen-space floor uMinPxWidth (a sub-pixel blade shimmers)
 *   -> sparse-field survivor boost (min(uWidthBoostMax, 1/sqrt(share)))
 *   -> seed stem, leaf multipliers
 *   -> tall blades narrow (uWidthTallFromM .. 2x, down to uWidthTallScale)
 * How to change safely: the floor must stay before the bend (bladeVertex), or a
 *   leaning blade's base tears off. */

/* arm `?gNear=1`: the near-band boost (config/grass/nearBoost.ts). uNearBoost =
 * (heightK, widthK, taperNearM, taperFarM); OFF is (1,1,0,1) -> every mix below
 * is the identity. The boost is a function of CAMERA distance, not patch data:
 * a blade grows smoothly as you approach (no tier pop), hashes never move,
 * and blades past the taper cost the same as in the flags-off build. */
uniform vec4 uNearBoost;

float nearBoostH(float dM) {
  return mix(uNearBoost.x, 1.0, smoothstep(uNearBoost.z, uNearBoost.w, dM));
}
/* The two hard look limits (config/perfLook.ts, `?gMaxW`/`?gMaxR`):
 * uBladeMax = (maxWidthM, widthPerLength) where widthPerLength is 1/N for a
 * 1:N cap, both in FULL-width units, 0 = off (identity). Length is the blade's
 * final length (bl.height, already carrying every height scale). Applied to the
 * population width AND again after the multipliers, because the sparse-survivor
 * boost and the near boost widen: no wide short blade survives either way. The
 * screen-space floor below is deliberately outside the limits - it is a shimmer
 * guard, not a look choice, and its own worst on-screen ratio is measured
 * separately (docs/G8_PERF.md). */
uniform vec2 uBladeMax;

float bladeMaxCap(float w, float lengthM) {
  if (uBladeMax.x > 0.0) w = min(w, uBladeMax.x * 0.5);
  if (uBladeMax.y > 0.0) w = min(w, uBladeMax.y * max(lengthM, 0.0) * 0.5);
  return w;
}

void bladeLeafFrame(inout Blade bl) {
  bl.leafRootFrac = mix(uLeafRootFrac.x, uLeafRootFrac.y, bl.fh.y);
  bl.leafRoot = bl.isLeaf * bl.leafRootFrac * bl.stemH;
  bl.lean = bl.isLeaf * radians(mix(uLeafLeanDeg.x, uLeafLeanDeg.y, bl.fh.w));
  /* CP2.2d: the rise rate is read by two stages per vertex (bladeRiseY for the
   * position, bladeNormal for the tangent), so cache the cosine where lean is
   * born. Unconditional: the OFF arm reads the same rise rate, and cos is exact,
   * so no pixel moves. */
  bl.cosLean = cos(bl.lean);
}

void bladeWidth(inout Blade bl) {
  float w = mix(mix(uCarpetWidth.x, uCarpetWidth.y, bl.h.w),
                mix(uWidthRange.x, uWidthRange.y, bl.h.w), bl.isTussock) * 0.5;
  w = bladeMaxCap(w, bl.height);
  w = max(w, uMinPxWidth * uMinPxScale * max(bl.d, 0.1) / max(uPxPerMetre, 1e-3));
  w *= min(uWidthBoostMax, inversesqrt(max(bl.share, 0.01)));
  w *= mix(1.0, uSeedStemWidth, bl.isSeed);
  /* (12-13) no extra thinning for straw/straggler blades: the 0.6x made the long
   * pale strands the user calls 'very thin and very long'. Dry colour stays. */
  w *= mix(1.0, uLeafWidth, bl.isLeaf);
  w *= mix(1.0, uWidthTallScale, smoothstep(uWidthTallFromM, 2.0 * uWidthTallFromM, bl.height));
  /* arm `?gNear=1`: the width twin of the height boost (nearBoostH above). */
  w *= mix(uNearBoost.y, 1.0, smoothstep(uNearBoost.z, uNearBoost.w, bl.d));
  w = bladeMaxCap(w, bl.height);
  bl.width = w;
}
