/* lib/bladeCover.glsl - CP2.5c (docs/realism/R2_grass.md): ONE definition of "how much
 * blade is in front of this pixel", read by the blades that rank by it AND by the ground
 * that stands in for them. Before this file the fade lived only inside bladePlace's
 * `share`, so the ground could not use it without copying it - and a copy of a distance
 * fade is how a ring comes back (the same reason groundGrassFloor paints the blade colour
 * into the ground instead of soil).
 *
 * Inputs: `uBladeCover` = (r0, farM, fadeM) metres, all three from the grass KIND's own
 * layout - r0 = layoutParams(kind).r0 (the radius of full density, 0.75 x tiers[0].distM),
 * farM/fadeM the field end and the dissolve that spans the last fadeM metres before it.
 * The grass materials set it from layoutParams(kind) in grassKindUniforms.ts +
 * grassSystem.ts (next to the uRankR0 it replaces), the ground from the BLADE kind.
 *
 * Invariants:
 *   - bladeShareAt(d) is the blades' own rank share, byte-for-byte the formula bladePlace
 *     used before this file existed. bladePlace now calls it, so the two CANNOT drift.
 *   - bladeCoverAt(d) is 1 inside r0 and 0 at and past farM, and it is what the ground
 *     must believe: a pixel the blades do not draw is a pixel the ground has to sell.
 *   - Unconfigured (uBladeCover.y/z left at 0 by a material that never wires this group)
 *     returns 1.0, i.e. "blades cover it", which is exactly the pre-CP2.5c behaviour:
 *     an unwired material is an identity, never a NaN and never a bare-soil field.
 *   - No branch on a derivative, no hash, no texture: this runs per ground pixel.
 *
 * How to change safely: if the share curve changes, bladePlace changes with it - re-shoot
 * the c1/m1 plates (the blade population is the thing being measured) and re-read the
 * ground stand-in's `albedo`, because the crop it was measured from moves too. */
uniform vec3 uBladeCover; // (r0 m full-density radius, farM field end, fadeM dissolve span)

/** The radius of full blade density, metres (the number `uRankR0` used to carry): the
 * chunks that cut a fan or a leaf read this instead of a second uniform for the same value. */
float bladeR0M() {
  return uBladeCover.x;
}

/** The share of a patch's slots the blades keep at `d` metres (bladePlace's rank test). */
float bladeShareAt(float d) {
  return d <= uBladeCover.x ? 1.0 : (uBladeCover.x * uBladeCover.x) / (d * d);
}

/** What the ground has to stand in for at `d` metres: 1 where the sward is full,
 * 0 where nothing is drawn (past the field end), and the far dissolve in between. */
float bladeCoverAt(float d) {
  if (uBladeCover.y <= 0.0 || uBladeCover.z <= 0.0) return 1.0; // unwired: stay CP1.7
  float share = clamp(bladeShareAt(d), 0.0, 1.0);
  float keep = clamp((uBladeCover.y - d) / uBladeCover.z, 0.0, 1.0);
  return share * keep;
}
