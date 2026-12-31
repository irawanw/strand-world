// splat.glsl - the ground-material rules, GPU half.
// Purpose: the mirror of world/materials/splat.ts, so a splat computed on the CPU
// (worker bake, a Node test) and a splat computed per fragment here cannot give
// the world two answers for the same place. includes this in
// terrain.frag.glsl for the near rings; the CPU twin feeds the baked splat map
// the far rings sample instead of paying the per-fragment cost.
// Inputs (uniforms, bound from encodeSplatTable() in world/materials/splatTable.ts):
//   uMatLo        (vec4[8]) band low bounds:  x slope deg, y height m, z moisture, w curvature
//   uMatHi        (vec4[8]) band high bounds, same component order
//   uMatSoftLo    (vec4[8]) softness the LOW side actually gets (0 = open there)
//   uMatSoftHi    (vec4[8]) softness the HIGH side actually gets (0 = open there)
//   uMatForestMin (float[8]) minimum canopy density the layer wants (0 = any)
//   uMatForestSoft(float[8]) its forest-band softness (0 when forestMin is 0)
//   uMatPrefer    (float[8]) preference multiplier from SPLAT_V1.preference
//   uSplatFloor   (float) weightFloor: share of the winner a layer needs to keep
//   uWarpA        (vec2) border-warp amplitudes: x slope deg, y height m (SPLAT_V1.warp)
//   uRagged       (vec4) the fray amplitudes: x slope deg, y height m, z curvature,
//                        w moisture (SPLAT_V1.ragged)
//   uRaggedP      (vec2) the fray's two lattice periods in m: x near, y far
// Spaces: world metres, degrees, 0..1 fields - the table's own units.
// Contract with the CPU twin (splatTable.ts is the encoder AND the TS mirror):
//   - no policy lives here. An open side arrives as softness 0, and the table's
//     Infinity ceiling arrives as 1e9 with softness 0, so this file never sees an
//     Infinity and never tests a domain minimum;
//   - splatBand / splatScore are the line-for-line arithmetic of bandFromTable /
//     scoreFromTable, in the same order, so both halves round the same way;
//   - ties go to the LOWER layer index (`>` is strict), same as splatInto().
// How to change safely: edit world/materials/splat.ts (or splatTable.ts) AND this
// file in the same commit, then run splatTable.test.ts (it pins the TS mirror to
// the rule engine) and the probe, which samples both halves at the same world
// points. Adding a material means a config row AND GROUND_LAYERS in
// lib/groundTables.glsl (SPLAT_LAYERS below is its alias) - the loop bound must stay a
// constant for the compiler to unroll it.
// GROUND_LAYERS comes from lib/groundTables.glsl, which terrain.frag.glsl includes
// BEFORE this chunk; one literal 8 for the layer count is what keeps the rule tables and
// these loops the same length.
// (The runner-up lift was removed: it had no effect on the vista plates - those are
// height terraces, ?dbg=8 - and its CPU twin stepped the anti-pop walk invariant.
// Keeping two blended layers at distance is groundShade's smoothstep floor, which
// cannot step.)
#define SPLAT_LAYERS GROUND_LAYERS
#define SPLAT_TOP 4

// The seven rule tables (uMatLo, uMatHi, uMatSoftLo, uMatSoftHi, uMatForestMin,
// uMatForestSoft, uMatPrefer) are members of the GroundTables uniform buffer, declared
// by lib/groundTables.glsl. They were plain uniforms until three re-uploads
// array uniforms on every draw, and the terrain draws ~55 nodes per frame.
uniform float uSplatFloor;
uniform vec2 uWarpA;
uniform vec4 uRagged;
uniform vec2 uRaggedP;

// Ragged material borders (TERRAIN_GUIDE I4): a band thresholds on slope/height,
// so unwarped it paints that field's CONTOUR. These two perturb the INPUT before
// the threshold, on oblique directions so the front licks up a spur instead of
// just moving. splatWarpS/H and biomeShift() in ground.glsl are the line-for-line
// twin of world/materials/warp.ts - same directions, periods, weights, normaliser,
// same order - because a CPU splat (PV scatter) and this per-fragment splat must
// pick the same material at the same place. Phases are fixed constants on purpose:
// a per-seed phase would need a uniform here and a seed threaded into every CPU
// caller, for texture-scale raggedness rather than a landform.
float splatWarpS(vec2 p) {
  return (sin(6.28318530718 * (0.8 * p.x + 0.6 * p.y) / 480.0) +
          0.55 * sin(6.28318530718 * (-0.55 * p.x + 0.84 * p.y) / 190.0) +
          0.3 * sin(6.28318530718 * (0.98 * p.x - 0.2 * p.y) / 80.0)) /
         1.85;
}

float splatWarpH(vec2 p) {
  return (sin(6.28318530718 * (-0.72 * p.x + 0.69 * p.y) / 600.0) +
          0.55 * sin(6.28318530718 * (0.35 * p.x + 0.94 * p.y) / 240.0) +
          0.3 * sin(6.28318530718 * (-0.91 * p.x - 0.41 * p.y) / 110.0)) /
         1.85;
}

/* ragged patch EDGES: splatWarpS/H bend a border into
 * bays over hundreds of metres, but the border is still a CONTOUR of a smooth field,
 * so from 40 m up every patch is a clean curve filled with a flat wash. `ragged()`
 * frays the rule INPUT at 6 m and 25 m. Twin: `ragged()` in world/materials/warp.ts -
 * same hash, same octaves, same offsets.
 * The CPU twin rounds EVERY step of this to binary32, in this order, because it cannot
 * run in double: `mod(s*0.25 + n*37, 4096)` needs about 32 bits to be exact, so a
 * float64 CPU and a float32 GPU would floor to different integers and read different
 * hash corners - a whole-octave disagreement, which puts scatter on a material this
 * shader never paints. Rounded the same way, the only gap left is FMA contraction in
 * `mix`, about 1e-7. A hextile-style `fract(sin(dot(p,k)) * 43758.0)` hash could not
 * be matched at all, which is why this one is integer arithmetic. */
float raggedMod(float x, float y) {
  return x - y * floor(x / y);
}

float raggedHash(vec2 i) {
  float n = raggedMod(i.x * 3.0 + i.y * 5.0, 2048.0);
  float s = raggedMod(n * n, 4194304.0); // n < 2048, so n*n < 2^22: exact
  float m = raggedMod(s * 0.25 + n * 37.0, 4096.0);
  return raggedMod(m * 0.618034, 1.0);
}

// Smooth value noise in [0,1] on that hash; p is in lattice units.
float raggedLattice(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = raggedHash(i);
  float b = raggedHash(i + vec2(1.0, 0.0));
  float c = raggedHash(i + vec2(0.0, 1.0));
  float d = raggedHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// The fray, [-1, 1]. `offM` (0 / 137 / 411 / 733 m - the same four constants as
// RAGGED_OFFSET in warp.ts) keeps the slope, height, moisture and curvature frays
// independent, so one boundary is never moved by two of them in the same step.
float ragged(vec2 xz, float offM) {
  vec2 o = vec2(offM);
  return 2.0 * (0.6666667 * raggedLattice((xz + o) / max(uRaggedP.x, 1.0)) +
                0.3333333 * raggedLattice((xz + o) / max(uRaggedP.y, 1.0))) - 1.0;
}

// Band membership in [0,1]: 1 inside [lo,hi], ramping out over softLo/softHi.
// softLo/softHi <= 0 leaves that side open: membership 1 all the way.
float splatBand(float v, float lo, float softLo, float hi, float softHi) {
  float low = softLo <= 0.0 ? (v >= lo ? 1.0 : 0.0) : smoothstep(lo - softLo, lo + softLo, v);
  float high = softHi <= 0.0 ? 1.0 : 1.0 - smoothstep(hi - softHi, hi + softHi, v);
  return low * high;
}

// One layer's score for one place: the product of its band memberships.
// Argument order matches SplatQuery (slope, height, curvature, moisture, forest).
float splatScore(
    int i,
    float slopeDeg,
    float heightM,
    float curvature,
    float moisture,
    float forest) {
  float sSlope = splatBand(slopeDeg, uMatLo[i].x, uMatSoftLo[i].x, uMatHi[i].x, uMatSoftHi[i].x);
  float sHeight = splatBand(heightM, uMatLo[i].y, uMatSoftLo[i].y, uMatHi[i].y, uMatSoftHi[i].y);
  float sMoist = splatBand(moisture, uMatLo[i].z, uMatSoftLo[i].z, uMatHi[i].z, uMatSoftHi[i].z);
  float sCurv = splatBand(curvature, uMatLo[i].w, uMatSoftLo[i].w, uMatHi[i].w, uMatSoftHi[i].w);
  float sForest = uMatForestMin[i] <= 0.0
      ? 1.0
      : smoothstep(uMatForestMin[i] - uMatForestSoft[i], uMatForestMin[i] + uMatForestSoft[i], forest);
  return sSlope * sHeight * sMoist * sCurv * sForest * uMatPrefer[i];
}

// The worn path's score bonus for row i (lib/trail.glsl declares the uniforms and
// the influence): dirt on the WALKED strip (core), pebbles in the worn MARGIN
// (edge) - the two influences are deliberately separate, because a dirt margin
// 2 m wide is a road, and the gate for H2 is a path. uTrailGain is each row's
// bonus at full influence, so the COMPOSITION decides how hard the path wins
// against the sward. With no path loaded the influence is vec2(0) and this
// returns 0.0: every score unchanged, bit for bit.
float trailScoreBoost(int i, vec2 trailInfl) {
  float isDirt = 1.0 - step(0.5, abs(float(i) - uTrailSlots.x));
  float isPebble = 1.0 - step(0.5, abs(float(i) - uTrailSlots.y));
  /* R3c: `core` saturates on the axis only, so the dirt it bought was a thread
   * inside the width the composition names. uTrailDirtPlateau (1 when unarmed)
   * says how much of the half width already counts as the middle of the path;
   * twin of trailCorePlateau in world/habitat/trail.ts. The pebble margin keeps
   * the raw ramp - it WANTS to be a band, not a plateau. */
  /* This plateau gate was TRIED and is NOT the fix: the u1 lab albedo came out
   * byte-similar with and without it (mean RGB 67/53/22, 14.43% orange), because
   * those pixels already sit at or above uTrailDirtPlateau. The leak is the
   * influence itself - the round that measured it is logged in TRACKER.md. */
  float plateau = min(1.0, trailInfl.x / max(uTrailDirtPlateau, 1.0e-3));
  return uTrailGain.x * plateau * isDirt + uTrailGain.y * trailInfl.y * isPebble;
}

// The top SPLAT_TOP layers, best first, weights normalised to 1. `n` says how
// many slots are real - the caller must not sample past it. Mirrors splatInto():
// the same passes over the table, the same floor, the same tie-break.
void splatTop(
    float slopeDeg,
    float heightM,
    float curvature,
    float moisture,
    float forest,
    // (core, edge) of the worn path here (lib/trail.glsl); vec2(0) = none
    vec2 trailInfl,
    out float layers[SPLAT_TOP],
    out float weights[SPLAT_TOP],
    out int n,
    // probe: the share of the best candidate that did NOT make the top SPLAT_TOP
    // (its score over the same sum). Where the (K+1)th overtakes the Kth the kept set
    // swaps and every normalised weight jumps - a hard edge in `avg` and in the
    // selector. This number is exactly what must be nonzero along such an edge and
    // continuous through the interior.
    out float fifth) {
  float score[SPLAT_LAYERS];
  float taken[SPLAT_LAYERS];
  float winner = 0.0;
  // The path's two rows ride up by uTrailGain x their influence (lib/trail.glsl):
  // dirt through the whole worn strip, pebbles in the margin only.
  for (int i = 0; i < SPLAT_LAYERS; i++) {
    taken[i] = 0.0;
    score[i] = splatScore(i, slopeDeg, heightM, curvature, moisture, forest);
    score[i] += trailScoreBoost(i, trailInfl);
    winner = max(winner, score[i]);
  }
  fifth = 0.0;
  if (winner <= 0.0) {
    layers[0] = 0.0; // nowhere fits: the default ground, never an empty blend
    weights[0] = 1.0;
    n = 1;
    return;
  }
  float floorS = winner * uSplatFloor;
  float sum = 0.0;
  n = 0;
  for (int pass = 0; pass < SPLAT_TOP; pass++) {
    int bi = -1;
    float bs = 0.0;
    for (int i = 0; i < SPLAT_LAYERS; i++) {
      if (taken[i] < 0.5 && score[i] >= floorS && score[i] > bs) {
        bs = score[i];
        bi = i;
      }
    }
    if (bi < 0) break;
    taken[bi] = 1.0;
    layers[n] = float(bi);
    weights[n] = bs;
    sum += bs;
    n++;
  }
  if (n == 0) {
    layers[0] = 0.0;
    weights[0] = 1.0;
    n = 1;
    return;
  }
  // the best layer left out (probe): the 5th score for SPLAT_TOP = 4
  float leftOut = 0.0;
  for (int i = 0; i < SPLAT_LAYERS; i++) {
    if (taken[i] < 0.5 && score[i] >= floorS) leftOut = max(leftOut, score[i]);
  }
  fifth = sum > 0.0 ? leftOut / sum : 0.0;
  for (int i = 0; i < n; i++) weights[i] /= sum;
}
