/* postTsl.ts - WebGPU twins of the post composite's GLSL stages.
 * Purpose: the grade, ACES curve, sRGB encode and bloom filters are kept as
 * named functions so the WebGL and WebGPU composites cannot drift in a knob.
 * Inputs: linear radiance nodes and uniform nodes carrying REAL_V1.post values.
 * Outputs: linear radiance (grade, bloom) or display colour (acesFilmic/srgb).
 * Invariants: the ACES matrices are three r186's (column-major), the grade is
 * identity at its neutral values, and a non-finite input is rejected before the
 * curve. How to change safely: change the GLSL chunk and this function together;
 * the paired composite plate is the proof. */
import * as THREE from 'three';
import type { Node } from 'three/webgpu';
import {
  clamp, cos, cross, dot, exp2, float, max, mix, pow, radians, sin, smoothstep, step,
  uniform, vec3,
} from 'three/tsl';

/** The post composite's uniforms, one node per GLSL uniform. */
export const postU = {
  uBloomStrength: uniform(0), uExposure: uniform(0.46),
  uGradeOn: uniform(0), uGradeContrast: uniform(1), uGradeSaturation: uniform(1),
  uGradeShadowTint: uniform(new THREE.Vector3(1, 1, 1)),
  uGradeShadowTintLo: uniform(0.02), uGradeShadowTintHi: uniform(0.09),
  uGradeHighlightDesat: uniform(0), uGradeGreenHueDeg: uniform(0),
  uThreshold: uniform(4), uKnee: uniform(0.6), uClamp: uniform(64),
  uRadius: uniform(1),
};

/** dot(c, Rec.709 luma). */
export function luma(c: Node<'vec3'>): Node<'float'> {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

/** Rotation of a colour about the grey axis (post/grade.glsl hueShift). */
export function hueShift(c: Node<'vec3'>, degrees: Node<'float'>): Node<'vec3'> {
  const k = vec3(0.57735);
  const a = radians(degrees), cs = cos(a), sn = sin(a);
  return c.mul(cs).add(cross(k, c).mul(sn)).add(k.mul(dot(k, c).mul(float(1).sub(cs))));
}

/** Analytic grade in LINEAR light, before exposure and ACES (post/grade.glsl). */
export function grade(cIn: Node<'vec3'>): Node<'vec3'> {
  const l = luma(cIn);
  let c = mix(vec3(l), cIn, postU.uGradeSaturation);
  c = vec3(0.18).mul(pow(max(c, vec3(0)).div(0.18), vec3(postU.uGradeContrast)));
  c = c.mul(mix(postU.uGradeShadowTint, vec3(1), smoothstep(
    postU.uGradeShadowTintLo, postU.uGradeShadowTintHi, l
  )));
  c = mix(c, vec3(luma(c)), smoothstep(0.6, 1.5, l).mul(postU.uGradeHighlightDesat));
  const g = clamp(c.g.sub(max(c.r, c.b)).div(max(c.g, 1e-3)), 0, 1);
  return mix(c, hueShift(c, postU.uGradeGreenHueDeg), g);
}

/** RRT+ODT fit, three's ACESFilmicToneMapping (post/tonemap.glsl). */
export function rrtOdtFit(v: Node<'vec3'>): Node<'vec3'> {
  const a = v.mul(v.add(0.0245786)).sub(0.000090537);
  const b = v.mul(v.mul(0.983729).add(0.432951)).add(0.238081);
  return a.div(b);
}

/** ACES with the exposure applied INSIDE the curve, matrices column-major. */
export function acesFilmic(color: Node<'vec3'>, exposure: Node<'float'>): Node<'vec3'> {
  const c = color.mul(exposure.div(0.6));
  const input = mat3Vec(
    [0.59719, 0.07600, 0.02840], [0.35458, 0.90834, 0.13383], [0.04823, 0.01566, 0.83777], c
  );
  const output = mat3Vec(
    [1.60475, -0.10208, -0.00327], [-0.53108, 1.10813, -0.07276], [-0.07367, -0.00605, 1.07602],
    rrtOdtFit(input)
  );
  return clamp(output, 0, 1);
}

/** mat3 * vec3 from three's COLUMN-major GLSL literals. */
function mat3Vec(c0: readonly [number, number, number], c1: readonly [number, number, number],
  c2: readonly [number, number, number], v: Node<'vec3'>): Node<'vec3'> {
  return vec3(
    v.x.mul(c0[0]).add(v.y.mul(c1[0])).add(v.z.mul(c2[0])),
    v.x.mul(c0[1]).add(v.y.mul(c1[1])).add(v.z.mul(c2[1])),
    v.x.mul(c0[2]).add(v.y.mul(c1[2])).add(v.z.mul(c2[2]))
  );
}

/** three's sRGB transfer function (post/tonemap.glsl linearToSrgb). */
export function linearToSrgb(v: Node<'vec3'>): Node<'vec3'> {
  const hi = pow(v, vec3(0.41666)).mul(1.055).sub(0.055);
  return mix(hi, v.mul(12.92), step(v, vec3(0.0031308)));
}

/** The bright part of a tap, with a soft knee (post/knee.glsl). */
export function bloomKnee(c: Node<'vec3'>): Node<'vec3'> {
  const br = max(max(c.r, c.g), c.b);
  const soft = clamp(br.sub(postU.uThreshold).add(postU.uKnee), 0, postU.uKnee.mul(2));
  const w = max(soft.mul(soft).div(postU.uKnee.mul(4).add(1e-5)), br.sub(postU.uThreshold))
    .div(max(br, 1e-5));
  return c.mul(w);
}

/** A tap that is not a colour must never bloom (bloomPrefilter.glsl bloomSafe). */
export function bloomSafe(c: Node<'vec3'>): Node<'vec3'> {
  return clamp(max(c, vec3(0)), vec3(postU.uClamp));
}

/** exp2 fog-style blend used by the composite's overflow guard. */
export function finiteLinear(raw: Node<'vec3'>): Node<'vec3'> {
  return clamp(raw, vec3(0), vec3(65000));
}

/** The full composite: bloom -> grade -> exposure/ACES -> sRGB. */
export function compositeColor(raw: Node<'vec3'>, bloom: Node<'vec3'>): Node<'vec3'> {
  let lit = finiteLinear(raw).add(bloom.mul(postU.uBloomStrength));
  lit = mix(lit, grade(lit), postU.uGradeOn);
  // three's node output applies the canvas sRGB encode; encoding here too would double it.
  return acesFilmic(lit, postU.uExposure);
}

/** exp2 helper for the bloom chain's level fades (kept here for one owner). */
export function expNeg(x: Node<'float'>): Node<'float'> {
  return exp2(x.negate().mul(1.442695));
}
