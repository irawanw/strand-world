/* impostorLight.glsl - R6 hand-written impostor: lighting helpers only.
 * The impostor's ray-box/hemi-oct/march/depth are hand-written TSL; these three
 * functions are imported from the repo's GLSL->TSL generator so the shader uses
 * the SAME key/ambient/fog maths as the mesh. No main(), no stage interfaces. */
#include "lib/lighting.glsl"
#include "lib/vegLight.glsl"
#include "lib/heroCrown.glsl"

/* The stand mesh's shadeTree()
 * leaf path, fed from the stand-material bake (albedo, normal, crown depth, leaf flag) -
 * the reference method: the impostor is lit by the SAME material maths as the mesh.
 * Line by line from tree.frag.glsl shadeTree (TREE3D + HERO, not LEAF_INSTANCED):
 *   leaf ao = heroCrownAo(mix(uLeafAo.x, uLeafAo.y, depth), depth, n); key x mix(1, ao, 0.35);
 *   hemiLambertAO + sunSpec(rough 0.75) + translucency VEG_LEAF_TRANSMIT; leaf: + heroBack, heroCrownSun.
 * The crown rows (uLeafAo, uLabCrown, uHero, uHeroTint, uLeaf3d) are the stand material's own values,
 * carried from the bake in meta.atlas.crownLook (impostorInstances); absent = the oak-lab defaults.
 * Wood keeps the IMPOSTOR define's flat 0.6 ao (the atlas has no bark AO/spec map).
 * `leaf` is the baked leaf fraction (texels mix wood and leaf at far mips). */
uniform vec2 uLeafAo;
uniform vec4 uLeaf3d; // the stand's (switch, fade, fade, back gain); zero = heroBack thin 1
uniform float uWet;
/* The shading core with the key light passed in (the cloud lookup is the costly part: once per pixel). */
vec3 impShadeKey(vec3 n, vec3 albedo, vec3 key, vec3 viewDir, float depth, float leaf) {
  float leafAo = heroCrownAo(mix(uLeafAo.x, uLeafAo.y, depth), depth, n);
  float ao = mix(0.6, leafAo, leaf);
  vec3 keyAO = key * mix(1.0, ao, 0.35);
  vec3 lit = hemiLambertAO(n, albedo, uKeyDir, keyAO, uSkyColor, uGroundColor, ao) +
             sunSpec(n, viewDir, uKeyDir, keyAO, 0.75, uWet) * mix(1.0, VEG_LEAF_SPEC, leaf);
  lit += leaf * albedo * keyAO * VEG_LEAF_WRAP * (1.0 - max(dot(n, uKeyDir), 0.0));
  lit += albedo * key * VEG_LEAF_TRANSMIT * max(dot(-n, uKeyDir), 0.0);
  // tree.frag's thin with vLeafPack.x = 1 (every crown texel is a leaf; `leaf` mixes wood back in).
  float thin = mix(1.0, uLeaf3d.w * (0.4 + depth), uLeaf3d.x);
  vec3 leafLit = heroCrownSun(lit + heroBack(key, albedo, viewDir, thin), depth, n);
  return mix(lit, leafLit, leaf);
}
vec3 impShadeTree(vec3 n, vec3 albedo, vec3 world, vec3 viewDir, float depth, float leaf) {
  return impShadeKey(n, albedo, vegKeyLight(world.xz), viewDir, depth, leaf);
}
/* The crown lit from a FILTERED normal (impostorBlendTsl). Mips, bilinear and the 3-view blend average the
 * leaves' normals (linearly: the bake stores plain vectors); lighting the mean direction is far too dark where
 * leaves face both ways across the sun (measured 0.11-0.50 of the mesh at the far mips). The mean's length r
 * is the spread: shade 4 sigma points tilted by sqrt(2 (1 - r)) about it, in and across the sun plane, and
 * average - the unscented expectation (offline 0.83-1.10 of the mesh, within 2 % of lighting every leaf
 * before filtering). One leaf (r = 1) gives the plain shade. */
vec3 impShadeSpread(vec3 nb, vec3 albedo, vec3 world, vec3 viewDir, float depth, float leaf) {
  vec3 key = vegKeyLight(world.xz);
  float r = clamp(length(nb), 1e-4, 1.0);
  vec3 nh = nb / r;
  float al = sqrt(clamp(2.0 * (1.0 - r), 0.0, 2.0));
  vec3 kt = uKeyDir - nh * dot(nh, uKeyDir);
  float kl = length(kt);
  vec3 t1 = kl > 1e-4 ? kt / kl : normalize(cross(nh, vec3(0.0, 0.0, 1.0)));
  vec3 t2 = cross(nh, t1);
  vec3 c = nh * cos(al), s1 = t1 * sin(al), s2 = t2 * sin(al);
  vec3 sum = impShadeKey(normalize(c + s1), albedo, key, viewDir, depth, leaf);
  sum += impShadeKey(normalize(c - s1), albedo, key, viewDir, depth, leaf);
  sum += impShadeKey(normalize(c + s2), albedo, key, viewDir, depth, leaf);
  sum += impShadeKey(normalize(c - s2), albedo, key, viewDir, depth, leaf);
  return sum * 0.25;
}
