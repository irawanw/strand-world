/* bladeTrail.glsl - stage: the walked path takes the blade away (F1,
 * planner 05:58, docs/R_REVISE_0600.md).
 *
 * Why a stage and not the density grid: the grids answer one question per TEXEL
 * (nearTile, 0.375 m, bilinear) or per PATCH CORNER (grassPatch), and a bilinear
 * field of patch-size cells can never draw a 1 m path - the blades between the
 * samples kept standing on the strip the player walks on. The trail is analytic
 * and already on the GPU for the ground, so the blade asks it directly at its own
 * root. The CPU grid kill stays: it is a cost saver, not the look.
 *
 * Reads: bl.xz (the root, world metres) and bl.height. Writes: bl.height, so the
 * stage takes Blade `inout` like every other stage - by value the ramp is computed
 * and thrown away, and only the reject lands, which is a bare line down a strip
 * that should be bare across.
 *
 * It runs AFTER the fades and the near boost for the same reason: a blade the path
 * took must not be re-inflated by anything downstream.
 * Returns false exactly where the kill is 0, and main() then leaves the blade
 * outside the clip volume like every other rejected stage - no fragments, no
 * draw cost, and no half-blade standing where the ground says bare.
 * Identity with the lab off: uTrailCount 0 makes trailBladeMul return exactly 1,
 * so the shipped sward is bit-for-bit the sward it always grew.
 * How to change safely: this runs AFTER the fades and the near boost, so nothing
 * downstream re-inflates a blade the path took; the width the kill uses is the
 * same uTrailHalf table the dirt and the CPU scatter read. */
bool bladeTrailKill(inout Blade bl) {
  float mul = trailBladeMul(bl.xz, 0.5);
  if (mul <= 0.0) return false;
  bl.height *= mul;
  return true;
}
