/* scatter.frag.glsl (PV-a) - shade a scanned rock so it belongs to the ground it
 * stands on: the same key/ambient terms, the same wetness, the same cloud shade
 * and the same aerial perspective as shaders/terrain.frag.glsl.
 * Spaces: world for lighting and fog, view depth for fog; vUv is the scan's own.
 * Uniforms:
 *   uAlbedo    sampler2D  sRGB scan albedo - three.js uploads it as SRGB8_ALPHA8,
 *                         so the fetch is ALREADY linear here (the ground pack
 *                         decodes by hand with groundSrgb() because its array is
 *                         stored NoColorSpace; do not "copy" that into this file)
 *   uNormalMap sampler2D  tangent-space OpenGL normal (green up), x2-1
 *   uArm       sampler2D  Poly Haven ARM: R = AO, G = roughness, B = metallic
 *                         (metal is unused: nothing in this world is metal)
 *   uStone.. uMossK       the close-up stone and moss scans (lib/rockSkin.glsl)
 * plus the shared key/sky/fog/cloud/rain bundle declared by the lib chunks.
 * Outputs: linear HDR, fogged, then tone-mapped and encoded by the renderer's
 *   chunks exactly like the terrain, so a rock at 300 m matches the ridge behind
 *   it instead of sitting in front of it as a different atmosphere.
 * Invariants:
 *   - the TBN is built from screen-space derivatives, not a tangent attribute:
 *     32 decimated scans with a per-vertex tangent buffer would cost more VRAM
 *     than one of the six map triples, and a photogrammetry rock has no clean
 *     tangent direction anyway. The cost is a slightly softer grain at grazing
 *     angles, which the 1K normal map already hides.
 *   - that frame is COLLAPSED at distance (a few pixels per stone), and a
 *     collapsed frame used to write NaN: every lighting comparison against NaN is
 *     false, so nothing early-outs, and the pixel became a black hole on the
 *     canvas and a bloom disc in the HDR target (CP1.11c - the far white ring).
 *     The frame is therefore checked and the geometric normal used when it fails;
 *     never remove that check without a NaN test at the far cam.
 *   - moss is a place, not a time: tree cover, the skyline, the side away from the
 *     noon sun and the scan's own crevices (lib/rockSkin.glsl), never the moving
 *     shadow, or it would crawl over the stone during the day.
 *   - rock albedo is pushed halfway to its own luma before anything else, so a
 *     warm scan cannot read as desert sandstone in a basalt country (PV-a2).
 *   - the far dissolve is a screen-door discard on a 4x4 ordered dither: hard
 *     on/off per pixel, never an alpha blend, so instances need no sorting, no
 *     depth-write change, and cannot brighten the fog behind them.
 * How to change safely: the key and the aerial perspective are the shared
 *   chunks `vegKeyLight`/`vegAtmosphere` (lib/vegLight.glsl, lib/atmosFog.glsl) -
 *   the two disagreeing about the sun is exactly the "rock from another game"
 *   artifact. Keep the discard before the lighting so a dissolved pixel
 *   costs nothing. */
#include "lib/vegFrag.glsl"
varying vec3 vRockP; // scatter.vert.glsl: metres in the stone's own frame
#include "lib/rockSkin.glsl"
#include "lib/horizon.glsl" // CP1.9s: the sky-visibility map, for the ambient only

uniform sampler2D uAlbedo;
uniform sampler2D uNormalMap;
uniform sampler2D uArm;
uniform vec2 uGrey; // albedo -> own luma: x = mix 0..1, y = brightness gain

/** The scanned normal in world space, from the screen-space derivative frame -
 * or `nGeo` when that frame has COLLAPSED. CP1.11c is why the fallback exists and
 * why it is the fix, not a bandage: a stone 150-200 m out is a handful of pixels
 * wide, its projected uv patch degenerates, `det` -> 0 and both frame vectors ->
 * the zero vector. `normalize(0)` is 0/0 = NaN, every comparison against NaN is
 * false (so sunSpec's `ndl <= 0.0` early-out does not catch it), and the fragment
 * writes NaN. On the canvas that encodes to black - the dark dithered checker LIVE
 * shows at exactly this ring. In the half-float scene target it is worse:
 * `min(NaN, uClamp)` hands back uClamp on this driver, so the pixel reaches the
 * bloom prefilter as a full 64-linear tap and the 5-level chain paints the white
 * disc the user reported. A collapsed frame carries no tangent direction, so the
 * only honest answer is the geometric normal: those few pixels lose their grain
 * and stop inventing light. All three tests pass on any stone more than a few
 * pixels across, so the accepted plates do not move. */
vec3 stoneNormal(vec3 nGeo, vec3 world, vec2 uv, vec3 nMap) {
  vec3 dpx = dFdx(world);
  vec3 dpy = dFdy(world);
  vec2 duvpx = dFdx(uv);
  vec2 duvpy = dFdy(uv);
  float det = duvpx.x * duvpy.y - duvpx.y * duvpy.x;
  vec3 r1 = cross(dpy, nGeo);
  vec3 r2 = cross(nGeo, dpx);
  vec3 tanVec = r1 * duvpx.x + r2 * duvpy.x;
  vec3 bitVec = r1 * duvpx.y + r2 * duvpy.y;
  bool frameOk = abs(det) > 1e-8 && length(tanVec) > 1e-6 && length(bitVec) > 1e-6;
  vec3 T = normalize(frameOk ? tanVec : nGeo);
  vec3 B = normalize(frameOk ? bitVec : nGeo);
  // One guard lower as well: T/B/nGeo are finite now, but a normal-map texel whose
  // xy cancels the z term still leaves a zero vector.
  vec3 nRaw = T * nMap.x + B * nMap.y + nGeo * max(nMap.z, 0.1);
  return normalize(length(nRaw) > 1e-6 ? nRaw : nGeo);
}

void main() {
#ifdef KILL_REAL_SCATTER
  // RL2.11c attribution arm: the whole rock layer is gone (every fragment discarded before
  // any fetch), so a box that clears under `?rk=SCATTER` is owned by the scanned stones.
  // Absent define = the default path below, byte for byte.
  discard;
#endif
  // The dissolve first: a pixel that is not drawn must not pay for six fetches.
  dissolve(vKeep);

  vec3 albedo = texture2D(uAlbedo, vUv).rgb * vTint;
  /* Neutral grey (): every CC0 rock set in the Poly Haven model
   * catalogue measures warm - mean (r-b)/luma 0.28-0.58 for the sets we ship,
   * measured by tools/measure_rock_colour.mjs - so bare stone read as sandstone.
   * Half the way to its own Rec.709 luma (the agreed weights, applied in
   * linear space) and then 0.8 down: the grain and the per-instance variation
   * survive, the desert hue goes, and the rock stops sitting brighter than the
   * dark mossy ground it stands on. `uGrey.x` is the mix (the agreed 0.5
   * still reads brown on a 0.20-luma brown scan, so the default is 0.85) and
   * `uGrey.y` the gain; both are GUI knobs in config/scatter.ts. */
  albedo = mix(albedo, vec3(dot(albedo, vec3(0.3, 0.59, 0.11))), uGrey.x) * uGrey.y;
  vec3 arm = texture2D(uArm, vUv).rgb;
  float rough = arm.g;
  float ao = arm.r;

  // Tangent-space normal into world, from the derivative frame (see header).
  vec3 nGeo = normalize(vNormal);
  vec3 nMap = texture2D(uNormalMap, vUv).xyz * 2.0 - 1.0;
  nMap.y = -nMap.y; // the maps are green-up, B below runs down the image (three's GLTFLoader flips it too)
  vec3 n = stoneNormal(nGeo, vWorld, vUv, nMap);

  // the close-up scans: grain and relief of the stone, then moss where it is shaded
  vec3 w = rockWeights(nGeo);
  vec3 fine = rockStone(vRockP * uStoneK.x, w);
  vec3 wide = rockStone(vRockP * uStoneK.y + 0.37, w);
  float grain = fine.x * wide.x * 4.0;
  albedo *= mix(1.0, grain, uStoneK.z);
  n = rockBend(n, w, (fine.yz * 2.0 - 1.0), (wide.yz * 2.0 - 1.0), uStoneK.w);
  float skyOpen = horizonAmbient(vWorld.xz);
  float moss = rockMossCover(vWorld.xz, nGeo, skyOpen);
  if (moss > 0.0) {
    vec3 m = rockMoss(vRockP * uMossK.x, w);
    // arm.b ranks the stone's surface by how much rain water runs and stays there: moss takes the
    // wettest share of it, in tufts; far away, where the map blurs to grey, the same share as a tint
    float edge = arm.b - (1.0 - moss);
    float k = smoothstep(-0.03, 0.05, edge + (m.x - 0.5) * 0.16);
    albedo *= 1.0 - 0.35 * smoothstep(-0.22, 0.0, edge); // the damp rim of a run
    k = mix(k, moss, smoothstep(14.0, 60.0, vViewZ));
    albedo = mix(albedo, mix(uMossLo, uMossHi, m.x), k);
    n = normalize(mix(n, rockBend(nGeo, w, m.yz * 2.0 - 1.0, vec2(0.0), uMossK.y), k));
    rough = mix(rough, 1.0, k);
    ao = mix(ao, 0.55 + 0.6 * min(m.x, 0.75), k);
  }
  albedo = wetAlbedo(albedo, n.y);

  // The same three terms the terrain computes at this exact world point. The shadow term
  // takes the GEOMETRIC normal, so a scanned stone biases its own acne away the way the
  // ground under it does (lib/shadow.glsl), not the normal-mapped one.
  vec3 key = vegKeyAt(vWorld, nGeo, vViewZ);
  vec3 viewDir = normalize(cameraPosition - vWorld);
  // Scanned AO dims the ambient fully and the key by GROUND_AO_ON_KEY (the POC
  // rule the ground uses, hard-coded here so the two files cannot drift apart).
  vec3 keyAO = key * mix(1.0, ao, 0.35);
  // CP1.9s: a stone at a slope foot sees less sky than one on the crest, and the
  // hemisphere is most of a stone's light at these hours. Ambient only (see terrainLight).
  vec3 lit = hemiLambertAO(
    n, albedo, uKeyDir, keyAO, uSkyColor, uGroundColor, ao * skyOpen) +
             sunSpec(n, viewDir, uKeyDir, keyAO, rough, uWet);

  // Aerial perspective: the one shared expression (lib/atmosFog.glsl), so a
  // rock at the draw edge arrives at the same colour as the hillside it
  // dissolves into.
  lit = vegAtmosphere(lit, vWorld, vViewZ);
  gl_FragColor = vec4(lit, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
