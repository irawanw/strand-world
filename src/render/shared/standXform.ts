/* standXform.ts - X8 §10.1: the exact affine the mesh stand applies to a local tree point.
 * Purpose: one pure CPU function that mirrors `vegPlace.glsl` (render/veg/vegPlace.glsl:23-27)
 * so the SI impostor and the raster mesh plant the SAME tree at the same yaw, scale and lean.
 * Inputs: a Variation (yaw, scale, tiltX, tiltZ) and the tree's world seat (x, y0, z).
 * Outputs: a row-major 3x4 Float32Array, M = K * R * scale | (x, y0, z), where
 *   R = [[c,0,-s],[0,1,0],[s,0,c]] (mesh: x'=c*x-s*z, z'=s*x+c*z) and
 *   K = [[1,-tz,0],[tz,1,-tx],[0,tx,1]] (vegPlace's `p += cross(t, p)`, t=(tx,0,tz)).
 * Invariants: no three.js, no hidden globals; deterministic for the same inputs.
 * How to change safely: keep it in lockstep with vegPlace.glsl; standXform.test.ts compares
 * five local points against a direct CPU port of the GLSL to 1e-5. */
import type { Variation } from '../scatter/oakForest';

export function standXform(v: Pick<Variation, 'yaw' | 'scale' | 'tiltX' | 'tiltZ'>,
  x: number, y0: number, z: number): Float32Array {
  return standXformInto(new Float32Array(12), v, x, y0, z);
}

/** PT.13 CP2: allocation-free `standXform` into a row-major 3x4 the caller owns.
 *  The ground field re-places thousands of sites per tile crossing; one Float32Array
 *  per site was GC noise in the fly hitch. M = K * R written out (see standXform
 *  for the two factors); standXform now delegates here, so the two cannot drift. */
export function standXformInto(out: Float32Array, v: Pick<Variation, 'yaw' | 'scale' | 'tiltX' | 'tiltZ'>,
  x: number, y0: number, z: number): Float32Array {
  const c = Math.cos(v.yaw), s = Math.sin(v.yaw), sc = v.scale, t = v.tiltX, q = v.tiltZ;
  out[0] = c * sc; out[1] = -q * sc; out[2] = -s * sc; out[3] = x;
  out[4] = (q * c - t * s) * sc; out[5] = sc; out[6] = (-q * s - t * c) * sc; out[7] = y0;
  out[8] = s * sc; out[9] = t * sc; out[10] = c * sc; out[11] = z;
  return out;
}

/** Apply a row-major 3x4 to a local point - the same operation the shader does. */
export function applyXform(m: Float32Array, p: readonly [number, number, number]): [number, number, number] {
  return [
    m[0]! * p[0] + m[1]! * p[1] + m[2]! * p[2] + m[3]!,
    m[4]! * p[0] + m[5]! * p[1] + m[6]! * p[2] + m[7]!,
    m[8]! * p[0] + m[9]! * p[1] + m[10]! * p[2] + m[11]!
  ];
}
