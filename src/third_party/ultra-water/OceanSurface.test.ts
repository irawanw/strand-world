/* OceanSurface.test.ts - the sea grid's ladder contract (the 0.5R draw-distance deviation).
 *
 * Why this exists: the grid and the vertex shader's band-limit are a matched pair
 * (`shaders/water.vert.glsl` picks the FFT mip from `r * uCellStep`, and from
 * `r * uTailStep` past `uWaveOuterM`). STRAND's deviation from the vendored reference is
 * that the fine ladder stops at a caller-given radius, so the two halves can now
 * disagree - and the failure is silent: shade the coarse tail with the fine ladder's
 * mip and the far sea simply loses its waves, or aliases.
 *
 * What it pins:
 *  1. the radii read back out of the vertices are strictly increasing, start inside
 *     INNER, and end at the SKIRT ring (the horizon stays closed at any cap).
 *  2. the spacing: fine rings follow q = 1 + 2*PI/angular, tail rings follow
 *     TAIL_RATIO, and the crossover is exactly the first radius past `waveOuterM` -
 *     that is the number the shader is given as `uWaveOuterM`.
 *  3. the cap is a real saving at the default ring (0.5R = 100 m) and the degenerate
 *     caps behave (no tail when the cap is past OUTER, no fine ladder below INNER).
 * How to change safely: if the ladder's ratios change, `cellStep`/`TAIL_STEP` and the
 * uniforms in `render/water/waterSurface.ts` change with them. */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  buildGrid,
  cellStep,
  INNER,
  OUTER,
  SKIRT,
  TAIL_RATIO,
  TAIL_STEP
} from './OceanSurface';

/** The ring radii, in order, read back from the vertex positions: vertex 0 is the
 * centre and every ring is `angular` vertices at one radius (the header's layout). */
function ringRadii(geo: THREE.BufferGeometry, angular: number): number[] {
  const p = geo.getAttribute('position') as THREE.BufferAttribute;
  const rings = 1 + (p.count - 1) / angular;
  const out: number[] = [];
  for (let ring = 1; ring < rings; ring++) {
    const i = ring * angular; // the ring's first vertex
    out.push(Math.hypot(p.getX(i)!, p.getZ(i)!));
  }
  return out;
}

const ANG = 256;
const Q = 1 + (2 * Math.PI) / ANG; // == 1 + cellStep(ANG), the fine ladder's ratio

describe('buildGrid: the ring ladder the shader band-limits against', () => {
  it('is monotone, starts inside INNER and ends at the skirt', () => {
    const r = ringRadii(buildGrid(ANG, 100), ANG);
    for (let i = 1; i < r.length; i++) expect(r[i]!).toBeGreaterThan(r[i - 1]!);
    expect(r[0]!).toBeLessThan(INNER);
    // The radii live in a Float32 attribute, so compare with the storage's precision.
    expect(r[r.length - 1]!).toBeCloseTo(SKIRT, 2);
  });

  it('spaces fine rings by q and tail rings by TAIL_RATIO, crossing at the cap', () => {
    const cap = 100;
    const r = ringRadii(buildGrid(ANG, cap), ANG);
    const cross = r.findIndex((v) => v > cap);
    expect(cross).toBeGreaterThan(0);
    expect(r[cross - 1]!).toBeLessThanOrEqual(cap);
    // The innermost rings use the reference's own coarser 1.12 step, so the ratio check
    // starts at the first ring at/after INNER.
    const fineFrom = r.findIndex((v) => v >= INNER);
    for (let i = Math.max(fineFrom + 1, 1); i < cross; i++)
      expect(r[i]! / r[i - 1]!).toBeCloseTo(Q, 6);
    // Past the cap (and before the skirt, which is a deliberate fixed jump):
    for (let i = cross + 1; i < r.length - 1; i++)
      expect(r[i]! / r[i - 1]!).toBeCloseTo(TAIL_RATIO, 6);
    // The tail must actually be coarser than the ladder it replaces, which is the whole
    // point of the deviation - and TAIL_STEP is its pitch in the shader's units.
    expect(TAIL_RATIO).toBeGreaterThan(Q);
    expect(TAIL_STEP).toBeCloseTo(Math.log(TAIL_RATIO), 12);
  });

  it('saves triangles at the default ring cap without dropping the horizon', () => {
    const cap = 100; // 0.5R at the default ring of 200 m
    const full = buildGrid(ANG, OUTER);
    const capped = buildGrid(ANG, cap);
    const cappedR = ringRadii(capped, ANG);
    const tris = (g: THREE.BufferGeometry): number => g.getIndex()!.count / 3;
    expect(tris(capped)).toBeLessThan(tris(full) * 0.7);
    expect(cappedR[cappedR.length - 1]!).toBeCloseTo(SKIRT, 2);
    // The number of rings at or under the cap is what the shader's `uWaveOuterM`
    // promises: INNER -> cap in steps of q, counted here independently of buildGrid.
    // The tolerance is the Float32 storage's own rounding at either boundary ring.
    let analytic = 0;
    for (let r = INNER; r < cap; r *= Q) analytic++;
    expect(cappedR.filter((v) => v >= INNER * (1 - 1e-6) && v <= cap * (1 + 1e-6)).length).toBe(
      analytic
    );
  });

  it('degenerates safely at both ends of the cap', () => {
    // A cap past OUTER is the reference's own grid: no tail rings before the skirt.
    const wide = ringRadii(buildGrid(ANG, OUTER * 2), ANG);
    expect(wide[wide.length - 2]!).toBeLessThanOrEqual(OUTER);
    // A cap below INNER leaves the inner rings and starts the tail at INNER * ratio.
    const tight = ringRadii(buildGrid(ANG, 0.2), ANG);
    const inner = tight.filter((v) => v < INNER);
    expect(inner.length).toBeGreaterThan(1);
    expect(tight[inner.length]!).toBeGreaterThan(INNER);
  });

  it('publishes the pitch the shader multiplies the radius by', () => {
    expect(cellStep(ANG)).toBeCloseTo(Q - 1, 12);
    expect(cellStep(ANG / 2)).toBeCloseTo(2 * (Q - 1), 6);
  });
});
