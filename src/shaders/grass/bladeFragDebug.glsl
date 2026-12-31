/* grass/bladeFragDebug.glsl - the blade ISOLATION views, so the gate can
 * measure floor and blades SEPARATELY (the frame average hid the worm cam's
 * straw-on-mint split). Shared uDebugView (`?dbg=N`), called after the dissolve
 * so the alpha cutout still shapes the mask:
 *   51 - flat grey: every blade pixel, for the blade-mean mask (measure
 *        the grass-ON frame over these pixels);
 *   52 - population map: green = green blade, yellow = straw blade, the
 *        straw SHARE count (gate 15-40 % in the near 0-10 m).
 *   53 - the crease alone (`?gCrease=1`): 0.6 grey blade with the dark axis
 *        core, so the line's width and the distance at which the minPx gate
 *        drops it can be measured instead of eyeballed.
 * 0.6 grey and the pure hues survive the early return untonemapped as
 * 153 / (0,153,0)-ish sRGB, far from any ground or sky value; the post
 * DOF blurs the edge by a pixel, the threshold absorbs it. */
bool bladeFragDebug(out vec4 color) {
  if (uDebugView == 51) { color = vec4(vec3(0.6), 1.0); return true; }
  if (uDebugView == 52) {
    color = vec4(mix(vec3(0.0, 0.6, 0.0), vec3(0.6, 0.6, 0.0), vStraw), 1.0);
    return true;
  }
  if (uDebugView == 53) { color = vec4(vec3(0.6 - 0.35 * bladeCreaseMask()), 1.0); return true; }
  return false;
}
