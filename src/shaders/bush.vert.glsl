/* bush.vert.glsl (V1a) - plant one generated shrub on the DRAWN terrain, and let
 * it move in the wind.
 * Spaces: aXZ / aCuts / uCamXZ world metres (+Y up); `position` is the variant's
 * own model space, y = 0 at the root crown; out = world + clip.
 * Attributes - the same interleaved 13-float record the rocks use, written by
 *   world/scatter/scatter.ts (INSTANCE_STRIDE):
 *   aXZ       vec2  instance root, world XZ
 *   aCuts     vec3  the PLANTED BASE: the R2 cut channels at aXZ minus the sink
 *   aRotTilt  vec4  yaw as cos/sin, then the lean axis-angle (x, z), y implicit 0
 *   aParams   vec3  uniform scale, albedo gain, variant index
 *   aPart     float 0 = twig (flat bark), 1 = leaf (alpha-cutout card). Mesh only.
 * Uniforms: uCuts (lib/cuts.glsl), uCamXZ this frame's camera XZ,
 *   uFade (x = far dissolve start m, y = its width), uFadeIn (x = near fade-in
 *   start m, y = its width; the CARD uses it to arrive over the same band the mesh
 *   dissolves out, which is what removes the LOD pop), uSway (x = lean metres per
 *   m/s at 1 m up, y = flutter rate 1/s), uDryMix (per-bush share of the dry
 *   FIELD's straw pull). lib/macro.glsl OWNS uMacro, uDryRamp and uHexA: declaring
 *   any of them here again is a redefinition, and GLSL aborts the whole program on
 *   one - which is how every shrub in the world vanished at once.
 * Outputs (varyings): vWorld/vNormal world, vUv the leaf/atlas uv, vTint the albedo
 *   gain, vDry this bush's straw share, vViewZ for fog, vKeep 1 = solid 0 = gone,
 *   vLeaf the twig/leaf flag (mesh only).
 * Invariants:
 *   - the chunks this file includes (macro needs hextile) must be FED by
 *     createBushMaterials: uHexA comes from the same SPLAT_V1.render rows the
 *     ground's own uniforms use, so a shrub wears the soil's field and not zero.
 *   - the height comes from `cutsBlend` - the terrain's own expression at the same
 *     world XZ - so a shrub cannot float at distance the way a CPU-baked height
 *     does (the PV-a rule, unchanged).
 *   - the wind bend grows with the SQUARE of the height above the root: a shrub
 *     pivots at the ground, not at its middle. `p.y` is already scaled, so the
 *     reference height is 1 m in world metres, which is what the presets bake at.
 *   - the two fades multiply into ONE keep value, so a pixel is either drawn or
 *     discarded (lib/dither.glsl) and the LOD crossfade never needs sorting.
 * How to change safely: the instance transform is lib/vegPlace.glsl (the
 *   yaw-then-lean ORDER lives there now); keep `aPart` out of the CARD
 *   build: the card has no leaves, it IS one baked picture. */
#include "lib/vegVert.glsl"

uniform vec2 uSway;

#ifndef CARD
attribute float aPart;
#endif

#ifndef CARD
varying float vLeaf;
#endif

#ifdef HERO
/* TB1: the per-leaf hue jitter seed. `aHeroC` is the leaf-card face centre,
 * written per face by heroAssets.ts - it exists only on the hero geometry,
 * and HERO is compiled only by the hero material. */
attribute vec3 aHeroC;
varying float vLeafHue;
#endif

void main() {
  vec3 p;
  vec3 n;
  vegPlace(position, normal, aParams.x, p, n);
#ifdef HERO
  // TB1: same edge-on cross-quad cull as tree.vert's heroEdgeF - a shrub card
  // turned edge-on is a dark hairline against the sea behind the hero bush.
  if (aPart > 0.5) {
    vec2 toCam = uCamXZ - (aXZ + p.xz);
    vec2 n2 = normal.xz;
    if (dot(n2, n2) > 1e-6 && dot(toCam, toCam) > 1e-6) {
      float f = smoothstep(0.10, 0.35, abs(dot(normalize(n2), normalize(toCam))));
      vec3 c = aHeroC * aParams.x; // p is already scaled by vegPlace
      p = c + (p - c) * f;
    }
  }
#endif

  // Wind: the same gust field the sea and the grass read (lib/wind.glsl), so a
  // shrub leans with the sward around it and never against it.
  vec2 w = windAt(aXZ, uWindDir, uWindSpeed, uGust, uTime);
  // One phase per bush, so a hillside does not sway in lockstep.
  float phase = hash12(aXZ) * 6.2831853;
  float h = max(p.y, 0.0);
  float k = h * h * (0.75 + 0.25 * sin(uTime * uSway.y + phase));
#ifndef CARD
  // A leaf is light: it flutters at more than twice the twig amplitude.
  k *= mix(1.0, 2.2, aPart);
#endif
  p.xz += w * (uSway.x * k);

  float base = cutsBlend(aCuts, aXZ, uCamXZ);
  vWorld = vec3(aXZ.x, base, aXZ.y) + p;
  vNormal = normalize(n);
  vUv = uv;
#ifndef CARD
  vLeaf = aPart;
#endif
#ifdef HERO
  vLeafHue = hash12(vec2(aHeroC.x + aHeroC.y * 1.7, aHeroC.z - aHeroC.y * 0.9)) * 2.0 - 1.0;
#endif

  vegTintDry(aParams.y);

  vec4 mv = viewMatrix * vec4(vWorld, 1.0);
  vViewZ = -mv.z;
  vKeep = vegFade();
  gl_Position = projectionMatrix * mv;
}
