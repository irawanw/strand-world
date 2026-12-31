/* grass/bladeFrame.glsl - stage 7: which way the blade faces, and the wind.
 *
 * Returns a BladeFrame (bladeState.glsl).
 * Facing: the three fans are 120 deg apart with a quarter-turn of jitter each
 *   (coplanar blades read as one flat card). Edge-on blades yaw their WIDTH
 *   axis toward the viewer by up to uFaceYawBlend (the Ghost of Tsushima
 *   coverage trick), gated in from 2-6 m because right at the camera the view
 *   vector swings per blade and would shimmer. The yaw target takes the sign of
 *   the blade's own face, and every displacement uses face0 (the fixed world
 *   facing): otherwise the whole mat leans one way and swings with the camera.
 * Wind: a steady lean with the wind plus each blade's own flutter (a pure sine
 *   would sway the field in lockstep), plus the gust field (lib/wind.glsl). */

/* R2b (planner 01:17): the sward right at a stone's foot lies AGAINST it. The
 * foot ring is a scalar window (uSkirtMask .g), so the direction comes from the
 * ring's own gradient: four extra texel taps, and the stone is up the fall-off,
 * i.e. in -grad. No lab, no rock in the window => weight 0 and the wind bend
 * comes back exactly, which is what keeps the shipped sward untouched. */
void bladeSkirtLean(Blade bl, out vec2 dir, out float w) {
  vec2 suv = (bl.xz - uSkirtWin.xy) / uSkirtWin.z;
  float e = 0.5 / uSkirtWin.z; // one mask texel (MASK_TEXEL_M) in uv
  float inWin = step(0.0, suv.x) * step(suv.x, 1.0) * step(0.0, suv.y) * step(suv.y, 1.0);
  vec2 uv = clamp(suv, 0.0, 1.0);
  w = texture(uSkirtMask, uv).g * inWin * (1.0 - uKind);
  float gx = texture(uSkirtMask, clamp(uv + vec2(e, 0.0), 0.0, 1.0)).g -
             texture(uSkirtMask, clamp(uv - vec2(e, 0.0), 0.0, 1.0)).g;
  float gz = texture(uSkirtMask, clamp(uv + vec2(0.0, e), 0.0, 1.0)).g -
             texture(uSkirtMask, clamp(uv - vec2(0.0, e), 0.0, 1.0)).g;
  vec2 away = vec2(gx, gz) * inWin;
  float len = length(away);
  dir = len > 0.0 ? -away / len : vec2(0.0);
}

BladeFrame bladeFrame(Blade bl) {
  BladeFrame fr;
#ifdef G_TUFT
  // tuft fans: K stem fans evenly over the circle, the leaf between fans 0
  // and 1, and the same per-blade yaw jitter (it overlaps neighbours at
  // K = 12 on purpose - an even 12-fan wheel reads as a wheel).
  float fanYaw = (aFan * TAU) / uTuftFans + bl.isLeaf * (TAU / (2.0 * uTuftFans)) +
    (bl.fh.x - 0.5) * 1.6;
#else
  float fanYaw = (aFan * TAU) / 3.0 + (aFan > 2.5 ? TAU / 6.0 : 0.0) + (bl.fh.x - 0.5) * 1.6;
#endif
#ifdef REAL_CARDS
  // CP2.9a BAKE arm only (uBakeYawK is 0 on the live page, 1 in the bake):
  // randomise the yaw per blade so the 90 deg atlas view is a dense fringe,
  // not an edge-on rake. The branch never runs live, so live plates cannot move.
  if (uBakeYawK > 0.0) bl.g.x = fract(bl.g.x + (bl.fh.y - 0.5) * uBakeYawK);
#endif
  /* `fan` is the blade's BEND direction: the splay, carpet bend and lean all push
   * the upper rows along face0 = fan. The WIDTH axis is the fan turned 90 deg, so a
   * blade bends over its flat face like a real leaf. Width along the bend (the old
   * code) folds a bent blade's upper half onto its own spine: a zero-width ribbon
   * that rasterizes as a long dotted hairline from EVERY view, which no pixel-width
   * floor or edge-on boost can widen (the 12-02/12-03 "dotted wires"). The yaw is
   * a uniform hash per blade, so upright blades are statistically unchanged. */
  vec2 fan = vec2(cos(bl.g.x * TAU + fanYaw), sin(bl.g.x * TAU + fanYaw));
  vec2 face = vec2(-fan.y, fan.x);
  vec2 toCam = cameraPosition.xz - bl.xz;
  float camLen = max(length(toCam), 1e-3);
  vec2 faceTarget = vec2(-toCam.y, toCam.x) / camLen;
  faceTarget *= dot(face, faceTarget) < 0.0 ? -1.0 : 1.0;
  fr.face0 = fan;
  float edgeOn = abs(dot(face, toCam / camLen));
  fr.face = normalize(mix(
      face,
      faceTarget,
      uFaceYawBlend * (1.0 - uKind) * edgeOn * smoothstep(2.0, 6.0, bl.d)
    ));
  fr.right = vec3(fr.face.x, 0.0, fr.face.y);
  fr.side = vec3(fr.right.z, 0.0, -fr.right.x);
  float gust = windGustAt(bl.xz, uWindDir, uWindSpeed, uTime);
  float speed = uWindSpeed * (1.0 + uGust * gust);
  float phase = bl.g.y * TAU + (bl.k.x - 0.5) * uPhaseJitter * TAU;
  vec2 rockDir;
  float rockW;
  bladeSkirtLean(bl, rockDir, rockW);
  fr.sway = uLeanPerMps * speed * (0.7 + 0.5 * sin(uTime * uSwayRate + phase)) +
            gust * uGustLean + uSkirtLean * rockW;
  fr.curl = (bl.k.x - 0.5) * 2.0 * uCurl;
  vec3 windV = vec3(uWindDir.x, 0.0, uWindDir.y) + vec3(fr.face0.x, 0.0, fr.face0.y) * 0.25;
  /* at full foot weight the bend points at the stone, at zero it is exactly the
   * wind bend - a mix, not an add, so no direction is ever doubled */
  fr.bendDir = normalize(windV * (1.0 - rockW) + vec3(rockDir.x, 0.0, rockDir.y) * rockW);
#ifdef REAL_GRASS_SHAPE
  /* CP2.2d (planner d391dc0): the arch direction belongs to the frame, not to the
   * two stages that use it. A lodged blade pushes its tip along its OWN yaw, a
   * free one along the wind bend, and the mix is the CP2.1 rule; computing it here
   * once is what takes the duplicate normalize/cos/sin out of every vertex. */
  fr.archDir = normalize(mix(vec2(cos(bl.lodgeYaw), sin(bl.lodgeYaw)), fr.bendDir.xz, 0.25));
#endif
  return fr;
}
