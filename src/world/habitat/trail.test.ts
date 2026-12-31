/* trail.test.ts - the worn path's geometry and its two multipliers
 * (docs/G13_HABITAT.md 4 H2).
 * Purpose: the trail is DATA (a polyline in a composition) that three readers
 * turn into a look - the ground shader, the grass bake, the forb bake. This file
 * pins the arithmetic they share, and the cap the shader's segment array can
 * hold, so a longer path fails here instead of being silently truncated.
 * Inputs: world/habitat/trail.ts plus every shipped composition.
 * Outputs: vitest assertions only.
 * Invariants: the multipliers are EXACTLY 1 where the path cannot be felt, which
 * is what keeps the shipped world byte-identical while no composition is armed. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { HABITAT_COMPOSITIONS } from '../../config/habitat/compositions';
import { trailBayRadiusM } from './trailBay';
import {
  trailCapsuleHalfM,
  TRAIL_MAX,
  bboxHit,
  trailBBox,
  trailDistanceM,
  trailForbMul,
  trailCorePlateau,
  trailGrassMul,
  trailGrazeMul,
  trailKillMul,
  trailHalfWidthM,
  trailInfluence,
  trailReachM,
  trailShapeOf,
  type TrailPolyline,
  type TrailShape
} from './trail';

/** A straight 10 m path along x through the origin, 1 m wide with a 0.5 m edge. */
const STRAIGHT: TrailShape = {
  points: [-5, 0, 5, 0],
  widthMinM: 1,
  widthMaxM: 1,
  wobbleM: 0,
  edgeM: 0.5,
  seed: 7
};

const NONE = { core: 0, edge: 0, dM: Infinity, halfM: 0 };

describe('trail geometry', () => {
  it('is zero distance on the centreline and grows across the strip', () => {
    expect(trailDistanceM(STRAIGHT, 0, 0)).toBeCloseTo(0, 5);
    expect(trailDistanceM(STRAIGHT, 3, 0)).toBeCloseTo(0, 5);
    expect(trailDistanceM(STRAIGHT, 0, 1)).toBeCloseTo(1, 5);
    // past the end of the segment the distance is to the endpoint, not to a ray
    expect(trailDistanceM(STRAIGHT, 8, 0)).toBeCloseTo(3, 5);
  });

  it('reports the half width the strip is drawn at', () => {
    const wide: TrailShape = { ...STRAIGHT, widthMinM: 0.6, widthMaxM: 1.2, wobbleM: 0 };
    expect(trailHalfWidthM(wide, 0, 0)).toBeCloseTo(0.45, 5);
  });

  it('wobbles the width deterministically and inside the bound', () => {
    const wob: TrailShape = { ...STRAIGHT, wobbleM: 0.25 };
    const base = (STRAIGHT.widthMinM + STRAIGHT.widthMaxM) * 0.25;
    for (let i = 0; i < 40; i++) {
      const x = i * 1.7;
      const w = trailHalfWidthM(wob, x, 2.5);
      expect(w).toBeGreaterThanOrEqual(base - wob.wobbleM * 0.5);
      expect(w).toBeLessThanOrEqual(base + wob.wobbleM * 0.5);
      expect(trailHalfWidthM(wob, x, 2.5)).toBe(w);
    }
  });

  it('feels the path at the centre, the feather beside it, nothing far off', () => {
    const on = trailInfluence(STRAIGHT, 0, 0);
    expect(on.core).toBeCloseTo(1, 5);
    expect(on.edge).toBeCloseTo(1, 5);
    // the feather is wider than the strip, so edge >= core everywhere
    const inCore = trailInfluence(STRAIGHT, 0, 0.2);
    expect(inCore.core).toBeGreaterThan(0);
    expect(inCore.edge).toBeGreaterThan(inCore.core);
    const feather = trailInfluence(STRAIGHT, 0, 0.9);
    expect(feather.core).toBe(0);
    expect(feather.edge).toBeGreaterThan(0);
    expect(trailInfluence(STRAIGHT, 0, trailReachM(STRAIGHT))).toEqual(NONE);
    expect(trailInfluence(null, 0, 0)).toEqual(NONE);
  });

  it('has no influence for a path with no usable segment', () => {
    const dot: TrailShape = { ...STRAIGHT, points: [0, 0] };
    expect(trailInfluence(dot, 0, 0)).toEqual(NONE);
    expect(trailDistanceM(dot, 1, 1)).toBe(Number.POSITIVE_INFINITY);
  });

  it('wraps a box that contains the whole reach', () => {
    const reach = trailReachM(STRAIGHT);
    const box = trailBBox(STRAIGHT, reach);
    expect(bboxHit(box, 0, 0)).toBe(true);
    expect(bboxHit(box, -5 - reach - 0.1, 0)).toBe(false);
    expect(bboxHit(box, 5 + reach + 0.1, 0)).toBe(false);
    expect(bboxHit(box, 0, reach * 0.5)).toBe(true);
  });
});

describe('the trail multipliers', () => {
  it('are exactly 1 where the path cannot be felt', () => {
    expect(trailGrassMul(NONE, true, 0.55)).toBe(1);
    expect(trailForbMul(NONE, 1.6)).toBe(1);
  });

  it('clear the sward on the strip and shorten the margin', () => {
    expect(trailGrassMul({ core: 1, edge: 1, dM: 0, halfM: 0 }, true, 0.55)).toBe(0);
    expect(trailGrassMul({ core: 0, edge: 1, dM: 0, halfM: 0 }, true, 0.55)).toBeCloseTo(0.55, 5);
    // a composition that keeps grass on the path only shortens the margin
    expect(trailGrassMul({ core: 1, edge: 1, dM: 0, halfM: 0 }, false, 0.55)).toBeCloseTo(0.55, 5);
  });

  it('kills the sward across the strip, not along a line down it', () => {
    // R3b (planner 04:38): `core` saturates only on the AXIS, so `1 - core` left
    // grass standing in the dirt - tools/hab_width.mjs measured 0.25 m of bare
    // ground across a 0.6-1.8 m path. `coreKillFrac` is the share of the core
    // influence that is bare ground: at or above it, nothing grows.
    expect(trailGrassMul({ core: 0.5, edge: 1, dM: 0, halfM: 0 }, true, 0.55, 0.5)).toBe(0);
    expect(trailGrassMul({ core: 1, edge: 1, dM: 0, halfM: 0 }, true, 0.55, 0.5)).toBe(0);
    // halfway out of the kill share, the sward is halfway back
    expect(trailGrassMul({ core: 0.25, edge: 0, dM: 0, halfM: 0 }, true, 0.55, 0.5)).toBeCloseTo(0.5, 5);
    // off the core entirely it is the margin rule alone
    expect(trailGrassMul({ core: 0, edge: 1, dM: 0, halfM: 0 }, true, 0.55, 0.5)).toBeCloseTo(0.55, 5);
    // and a rule that says nothing keeps the old axis-only kill
    expect(trailGrassMul({ core: 0.5, edge: 0, dM: 0, halfM: 0 }, true, 0.55)).toBeCloseTo(0.5, 5);
  });

  it('thin the flowers on the strip and thicken the margin', () => {
    expect(trailForbMul({ core: 1, edge: 1, dM: 0, halfM: 0 }, 1.6)).toBe(0);
    expect(trailForbMul({ core: 0, edge: 1, dM: 0, halfM: 0 }, 1.6)).toBeCloseTo(1.6, 5);
    expect(trailForbMul({ core: 0, edge: 0.5, dM: 0, halfM: 0 }, 1.6)).toBeCloseTo(1.3, 5);
  });
});

describe('the shipped compositions', () => {
  const names = Object.keys(HABITAT_COMPOSITIONS);

  it('carry a path the ground shader can hold, forks included', () => {
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      const t = HABITAT_COMPOSITIONS[name]!.trail;
      const chain: TrailPolyline[] = [{ path: t.path }, ...(t.chain ?? [])];
      /* One budget, one loop: the shader holds TRAIL_MAX segments of the WHOLE
       * network, so a fork spends the trunk's remaining segments. */
      const shape = trailShapeOf(chain, t, 7);
      expect(shape, name).not.toBeNull();
      const net = shape!.points;
      expect(net.length % 2, name).toBe(0);
      expect(net.length / 2 - 1, name).toBeLessThanOrEqual(TRAIL_MAX);
      for (const v of net) expect(Number.isFinite(v), name).toBe(true);
      /* Every polyline starts at the previous one's LAST point, so each join is a
       * zero-length segment that draws nothing. A polyline starting anywhere else
       * draws a phantom strip straight across the plot - the V the review called. */
      let npts = chain[0]!.path.length / 2;
      for (const poly of chain.slice(1)) {
        const j = (npts - 1) * 2;
        expect(poly.path[0], name).toBe(net[j]!);
        expect(poly.path[1], name).toBe(net[j + 1]!);
        npts += poly.path.length / 2;
      }
      /* The per-segment table is what the shader is handed, so it must never exceed
       * the reach `trailReachM` promises, and a track with `fadeOutM` must be
       * narrower at its end than the narrowest worn strip. */
      const half = shape!.segmentHalfM!;
      expect(half.length, name).toBe(net.length / 2 - 1);
      for (const h of half) expect(h, name).toBeLessThanOrEqual(t.widthMaxM * 0.5);
      const faded = chain.findIndex((c) => c.fadeOutM !== undefined);
      if (faded >= 0) {
        /* the joins spend a segment each, so count them or the index lands one short */
        const end = chain
          .slice(0, faded + 1)
          .reduce((n, c, i) => n + c.path.length / 2 - 1 + (i > 0 ? 1 : 0), 0);
        const own = chain[faded]!.path.length / 2 - 1;
        expect(half[end - 1]!, name).toBeLessThan(half[end - own]!);
      }
    }
  });


  it('agree with the shader about the segment cap', () => {
    const glsl = readFileSync(
      fileURLToPath(new URL('../../shaders/lib/trail.glsl', import.meta.url)),
      'utf8'
    );
    expect(glsl).toContain(`#define TRAIL_MAX ${TRAIL_MAX}`);
  });

  it('wear a path whose reach reaches the plot it is drawn in', () => {
    for (const name of names) {
      const comp = HABITAT_COMPOSITIONS[name]!;
      const shape: TrailShape = {
        points: comp.trail.path,
        widthMinM: comp.trail.widthMinM,
        widthMaxM: comp.trail.widthMaxM,
        wobbleM: comp.trail.wobbleM,
        edgeM: comp.trail.edgeWidthM,
        seed: 7
      };
      const [minX, minZ, maxX, maxZ] = trailBBox(shape, trailReachM(shape));
      // the path must be longer than it is wide, or it is a patch, not a trail
      expect(maxX - minX, name).toBeGreaterThan(0);
      expect(maxZ - minZ, name).toBeGreaterThan(0);
      // the box is the path's, grown by the reach: a point ON the path sits in it
      expect(bboxHit([minX, minZ, maxX, maxZ], shape.points[0]!, shape.points[1]!)).toBe(true);
      expect(trailDistanceM(shape, shape.points[0]!, shape.points[1]!), name).toBeCloseTo(0, 5);
    }
  });
  it('fills the strip the sward left bare, not a thread down its middle', () => {
    // R3c (planner 05:10): the influence saturates on the axis only, so the dirt
    // row painted a line inside a 0.6-1.8 m path. A plateau says "half-way to the
    // border is already the middle", and 1 keeps the old ramp for a composition
    // that says nothing.
    expect(trailCorePlateau(1, 1)).toBe(1);
    expect(trailCorePlateau(0.5, 1)).toBe(0.5);
    expect(trailCorePlateau(0.5, 0.5)).toBe(1);
    expect(trailCorePlateau(0.25, 0.5)).toBe(0.5);
    expect(trailCorePlateau(0, 0.5)).toBe(0);
    expect(trailCorePlateau(0.1, 0)).toBe(1);
  });
});

describe('F0: the fork joins round (planner 11-09 06:10, docs/R_FIX_0610.md)', () => {
  /** metres between samples: fine enough that a step the eye reads as a straight
   * cut shows up as a jump between two neighbours. */
  const STEP_M = 0.01;
  /** the square around the fork vertex to sweep. */
  const SPAN_M = 2;
  /** smoothstep's steepest slope, in units of `core` per unit of `d / half`. */
  const SLOPE = 1.5;
  /** the slack the ratio test allows a fork over a plain straight stretch of the
   * same path: three capsules meeting at a vertex legitimately make the field
   * steeper, a wedge makes it step. */
  const FORK_SLACK = 2;
  /** metres of tolerance for the float noise in the comparison. */
  const EPS = 0.002;

  it('has no step in core anywhere on a 1 cm grid over the fork', () => {
    const t = HABITAT_COMPOSITIONS.meadowSlope!.trail;
    const chain: TrailPolyline[] = [{ path: t.path }, ...(t.chain ?? [])];
    const shape = trailShapeOf(chain, t, 7);
    expect(shape).not.toBeNull();
    /* the fork is the trunk's last vertex: the branch and the return both start
     * there, which is where the star of wedges was drawn. */
    const fx = t.path[t.path.length - 2]!;
    const fz = t.path[t.path.length - 1]!;
    /* Self-calibrating: the honest bound on a step is the field's own slope, which
     * depends on how narrow the strip happens to be there. So the fork is measured
     * against the SAME grid centred on a plain mid-trunk vertex - a stretch with
     * one capsule and no join. Before F0 the fork stepped 0.12 where the trunk
     * stepped 0.02; a wedge cannot hide in a ratio. */
    const worst = (cx: number, cz: number): number => {
      const n = Math.round(SPAN_M / STEP_M);
      const core = new Float64Array((n + 1) * (n + 1));
      for (let j = 0; j <= n; j++) {
        for (let i = 0; i <= n; i++) {
          core[j * (n + 1) + i] = trailInfluence(shape, cx - SPAN_M / 2 + i * STEP_M, cz - SPAN_M / 2 + j * STEP_M)
            .core;
        }
      }
      let m = 0;
      for (let j = 0; j <= n; j++) {
        for (let i = 0; i <= n; i++) {
          const c = core[j * (n + 1) + i]!;
          if (i < n) m = Math.max(m, Math.abs(core[j * (n + 1) + i + 1]! - c));
          if (j < n) m = Math.max(m, Math.abs(core[(j + 1) * (n + 1) + i]! - c));
        }
      }
      return m;
    };
    const sh = shape!;
    const mid = sh.points.length / 2 - 1;
    const mx = sh.points[Math.floor(mid / 2) * 2]!;
    const mz = sh.points[Math.floor(mid / 2) * 2 + 1]!;
    const trunk = worst(mx, mz);
    const fork = worst(fx, fz);
    expect(fork, `fork step ${fork.toFixed(4)} vs trunk ${trunk.toFixed(4)}`).toBeLessThanOrEqual(
      Math.max(trunk, SLOPE * STEP_M) * FORK_SLACK + EPS
    );
  });

  it('gives a vertex the same radius from both segments that touch it', () => {
    const t = HABITAT_COMPOSITIONS.meadowSlope!.trail;
    const shape = trailShapeOf([{ path: t.path }, ...(t.chain ?? [])], t, 7)!;
    const hv = shape.vertexHalfM;
    expect(hv).toBeDefined();
    expect(hv!.length).toBe(shape.points.length / 2);
    for (let k = 1; k < hv!.length - 1; k++) {
      expect(trailCapsuleHalfM(shape, k - 1, 1)).toBeCloseTo(trailCapsuleHalfM(shape, k, 0), 9);
    }
  });
});

describe('F3h: the hard sward kill at the drawn border (planner 11-09 14:46)', () => {
  const HALF = 1;
  const RAMP = 0.15;
  const smooth = (x: number): number => {
    const t = Math.min(1, Math.max(0, x));
    return t * t * (3 - 2 * t);
  };
  /** The GLSL body of trail.glsl trailKillMul, transcribed, so the twin cannot drift. */
  const glslKill = (d: number, halfB: number, rampM: number): number =>
    1 - smooth((d - (halfB - rampM)) / rampM);
  it('kills everything on the axis and nothing outside the border', () => {
    expect(trailKillMul(0, HALF, RAMP)).toBe(1);
    expect(trailKillMul(HALF - RAMP, HALF, RAMP)).toBe(1);
    expect(trailKillMul(HALF, HALF, RAMP)).toBe(0);
    expect(trailKillMul(HALF * 2, HALF, RAMP)).toBe(0);
  });
  it('is the same number as the shader over the whole band', () => {
    for (let i = 0; i <= 40; i += 1) {
      const d = (i / 40) * HALF * 2;
      expect(trailKillMul(d, HALF, RAMP)).toBeCloseTo(glslKill(d, HALF, RAMP), 12);
    }
  });
  it('grazes the band outside the border: minFrac at halfB, one width out', () => {
    const GRAZE = { minFrac: 0.25, widthM: 0.6, noisePeriodM: 9 };
    expect(trailGrazeMul(HALF, HALF, GRAZE.widthM, GRAZE.minFrac)).toBeCloseTo(GRAZE.minFrac, 12);
    expect(trailGrazeMul(HALF + GRAZE.widthM, HALF, GRAZE.widthM, GRAZE.minFrac)).toBe(1);
    expect(trailGrazeMul(0, HALF, GRAZE.widthM, GRAZE.minFrac)).toBeCloseTo(GRAZE.minFrac, 12);
    const inf = { core: 0, edge: 0, dM: HALF, halfM: HALF };
    expect(trailGrassMul(inf, true, 0.55, 1, RAMP, GRAZE)).toBeCloseTo(GRAZE.minFrac, 12);
    expect(trailGrassMul({ ...inf, dM: HALF + GRAZE.widthM }, true, 0.55, 1, RAMP, GRAZE)).toBe(1);
  });
  it('multiplies the sward by the KEEP: zero on the axis, one at 2 x halfB', () => {
    expect(trailGrassMul({ core: 1, edge: 1, dM: 0, halfM: HALF }, true, 0.55, 1, RAMP)).toBe(0);
    expect(trailGrassMul({ core: 0, edge: 0, dM: HALF * 2, halfM: HALF }, true, 0.55, 1, RAMP)).toBe(1);
  });
  it('answers the kill from the bay-armed border at 200 points (F3m probe, shipped)', () => {
    // The probe that became F3m: with a bay configured, TrailInfluence.halfM used to sit on
    // the raw capsule whenever the bay was inward (trailBay.ts clamped it to 0), so the CPU
    // scatter kept grass the GPU border had claimed. Now halfM - plain IS the bay radius the
    // GLSL border uses, per bank, at every sample.
    const bay = {
      wavelengthM: 6, bayM: 0.6, seedM: 23, oct2Ratio: 2.31, ampScaleM: 6, ampMinFrac: 0.35, narrowK: 0.3
    };
    const shape: TrailShape = { ...STRAIGHT, bay };
    let outward = 0;
    let inward = 0;
    // 200 samples ACROSS the strip (the sweep must stay inside the influence: outside every
    // capsule both answers are the shared NO_INFLUENCE, which says nothing about the bay).
    for (let i = 0; i < 100; i += 1) {
      const x = -4.5 + (i * 9) / 99;
      const t = Math.min(1, Math.max(0, (x + 5) / 10));
      for (const side of [1, -1]) {
        const z = side * 0.6;
        const inf = trailInfluence(shape, x, z);
        // The same shape with nothing said about a bay: identical capsule, identical wobble,
        // so the difference IS the bay radius the border is drawn with.
        const plain = trailInfluence(STRAIGHT, x, z).halfM;
        expect(inf.halfM).toBeGreaterThan(0);
        expect(plain).toBeGreaterThan(0);
        expect(inf.halfM - plain).toBeCloseTo(trailBayRadiusM(t * 10, side, bay), 9);
        if (inf.halfM > plain) outward += 1;
        if (inf.halfM < plain) inward += 1;
      }
    }
    expect(outward).toBeGreaterThan(0);
    expect(inward).toBeGreaterThan(0);
  });

  it('leaves the sward alone where no capsule is in range', () => {
    const GRAZE = { minFrac: 0.25, widthM: 0.6, noisePeriodM: 9 };
    const far = trailInfluence(STRAIGHT, 1e6, 1e6);
    expect(far).toEqual(NONE);
    expect(trailGrassMul(far, true, 0.55, 1, RAMP, GRAZE)).toBe(1);
    expect(trailGrassMul({ core: 0, edge: 0, dM: 1e6, halfM: HALF }, true, 0.55, 1, RAMP, GRAZE)).toBe(1);
    expect(trailForbMul(far, 1.6, 1, RAMP, GRAZE)).toBe(1);
  });
  it('takes the old coreKillFrac branch when the ramp is not armed', () => {
    expect(trailGrassMul({ core: 1, edge: 1, dM: 0, halfM: HALF }, true, 0.55, 1, 0)).toBe(0);
    expect(trailGrassMul({ core: 0, edge: 1, dM: HALF * 2, halfM: HALF }, true, 0.55, 1, 0)).toBeCloseTo(0.55, 5);
  });
});
