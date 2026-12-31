/* grass/bladeCrease.glsl - the mask of the dark crease on a blade's axis
 * (config/grass/bladeDetail.ts, arm `?gCrease=1`).
 *
 * A leaf is a folded tube: the two shoulders catch the key and the axis between
 * them stays dark. Our blades are flat ribbons whose only across-width shading
 * is the wide midrib-to-edge fold, so a face-on blade is one flat value. This
 * mask is the missing narrow core. It is its own chunk because both the albedo
 * (bladeFragAlbedo) and the isolation view (?dbg=53, bladeFragDebug) need the
 * SAME line - the view exists to show this stage alone.
 *
 * Spaces: vAcross is the blade's across-width coordinate, -1 at one edge, +1 at
 * the other, screen-independent. uCrease is (halfWidth, dark, minPx).
 * Invariant: uCrease == (0,0,0) => the mask is 0 everywhere except the exact
 * axis pixel, and every caller multiplies it by uCrease.y (0), so the off arm
 * is byte-identical.
 * How to change safely: the width gate must stay in screen space (fwidth) - a
 * world-space gate would keep drawing a sub-pixel line on far blades and it
 * aliases to dots. */

/** 1 on the axis core, 0 outside it or below uCrease.z px of blade width. */
float bladeCreaseMask() {
  float across = abs(vAcross);
  // fwidth(across) is the across-blade change per pixel, so the blade is about
  // 2/fwidth pixels wide; the core is two pixels of that change wide at least,
  // so it never thins below one pixel before the width gate removes it.
  float perPx = max(fwidth(across), 1e-4);
  float core = 1.0 - smoothstep(uCrease.x, uCrease.x + 2.0 * perPx, across);
  return core * smoothstep(uCrease.z, max(2.0 * uCrease.z, uCrease.z + 0.5), 2.0 / perPx);
}
