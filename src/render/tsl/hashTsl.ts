/* hashTsl.ts — the TSL twin of `shaders/lib/hash.glsl` (WG2a).
 * Purpose: ONE integer hash for both backends. `hash.glsl` replaced the sin-hash that
 * degenerated at world-scale arguments and drew the vista's straight-edged facets
 * (TRACKER); the WebGPU terrain must produce the SAME macro field as its WebGL
 * twin, or a `?gpu=webgpu` plate shows a different pattern than the one the review
 * approved.
 * Inputs: a vec2 node in LATTICE units (the caller picks the cell size).
 * Output: a vec2 node in [0,1)^2, one decorrelated value per lattice cell.
 * Method: `hashMixWith` from hashContract.ts is the ONE algorithm body; this file only
 * supplies the uint32 ops for a TSL node graph. The cell is wrapped into 16 bits with
 * FLOORED mod (x - 65536*floor(x/65536)), never with `%`/`mod` nodes: WGSL's `%` is a
 * truncating remainder, so a negative lattice coordinate would wrap differently on the
 * two backends. `floor` is exact for |x| < 2^24 and every lattice we hash is far
 * smaller, and the float -> uint conversion of a value in [0, 65535] is exact.
 * Invariants: uint32 multiplication wraps on both shader languages (WGSL defines it;
 * the GLSL ES 3.0 path is the one the WebGL backend of WebGPURenderer emits), so the
 * mixing is bit-identical to the oracle. `hashTsl.test.ts` pins the algorithm against
 * `hashMixInts` by running the same body over a JS op set.
 * How to change safely: change `hash.glsl`, `hashContract.ts` and this file together,
 * then run the vista pair on both backends. */
import { Fn, float, floor, uint, vec2 } from 'three/tsl';
import type { Node } from 'three/webgpu';
import { hashMixWith, type U32Ops } from './hashContract';

const TSL_U32: U32Ops<Node<'uint'>> = {
  add: (a, b) => a.add(b),
  mul: (a, b) => a.mul(b),
  xor: (a, b) => a.bitXor(b),
  shr: (a, n) => a.shiftRight(uint(n)),
  of: (n) => uint(n),
};

const TWO_16 = 65536;
const INV_U32_MAX = 1 / 4294967295;

/** Floored mod 2^16 of a float lattice coordinate, as a uint node. */
const cellU32 = (v: Node<'float'>): Node<'uint'> => {
  const f = floor(v);
  return uint(f.sub(float(TWO_16).mul(floor(f.div(TWO_16)))));
};

/* An Fn, not an inline graph: this hash is called ~60 times per terrain fragment
 * (5-octave macro, 8 rare-field corners a call, the rule fray), and an inlined node graph
 * repeats the whole integer mix at every call - the first WebGPU build produced 17 246
 * lines of WGSL and each of the 300 node materials had to regenerate it (the vista pose
 * dropped to 0.55 fps, TRACKER WG2a). One function call per hash. */
const hash22Fn = Fn(
  ([p]: [Node<'vec2'>]) => {
    const [x, y] = hashMixWith(TSL_U32, cellU32(p.x), cellU32(p.y));
    return vec2(float(x), float(y)).mul(INV_U32_MAX);
  },
  { p: 'vec2', return: 'vec2' }
);

/** `hash22(p)` -> vec2 in [0,1)^2 (hash.glsl's hash22, same arithmetic). */
export function hash22Tsl(p: Node<'vec2'>): Node<'vec2'> {
  return hash22Fn(p);
}

/** `hash12(p)` -> float in [0,1) (hash.glsl's hash12). */
export function hash12Tsl(p: Node<'vec2'>): Node<'float'> {
  return hash22Tsl(p).x;
}
