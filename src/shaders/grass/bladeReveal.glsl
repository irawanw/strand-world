/* grass/bladeReveal.glsl - the arrival ramp for a streamed grass patch (RL2.9c).
 *
 * Why: the patch stream writes an instance record when a patch first passes the
 * draw tests, i.e. mid-walk, and the rebuild only happens every `rebuildDistM`
 * metres. Without a ramp the whole patch is at full strength in the first frame
 * that carries it - the pop the detector measures as a screen region whose grass
 * pixels jump and hold (docs/realism/R2_FIX.md RL2.9c). This is the grass twin of
 * lib/vegReveal.glsl (rock/shrub/tree on the shared cell stream), kept separate
 * because that chunk OWNS the `uTime` declaration and the blade program declares
 * its own in grass/bladeUniforms.glsl - a second declaration in one program is a
 * compile error. Same law, same clock (U.uTime), same keep-gate multiply.
 *
 * Inputs: uTime (seconds since boot, from grass/bladeUniforms.glsl),
 *         uGrassRevealS (window seconds, 0 = off; config/grass/reveal.ts),
 *         iBirth (per-instance attribute: the uTime second this patch started
 *         drawing; grassPatchCache stamps it, grassTierDraw carries it).
 * Output: grassReveal(birth) - 1 solid, 0 not yet. Space: none (time only).
 * Invariants: the caller multiplies this into the patch's SHARE and re-tests
 *         `rank <= share * ramp`, so a half-revealed patch draws exactly the
 *         blades a patch of that share would draw - the same rank order the
 *         distance fade already uses, so the ramp adds no new dither pattern and
 *         no new hash. uGrassRevealS = 0 (live, `?rk=REVEAL`) returns 1 and the
 *         caller skips the multiply entirely, which is what keeps live bit-exact.
 * How to change safely: the attribute is written by writeRecord (I_BIRTH);
 *         change REC, the offsets and the attribute list there together. */
#ifndef STRAND_BLADE_REVEAL_GLSL
#define STRAND_BLADE_REVEAL_GLSL

/** 1 = fully arrived, 0 = not yet. Patches that landed long ago (every
 * settled frame) short-circuit to 1 on the first compare.
 * `birth <= 0` means "no arrival": the bake records, the NEAR lattice, and any
 * geometry drawn with this material that carries no iBirth attribute (an
 * unbound attribute reads 0) all take it - a boot-time bake must never see a
 * half-revealed field.
 * Tried and dropped: a per-patch PHASE (hash(iIdx) * uGrassRevealS added to the
 * start), so a rebuild's whole ring would not ramp in unison. It measured
 * 19/12 pop regions against this plain ramp's 12/12 - inside the detector's own
 * run-to-run spread (12-16 on the SAME build), so it buys nothing and costs a
 * hash; the ring is not what the c1 detector sees. */
float grassReveal(const in float birth) {
  if (uGrassRevealS <= 0.0 || birth <= 0.0) return 1.0;
  return smoothstep(birth, birth + uGrassRevealS, uTime);
}
#endif
