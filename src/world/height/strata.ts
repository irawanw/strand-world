/**
 * world/height/strata.ts - the PT2 strata transform: terraces (ported) gated by
 * slope and area, plus the LOD rule that keeps them morph-safe.
 *
 * The terrace math is PORTED from ZyFou/ProceduralTerrains (MIT),
 * src/engine/terrain/noise/noiseTypes.js @8349b2c8c8637f355bfe17e01c76807d41994407:
 *
 *   float steps = max(pa.x, 1.0);
 *   float t = h * steps;
 *   float s = smoothstep(0.5 - pa.y * 0.5, 0.5 + pa.y * 0.5, fract(t));
 *   float terr = (floor(t) + s) / steps;
 *   h = mix(h, terr, eff * m);            // eff = strength, m = mask
 *
 * Their `h` is the NORMALISED height of the stack output and `count` is the
 * number of benches across it; their realistic preset (geologicalHybrid,
 * heightScale 620 m) uses count 7, smoothness 0.34, strength 0.68 - "readable
 * strata with ramps instead of uniformly vertical staircase walls". We work in
 * metres, so `count` is applied over `reliefRefM` (their heightScale), which
 * makes one bench reliefRefM/count metres thick (600/7 = 86 m here).
 *
 * What we add, because our terrain is a morphing CDLOD and theirs is not:
 *  1. `stepEff` (the vertex spacing of the lattice that draws the FULL cut - the
 *     only cut that carries beds - so a constant: `HEIGHT_V1.fullToMidFarM / 102.4`,
 *     never a ring index) feeds `fitAmp`: a feature whose RISER is under
 *     `minCells` lattice cells is faded out. A hard bench is a height
 *     discontinuity at the cell scale, and the CDLOD morph lerps two lattice
 *     levels - if a riser sat between the two sample positions the vertex would
 *     snap at the morph end and the outer rings would shimmer. So the far
 *     country simply does not terrace. Because the value is continuous in
 *     position, two rings that share a border vertex terrace it identically.
 *  2. The mask (slope x area) is evaluated before the expensive part, so the
 *     sea and the plains cost nothing extra in the 1024^2 macro bake.
 *
 * Inputs: height in metres, world x/z, the |grad| of the unshaped MACRO (m/m,
 * world metres - the surface the terrace acts on), the effective drawing step
 * (m), the area mask. Outputs: the shaped height, plus the mask and phase for
 * the material.
 *
 * Invariants: continuous in x/z (smoothstep everywhere, no hard floor, and
 * stepEff is itself continuous in position); a bench is only drawn when its
 * RISER along the slope spans minCells * stepEff; the correction is 0 when the
 * mask is 0, so unshaped country is bit-identical. The material derives the same
 * bench phase analytically (fract(worldY / benchM) in terrain.frag.glsl), so no
 * channel is baked for it.
 *
 * How to change safely: any new feature here must state its width in metres and
 * go through fitAmp with the width the LATTICE has to resolve (for a bench that
 * is the riser, not the period). Re-run strata.test.ts (flat stays flat, mask
 * gates, LOD fade, seams, bake cost) and the alias metric on the `strata` and
 * `walk_path` shots after retuning.
 */

import { Simplex2 } from '../noise/simplex';
import { fbm2 } from '../noise/fields';
import { smoothstep } from '../../core/math';
import { hashString } from '../../core/rng';
import { STRATA_V1, type StrataTuning } from '../../config/terrain';

/**
 * How much of a feature survives a lattice of spacing `stepEff` metres (the
 * spacing the lattice that draws the point actually has - a distance, not a
 * ring): 0 while its width `widthM` is under `minCells` cells (the lattice
 * cannot place the feature's steepest part between two vertices without a
 * sawtooth), ramping to 1 by twice that. OURS - the source has no LOD; see the
 * header rule 1.
 *
 * Getting this backwards (fading the WELL-resolved end) is the trap: it looks
 * fine in a close-up shot and shimmers on every outer ring, because the coarse
 * rings are exactly where an unresolved hard feature snaps during the morph.
 */
export function fitAmp(widthM: number, minCells: number, stepEff: number): number {
  if (stepEff <= 0) return 1;
  return smoothstep(minCells * stepEff, 2 * minCells * stepEff, widthM);
}

/** Where a point sits in the strata sequence.
 *
 * The port's `t = h / bench` lays the beds horizontal, evenly spaced, and with
 * the riser at the same place in every bed, which reads as a layer cake
 * . Three analytic terms break that up, each cheap enough
 * for the fragment shader to reproduce from world position alone, so the band
 * shading can never sit off the riser the geometry drew:
 *  - `off = dipX*x + dipZ*z` - a regional dip: the beds are tilted planes
 *    (metres of height gained per metre of ground, ~10 deg).
 *  - `w = dipWave * sin(2 pi x / dipWaveM)` - the whole sequence wobbles, so the
 *    lines bend across a flank instead of running dead parallel.
 *  - `center` - where inside its bed the RISER sits. Sliding it (instead of
 *    scaling bed thickness) is what makes the spacing uneven while keeping every
 *    riser exactly one bench tall: a bed thickened by a factor that grows with
 *    the bed index stretches the whole stack, and the terrace slope then scales
 *    with altitude (measured: 8.8 px of lattice sawtooth at 600 m).
 *
 * `t` is measured in beds; the height comes back as
 * `(floor(t) + s - w) * bench - off`, so the correction stays inside
 * `(0.5 + dipWave)` benches. Monotonicity needs the centre to move slower than
 * the riser: `ds/dt = 1 - (1.5/smoothness) * jitter * 2pi/bedPeriod > 0`, so
 * `spacingJitter * 9.42 / bedPeriod < 1` with smoothness 0.6 (0.6 at the shipped
 * 0.3/7). Analytic and not simplex on purpose: a noise field would have to be
 * baked into a texture to stay in step with the shader. */

export function strataCoord(
  h: number,
  x: number,
  z: number,
  bench: number,
  t: StrataTuning
): { t: number; w: number; center: number; off: number } {
  const off = t.dipX * x + t.dipZ * z;
  const w = t.dipWave * Math.sin((2 * Math.PI * x) / t.dipWaveM);
  const tt = (h + off) / bench + w;
  return {
    t: tt,
    w,
    center: 0.5 + strataJitter(t) * Math.sin((2 * Math.PI * tt) / t.bedPeriod),
    off
  };
}

/** How far the riser may actually slide: it has to fit inside its bed with its
 * full smoothstep width, otherwise the riser's smoothstep is still mid-ramp at
 * the bed boundary and the terrace jumps vertically there (measured: 14 px of
 * lattice sawtooth on level 8 with jitter 0.3 against smoothness 0.6). Shared
 * with the material, which passes THIS value - not the raw tuning - to the
 * shader, so both sides slide the riser by the same amount. */
export function strataJitter(t: StrataTuning): number {
  return Math.min(t.spacingJitter, 0.5 - t.smoothness * 0.5);
}

export class StrataV1 {
  private readonly t: StrataTuning;
  /** Picks which country gets strata at all. */
  private readonly area: Simplex2;
  /** |grad| the bed dip puts on the terraced surface (metres of height per metre
   * of ground): added to the LOD slope in the fade gate. */
  private readonly dipSlope: number;

  constructor(seed: number, tuning: StrataTuning = STRATA_V1) {
    this.t = tuning;
    this.area = new Simplex2(seed ^ hashString('strata.area'));
    this.dipSlope = Math.hypot(tuning.dipX, tuning.dipZ);
  }

  get tuning(): StrataTuning {
    return this.t;
  }

  /** Bench thickness, metres: the source's `count` benches over `reliefRefM`. */
  benchM(): number {
    return this.t.reliefRefM / Math.max(1, this.t.count);
  }

  /** The area noise alone, 0..1: does this country get strata at all? Cheap
   * enough for callers to test BEFORE they measure a slope (HeightV1's fast
   * path), which is what keeps the macro bake from doubling. Threshold in noise
   * units - STRATA_V1.areaLow carries the measured distribution. */
  areaMask(x: number, z: number): number {
    const t = this.t;
    if (!t.enabled) return 0;
    const n = fbm2(this.area, x / t.areaWavelengthM, z / t.areaWavelengthM, { octaves: 2 });
    return smoothstep(t.areaLow - t.areaSoftness, t.areaLow + t.areaSoftness, n);
  }

  /** How much shape this point gets: steep enough AND inside the area noise
   * (their `m`; their `eff` is folded into `amp` below). */
  maskAt(x: number, z: number, slope: number, area = this.areaMask(x, z)): number {
    if (area <= 0) return 0;
    const t = this.t;
    return smoothstep(t.slopeLow, t.slopeHigh, slope) * area;
  }

  /** Height after the transform. `h` metres, `slope` the |grad| of the unshaped
   * macro over the tuning's `slopeSampleM` baseline - the FLANK, which decides
   * "rock country" - `stepEff` the vertex spacing of the lattice that will draw
   * this point (0 = the raw field; a distance from the quantised camera, never a
   * ring index, R2), `area` an already-computed `areaMask`, and `lodSlope`
   * the WORST |grad| over one lattice cell, i.e. what the lattice really has to
   * draw. Those two slopes must stay separate numbers: the long baseline keeps
   * the mask's on/off ramp wider than a lattice cell (otherwise the correction
   * turning on IS the discontinuity - a 12 m tooth on the 1 m ring), while the
   * fade has to see the crease the flank average hides (
   * seed 7 at (3568,-2052): flank 0.67 against a local 6.5).
   *
   * The source's modifier in metres: their normalised t = h*steps becomes
   * h / bench, and their (floor(t) + s)/steps becomes (floor(t) + s) * bench.
   * The bench spacing is fixed (reliefRefM/count) so it cannot vary between
   * neighbouring vertices. */
  apply(
    h: number,
    x: number,
    z: number,
    slope: number,
    stepEff: number,
    area = this.areaMask(x, z),
    lodSlope = slope
  ): number {
    const t = this.t;
    if (!t.enabled) return h;
    const mask = this.maskAt(x, z, slope, area);
    if (mask <= 0) return h;
    const bench = this.benchM();
    // One bench repeats every `run` metres along the ground; the RISER is the
    // `smoothness` fraction of that run where the height actually moves, and
    // the riser - not the period - is what the lattice has to draw. A smoothstep
    // of width W sampled at spacing `stepEff` has a second difference (the tooth
    // the alias gate measures) of 6 * bench * stepEff^2 / W^2, so requiring
    // W >= minCells * stepEff is a tooth budget of 6 * bench / minCells^2 metres.
    // Gating on the period instead (the first version) admitted risers
    // 1/smoothness = 1.7x narrower than the rule allowed and measured 19 m.
    const u = strataCoord(h, x, z, bench, t);
    // The fade gate uses the NOMINAL bench: a riser is exactly one bench tall
    // however the spacing jitters, so the lattice rule stays a function of the
    // LOD slope alone and cannot switch on and off between neighbouring
    // vertices whose beds happen to differ. The bed dip is added because the
    // terraced surface carries that gradient on top of the macro slope: without
    // it, a 17 deg dip on a 1.0 flank measured 6.4 px of sawtooth on level 6.
    const run = bench / Math.max(lodSlope + this.dipSlope, 1e-3);
    const amp = fitAmp(t.smoothness * run, t.minCells, stepEff) * t.strength;
    if (amp <= 0) return h;
    const half = t.smoothness * 0.5;
    const s = smoothstep(u.center - half, u.center + half, u.t - Math.floor(u.t));
    // Invert strataCoord exactly: the riser sits at `center` inside a bed of
    // `bench` metres, and the whole sequence is lifted by the wobble `w` and the
    // dip offset. The correction stays inside (0.5 + dipWave) benches, and the
    // material reproduces the same phase from world position alone.
    const terr = (Math.floor(u.t) + s - u.w) * bench - u.off;
    return h + (terr - h) * amp * mask;
  }
}
