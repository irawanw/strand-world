/* terrain.frag.glsl - shade one terrain pixel.
 *
 * Pipeline (each stage one file):
 *   terrainNormals     cut-blended shading normal + landform normal   terrain/terrainNormal.glsl
 *   groundShade        material: rules, blend, detail, grass floor, moss  lib/ground.glsl
 *   terrainShorePaint  sand, swash, damp, foam                         terrain/terrainShore.glsl
 *   terrainStrata      rock bedding bands                              terrain/terrainShore.glsl
 *   wetAlbedo          rain-wet ground (flat ground only)              lib/rain.glsl
 *   terrainLight       key/sky/spec, cloud shadow, seabed, fog         terrain/terrainLight.glsl
 *   terrainDebugView   `?dbg=N` (STRAND_DEBUG_VIEWS variant only)      terrain/terrainDebug.glsl
 * Symptom -> stage: docs/CODEMAP.md.
 * Uniforms: the shared light rig U (render/shared/uniforms.ts, written by
 *   render/light.ts each frame), the ground bag (render/materials/
 *   groundUniforms.ts), the water/shore set (render/water/waterSurface.ts) and the
 *   per-node set (render/terrain/terrainMaterial.ts). Each is commented at its
 *   declaration below or in its lib chunk.
 * Varyings from terrain.vert.glsl. Output: linear HDR through the renderer's
 *   ACES tone map and sRGB encode, the same chunks the sky dome runs, so fully
 *   fogged terrain lands exactly on the sky behind it. */

#include "lib/grid.glsl" // GRID_N: node lattice, shared by ground.glsl + terrainNormal.glsl
#include "lib/lighting.glsl"
#include "lib/fog.glsl"
#include "lib/sky.glsl"
#include "lib/clouds.glsl"
#include "lib/rain.glsl"
// owns GROUND_LAYERS: must precede splat.glsl / ground.glsl
#include "lib/groundTables.glsl"
#include "lib/trailBump.glsl" // the tread's relief and pebbles; needs the noise prototypes
#include "lib/trail.glsl" // the worn path: the uTrail* uniforms + trailInfluenceAt (before splat.glsl, which reads them)
#include "lib/skirt.glsl" // the ring at a stone: the uSkirt* uniforms + skirtWeightAt (the ground's darker, moister soil)
#include "lib/splat.glsl"
#include "lib/hextile.glsl"
#include "lib/macro.glsl"
#include "lib/horizon.glsl" // CP1.8: the skyline map (uHorizonA/B, uHorizon)
#include "lib/moss.glsl"
#include "lib/meadow.glsl"
// CP2.5c: uKeyDir moved above the ground include - the ground's canopy stand-in lights
// itself with the blade's own wrap (ground/groundGrassFloor.glsl), which needs the key.
uniform vec3 uKeyDir;
#include "lib/ground.glsl"

uniform vec3 uSunDir; // astronomical sun: what the sky (and so the fog) is lit by
uniform vec3 uKeyColor;
uniform vec3 uSkyColor;
uniform vec3 uGroundColor;
uniform float uFogDensity;
uniform float uFogBank; // extra 1/m inside the low bank (cloudSystem)
uniform vec2 uFogHeight; // (baseY m, e-folding height m): the altitude term
uniform float uSeaLevel; // world Y of the sea surface, metres
uniform vec3 uWaterDeep; // body colour of the water (same as the surface shader)
uniform float uWaterAbsorb; // Beer-Lambert cover constant, 1/m
uniform float uBedLight; // how much light reaches the submerged bed, 0..1
uniform vec4 uShoreA; // (sandFootM, sandTopM, slopeFoot, slopeTop)
uniform vec4 uShoreB; // (wetDepthM, wetAlbedo, wetRough, filmRough)
uniform vec4 uShoreC; // (foamStrength, foamMaxM, sandEdgeJitterM, wetSheen)
uniform vec2 uSandGate; // (foot, top) of the splat-sand-weight gate, shared with grass
uniform float uSandDesat; // how far the beach colour goes to its own luma
uniform vec2 uSandWidth; // GROUND-V2: (sandWidthM, sandWidthFadeM) on |shore sdf|
#include "lib/cuts.glsl"
uniform sampler2D uNormalFull;
uniform sampler2D uNormalMid;
uniform sampler2D uNormalLow;
uniform vec2 uMorphCam; // camera world XZ, metres
uniform float uMorphSplit; // k * node size, metres
uniform vec4 uEdgeBlend;
uniform float uTime; // seconds since boot: the cloud drift term

// the swash (lib/shore.glsl reads uTime, so it comes after that declaration);
// swash never reads the shore height channel, so skip the world-depth sampler
#define SHORE_NO_WORLD_DEPTH 1
#include "lib/shore.glsl"
#undef SHORE_NO_WORLD_DEPTH

// the seabed light net (render/water/caustics.ts writes it; the bed is terrain geometry)
uniform sampler2D uCaustics; // near slice (1.5 m), R16F 512^2, tiled every 12 m
uniform sampler2D uCausticsDeep; // 4 m (r) and 10 m (g), RG16F 256^2
uniform float uCausticGain; // 0 = no sea, no sun, or the switch off
#include "lib/caustics.glsl"

uniform vec2 uWindDir; // unit XZ heading, the same one the cloud sheet drifts on
uniform float uWindSpeed; // m/s
uniform vec2 uStrata; // (bench metres, band contrast): the terrace phase
uniform vec4 uStrata2; // bed dip X/Z (m height per m ground), spacing jitter, bed period
uniform vec2 uStrata3; // wobble in beds, and its ground wavelength (m)
uniform vec2 uRockSlope; // source rockSlopeLo/Hi on 1 - normal.y
uniform int uDebugView; // 0 off; the views are listed in terrain/terrainDebug.glsl
// The cascade edges are declared HERE and not in lib/shadow.glsl, because debug view 60
// needs them in every variant, real or not. The define makes shadow.glsl skip its own copy.
#define STRAND_SHADOW_EDGES
uniform vec4 uShadowSplit; // cascade far edges (m of view depth) x3, .w blend band m; debug 60
uniform vec2 uOrigin; // node west/north corner, world m (debug views 6, 16, 17)
// tile-stream probe (debug view 17): (0 baked / 1 never streamed / 2 queued, age ms,
// level, 0), written per node by terrainSystem
uniform vec4 uTileState;
uniform float uSize; // node extent, m (debug view 6 only)
varying vec3 vWorld; // world position (its y drives the altitude splat bands)
varying vec2 vTex; // texel uv (lattice->texel mapping done in the vertex shader)
varying float vViewZ;
#include "terrain/terrainNormal.glsl"
#include "terrain/terrainShore.glsl"
// The sun's cascaded shadow, for the key in terrainLight. The terrain declares its own rig
// (no lib/vegLight.glsl here), so it includes the chunk itself, under the same guard.
#if defined(REAL_SHADOW) && !defined(KILL_REAL_SHADOW)
#include "lib/shadow.glsl"
#endif
#include "terrain/terrainLight.glsl"
#ifdef STRAND_DEBUG_VIEWS
#include "terrain/terrainDebug.glsl"
#endif

/** The material inputs for this pixel; the debug A/B flags only exist in the
 * debug variant (views 25/26 skip macro terms, 44 evaluates the macro step). */
GroundIn terrainGroundIn(vec3 n, vec3 nLand) {
#ifdef STRAND_DEBUG_VIEWS
  return GroundIn(vWorld, n, nLand, vViewZ, vTex, uDebugView == 25, uDebugView == 26, uDebugView == 44);
#else
  return GroundIn(vWorld, n, nLand, vViewZ, vTex, false, false, false);
#endif
}

/** L1 (the lab lag): the path frame ONCE per pixel. groundRules, the dirt look and
 * labSoftenFinal all read gTrail (lib/trail.glsl). Unarmed it is the uTrailCount 0
 * early return; `?tk=TRAIL` empties it to price the path per pixel. */
void terrainTrailFrame() {
#ifdef KILL_TRAIL
  gTrail = TrailFrame(0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
#else
  gTrail = trailFrameAt(vWorld.xz, ragged(vWorld.xz, 77.0));
#endif
  gTrailSet = true;
}

/** The worn path's surface, from the frame terrainTrailFrame() cached; `?tk=TRAILLOOK` skips it. */
vec3 trailDirtLookArm(vec3 col, inout vec3 nrm) {
#ifdef KILL_TRAILLOOK
  return col;
#else
  col = trailDirtLook(col, vWorld.xz, gTrail, vViewZ, nrm);
  /* P3k (planner 04:15): the SCANNED tread. ONE fetch of the `trail_dirt` scan at the world
   * xz, mixed by the CORE - the walked line - so outside the core the code path is exactly the
   * shipped one and the world cannot move. The flat `uTrailSoil` fill above only replaces
   * `soilMix` (0.5) of the ground, and the ground under the killed sward is dark olive, which
   * is the whole of the dark green the user saw. Armed by `uTrailDirtTint.x > 1` (a scan slice),
   * which only a measurement mode sets; `?tk=TRAILSCAN` compiles it out. */
#ifndef KILL_TRAILSCAN
  if (uTrailDirtTint.x > 1.0 && gTrail.core > 0.0) {
    /* P3l (planner 04:46): past the post the strip was a bright orange ribbon - the scan at
     * full strength on a strip seen edge-on 30 m away. It now fades back into the ground it
     * sits in by VIEW DISTANCE (uTrailScanTint.z, gone by 1.5x it) and by how NARROW the
     * drawn strip is (uTrailScanTint.w, full width at twice it), so the far path reads as a
     * worn line (1 - smoothstep: near it is 1). .xy = desaturate and lift - ref A is duller. */
    float farK = 1.0 - smoothstep(uTrailScanTint.z, uTrailScanTint.z + uTrailScanTint.z * 0.5, vViewZ);
    float wideK = smoothstep(uTrailScanTint.w, uTrailScanTint.w + uTrailScanTint.w, gTrail.halfW);
    vec3 sat = vec3(vWorld.xz / max(uTrailDirtTint.y, 1.0e-3), uTrailDirtTint.x - 1.0);
    vec3 scan = groundSrgb(texture2D(uMatAlbedo, sat).rgb);
    scan = mix(scan, vec3(dot(scan, vec3(0.5))), uTrailScanTint.x) * uTrailScanTint.y;
    col = mix(col, scan, gTrail.core * uTrailDirtTint.z * farK * wideK);
#ifndef KILL_TRAILNORMAL
    // `?tk=TRAILNORMAL` prices the scan's bump on its own (P3l item 3: the dark right edge).
    vec2 sn = texture2D(uMatDetail, sat).xy * 2.0 - 1.0;
    nrm = normalize(mix(nrm, normalize(nrm + vec3(sn.x, 0.0, sn.y)), gTrail.core * uTrailDirtTint.w * farK));
#endif
  }
#endif
  return col;
#endif
}

void main() {
#ifdef KILL_ALLFRAG
  // cost-probe arm `?tk=ALLFRAG` (debug/kills.ts): the fragment's floor; absent define = same program
  gl_FragColor = vec4(0.1, 0.15, 0.05, 1.0); return;
#endif
  vec3 n;
  vec3 nLand;
  float parentW;
  vec4 nLow;
  terrainNormals(n, nLand, parentW, nLow);
  float slope = 1.0 - n.y;
  terrainTrailFrame();
  GroundOut go;
  GroundDebug dbg;
  groundShade(terrainGroundIn(n, nLand), go, dbg);
  vec3 col = go.albedo;
  /* the rock's skirt: the ground at a stone's foot is darker and moister
   * (docs/G13_HABITAT.md 4 H4b). With no composition the mask is a 1x1 zero and
   * uSkirtSoil is 0, so this multiplies the shipped ground by exactly 1.0. */
  col = skirtFootDirt(col, vWorld.xz);
  col *= 1.0 - uSkirtSoil * skirtFootAt(vWorld.xz);
  /* R3 (planner 03:18): the worn path's own SURFACE - a lighter trodden line down
   * the middle, a darker damper edge, 0.5 m compaction mottling, two faint ruts
   * along the walking direction, and grit catching the light. The frame is asked
   * with the SAME wobble noise the material table used (ground/groundRules), so
   * the dirt these terms paint and the dirt the splat rows won are one strip. Both
   * style uniforms are (0,0,0,0) with no composition armed: an early return. */
  col = trailDirtLookArm(col, go.nrm);
#ifdef STRAND_DEBUG_VIEWS
  /* dbg=41 (R-F2j): R = shelter weight, G = foot weight, B = inside the window -
   * the skirt mask itself, painted on the ground, to see where its bytes land. */
  if (uDebugView == 41) { vec2 w41 = vec2(skirtWeightAt(vWorld.xz), skirtFootAt(vWorld.xz)); gl_FragColor = vec4(w41.x, w41.y, 0.0, 1.0); return; }
#endif
#ifdef STRAND_DEBUG_VIEWS
  /* dbg=42 (R-F2l): R = trail core, G = trail edge, as splatTop receives them. */
  if (uDebugView == 42) { vec2 w42 = trailInfluenceAt(vWorld.xz, ragged(vWorld.xz, 77.0)); gl_FragColor = vec4(w42.x, w42.y, 0.0, 1.0); return; }
#endif
  vec2 sr = go.sr;
  col = labSoftenFinal(col, go.grassCover, trailInfluenceOf(gTrail));
#ifdef STRAND_DEBUG_VIEWS
  /* dbg=37 (R-F2f): the final albedo, before lighting and the shore paint. */
  if (uDebugView == 37) { gl_FragColor = vec4(col, 1.0); return; }
#endif
  ShorePaint sp = terrainShorePaint(slope, go.sandWeight, col, sr);
#ifndef KILL_STRATA
  if (stageAt(1.0, vViewZ)) terrainStrata(slope, col);
#endif
  if (!OFFB(128)) col = wetAlbedo(col, n.y);
  vec3 lit;
#ifdef KILL_ALL
  // cost-probe arm (debug/kills.ts `?tk=ALL`): the lighting call only. The
  // albedo, the shading normal and (roughness, AO) are still produced and are
  // kept LIVE by the 1e-30 term (a uniform-scaled sink the driver cannot fold),
  // so this arm prices terrainLight and nothing downstream of it.
  lit = col + uSize * 1e-30 * vec3(sr.x + sp.wet, sr.y, go.nrm.z);
#else
  TerrainLit tl = terrainLight(col, go.nrm, n, sr, sp.wet);
  lit = tl.lit;
/* dbg=40 (the lit colour) and 38/39 lived here and came back byte-equal to 37 in
 * lab and live, which ruled sand and damp out; removed to hold the fn cap. */
#ifdef STRAND_DEBUG_VIEWS
  go.sr = sr; // the views read the shore-adjusted roughness/AO
  if (uDebugView != 0) lit = terrainDebugView(uDebugView, TerrainDebugCtx(go, dbg, tl, sp, col, lit, parentW, nLow, n));
#endif
#endif
  gl_FragColor = vec4(lit, 1.0);
  // a ShaderMaterial gets no tone mapping / colour-space encode by itself
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
