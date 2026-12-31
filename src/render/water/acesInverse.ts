/* acesInverse.ts - P6: the closed-form inverse of three's ACESFilmicToneMapping.
 *
 * Why: on WebGL every sea surface is display-referred (its material runs ACES itself), so
 * `water.frag.glsl` composes in DISPLAY space. On WebGPU three tone-maps ONLY at the canvas
 * output (Renderer.js sets currentToneMapping = NoToneMapping for any render target), so the
 * sea cannot opt out of that curve. To hand the eye the same display value S the WebGL arm
 * gives, the material computes S (tm() = ACES, both buffer taps ACES'd) and then writes
 * ACES^-1(S): the canvas curve maps it back to S. Only clipped white (S = 1) is lost, and
 * that is white on both backends.
 *
 * Inputs: linear-or-display rgb in [0,1] (S), the exposure three applies at the canvas.
 * Outputs: the pre-curve colour whose canvas ACES equals S, clamped to >= 0.
 * Invariants: the matrices are three r186's ACESInputMat/ACESOutputMat verbatim and the RRT
 * fit is ToneMappingFunctions' RRTAndODTFit; the fit is monotonic on [0,1) so the closed
 * form (playbook P6) has exactly one root. Nothing here touches the GLSL or the WebGL path.
 * How to change safely: change three's chunk first, then this file and its test together. */
import type { Node } from 'three/webgpu';
import { clamp, float, max, vec3 } from 'three/tsl';

/** three's ACESInputMat, column-major as `mat3(...)` lists it (RRT_SAT <- sRGB). */
export const ACES_IN_MAT = [
  0.59719, 0.35458, 0.04823,
  0.07600, 0.90834, 0.01566,
  0.02840, 0.13383, 0.83777
] as const;
/** three's ACESOutputMat, column-major (ODT_SAT -> XYZ -> D60_2_D65 -> sRGB). */
export const ACES_OUT_MAT = [
  1.60475, -0.53108, -0.07367,
  -0.10208, 1.10813, -0.00605,
  -0.00327, -0.07276, 1.07602
] as const;

type V3 = readonly [number, number, number];

/** 3x3 inverse of a column-major matrix (cofactor/det), packed column-major again. */
export function invert3(m: readonly number[]): number[] {
  const a = m[0]!, b = m[3]!, c = m[6]!;
  const d = m[1]!, e = m[4]!, f = m[7]!;
  const g = m[2]!, h = m[5]!, i = m[8]!;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  const r = [
    e * i - f * h, -(b * i - c * h), b * f - c * e,
    -(d * i - f * g), a * i - c * g, -(a * f - c * d),
    d * h - e * g, -(a * h - b * g), a * e - b * d
  ];
  return [
    r[0]! / det, r[3]! / det, r[6]! / det,
    r[1]! / det, r[4]! / det, r[7]! / det,
    r[2]! / det, r[5]! / det, r[8]! / det
  ];
}
/** Column-major matrix times a column vector. */
export function mul3(m: readonly number[], v: V3): V3 {
  return [
    m[0]! * v[0] + m[3]! * v[1] + m[6]! * v[2],
    m[1]! * v[0] + m[4]! * v[1] + m[7]! * v[2],
    m[2]! * v[0] + m[5]! * v[1] + m[8]! * v[2]
  ];
}
/** RRTAndODTFit (three's chunk): the fit the closed form inverts. */
/** rrtFit(0): the lowest fit input the inverse may see. */
export const RRT0 = -0.000090537 / 0.238081;
export function rrtFit(v: number): number {
  return (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
}
/** Closed-form inverse of rrtFit on [0, 1) (quadratic root, the positive branch). */
export function rrtFitInverse(yIn: number): number {
  const y = Math.min(Math.max(yIn, RRT0), 0.9999);
  const A = 1 - 0.983729 * y;
  const B = 0.0245786 - 0.432951 * y;
  const C = 0.000090537 + 0.238081 * y;
  return (-B + Math.sqrt(B * B + 4 * A * C)) / (2 * A);
}

const INV_IN = invert3(ACES_IN_MAT);
const INV_OUT = invert3(ACES_OUT_MAT);

/** three's ACESFilmicToneMapping, 1:1 (linear rgb in, display rgb out). */
export function acesForward(rgb: V3, exposure: number): V3 {
  const c = mul3(ACES_IN_MAT, [rgb[0] * exposure / 0.6, rgb[1] * exposure / 0.6, rgb[2] * exposure / 0.6]);
  const f = mul3(ACES_OUT_MAT, [rrtFit(c[0]), rrtFit(c[1]), rrtFit(c[2])]);
  return [Math.min(Math.max(f[0], 0), 1), Math.min(Math.max(f[1], 0), 1), Math.min(Math.max(f[2], 0), 1)];
}

/** The colour whose acesForward() is `display` (per channel, clamped to >= 0). */
export function acesInverse(display: V3, exposure: number): V3 {
  const s: V3 = [
    Math.min(Math.max(display[0], 0), 0.9999),
    Math.min(Math.max(display[1], 0), 0.9999),
    Math.min(Math.max(display[2], 0), 0.9999)
  ];
  // NB: the OUTPUT is not clamped. The material's value goes to three's HalfFloat output
  // buffer, and the canvas pass multiplies by ACESInputMat again, so a negative component
  // cancels exactly; zeroing it (the earlier version) added red to teal.
  const t = mul3(INV_OUT, s);
  const v = mul3(INV_IN, [rrtFitInverse(t[0]), rrtFitInverse(t[1]), rrtFitInverse(t[2])]);
  const k = 0.6 / Math.max(exposure, 1e-4);
  return [v[0] * k, v[1] * k, v[2] * k];
}

/** The TSL twin for the material: same numbers, same order of operations. */
export function acesInverseTsl(color: Node<'vec3'>, exposure: Node<'float'>): Node<'vec3'> {
  const s = clamp(color, float(0), float(0.9999));
  /** one component of (column-major matrix) * s */
  const mul = (m: readonly number[], r: number): Node<'float'> =>
    s.x.mul(m[r]!).add(s.y.mul(m[3 + r]!)).add(s.z.mul(m[6 + r]!));
  /** closed-form inverse of RRTAndODTFit */
  const fitInv = (y: Node<'float'>): Node<'float'> => {
    const yy = clamp(y, float(RRT0), float(0.9999));
    const a = float(1).sub(yy.mul(0.983729));
    const b = float(0.0245786).sub(yy.mul(0.432951));
    const c = float(0.000090537).add(yy.mul(0.238081));
    return b.mul(b).add(a.mul(c).mul(4)).sqrt().sub(b).div(max(a.mul(2), float(1e-6)));
  };
  const v = [0, 1, 2].map((r) => fitInv(mul(INV_OUT, r)));
  const k = float(0.6).div(max(exposure, float(1e-4)));
  const comp = (r: number): Node<'float'> =>
    v[0]!.mul(INV_IN[r]!).add(v[1]!.mul(INV_IN[3 + r]!)).add(v[2]!.mul(INV_IN[6 + r]!)).mul(k);
  return vec3(comp(0), comp(1), comp(2));
}
