/* forbCaps.vert.glsl - place the dome's own REAL floret caps (nearHeadCapsGeometry.ts)
 * on a near daisy head, as a SEPARATE instanced draw.
 * Purpose: the painted disc cells stop reading as bullets the moment the head is
 *   close enough to study, but the head's own triangle budget cannot carry 200
 *   real ones. So the caps are their own mesh, drawn only for the few heads
 *   inside uCapFade.y, and the head mesh keeps its own triangle count.
 * Spaces: world out; the head frame from forb/headFrame.glsl (the card's own
 *   basis, so a cap sits where the painted cell was), in HEAD-RADIUS units.
 * Per-instance attributes: the forb instance block (aXZ, aBase, aSize, aNrm,
 *   aSeed, aIdx), copied straight out of the forb buffers like the head mesh.
 * Per-vertex attributes: aCap (the cap's spiral index), aT (0 base ring -> 1
 *   tip), aFan (0..4, which corner of the five-sided base).
 * Uniforms:
 *   uCap (count, poleRadiusFrac, heightK, growK)  count caps in a golden-angle
 *     spiral; a cap's radius is poleRadiusFrac x grow (1 -> rim = growK), and its
 *     height is heightK x its own radius
 *   uCapFade (nearM, fadeM, leanRad, sinkFrac)    every cap inside nearM, none
 *     past fadeM, chosen by hash so they appear one at a time; each axis leans
 *     leanRad off the dome normal and the base ring sinks sinkFrac x radius
 *   uDome (radiusFrac, liftFrac, ...)  the disc's own meridian, shared with the
 *     head mesh so a cap sits on the surface the head draws
 *   uDomeSuperP  the disc's superellipse exponent
 *   uActive      armed flag x AGL fade
 *   uMinY        the sea foot
 * Outputs: vWorld/vNormal/vViewZ/vKeep for the shared veg lighting, vT the
 *   height along the cap (0 base, 1 tip) which the paint reads.
 * Invariants:
 *   - a cap's base MIDPOINT lies on the dome's meridian (r/R)^p + (z/H)^2 = 1,
 *     sunk below the surface, so no seam shows where it leaves the disc;
 *   - the density fade is per-cap by hash and the cap GROWS with it, so caps
 *     arrive continuously (no pop) as the camera walks in;
 *   - the hashes key on (aSeed, aCap), so a head keeps its caps while it moves
 *     through the instance buffers (the B2 identity rule);
 *   - `position` is never read (the shape is rebuilt per instance).
 * How to change safely: the numbers are NEAR_HEAD_V1 uniforms; the CPU mirror of
 *   the same shape is nearHeadCapsGeometry.ts and its unit test. */
#include "lib/horizonRule.glsl"
#ifdef HZ_RULE
uniform vec2 uFarFade;
varying float vHaze;
#endif
#include "lib/hash.glsl"
#include "lib/wind.glsl"

attribute float aCap;
attribute float aT;
attribute float aFan;

/* aXZ/aBase/aSize/aNrm/aSeed/aIdx come from the shared head frame chunk, which
 * also reads aPart; this mesh draws the head only. */
const float aPart = 2.0;
#include "forb/headFrame.glsl"

uniform vec4 uCap;
uniform vec4 uCapFade;
uniform vec4 uDome;
uniform float uDomeSuperP;
uniform float uActive;
uniform float uMinY;

varying vec3 vWorld;
varying vec3 vNormal;
varying float vViewZ;
varying float vKeep;
varying float vT;

/** One cap of one head: where it sits on the disc, how far it has grown. */
struct Cap {
  float q;    // plan radius fraction, 0 pole -> 1 rim
  vec3 dir;   // its azimuth on the disc
  vec3 axis;  // the dome's gradient normal, leaned by hash
  float grow; // 0 absent -> 1 full size (the density fade, per cap)
};

/** Which cap this vertex belongs to, and how far it has grown at this head's
 * distance. The phyllotaxis is the same golden-angle spiral the painted cells
 * use, placed area-uniformly, at a coarser pitch. */
void capPlace(HeadFrame hf, float d, float alive, out Cap cp) {
  float cnt = max(uCap.x, 1.0);
  cp.q = sqrt((aCap + 0.5) / cnt);
  float pExp = max(uDomeSuperP, 2.0);
  float t = sqrt(max(0.0, 1.0 - pow(cp.q, pExp))); // meridian parameter
  float seedKey = fract(aSeed) * 4096.0;
  float hs = hash12(vec2(seedKey, aCap * 11.7 + 21.0));
  float hl = hash12(vec2(seedKey, aCap * 7.1 + 3.0));
  float az = aCap * 2.39996323 + hs * 6.2831853;
  cp.dir = hf.tA * cos(az) + hf.tB * sin(az);
  /* The dome's GRADIENT normal, so a cap near the rim leans outward the way the
   * surface does, then a small hash lean off it: a field of perfectly parallel
   * bullets reads as a machine-made grille. */
  cp.axis = normalize(
    cp.dir * (pow(cp.q, pExp - 1.0) / max(uDome.x, 1e-3))
      + hf.faceN * (2.0 * t / max(uDome.y, 1e-3))
  );
  vec3 leanA = normalize(cross(hf.faceN, cp.dir));
  vec3 leanB = normalize(cross(cp.axis, leanA));
  cp.axis = normalize(
    cp.axis + (leanA * cos(hl * 6.2831853) + leanB * sin(hl * 6.2831853)) * uCapFade.z
  );
  /* Every cap inside nearM, none past fadeM; the ones that are on GROW from
   * zero, so a head beads up cap by cap instead of all at once. */
  float dens = alive * uActive
    * (1.0 - smoothstep(uCapFade.x, max(uCapFade.y, uCapFade.x + 1.0), d));
  cp.grow = smoothstep(hs, hs + 0.25, dens);
}

/** The cap's own shape in head-radius units: a closed five-sided bump whose base
 * ring is sunk under the disc. `p` the vertex, `n` its normal. */
void capShape(HeadFrame hf, Cap cp, out vec3 p, out vec3 n) {
  float pExp = max(uDomeSuperP, 2.0);
  float t = sqrt(max(0.0, 1.0 - pow(cp.q, pExp)));
  float seedKey = plantKey(); // the plant's own key (headFrame.glsl)
  /* the rim caps are bigger, and every cap is its own size: a field of exactly
   * equal beads reads as a manufactured grille (mean 1, so the pitch rule in the
   * config still holds) */
  float sizeK = (1.0 + (uCap.w - 1.0) * cp.q)
    * (0.8 + 0.4 * hash12(vec2(seedKey, aCap * 3.3 + 11.0)));
  float rad = uCap.y * sizeK * cp.grow;
  float hgt = rad * uCap.z;
  vec3 base = cp.dir * (uDome.x * cp.q) + hf.faceN * (uDome.y * t)
    - cp.axis * (uCapFade.w * rad); // sunk, so no seam shows at its foot
  vec3 u = normalize(cross(hf.faceN, cp.dir));
  vec3 v = normalize(cross(cp.axis, u));
  float hs = hash12(vec2(seedKey, aCap * 11.7 + 21.0));
  float fan = (aFan + hs * 5.0) * (6.2831853 / 5.0);
  vec3 radial = u * cos(fan) + v * sin(fan);
  /* The tip stands a little OFF the axis: five equal facets around a point read
   * as a machined pyramid, a sheared one as a floret that leaned its way up. */
  vec3 side = normalize(cross(cp.axis, radial));
  float hl = hash12(vec2(seedKey, aCap * 7.1 + 3.0));
  vec3 top = cp.axis * hgt + side * (hgt * (hl - 0.5));
  p = mix(base + radial * rad, base + top, aT);
  /* Hemisphere normals: the base ring faces mostly OUT (so the foot catches the
   * sky), the tip faces the axis; between them light rolls over the bullet. */
  n = normalize(mix(radial, cp.axis, mix(0.45, 1.0, aT)));
}

void main() {
  Frame f = makeFrame();
  Stem s = makeStem(f, 1.0);
  HeadFrame hf = headFrame(f, s);
  float r = f.sz.z * 0.5; // the plant's own head radius, metres
  float d = distance(aXZ, cameraPosition.xz);
  // the head needs a stem (the card's `alive` rule) and a seat above the sea foot
  float alive = step(0.5, aBase.w) * step(uMinY, aBase.x);

  Cap cp;
  capPlace(hf, d, alive, cp);
  vKeep = alive * uActive;
  if (cp.grow <= 0.0) {
    // nothing to draw for this cap: park it off-screen (cheaper than a discard)
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vWorld = s.tip;
    vNormal = cp.axis;
    vViewZ = 0.0;
    vT = 0.0;
    return;
  }
  vec3 p;
  vec3 n;
  capShape(hf, cp, p, n);
  vT = aT;
  vec4 world = vec4(s.tip + p * r, 1.0);
#ifdef HZ_RULE
  vec2 hz = hzLeave(aXZ, distance(aXZ, cameraPosition.xz), uFarFade.y, uFarFade.y - uFarFade.x);
  world.y -= hz.x * HZ_FLOWER_SINK;
  vHaze = hz.y;
#endif
  vWorld = world.xyz;
  vNormal = n; // built from the head frame, so it is already world-space
  vec4 mv = viewMatrix * world;
  vViewZ = -mv.z;
  gl_Position = projectionMatrix * mv;
}
