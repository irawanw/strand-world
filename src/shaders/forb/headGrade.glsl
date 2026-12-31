/* The dandelion head's GRADE, in ONE place (docs/G12_REFERENCE_PASS.md round 7
 * hand-over item). The near-geometry head (forbHeadDandelion.frag.glsl) and the far
 * card (forb.frag.glsl, the head branch for species 0) both call it, so the switch
 * between them at the fade distance cannot show a colour jump.
 * Inputs: gl_FragColor, and uGrade = (saturation gain, brightness gain, additive
 *   blue floor, GREEN trim), filled from config/forbNearHeadDandelion.ts (gradeSat,
 *   gradeGain, gradeBlueFloor, gradeGreenCut) by BOTH
 *   render/veg/nearHeadMaterial.ts and render/veg/forbUniforms.ts - one source.
 * Where it runs: AFTER <tonemapping_fragment> and BEFORE <colorspace_fragment>,
 *   i.e. in tone-mapped linear. Below tonemapping the eye does not see the change;
 *   after colorspace it is applied in sRGB and doubles up.
 * Invariants: the clamp comes BEFORE the gain - desaturating a bright saturated
 *   pixel drives BLUE negative (mix(l, rgb, 1.2) is l + 1.2*(b - l) < 0), and a
 *   floor added to a negative number is still negative, so it would clamp to 0 and
 *   the centre would keep B = 0. The floor stays additive and linear.
 * How to change safely: this chunk DECLARES uGrade, so a shader that includes it
 *   must not declare it again; keep the call gated to the dandelion head - the
 *   daisy, the yarrow, the leaves and the stems are not graded. */
uniform vec4 uGrade;

void applyDandGrade() {
  float l = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  gl_FragColor.rgb =
      max(mix(vec3(l), gl_FragColor.rgb, uGrade.x), vec3(0.0)) * uGrade.y;
  gl_FragColor.g *= uGrade.w;
  gl_FragColor.b += uGrade.z;
}
