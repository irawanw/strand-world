/* forbCaps.frag.glsl - paint the dome's real floret caps (forbCaps.vert.glsl).
 * Purpose: a bullet is a rounded bump, so its colour is a RAMP along its own
 *   height - the deep gold of the gap at its foot, the lit gold of a bullet top
 *   at its tip - and the hemisphere normals from the vertex shader make the sun
 *   roll over it. The painted disc's own grain stays under it (the caps only
 *   cover part of the disc at any distance), so the two read as one surface.
 * Inputs: vWorld/vNormal/vViewZ/vKeep from lib/vegFrag.glsl, vT the height along
 *   the cap (0 base ring -> 1 tip).
 * Uniforms: uNearDisc / uNearDiscShade the two golds the config sampled from
 *   reference/daisy/ (a bullet's lit top, the gap between two of them),
 *   uHeadDiffuseFloor the translucent floor shared with the head mesh, plus the
 *   shared sun/sky/ground/fog bundle the forb material carries.
 * Outputs: linear-light RGBA.
 * Invariants:
 *   - no alpha test and no dither here: a cap arrives by GROWING (the vertex
 *     shader's hash fade), so its edge is geometry, not a threshold;
 *   - the shading terms are the head mesh's (same key, same sky/ground ambient,
 *     same atmosphere), so a cap and the disc under it cannot disagree in tone.
 * How to change safely: the palette is config/forbNearHead.ts; the shape is
 *   forbCaps.vert.glsl. */
#include "lib/vegFrag.glsl"

uniform vec3 uNearDisc;
uniform vec3 uNearDiscShade;
uniform float uHeadDiffuseFloor;
uniform float uActive;

varying float vT;

void main() {
  if (uActive <= 0.001) discard;
  vec3 viewDir = normalize(cameraPosition - vWorld);
  // the caps are DoubleSide and their foot is sunk into the disc: flip the
  // normal toward the viewer so a back face never shades backwards
  vec3 n = vNormal * (dot(vNormal, viewDir) < 0.0 ? -1.0 : 1.0);
  // the ramp runs from the gap gold to the lit gold, but never all the way to
  // the gap: a packed disc reads as one bright surface with dark seams, not a
  // field of individually shaded cones.
  vec3 albedo = mix(uNearDiscShade, uNearDisc, 0.35 + 0.65 * vT);

  vec3 key = vegKeyLight(vWorld.xz);
  float hl = max(dot(n, uKeyDir) * 0.5 + 0.5, 0.0);
  float diffuse = mix(uHeadDiffuseFloor, 1.0, hl * hl);
  vec3 nAmb = normalize(n + vec3(0.0, 1.5, 0.0));
  vec3 amb = mix(uGroundColor, uSkyColor, 0.5 + 0.5 * nAmb.y) * 1.2;
  vec3 lit = albedo * (amb + key * diffuse);
  lit = vegAtmosphere(lit, vWorld, vViewZ);
  gl_FragColor = vec4(lit, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
