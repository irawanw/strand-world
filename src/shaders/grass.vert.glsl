/* grass.vert.glsl - grow one blade (or moss tuft) of a grass patch on the drawn
 * terrain. One draw covers every patch of one LOD tier: the patch is the
 * INSTANCE, the blade is the VERTEX, and nothing about a blade is stored - it is
 * a pure function of (patch index, slot), see grass/bladeHash.glsl.
 *
 * Program variants (defines set by src/render/grass/grassMaterial.ts):
 *   (none)  grass blades on patch instances
 *   MOSS    moss domes (aFan is a ring-corner index, own normals, atlas B density)
 *   NEAR    the wrapped near lattice: instance = slot, ground from a CPU tile
 *
 * Pipeline (each stage is one file in src/shaders/grass/, state in bladeState.glsl):
 *   1 bladePlace       where the slot stands, clumping, distance share/rank
 *   2 bladeMossField   moss stub + moss mask at the root (grass only)
 *   3 bladeGround      ground height/normal, density draw, macro field
 *   4 bladeFormFlags .. bladeFinalHeight   plant kind and height
 *   5 bladeDryness     straw/dryness and the floor colour under the blade
 *   6 bladeLeafFrame, bladeWidth
 *   7 bladeFrame       facing and wind
 *   8 bladeTrailKill   the walked path takes the blade (bare strip, short margin)
 *   9 bladeColour      this vertex's albedo
 * A stage that rejects returns false; the blade then stays outside the clip
 * volume (no fragments, no CPU pass).
 * Symptom -> stage: docs/CODEMAP.md. CPU twin of stages 1-6: `bladeOf` in
 * src/world/scatter/grass.ts (grass.test.ts pins the hash).
 *
 * Attributes:
 *   position  vec3  x = side (-1 left, +1 right), y = up (0 root .. 1.25 tip),
 *                   z = depth (moss). Rows per tier: grassLayout.ts rowsForTier.
 *   aBlade    float the slot in the patch, 0 .. tierBlades-1
 *   aFan      float the tuft blade (0, 1, 2; 3 = the near tier's leaf), or for
 *                   moss the ring-corner index
 * Instanced (per patch): iOriginXZ (west/north corner, m), iIdx (corner / patchM,
 *   the hash input), iBlockAB (atlas A/B block origins, texels), iBaseY (cut
 *   height at the patch centre, m), iNormal (mean ground normal), iQuality (the
 *   patch's share of its tier's slots), iCurv (patch Laplacian, 1/m).
 * Outputs: vWorld/vNormal (world), vUp (0..1.25 along the stem), vColour
 *   (linear albedo), vStraw (straw draw, debug view 52), vViewZ (fog depth),
 *   vKeep (screen-door keep, 1 = solid), vAcross/vRound (rounded-blade normal
 *   in the fragment), vTuftUv (moss grain uv). */
#include "lib/cuts.glsl"
#include "lib/wind.glsl"
#include "lib/hash.glsl"
#include "lib/macro.glsl"   // the ground's colour field: blades wear the same one
#include "lib/moss.glsl"
#include "lib/meadow.glsl"
#include "lib/trailBump.glsl" // the tread's relief and pebbles; needs the noise prototypes
#include "lib/trail.glsl" // F1: the walked path, analytic, per blade
#include "grass/bladeHash.glsl"
#include "grass/bladeState.glsl"
#include "grass/bladeUniforms.glsl"
#include "grass/bladeLod.glsl"
#include "lib/horizon.glsl" // CP1.9s: the sky-visibility map, fetched per blade below
#include "grass/bladeShadow.glsl" // CP1.6: after bladeState - the chunk takes the Blade type // row-snap LOD: ?gLod=1 snaps `up` to a screen-budget lattice
#include "grass/bladeSkyAo.glsl" // CP1.9s: the varying the fragment reads

#ifdef NEAR
attribute vec2 aWrapO; // the slot's fixed world XZ on the window-period lattice
attribute float aSlot; // the slot index: the hash identity
attribute float aFan;
#define aBlade aSlot
#define iIdx vec2(mod(aSlot, 1024.0), floor(aSlot / 1024.0))
#define iQuality 1.0
#define iCurv 0.0
#define iBirth -1000.0
#else
attribute float aBlade;
attribute float aFan;
attribute vec2 iOriginXZ;
attribute vec2 iIdx;
attribute vec4 iBlockAB;
attribute float iBaseY;
attribute vec3 iNormal;
attribute float iQuality;
attribute float iCurv;
attribute float iBirth;
#endif

varying vec3 vWorld;
varying vec3 vNormal;
varying float vUp;
varying vec3 vColour;
varying float vStraw;
varying float vViewZ;
varying float vKeep;
/* RL2.13e: this blade's OWN coin (grass/bladeHash.glsl, no time term), so a hairline
 * blade's keep resolves once per blade instead of as a per-pixel 4x4 screen door. */
varying float vCoin;
varying float vAcross;
varying vec3 vRound;
#ifdef G_SHADE
varying float vSun;  // key multiplier: the canopy over this blade's root
varying float vDens; // the patch's grass density: dense sward is darker inside
#endif
#ifdef MOSS
varying vec2 vTuftUv;
#endif

#include "lib/bladeCover.glsl" // CP2.5c: the ONE blade distance fade, shared with the ground
#include "grass/bladeReveal.glsl" // RL2.9c: the arrival ramp a streamed patch crosses
#include "grass/bladePlace.glsl"
#include "grass/bladeMoss.glsl"
#include "grass/bladeGround.glsl"
#include "grass/bladeHeight.glsl"
#include "grass/bladeDryness.glsl"
#include "grass/bladeWidth.glsl"
#include "grass/bladeFrame.glsl"
#include "grass/bladeVertex.glsl"
#include "grass/bladeColour.glsl"
#ifdef HABITAT_TRAIL
#include "grass/bladeTrail.glsl" // F1: the blade kill stage
#endif

/** The shading normal: the blade face (or the moss dome's radial normal,
 * radial at the base and up at the crown), mixed toward the ground normal. */
vec3 bladeNormal(Blade bl, BladeFrame fr, float up) {
  vec3 faceN = vec3(-fr.face.y, 0.0, fr.face.x);
/* RL2.2e (planner 9abdfbb): this block is its own feature - REAL_GRASS_TNORMAL,
 * shipped OFF (config grass.shape.tangentNormal false, `?rk=TNORMAL` for the A/B).
 * It needs the shape values, so it sits INSIDE the shape group; with it off an
 * arched blade keeps its tip-heavy rows and its curved silhouette but lights as an
 * upright face again, which is the live look. archDir stays on the frame because
 * bladeLeanAfterClamp bends with it too. */
#if defined(REAL_GRASS_SHAPE) && defined(REAL_GRASS_TNORMAL)
  /* CP2.2b R2 (planner 05:30): the arch tilts the blade's AXIS, and the normal
   * stayed the upright face - so every row of an arched blade lit as its own
   * facet and the polyline read as an elbow. The arch displaces the side by
   * arch * h * t^2, so its tangent is d(side)/dt = 2 arch h t, and the axis at t
   * is cos(th) * up + sin(th) * archDir with th the angle whose rise is the rise
   * rate and whose run is that tangent. faceN is exactly cross(fr.right, up), so
   * the tilted face normal is cross(fr.right, axis) = cos(th) * faceN + sin(th) *
   * cross(fr.right, archDir) - one rotation, no branch. cross of two horizontal
   * vectors is vertical, which is why the second term is a pure Y: an arched
   * blade's face turns up toward the sky. arch 0 (the OFF arm) makes the pair
   * (1, 0) and this is the old normal.
   * CP2.2d (planner d391dc0): the angle is never FORMED. normalize(vec2(rise, run))
   * is exactly (cos th, sin th), so the atan and the cos/sin of it leave; the cross
   * is written as the one component it can have; and archDir arrives on the frame,
   * built once in bladeFrame for both stages that need it. Same maths, no trig. */
  vec2 cs = normalize(vec2(max(bladeRiseSlope(bl, up), 1e-4), 2.0 * bl.arch * bl.height * up));
  float tiltY = fr.right.z * fr.archDir.x - fr.right.x * fr.archDir.y;
  faceN = normalize(cs.x * faceN + vec3(0.0, cs.y * tiltY, 0.0));
#endif
  if (uKind > 0.5) {
    vec3 radial =
      normalize(fr.right * position.x + fr.side * position.z + vec3(0.0, 1e-4, 0.0));
    faceN = normalize(mix(radial, vec3(0.0, 1.0, 0.0), 0.35 + 0.5 * min(up, 1.0)));
  }
#ifdef NEAR
  vec3 groundN = bl.gN;
#else
  vec3 groundN = iNormal;
#endif
  return normalize(mix(faceN, groundN, uGroundNormalMix));
}

void main() {
  gl_Position = vec4(0.0, 0.0, 2.0, 1.0); // outside the clip volume until accepted
  Blade bl = bladeZero();
  if (!bladePlace(bl)) return;
  if (!bladeMossField(bl)) return;
  if (!bladeGround(bl)) return; // sea / steep / density draw
#ifdef G_SHADE
  // sward shade: sun once per blade at the ROOT (spec: no grass in the shadow map).
  // This project has no sun shadow map; the canopy field (uField.g) is the
  // sun occluder the terrain itself dims the ground with, so a blade reads
  // the same shade its root stands in.
  vSun = 1.0 - uCanopyShade * clamp(texture(uField, bl.xz * uFieldInv + 0.5).g, 0.0, 1.0);
  vDens = bl.dens;
#endif
#if defined(REAL_SHADOW) && !defined(KILL_REAL_SHADOW) && !defined(KILL_REAL_VEGSHADOW)
  // CP1.6: outside G_SHADE on purpose - `?gShade=0` switches the canopy term off, not the shadow.
  vRootShade = bladeRootShade(bl);
#endif
  vSkyAo = horizonAmbient(bl.xz); // CP1.9s: one fetch pair per BLADE at bl.xz, not per pixel
  bladeFormFlags(bl);
  bladeBaseHeight(bl);
  bladeFades(bl);
  bladeStem(bl);
  bladeDryness(bl);
  bladeFinalHeight(bl);
  // arm `?gNear=1`: taller near blades, camera-tapered (bladeWidth.glsl twin).
  bl.height *= nearBoostH(bl.d);
  // F1 (planner 05:58): the walked strip is BARE ground, not short grass. Last
  // height stage on purpose - nothing after it may re-inflate a blade the path
  // took - and a full reject at the kill, not a thin blade left standing.
  // HABITAT_TRAIL (planner 07:04): compiled ONLY while the lab trail is armed, so
  // the shipped program is the program that produced the live reference - the
  // branch alone re-scheduled the blade-root float math and moved the live shots.
#ifdef HABITAT_TRAIL
  if (!bladeTrailKill(bl)) return;
#endif
  bladeLeafFrame(bl);
  bladeWidth(bl);
  float up = position.y;
  BladeFrame fr = bladeFrame(bl);
#ifdef G_LOD
  // row-snap LOD: snap this vertex's row to the screen-budget lattice (identity >90 px).
  BladeRow row = bladeRow(bl, bladeLodUp(up, bl.height * uPxPerMetre / max(bl.d, 0.1)));
#else
  BladeRow row = bladeRow(bl, up);
#endif
  vec3 p = bladeVertex(bl, fr, row);

  vWorld = p;
#ifdef MOSS
  // the borrowed ground grain, shifted per tuft so cushions never repeat one patch
  vTuftUv = p.xz * uMossGrainScale + grassHash(iIdx, aBlade, 7.13).xy * 3.7;
#endif
  vNormal = bladeNormal(bl, fr, row.up);
  vAcross = position.x;
#ifdef G_SHADE
  vRound = fr.right * 0.55 * uRoundScale * (1.0 - uKind); // +-31 deg edge roll (sward shade)
#else
  vRound = fr.right * 0.4 * uRoundScale * (1.0 - uKind);
#endif
  vUp = row.upB;
  vStraw = bl.straw;
  vColour = bladeColour(bl, row.up, row.upB);
  vViewZ = -(viewMatrix * vec4(p, 1.0)).z;
  vKeep = mix(clamp((uFarM - bl.d) / max(uFadeM, 1e-3), 0.0, 1.0), 1.0, bl.shortKind);
  vCoin = grassHash(iIdx, aBlade, 7.13).z;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
