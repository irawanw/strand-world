/* hashContract.ts — the shared hash contract for BOTH backends (WG2a).
 * Purpose: ONE hash definition for both backends. The GLSL integer hash (PCG-style
 * xorshift-multiply on a 16-bit-wrapped lattice cell) replaced the sin-hash that
 * degenerated at world-scale arguments and drew the vista's straight-edged facets
 * (TRACKER, rounds 1-20). The WebGPU terrain needs the SAME field, bit for bit, or a
 * `?gpu=webgpu` plate would show a different macro/anti-repeat pattern than its WebGL twin.
 * Inputs: a lattice coordinate in CELL units (the caller picks the cell size).
 * Outputs: `hashMixInts` / `hash22Cpu`, the exact uint32 oracle both shader languages
 * must match. The TSL node wrapper (`hash22Tsl`) is added WITH the WG2a terrain material,
 * where a real render exercises it - a proxy-typed node graph that nothing renders is not
 * worth committing.
 * Contract: numerically identical to hash.glsl -
 *   cell = uvec2(ivec2(floor(p))) & 0xFFFF
 *   x = c.x*1664525 + 1013904223 + c.y*31 ; y = c.y*1664525 + 1013904223 + c.x*17
 *   x ^= x>>16 ; x *= 0x7feb352d ; x ^= x>>15 ; x *= 0x846ca68b ; x ^= x>>16
 *   y ^= y>>13 ; y *= 0x9e3779b1 ; y += x ; y ^= y>>16
 *   hash22 = vec2(x,y) / 4294967295
 * All arithmetic is uint32, so JS/TS and both shader languages agree exactly; the TS
 * oracle below is what `hashTsl.test.ts` pins.
 * How to change safely: change hash.glsl and this file together; the test is the contract
 * between the backends. */
/** The uint32 operations the mix needs. ONE algorithm body (`hashMixWith`) drives both
 * the JS oracle and the TSL node graph (hashTsl.ts), so the two backends cannot drift:
 * only these four ops differ between a number and a shader node. */
export interface U32Ops<T> {
  add(a: T, b: T): T;
  mul(a: T, b: T): T;
  xor(a: T, b: T): T;
  /** logical right shift, 0..31 */
  shr(a: T, n: number): T;
  /** a uint32 literal */
  of(n: number): T;
}

/** The mix, written once over a uint32 op set (see `U32Ops`). `cx`/`cy` are already
 * 16-bit-wrapped lattice cell coordinates. */
export function hashMixWith<T>(o: U32Ops<T>, cx: T, cy: T): [T, T] {
  let x = o.add(o.add(o.mul(cx, o.of(1664525)), o.of(1013904223)), o.mul(cy, o.of(31)));
  let y = o.add(o.add(o.mul(cy, o.of(1664525)), o.of(1013904223)), o.mul(cx, o.of(17)));
  x = o.xor(x, o.shr(x, 16));
  x = o.mul(x, o.of(0x7feb352d));
  x = o.xor(x, o.shr(x, 15));
  x = o.mul(x, o.of(0x846ca68b));
  x = o.xor(x, o.shr(x, 16));
  y = o.xor(y, o.shr(y, 13));
  y = o.mul(y, o.of(0x9e3779b1));
  y = o.add(y, x);
  y = o.xor(y, o.shr(y, 16));
  return [x, y];
}

/** JS uint32 ops: `Math.imul` is exactly the shader's wrapping 32-bit multiply, and
 * `>>> 0` is the shader's mod-2^32 add. */
export const JS_U32: U32Ops<number> = {
  add: (a, b) => (a + b) >>> 0,
  mul: (a, b) => Math.imul(a, b) >>> 0,
  xor: (a, b) => (a ^ b) >>> 0,
  shr: (a, n) => a >>> n,
  of: (n) => n >>> 0,
};

/** The integer mix as plain TypeScript (the unit-test oracle for both shaders). */
export function hashMixInts(cx: number, cy: number): [number, number] {
  return hashMixWith(JS_U32, (cx >>> 0) & 0xffff, (cy >>> 0) & 0xffff);
}

/** [0,1)^2 for a lattice cell, from the TS oracle. */
export function hash22Cpu(cx: number, cy: number): [number, number] {
  const [x, y] = hashMixInts(cx, cy);
  return [x / 4294967295, y / 4294967295];
}

