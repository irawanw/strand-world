/* warp.ts - ragged material borders (TERRAIN_GUIDE I4).
 * Purpose: the rule bands threshold on slope and height, so on their own they
 * draw the CONTOUR of those fields - a straight rock line at 34 deg and a snow
 * line at exactly 540 m, which is the single most artificial thing in the
 * picture. This file perturbs the rule INPUTS with a fixed multi-directional
 * sine sum before the threshold, so every border turns into a ragged front: rock
 * climbs a gully spur and the snow line dips into a col.
 * Inputs: world position (x, z in metres) and SPLAT_V1.warp's amplitudes.
 * Outputs: `warpSlope` / `warpHeight` (about [-1, 1], multiply by the config
 * amplitude for degrees / metres) and `biomeShift` (0..1, the ~30 m colour drift).
 * Invariants:
 *   - the GLSL twin `splatWarpS()` / `splatWarpH()` in shaders/lib/splat.glsl and
 *     `biomeShift()` in shaders/lib/ground.glsl are the SAME three sines with the
 *     SAME directions, periods and normaliser, in the same order. A CPU splat and
 *     a per-fragment splat must pick the same material at the same place, or PV
 *     scatters trees on what the shader paints as scree;
 *   - the phases are FIXED constants, deliberately. A per-seed phase would need a
 *     uniform on the GPU and a seed argument threaded into every CPU caller, for
 *     a pattern that is texture-scale raggedness, not a landform;
 *   - oblique directions (never axis-aligned, never parallel to each other) are
 *     what makes the border ragged rather than a shifted copy of the contour: a
 *     perturbation along the slope direction alone just moves the line;
 *   - three periods (480/190/80 m for slope, 600/240/110 m for height) with
 *     decreasing weights: the long one breaks the contour into bays, the mid one
 *     fingers it, the short one keeps the front from looking ruled.
 *     (second camouflage pass): nothing shorter than about 80 m, because a
 *     perturbation with a 31 m wavelength plus a sharpened blend draws material
 *     ISLANDS a few tens of metres across - the army-camouflage print.
 *   - `ragged()` (below) is the SAME function in both languages down to the last
 *     constant, including its per-field lattice offsets, and it is evaluated in
 *     BINARY32 here (`Math.fround` at every step, in the GLSL's operation order). The
 *     GPU has no double path, and this field's `mod` divides need ~32 bits, so a double
 *     CPU twin does not "agree to 1e-4" - it reads different hash corners and returns a
 *     value a whole octave away (measured 0.42 of the fray at 100 km). Rounding every
 *     step the way the shader does leaves only FMA contraction in `mix`, about 1e-7. A
 *     `fract(sin(dot(p,k)) * 43758.0)`-style hash (shaders/lib/hextile.glsl) would be
 *     hopeless here: the CPU would put a rock on ground the shader paints as grass.
 *   - the four rule inputs use four fixed lattice offsets (0 / 137 / 411 / 733 m),
 *     so the slope fray, the height fray, the moisture fray and the curvature fray are
 *     independent fields and never move the same boundary twice in one step.
 * How to change safely: edit this file AND the two GLSL functions in the same
 * commit, keeping the normaliser equal to the sum of the weights, then run
 * `npm run check` (splat.test.ts pins the twin) and `npm run shots`. */

import { smoothstep } from '../../core/math';
import { SPLAT_V1 } from '../../config/splat';
import type { SplatConfig } from '../../config/splatTypes';

const TAU = Math.PI * 2;

/** The slope perturbation, about [-1, 1]: directions 53 deg / 123 deg / -11 deg,
 * periods 480 / 190 / 80 m, weights 1 / 0.55 / 0.3 over their sum. */
export function warpSlope(x: number, z: number): number {
  return (
    (Math.sin((TAU * (0.8 * x + 0.6 * z)) / 480) +
      0.55 * Math.sin((TAU * (-0.55 * x + 0.84 * z)) / 190) +
      0.3 * Math.sin((TAU * (0.98 * x - 0.2 * z)) / 80)) /
    1.85
  );
}

/** The height perturbation, about [-1, 1], on its OWN directions and periods so
 * the ragged snow line does not wiggle in step with the ragged rock line. */
export function warpHeight(x: number, z: number): number {
  return (
    (Math.sin((TAU * (-0.72 * x + 0.69 * z)) / 600) +
      0.55 * Math.sin((TAU * (0.35 * x + 0.94 * z)) / 240) +
      0.3 * Math.sin((TAU * (-0.91 * x - 0.41 * z)) / 110)) /
    1.85
  );
}

/* ------------------------------------------------------------------ ragged */

/** The lattice offsets (m) that separate the four perturbed inputs into four
 * independent fields. The GLSL twin passes the same four literals. */
export const RAGGED_OFFSET = {
  slopeDeg: 0,
  heightM: 137,
  curvature: 411,
  moisture: 733,
} as const;

/* Every step below rounds to BINARY32 (`f32`), in the GLSL's operation order. That is
 * deliberate: the GPU cannot compute this field in double, so if the CPU did, the two
 * would read different corners of the hash wherever a lattice index or a `mod` divide
 * lands near a rounding boundary - a disagreement of a WHOLE octave, not a rounding.
 * Measured before this was fixed: a double-precision CPU against a float32 GPU differed
 * by 0.42 of the fray at 100 km, which is a different material, not a softer edge.
 * Remaining difference: ANGLE may contract `mix(a,b,f)` into an FMA, so the two agree
 * to about 1e-7 instead of exactly - and one world-coordinate ulp (0.002 m at 10 km)
 * can still straddle a 6 m lattice cell, the same float32-position limit every other
 * world-space shader here has. A `fract(sin(dot(p,k)) * 43758.0)` hash would be worse
 * by four orders of magnitude, which is why this one is integer arithmetic. */
const f32 = Math.fround;

/** GLSL's `mod(x, y)`: `x - y * floor(x / y)`, each step rounded as float32. Always
 * non-negative for y > 0 (JS `%` keeps the sign, so `%` is not the mirror). */
function mod(x: number, y: number): number {
  return f32(x - f32(y * Math.floor(f32(x / y))));
}

/** The corner value in [0,1). Powers-of-two mods keep the intermediate integers exact
 * (n < 2048, n*n < 2^22) and the one irrational multiply comes last. */
function raggedHash(ix: number, iz: number): number {
  const n = mod(f32(f32(ix * 3) + f32(iz * 5)), 2048);
  const s = mod(f32(n * n), 4194304);
  const m = mod(f32(f32(s * 0.25) + f32(n * 37)), 4096);
  return mod(f32(m * 0.618034), 1);
}

/** Smooth value noise in [0,1] on that hash; `p` is in LATTICE units. */
function raggedLattice(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = f32(x - ix);
  const fz = f32(z - iz);
  const sx = f32(f32(fx * fx) * f32(3 - f32(2 * fx)));
  const sz = f32(f32(fz * fz) * f32(3 - f32(2 * fz)));
  const a = raggedHash(ix, iz);
  const b = raggedHash(ix + 1, iz);
  const c = raggedHash(ix, iz + 1);
  const d = raggedHash(ix + 1, iz + 1);
  const lo = f32(a + f32((b - a) * sx));
  const hi = f32(c + f32((d - c) * sx));
  return f32(lo + f32((hi - lo) * sz));
}

/** the fine fray for a rule input, in [-1, 1]: 2/3 of a ~6 m lattice plus 1/3
 * of a ~25 m one. The warp above is the landform-scale bend; this is what stops a
 * patch edge from being a clean curve and a patch interior from being a wash. Pass
 * one of `RAGGED_OFFSET`'s values so the four inputs do not fray in lockstep. */
export function ragged(
  x: number,
  z: number,
  offsetM: number,
  cfg: SplatConfig = SPLAT_V1,
): number {
  const r = cfg.ragged;
  const o = f32(offsetM);
  const near = raggedLattice(
    f32(f32(x + o) / Math.max(r.nearM, 1)),
    f32(f32(z + o) / Math.max(r.nearM, 1)),
  );
  const far = raggedLattice(
    f32(f32(x + o) / Math.max(r.farM, 1)),
    f32(f32(z + o) / Math.max(r.farM, 1)),
  );
  return f32(f32(2 * f32(f32(0.6666667 * near) + f32(0.3333333 * far))) - 1);
}

/** The biome colour drift, 0..1, at about 30 m (plus a 71 m partner so the
 * drift never reads as a grid). The shader paints with it; nothing on the CPU
 * picks a material from it, so it needs no band semantics. */
export function biomeShift(x: number, z: number, cfg: SplatConfig = SPLAT_V1): number {
  const b = cfg.warp;
  return (
    0.5 +
    (Math.sin((TAU * (0.6 * x + 0.8 * z)) / b.biomeWavelengthM) +
      0.5 * Math.sin((TAU * (-0.87 * x + 0.5 * z)) / b.biomeWavelength2M)) /
      3
  );
}

/** The four numbers the rule bands threshold on (world/materials/splat.ts
 * `queryAt` builds them, `splatTop` consumes them). */
export interface RuleInputs {
  slopeDeg: number;
  heightM: number;
  curvature: number;
  moisture: number;
  /** the vegetation wetness (fields.ts vegMoistureAt), frayed by the SAME ragged
   * value as `moisture`; omitted = not carried */
  vegMoisture?: number;
}

/** Rule inputs with the border ragged at BOTH scales: the long sine warp (landform
 * bays and fingers) on slope and height, and the 6 m / 25 m fray on all four.
 * Returns a fresh object; the caller keeps the TRUE slope and moisture for
 * everything else (canopy cut, triplanar switch, strata, wetting), because those are
 * surface facts, not choices of texture. Curvature and moisture are clamped back to
 * their own domains: the fray must not invent moisture the field never had. */
export function warpQuery(
  inputs: RuleInputs,
  x: number,
  z: number,
  cfg: SplatConfig = SPLAT_V1,
): RuleInputs {
  const r = cfg.ragged;
  const mFray = r.moisture * ragged(x, z, RAGGED_OFFSET.moisture, cfg);
  return {
    slopeDeg:
      inputs.slopeDeg +
      cfg.warp.slopeDeg * warpSlope(x, z) +
      r.slopeDeg * ragged(x, z, RAGGED_OFFSET.slopeDeg, cfg),
    heightM:
      inputs.heightM +
      cfg.warp.heightM * smoothstep(cfg.warp.heightFadeM[0], cfg.warp.heightFadeM[1], inputs.heightM) * warpHeight(x, z) +
      r.heightM * ragged(x, z, RAGGED_OFFSET.heightM, cfg),
    curvature: Math.max(
      -1,
      Math.min(
        1,
        inputs.curvature + r.curvature * ragged(x, z, RAGGED_OFFSET.curvature, cfg),
      ),
    ),
    moisture: Math.max(0, Math.min(1, inputs.moisture + mFray)),
    ...(inputs.vegMoisture === undefined
      ? {}
      : { vegMoisture: Math.max(0, Math.min(1, inputs.vegMoisture + mFray)) }),
  };
}
