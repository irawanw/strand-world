/* bush.frag.glsl (V1a) - shade a shrub so it belongs to the sward it grows in:
 * the same key/ambient terms, the same wetness, the same cloud shade and the same
 * aerial perspective as shaders/scatter.frag.glsl and shaders/terrain.frag.glsl.
 * Spaces: world for lighting and fog, view depth for fog; vUv is the leaf card's
 *   own uv (mesh) or the atlas column's uv (CARD).
 * Uniforms:
 *   uLeaf   sampler2D  the ez-tree leaf alpha texture (sRGB: three uploads it as
 *                      SRGB8_ALPHA8, so the fetch is ALREADY linear here)
 *   uAtlas  sampler2D  the baked albedo+coverage atlas, LINEAR half-float (CARD)
 *   uBark   vec3       linear twig colour (the presets' bark tint)
 *   uDryMix float      cap on the field-driven straw share (paired with the vert)
 * plus the shared key/sky/fog/cloud/rain bundle declared by the lib chunks.
 * Outputs: linear HDR, fogged, then tone-mapped and encoded by the renderer's
 *   chunks, exactly like the rocks and the terrain.
 * Invariants:
 *   - the atlas holds ALBEDO and COVERAGE, never lit colour. Baking the sun into
 *     the card would freeze this frame's lighting on every shrub past R, and a
 *     sunset would light the mesh and not the card; the card is shaded here, from
 *     the live key, so the LOD crossfade cannot pop in colour either.
 *   - leaf cards and the cross are alpha-CUTOUT, never blended: instanced draws
 *     stay unsorted and depth-correct, and a dissolve (which IS a discard) composes
 *     with them. The threshold is mip-aware (lib/cutout.glsl): a hard 0.5 deletes a
 *     minified card whole, because the sprite's mip mean sits near 0.15.
 *   - `gl_FrontFacing` flips the normal: a double-sided leaf or the back of the
 *     cross otherwise shades as if the light came through the bush.
 * How to change safely: the key and the aerial perspective are the shared
 *   chunks `vegKeyLight`/`vegAtmosphere` (lib/vegLight.glsl, lib/atmosFog.glsl)
 *   - materials disagreeing about the sun is the "plant from another game"
 *   artifact, so a lighting change lands in the chunk, not in this file. */
#include "lib/vegFrag.glsl"

#ifdef CARD
uniform sampler2D uAtlas;
#else
uniform sampler2D uLeaf;
uniform vec3 uBark;
#endif
uniform float uDryMix;
uniform vec3 uStraw;

#ifndef CARD
varying float vLeaf;
#endif
#ifdef HERO
/* TB1: the hero terms (PBR bark, hue jitter, back-light) - compiled only by
 * the hero bush material (`?hero=1`, heroSystem.ts). Same chunk as the hero
 * tree, so the two hero plants cannot disagree about the sun. */
#include "lib/heroShade.glsl"
varying float vLeafHue;
#endif

void main() {
  // The dissolve first: a pixel that is not drawn must not pay for the fetches.
  dissolve(vKeep);

  vec3 albedo;
#ifdef CARD
  vec4 baked = texture2D(uAtlas, vUv);
  // Shared rule (lib/cutout.glsl): cut at the mip-aware floor, then undo what the
  // mip chain multiplied into rgb, or a distant shrub is a dark blob.
  if (baked.a < cutoutThreshold(uAtlas, vUv, 0.5)) discard;
  albedo = cutoutColour(baked.rgb, baked.a);
#else
  vec4 leaf = texture2D(uLeaf, vUv);
  // Only the LEAF cards are alpha-cutout. A twig's uv indexes the leaf atlas at
  // bark coordinates, where the map is mostly transparent: cutting on it discarded
  // the whole shrub, branches included (the V1a "nothing renders" bug).
  if (vLeaf > 0.5) {
    if (leaf.a < cutoutThreshold(uLeaf, vUv, 0.5)) discard;
  }
  // Twigs take the flat bark colour: they are a few millimetres wide, and a bark
  // map on 350 triangles of 1 m shrub is noise the eye cannot resolve.
  albedo = mix(uBark, cutoutColour(leaf.rgb, leaf.a), vLeaf);
#ifdef HERO
  // TB1: the hero shrub is the one shrub the eye resolves - real bark on the
  // twigs, sprite colour + per-leaf hue jitter on the leaves.
  if (vLeaf < 0.5) albedo = heroBarkAlbedo(vUv);
  else albedo = heroLeafGain(heroHueRot(albedo, vLeafHue * uHero.y));
#endif
#endif
  albedo *= vTint;
  albedo = mix(albedo, uStraw, vDry * uDryMix);

  vec3 n = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
  albedo = wetAlbedo(albedo, n.y);

  // The same three terms the terrain computes at this exact world point. A shrub
  // has no scanned AO, so the ambient is full and only the foliage's own density
  // dims it (0.9: a bush interior is shaded by the bush).
  vec3 key = vegKeyLight(vWorld.xz);
  vec3 viewDir = normalize(cameraPosition - vWorld);
  float ao = 0.9;
#ifdef HERO
  // TB1: the twigs take the bark map's AO and tangent detail (leaves keep the
  // shrub's density AO).
  float heroBark = 1.0 - step(0.5, vLeaf);
  if (heroBark > 0.5) {
    ao = heroBarkAO(vUv);
    n = heroBarkNormal(n, vUv, dFdx(vWorld), dFdy(vWorld));
  }
#endif
  vec3 lit = hemiLambertAO(n, albedo, uKeyDir, key * ao, uSkyColor, uGroundColor, ao) +
             sunSpec(n, viewDir, uKeyDir, key * ao, 0.75, uWet);
#ifdef HERO
  if (heroBark > 0.5) lit += heroBarkSpec(key, n, viewDir, vUv);
  else lit += heroBack(key, albedo, viewDir);
#endif

  // Aerial perspective: the one shared expression (lib/atmosFog.glsl), so a
  // shrub at the draw edge arrives at the same colour as the hillside it
  // dissolves into.
  lit = vegAtmosphere(lit, vWorld, vViewZ);
  gl_FragColor = vec4(lit, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
