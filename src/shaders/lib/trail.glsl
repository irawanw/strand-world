/* lib/trail.glsl - the worn path's influence on the ground fragment
 * (docs/G13_HABITAT.md 4 H2).
 *
 * Purpose: answer "how far into the path is this fragment" as two 0..1 numbers,
 * so lib/splat.glsl can push the dirt and pebble rows of the material table
 * above the sward. The path is the SAME polyline the composition carries
 * (config/habitat/compositions/<name>.ts `trail.path`), handed over as segment
 * uniforms, so the CPU scatter (grass, forbs) and the GPU ground are answering
 * the same geometric question about the same path.
 *
 * Uniforms (plain, NOT in the GroundTables buffer - they are per-frame, not part
 * of the rule tables, and the WebGPU path does not read them yet):
 *   uTrailCount  how many entries of uTrailSeg are real. 0 = no path is loaded,
 *                which is the shipped world: the function returns vec2(0) and
 *                splat.glsl adds 0.0 to every score, bit for bit.
 *   uTrailSeg    one entry per segment: (ax, az, bx, bz), world metres on the XZ
 *                ground plane. TRAIL_MAX is the cap; a longer network in H6
 *                becomes a mask texture, not a longer loop.
 *   uTrailWidth  (half width of the walked strip, wobble amplitude, edge feather),
 *                metres. The caller passes the width wobble in (`wobble`, the
 *                ground's own `ragged()` noise at this fragment) so this file
 *                needs no noise of its own and stays includable before splat.glsl,
 *                where those uniforms live. The CPU readers (grass, forbs) wobble
 *                the same bound with core/rng.ts instead: both are deterministic,
 *                both stay inside wobbleM, and the two borders are feathered
 *                smoothsteps that differ by at most half the wobble - unseen at eye
 *                height, and cheaper than one noise in two languages.
 *   uTrailSlots  the splat-table ROW INDEX of the dirt and the pebble material
 *                (from config/materials.ts, same index the CPU bake uses).
 *   uTrailGain   the score bonus each gets at full influence, in rule-score
 *                units (the rows themselves score 0..1, so 2 is "wins outright").
 *
 * Invariants: no time input, no randomness - the same ground position gives the
 * same answer every frame, and the bays come from lib/hash.glsl on the path's own
 * continuous along-distance, not from a clock. Since R3 this file DOES hold one
 * noise (the border's bay) and the surface treatment's two; they are the shared
 * integer hash, never a sin hash at world scale. The CPU scatter still refuses the
 * sward with core/rng.ts noise and does not see `bayM`, so the GPU border now
 * wanders up to bayM metres outside the CPU band: that is the point - the sward
 * line grows into the dirt and the dirt bays into the sward, and the feather hides
 * the seam.
 * same answer every frame and on every machine. Outside half+edge the answer is
 * exactly 0, so a fragment far from the path costs one early return.
 * How to change safely: the reach (half + edge) must stay the largest thing any
 * reader asks about, and TRAIL_MAX must stay >= the longest polyline in any
 * composition - `trail.test.ts` asserts the config against it. */

#define TRAIL_MAX 28

uniform int uTrailCount;
uniform vec4 uTrailBox; // P3f: (minX,minZ,maxX,maxZ) of the path grown by the widest reach; zeroed = unset
uniform vec4 uTrailSeg[TRAIL_MAX];
/** the worn half width of each segment above, metres: the strip pinches along its length and a fork
 * tapers to 0, so the fragment asks the segment it fell in rather than one width for the whole
 * path. Filled from the same table the CPU scatter reads (world/habitat/trail.ts `trailShapeOf`),
 * which is why the dirt and the shortened sward narrow together. */
/** F0 (planner 06:10): the half width at EACH END of the segment, metres - the vertex table, not one number per segment. A capsule's radius at a
 * vertex is the vertex's own number whichever side you ask from, which is what makes the union continuous at a fork. */
uniform vec2 uTrailHalfAB[TRAIL_MAX];
/** F0: the score gap, in edge-influence units, by which a segment must clear the
 * runner-up to own the frame alone (config `ownBand`). */
uniform float uTrailOwnBand;
uniform float uTrailKillRampM; // F3h: metres of the kill's hard edge; 0 = the old coreKillFrac ramp
uniform vec3 uTrailGraze; // F3i: (min height share, graze width m, edge-wander period m)
uniform vec4 uTrailDamp; // F3j: (width m, min share, noise m, dark gain); width 0 = the old band
uniform vec3 uTrailWidth;
uniform vec2 uTrailSlots;
uniform vec2 uTrailGain;
/** R3c (planner 05:10): the share of the core influence that counts as FULLY
 * walked for the DIRT row (see trailScoreBoost in lib/splat.glsl). 1 whenever
 * nothing is armed, which is the ramp the shipped ground already uses. */
uniform float uTrailDirtPlateau;
/** R3c (planner 05:10): the albedo of bare soil. The ground's material blend is a baked splat table and the path is not in it, so every R3 term could
 * only shade the sward that already owned the strip; at 8 m that reads as grass. Across the plateau band the sward's colour is REPLACED by this, and
 * the R3 terms then modulate the soil, not the grass. Zero (unarmed) and `core` is 0 unarmed, so the shipped ground is untouched to the bit. */
uniform vec3 uTrailSoil;
// how hard uTrailSoil replaces the ground the material table picked; 1 = the old fill
uniform float uTrailSoilK;
/** R-F2 (planner 07:16): the composition's dirt TINT, applied HERE and nowhere else. It used to be swapped onto the SHARED dirt material row, and that
 * row paints every drainage line on the map, so in the lab every dirt texel in the whole field - most of them under the sward - went 2.9x orange.
 * Weighted by the trail's own edge it can only ever reach ground the path touches. (1,1,1) = 1. */
uniform vec4 uTrailDirtTint, uTrailScanTint; // R-F2 tint + P3k scan tread (slice+1, tile m, colour k, normal k); P3l scan look (desaturate, lift, far fade m, narrow half m)
/** R3d (planner 05:45, "the edge is a clean ribbon"): x = the share of the core
 * influence a noise may eat away in the OUTER band only, y = its scale in metres.
 * (0, .) unarmed, which is the clean border the shipped ground has. */
uniform vec3 uTrailStyle3;
/** F1 (planner 05:58, docs/R_REVISE_0600.md): the blade KILL, (coreKillFrac, edgeShortFrac). The density grids could never draw a 1 m path -
 * `nearTile` reads 0.375 m texels bilinearly and `grassPatch` answers once per PATCH CORNER - so a blade between texels kept growing on the walked
 * strip. This is the CPU twin `trailGrassMul` in world/habitat/trail.ts, asked per blade in the vertex shader. (0, 0) whenever nothing is armed,
 * and `core` is 0 armed nothing, so the answer is exactly 1 and the shipped sward is untouched to the bit. */
uniform vec2 uTrailGrass;

#include "lib/hash.glsl"

/** R3 (planner 03:18): the dirt of the worn path. The strip's LINE and width are the composition's
 * (lib/trail.glsl above); these two vec4s are its SURFACE, and both are (0,0,0,0) whenever no composition is
 * armed, which the look function turns into an early return - the shipped ground is bit for bit itself.
 * uTrailStyle centre lift, edge damp, mottle, rut (gains, 0..1) uTrailStyle2 grit, bay metres, along-path
 * wavelength m, rut offset (share of the half width, where each groove sits) */
uniform vec4 uTrailStyle;
uniform vec4 uTrailStyle2;



/** Where a ground point sits IN the path: (core, edge) as `trailInfluenceAt`, plus the along-path distance in metres (continuous across the whole
 * polyline, so a feature that fades along it does not restart at every vertex), the signed cross-path offset (so the trodden line and the two ruts know
 * which side they are on) and the half width the point was judged against. */
struct TrailFrame {
  float core;
  float edge;
  /** 0..1: how much ONE segment owns the frame here. Low means two or more segments are equally near - a join,
   * or the fork - so the tangent, the along-phase and the cross distance are all a blend of directions and
   * cannot be read as the path's own frame. The ruts are the only term that needs one; see `trailDirtLook`. */
  float ownSegment;

  float alongM;
  float crossM;
  float halfW;
};

/** Smooth value noise ALONG the path, -1..1, from the shared integer hash
 * (never a sin hash at world scale - lib/hash.glsl). `u` is in lattice units. */
float trailWave1(float u) {
  float a = floor(u);
  float t = smoothstep(0.0, 1.0, u - a);
  float v = mix(hash12(vec2(a, 0.0)), hash12(vec2(a + 1.0, 0.0)), t);
  return v + v - 1.0;
}

/** The OLD lattice, kept for ONE caller: the path's edge rag. F3c (planner 12:31) rejected the rotated+quintic noise on the EDGE - it cut a dark wedge
 * and left angular shards (u1 2x path crop). The rag decides where the dirt paint stops and must stay as gentle as the border the user accepted; the
 * CPU has no rag, so widening it alone re-opens the gap between the drawn border and the sward kill. */
float trailNoise2Edge(vec2 p) {
  vec2 a = floor(p);
  vec2 t = smoothstep(vec2(0.0), vec2(1.0), p - a);
  float v = mix(mix(hash12(a), hash12(a + vec2(1.0, 0.0)), t.x),
                mix(hash12(a + vec2(0.0, 1.0)), hash12(a + vec2(1.0, 1.0)), t.x), t.y);
  return v + v - 1.0;
}

/** Smooth value noise over the ground, -1..1, `p` in lattice units. F3b (planner
 * 12:12): ROTATED 21 deg with a QUINTIC cell fade - an axis-aligned lattice grows its
 * blobs along the world axes and read as soft SQUARES 0.5 m across. SURFACE terms only. */
float trailNoise2(vec2 p) {
  const mat2 rot = mat2(0.934, 0.358, -0.358, 0.934); // cos/sin of 21 degrees
  vec2 q = rot * p;
  vec2 a = floor(q);
  vec2 t = q - a;
  vec2 u = t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
  float n00 = hash12(a);
  float n10 = hash12(a + vec2(1.0, 0.0));
  float n01 = hash12(a + vec2(0.0, 1.0));
  float n11 = hash12(a + vec2(1.0, 1.0));
  float v = mix(mix(n00, n10, u.x), mix(n01, n11, u.x), u.y);
  return v + v - 1.0;
}

#include "lib/trailBay.glsl"
#include "lib/trailGrain.glsl"
/** The local frame of the path at a ground point. The edge is NOT a clean offset curve: on top of the caller's `wobble` each BORDER wanders by
 * `trailBay1` (lib/trailBay.glsl: two incommensurate octaves, an amplitude that a slower noise turns up and down, a different lattice per bank), which
 * is what puts dirt bays into the sward and tufts into the dirt - and the CPU sward kill and forb gate answer the SAME function
 * (`world/habitat/trailBay.ts`), so the kill follows the drawn border instead of leaving join continuously; a metre away the nearer segment owns the
 * frame alone. Same trick as the near-head handoff, applied to a polyline. the sward line invades the dirt, as the refs show. */
TrailFrame trailFrameAt(vec2 xz, float wobble) {
  TrailFrame f;
  f.core = 0.0;
  f.edge = 0.0;
  f.ownSegment = 0.0;
  f.alongM = 0.0;
  f.crossM = 0.0;
  f.halfW = 0.0;
  if (uTrailCount <= 0) return f;
  // P3f (planner 01:45): the per-segment skip below, hoisted to the whole field. Outside
  // the grown box no segment can bite, so the loop, the bay and the noise never run.
  if (uTrailBox.z > uTrailBox.x && (xz.x < uTrailBox.x || xz.x > uTrailBox.z || xz.y < uTrailBox.y || xz.y > uTrailBox.w)) return f;
  float bestE = 0.0;
  float secondE = 0.0;
  float bestHalf = 1.0e-3;
  float bestAlong = 0.0;
  float bestCross = 0.0;
  float run = 0.0;
  for (int i = 0; i < TRAIL_MAX; i++) {
    if (i >= uTrailCount) break;
    vec2 a = uTrailSeg[i].xy;
    vec2 e = uTrailSeg[i].zw - a;
    float len = max(length(e), 1.0e-3);
    float l2 = dot(e, e);
    float t = l2 > 0.0 ? clamp(dot(xz - a, e) / l2, 0.0, 1.0) : 0.0;
    vec2 q = a + e * t;
    float d = distance(q, xz);
    float along = run + len * t;
    float h = mix(uTrailHalfAB[i].x, uTrailHalfAB[i].y, t) * (1.0 + uTrailWidth.y * wobble);
    // L1: past the widest possible border (bay <= 0.75 bayM) ci = ei = 0 exactly - skip the bay noise
    if (d >= max(h + abs(uTrailStyle2.y), 1.0e-3) + max(uTrailWidth.z, 0.0)) {
      run += len;
      continue;
    }
    // F3f step 3: the bay moves the RADIUS of the bank this point is on, never the axis,
    // so bank independence cannot drag the centre line, and trailBay.ts answers the same
    // number for the sward kill - the kill now follows the border it has to match.
    vec2 perp = vec2(-e.y, e.x) / len;
    float b = trailBay1(along, dot(xz - q, perp) >= 0.0 ? 1.0 : -1.0, uTrailStyle2.y, uTrailStyle2.z);
    // F3g (planner 13:51): a symmetric bay pinches as much as it widens and the strip read
    // ~40 % narrower at c1. Negative wander keeps only uTrailBayNarrowK of itself; both
    // sides meet at 0, so the border stays continuous. The CPU twin does the same.
    h += b * mix(uTrailBayNarrowK, 1.0, step(0.0, b));
    h = max(h, 1.0e-3);
    float ci = 1.0 - smoothstep(0.0, 1.0, d / h);
    float ei = 1.0 - smoothstep(0.0, 1.0, d / max(h + uTrailWidth.z, 1.0e-3));
    f.core = max(f.core, ci);
    f.edge = max(f.edge, ei);
    if (ei > bestE) {
      secondE = bestE;
      bestE = ei;
      bestHalf = h;
      bestAlong = along;
      bestCross = dot(xz - q, vec2(-e.y, e.x) / len);
    } else if (ei > secondE) {
      secondE = ei;
    }
    run += len;
  }
  f.alongM = bestAlong;
  f.crossM = bestCross;
  f.halfW = bestHalf;
  f.ownSegment = smoothstep(0.0, max(uTrailOwnBand, 1.0e-3), bestE - secondE);
  return f;
}

/** F3h (planner 14:25): the sward kill is a HARD edge at the border the ground draws. The old
 * kill ramped across the whole outer half of the strip, so every metre the bay added to the
 * border added half a metre of PART-killed sward standing inside the dirt - at c1 that cost 30
 * % of the visible strip and shaded the border (the dark lobes). `1 - smoothstep(halfB - rampM, halfB, d)`: full height up to halfB - rampM, gone at halfB. `trail.ts trailKillMul` is the CPU twin; edit the two together. */
float trailKillMul(float dM, float halfB, float rampM) {
  return 1.0 - smoothstep(halfB - rampM, halfB, dM);
}

/** F3i (planner 14:53): outside the border the sward is GRAZED, not cut - minFrac of its
 * height at the border, full height at halfB + widthM, and widthM wanders along the path
 * so the short band is not a constant-width ribbon. `trail.ts trailGrazeMul` is the twin. */
float trailGrazeMul(float dM, float halfB, float widthM, float minFrac) {
  return mix(minFrac, 1.0, smoothstep(halfB, halfB + max(widthM, 1.0e-3), dM));
}

/** F1: how tall a blade may stand on this ground, 0..1. Same arithmetic as the CPU
 * `trailGrassMul`: inside `coreKillFrac` of the core the sward is GONE (the walked strip is
 * bare ground, not short grass), and the surviving margin is shortened toward `edgeShortFrac`,
 * so the border is a ramp and not a wall. `wobble` is the caller's own width noise; the blades pass 0.5 (no wobble) so the kill boundary is exactly the width the probe measures. Unarmed: `core` and `edge` are 0 and `coreKillFrac` is 0, which is 1 by the first branch - an identity. */
float trailBladeMul(vec2 xz, float wobble) {
  if (uTrailCount <= 0) return 1.0;
  TrailFrame f = trailFrameAt(xz, wobble);
  // F3i FIX (planner 15:19): outside every capsule the frame still answers crossM 0 and a
  // default half, so the kill read `on the axis` and the graze put minFrac of the height on
  // every blade in the field. No influence at all = the sward stands as it was.
  if (f.core <= 0.0 && f.edge <= 0.0) return 1.0;
  float marginMul = 1.0 - (1.0 - uTrailGrass.y) * f.edge;
  if (uTrailKillRampM > 0.0) {
    // The blade wants the KEEP (how tall it may stand), which is 1 - kill, times the F3i
    // graze: the band outside the border stands short, and its width wanders along the path.
    float gw = uTrailGraze.y * (0.5 + 0.5 * trailWave1(f.alongM / max(uTrailGraze.z, 1.0e-3)));
    float keep = 1.0 - trailKillMul(abs(f.crossM), f.halfW, uTrailKillRampM);
    return keep * trailGrazeMul(abs(f.crossM), f.halfW, gw, uTrailGraze.x) * marginMul;
  }
  float zeroCore = uTrailGrass.x <= 0.0 ? 1.0 - f.core : clamp((uTrailGrass.x - f.core) / uTrailGrass.x, 0.0, 1.0);
  return zeroCore * marginMul;
}

/** F3 (planner 11:52): speckle for grit and pebbles. The old term was an AXIS-ALIGNED lattice
 * (`hash12(floor(xz / cell))`) thresholded at 0.5 - a square checker the size of its cell,
 * plain at the standing cam. Rotated 33 deg, one JITTERED round speck per cell, plus a second octave at 2.7x to break the period. Output 0..1, speck-centres near 1. */
float trailSpeck(vec2 xz, float cellM) {
  const mat2 rot = mat2(0.837, 0.547, -0.547, 0.837); // cos/sin of 33 degrees
  vec2 p = rot * (xz / max(cellM, 1.0e-3));
  vec2 c = floor(p);
  vec2 j = vec2(hash12(c + 11.3), hash12(c + 4.1));
  float spot = 1.0 - smoothstep(0.12, 0.46, length(p - c - 0.5 + 0.5 * (j - 0.5)));
  return clamp(spot + 0.5 * trailNoise2(rot * p * 2.7), 0.0, 1.0);
}

/** The dirt's own surface (R3). Everything is a modulation of the colour the splat table already produced, so the path keeps its colour FAMILY - the
 * user's rule - and only varies around it: a lighter, drier trodden line down the middle, a darker and greyer damper edge, 0.5 m compaction mottling,
 * two faint grooves worn along the walking direction, and grit catching the light. */
/** The strip's PROCEDURAL detail: the compaction grain, the grit specks, the pebbles.
 * P2a-R (the memory rule: no procedural noise stacks on top of a scanned surface): each
 * term sits behind its own gain, so a composition that takes them out - the scanned
 * slices under the strip carry the surface now - does not pay for them at all. A uniform
 * branch is one test for the whole draw, and at gain 0 the maths was already an identity,
 * so guarding a term changes no pixel that the zero did not already produce. */
vec3 trailProceduralDetail(vec3 col, vec2 xz, float edge, float outer, inout vec3 nrm) {
  if (uTrailStyle.z > 0.0) {
    /* F3b: two octaves an irrational ratio apart, so the lattice has no period the eye
     * can find (lib/trailGrain.glsl). */
    col *= 1.0 + uTrailStyle.z * trailGrain(xz) * edge;
  }
  if (uTrailStyle2.x > 0.0) {
    /* jittered round specks on a rotated lattice (trailSpeck), at the config's cell */
    float gr = trailSpeck(xz, uTrailStyle3.z);
    col = mix(col, min(col + col, vec3(1.0)), uTrailStyle2.x * smoothstep(0.45, 1.0, gr) * edge);
  }
  if (uTrailStyle4.x + uTrailStyle4.z + uTrailPebble.x + uTrailPebble.y > 0.0) {
    col = trailDampPebbles(col, xz, edge, smoothstep(0.3, 0.9, outer), nrm);
  }
  return col;
}
vec3 trailDirtLook(vec3 col, vec2 xz, TrailFrame f, float viewZ, inout vec3 nrm) {
  if (uTrailStyle.x + uTrailStyle.y + uTrailStyle.z + uTrailStyle.w <= 0.0) return col;
  if (f.halfW <= 0.0) return col;
  /** R3c: the strip's own ground. `core` saturates on the axis only, so the plateau says how far from the axis a point still counts as fully walked -
   * the same number the CPU splat and the sward kill use, so dirt, bare ground and the shortened sward are one strip and one width. */
  /** R3d: the invasion is scaled by `outer`, so on the trodden line nothing moves " and only the border breaks up - tufts into the dirt, dirt bays out. */
  /* F3l (planner 15:47): ONE border - armed, the dirt painted IS the kill curve; the old ramp died short of halfW, the 30 px gap F3k measured. */
  float border = uTrailKillRampM > 0.0
    ? 1.0 - smoothstep(f.halfW - uTrailKillRampM, f.halfW, abs(f.crossM))
    : f.core;
  float outer = 1.0 - border;
  float rag = uTrailStyle3.x * outer * trailNoise2Edge(xz / max(uTrailStyle3.y, 1.0e-3));
  float walked = min(1.0, (border - rag) / max(uTrailDirtPlateau, 1.0e-3));
  /* F3 (planner 11:52) TESTED the tint (uTrailSoil near 1, the pack's dirt row left
   * to carry the strip) and it drew the path DARK GREEN at c1 - see the pair in
   * bench/review - so the soil colour stays a replace; the pack still gives grain,
   * normal and roughness under it, plus the grit, damp and pebble terms below. */
  /* P2a-R: `uTrailSoilK` is how hard that colour replaces the ground the material table
   * already picked. At 1 it is the flat fill the strip always was; below 1 the scanned
   * tread under it (lib/../ground/groundLayers.glsl `groundSlice`, uMatTrailScan) keeps
   * its grit and stones, which is the only reason the strip has a surface at all. */
  col = mix(col, uTrailSoil, smoothstep(0.0, 1.0, walked) * uTrailSoilK) * (1.0 - smoothstep(uTrailScanTint.z, uTrailScanTint.z + uTrailScanTint.z * 0.5, viewZ));
  /* the trodden line: cubed so it is a LINE, not the whole strip */
  float centre = f.core * f.core * f.core;
  col = mix(col, min(col + col, vec3(1.0)), uTrailStyle.x * centre);
#ifdef HABITAT_TRAIL
/** R-F2d (planner 08:02, BISECTED at u2, not guessed): the composition's warm earth rides the TRODDEN LINE only - `centre`, the same core-cubed
 * term the trodden line itself uses - and never the influence field. In the lab the trail's field is lit across the plot, so any weight built on
 * `f.edge` (F2c) or on `walked` paints the sward orange: measured in the crop between the tufts, term on 13.8% orange pixels, the whole of
 * trailDirtLook killed 0.0%, the rock skirt killed 13.8% - the skirt was never it. Compiled out unarmed: a branch alone moves the live reference. */
  col *= mix(vec3(1.0), uTrailDirtTint.xyz, centre * centre * centre);
#endif
  /* the edge: half desaturated, then darkened - damp earth loses its warmth. F3j (planner
   * 15:32): the band is measured from the DRAWN border, a fixed metre width, inside the dirt
   * only, and BROKEN by noise so it is not an even ribbon. The old `f.edge - f.core` grew
   * with the bay-armed half, so the dark bit into the strip in evenly spaced fingers near the
   * post. HUE is frozen (docs/R1_GRASS.md): width and brightness only, and the gain is half
   * the old one. widthM 0 = the old term, which is what the live page uses. */
  float inner = f.halfW - abs(f.crossM);
  float edgeBand = uTrailDamp.x > 0.0
    ? (1.0 - smoothstep(0.0, uTrailDamp.x, inner)) * step(0.0, inner)
      * mix(uTrailDamp.y, 1.0, 0.5 + 0.5 * trailNoise2(xz / max(uTrailDamp.z, 1.0e-3)))
    : clamp(f.edge - f.core, 0.0, 1.0);
  float edgeGain = uTrailDamp.x > 0.0 ? uTrailDamp.w : uTrailStyle.y;
  if (edgeGain > 0.0) // P3j item 4: gain 0 = the border is not painted dark (trail-only mode arms it 0)
    col = mix(col, mix(col, vec3(dot(col, vec3(0.5))), 0.5) * (1.0 - edgeGain), edgeBand);
  /* compaction patches at the ref's 0.5 m scale, the grit and the pebbles: all of it
   * procedural, so all of it sits behind a gain (see trailProceduralDetail). */
  col = trailProceduralDetail(col, xz, f.edge, outer, nrm);
  /* the ruts: two grooves at +-`rutOffset` of the half width from the line - so
   * they pinch in where the path narrows - fading in and out along it */
  float band = abs(f.crossM) / f.halfW;
  float rut = 1.0 - smoothstep(0.0, 0.5, abs(band - uTrailStyle2.w));
  rut *= 0.5 + 0.5 * trailWave1(f.alongM / max(uTrailStyle2.z, 1.0e-3));
  /** R3b (planner 04:38, "a V of hard shading lines across the path near the post"). The ruts are the ONE term
   * here that needs the path's TANGENT, and a tangent does not exist where several segments are equally near:
   * the first fix blended the frame across joins, which removed the hard step but drew a FAN of dark wedges
   * with its apex exactly on the chain vertex the standing cam looks at (-1813.75, -4040.44) - a blended cross
   * distance is not a distance from the axis, so `band` sat on the rut offset in every direction. A rut that
   * cannot tell which way the path runs must not draw one, so the grooves fade out over the competition zone
   * and the continuous core and edge carry joins and the fork alone. `ownSegment` is that zone, measured, not
   * guessed. */
  rut *= f.ownSegment;
  col *= 1.0 - uTrailStyle.w * rut * f.core;
  trailCoreBump(xz, border, viewZ, nrm); // the tread's relief, lit; 0 unarmed
  return col;
}

/** (core, edge): 1 on the walked centre falling to 0 at the strip border, and
 * 1 anywhere on or beside the path falling to 0 past the feather. R3: this is
 * `trailFrameAt` seen from the material table's side, so the dirt the splat rows
 * win and the dirt the surface treatment paints are ONE shape - and both wander
 * with the bays, which is what breaks the clean offset curve. */
/** L1 (the lab lag): the terrain pixel asked for the SAME frame three times
 * (groundRules, trailDirtLook, labSoftenFinal), each with the same `ragged` wobble - three
 * segment loops and three ragged noises per pixel. terrain.frag.glsl main() now computes
 * the frame ONCE into gTrail and sets gTrailSet; the callers read it. The grass vertex shader
 * never sets it, so it keeps calling trailFrameAt itself. Same function of the same inputs:
 * pixel-identical. */
TrailFrame gTrail;
bool gTrailSet = false;

vec2 trailInfluenceOf(TrailFrame f) {
  float core = uTrailKillRampM > 0.0
    ? 1.0 - smoothstep(f.halfW - uTrailKillRampM, f.halfW, abs(f.crossM))
    : f.core;
  return vec2(core, f.edge);
}

vec2 trailInfluenceAt(vec2 xz, float wobble) {
  /* F3l: armed, the CORE channel IS the drawn border, so the dirt row's score (splat.glsl
   * `trailScoreBoost`), the paint and the blade kill answer ONE curve at one half width. */
  return trailInfluenceOf(trailFrameAt(xz, wobble));
}
