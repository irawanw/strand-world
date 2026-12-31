/* simplex.ts - seeded 2D/3D simplex noise with analytic derivatives.
 * Purpose: the shape source for terrain (P1.2) and every other procedural
 * field; derivatives come out of the same evaluation because terrain normals
 * and erosion need them every sample and finite differences would triple the
 * cost.
 * Outputs: value() in [-1,1]; valueGrad(x, y, out) writes [dv/dx, dv/dy]
 * (3D: [dv/dx, dv/dy, dv/dz]) into out and returns the value.
 * Invariants: permutation table is derived from core/rng, so a (seed) fully
 * determines the field; the mixer/scale constants are frozen once worlds
 * exist - changing them silently re-sculpts every seed.
 * How to change safely: keep value()/valueGrad() consistent (valueGrad's
 * return MUST equal value()); the test checks gradients against finite
 * differences. */
import { rand } from '../../core/rng';

const GRAD2 = [1, 1, -1, 1, 1, -1, -1, -1, 1, 0, -1, 0, 0, 1, 0, -1];
const GRAD3 = [
  1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0,
  1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1,
  0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1
];
const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;
const F3 = 1 / 3;
const G3 = 1 / 6;
/* 2D radius 0.5: the corner contribution must vanish exactly at the simplex
 * face shared with the neighbouring cell (distance from the far corner to the
 * opposite edge is sqrt(0.5)); larger radii make the field discontinuous
 * across cell boundaries. 70 keeps the dense-swept max (0.014256) within 1.
 * 3D radius 0.5 (NOT the "canonical" 0.6): the squared distance from any
 * point in a Kuhn simplex to the nearest non-simplex lattice vertex is
 * exactly 0.5, so a 0.5 kernel vanishes on that boundary and the per-simplex
 * sum equals the global kernel sum -> C1 everywhere. The canonical 0.6
 * reaches 2 extra lattice vertices near skew-cell faces (6 in support vs the
 * 4 simplex vertices), producing 3.6e-3 value jumps on those planes.
 * Dense sweep + coordinate ascent of the separable peak (sum t^4 * max_g g.d)
 * gives 0.0130067, so 76.8 (= floor of 1/peak) keeps the output within [-1,1]. */
const SCALE2 = 70;
const SCALE3 = 76.8;

function buildPermutation(seed: number): Uint8Array {
  const p = new Uint8Array(512);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rand(seed, i) * (i + 1));
    const t = p[i]!;
    p[i] = p[j]!;
    p[j] = t;
  }
  p.set(p.subarray(0, 256), 256);
  return p;
}

export class Simplex2 {
  private readonly p: Uint8Array;

  constructor(seed: number) {
    this.p = buildPermutation(seed);
  }

  value(x: number, y: number): number {
    return this.eval(x, y, null);
  }

  /** value(); out receives [dv/dx, dv/dy] analytically. */
  valueGrad(x: number, y: number, out: Float32Array | number[]): number {
    return this.eval(x, y, out);
  }

  private eval(x: number, y: number, out: Float32Array | number[] | null): number {
    const p = this.p;
    const s = (x + y) * F2;
    const i = Math.floor(x + s);
    const j = Math.floor(y + s);
    const t = (i + j) * G2;
    const x0 = x - (i - t);
    const y0 = y - (j - t);
    const i1 = x0 > y0 ? 1 : 0;
    const j1 = x0 > y0 ? 0 : 1;
    const x1 = x0 - i1 + G2;
    const y1 = y0 - j1 + G2;
    const x2 = x0 - 1 + 2 * G2;
    const y2 = y0 - 1 + 2 * G2;
    const ii = i & 255;
    const jj = j & 255;
    const g0 = (p[ii + p[jj]!]! & 7) * 2;
    const g1 = (p[ii + i1 + p[jj + j1]!]! & 7) * 2;
    const g2 = (p[ii + 1 + p[jj + 1]!]! & 7) * 2;

    let v = 0;
    let dx = 0;
    let dy = 0;
    const t0 = 0.5 - x0 * x0 - y0 * y0;
    if (t0 > 0) {
      const d = GRAD2[g0]! * x0 + GRAD2[g0 + 1]! * y0;
      const tt = t0 * t0;
      v += tt * tt * d;
      if (out) {
        const t3 = tt * t0;
        dx += -8 * t3 * x0 * d + tt * tt * GRAD2[g0]!;
        dy += -8 * t3 * y0 * d + tt * tt * GRAD2[g0 + 1]!;
      }
    }
    const t1 = 0.5 - x1 * x1 - y1 * y1;
    if (t1 > 0) {
      const d = GRAD2[g1]! * x1 + GRAD2[g1 + 1]! * y1;
      const tt = t1 * t1;
      v += tt * tt * d;
      if (out) {
        const t3 = tt * t1;
        dx += -8 * t3 * x1 * d + tt * tt * GRAD2[g1]!;
        dy += -8 * t3 * y1 * d + tt * tt * GRAD2[g1 + 1]!;
      }
    }
    const t2 = 0.5 - x2 * x2 - y2 * y2;
    if (t2 > 0) {
      const d = GRAD2[g2]! * x2 + GRAD2[g2 + 1]! * y2;
      const tt = t2 * t2;
      v += tt * tt * d;
      if (out) {
        const t3 = tt * t2;
        dx += -8 * t3 * x2 * d + tt * tt * GRAD2[g2]!;
        dy += -8 * t3 * y2 * d + tt * tt * GRAD2[g2 + 1]!;
      }
    }
    if (out) {
      out[0] = dx * SCALE2;
      out[1] = dy * SCALE2;
    }
    return v * SCALE2;
  }
}

export class Simplex3 {
  private readonly p: Uint8Array;

  constructor(seed: number) {
    this.p = buildPermutation(seed);
  }

  value(x: number, y: number, z: number): number {
    return this.eval(x, y, z, null);
  }

  /** value(); out receives [dv/dx, dv/dy, dv/dz] analytically. */
  valueGrad(x: number, y: number, z: number, out: Float32Array | number[]): number {
    return this.eval(x, y, z, out);
  }

  private eval(x: number, y: number, z: number, out: Float32Array | number[] | null): number {
    const p = this.p;
    const s = (x + y + z) * F3;
    const i = Math.floor(x + s);
    const j = Math.floor(y + s);
    const k = Math.floor(z + s);
    const t = (i + j + k) * G3;
    const x0 = x - (i - t);
    const y0 = y - (j - t);
    const z0 = z - (k - t);
    let i1: number, j1: number, k1: number, i2: number, j2: number, k2: number;
    if (x0 >= y0) {
      if (y0 >= z0) { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 1; k2 = 0; }
      else if (x0 >= z0) { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 0; k2 = 1; }
      else { i1 = 0; j1 = 0; k1 = 1; i2 = 1; j2 = 0; k2 = 1; }
    } else {
      if (y0 < z0) { i1 = 0; j1 = 0; k1 = 1; i2 = 0; j2 = 1; k2 = 1; }
      else if (x0 < z0) { i1 = 0; j1 = 1; k1 = 0; i2 = 0; j2 = 1; k2 = 1; }
      else { i1 = 0; j1 = 1; k1 = 0; i2 = 1; j2 = 1; k2 = 0; }
    }
    const x1 = x0 - i1 + G3, y1 = y0 - j1 + G3, z1 = z0 - k1 + G3;
    const x2 = x0 - i2 + 2 * G3, y2 = y0 - j2 + 2 * G3, z2 = z0 - k2 + 2 * G3;
    const x3 = x0 - 1 + 3 * G3, y3 = y0 - 1 + 3 * G3, z3 = z0 - 1 + 3 * G3;
    const ii = i & 255, jj = j & 255, kk = k & 255;
    const g0 = (p[ii + p[jj + p[kk]!]!]! % 12) * 3;
    const g1 = (p[ii + i1 + p[jj + j1 + p[kk + k1]!]!]! % 12) * 3;
    const g2 = (p[ii + i2 + p[jj + j2 + p[kk + k2]!]!]! % 12) * 3;
    const g3 = (p[ii + 1 + p[jj + 1 + p[kk + 1]!]!]! % 12) * 3;

    let v = 0;
    let dx = 0, dy = 0, dz = 0;
    const corner = (
      px: number, py: number, pz: number, g: number
    ): void => {
      const tt = 0.5 - px * px - py * py - pz * pz;
      if (tt <= 0) return;
      const gx = GRAD3[g]!, gy = GRAD3[g + 1]!, gz = GRAD3[g + 2]!;
      const d = gx * px + gy * py + gz * pz;
      const t2 = tt * tt;
      v += t2 * t2 * d;
      if (out) {
        const t3 = t2 * tt;
        dx += -8 * t3 * px * d + t2 * t2 * gx;
        dy += -8 * t3 * py * d + t2 * t2 * gy;
        dz += -8 * t3 * pz * d + t2 * t2 * gz;
      }
    };
    corner(x0, y0, z0, g0);
    corner(x1, y1, z1, g1);
    corner(x2, y2, z2, g2);
    corner(x3, y3, z3, g3);
    if (out) {
      out[0] = dx * SCALE3;
      out[1] = dy * SCALE3;
      out[2] = dz * SCALE3;
    }
    return v * SCALE3;
  }
}
