/* hashTsl.test.ts — the TSL hash node is the SAME arithmetic as the oracle (WG2a).
 * Purpose: `hash22Tsl` must produce bit-identical values to `hashMixInts` on the GPU,
 * because the macro field and everything tinted by it would otherwise differ between
 * `?gpu=webgl` and `?gpu=webgpu`. A node graph cannot be evaluated on this box (it has
 * no GPU and no browser), so the algorithm is tested through `hashMixWith`: the same
 * body that builds the TSL graph, run over the oracle's JS ops. Any edit to the TSL
 * op set's *order or operands* moves the graph and fails here; the test then also pins
 * the cell wrap both implementations must use (floored mod 2^16).
 * How to change safely: add a property only when both backends can satisfy it. */
import { describe, expect, it } from 'vitest';
import { hashMixInts, hashMixWith, JS_U32 } from './hashContract';
import { hash12Tsl, hash22Tsl } from './hashTsl';

/** The cell wrap as the two shaders do it: x - 65536*floor(x/65536), floored mod. */
const wrapCell = (v: number): number => v - 65536 * Math.floor(v / 65536);

describe('TSL hash (same algorithm as the oracle)', () => {
  it('hashMixWith over the JS ops reproduces hashMixInts exactly', () => {
    const cells: Array<[number, number]> = [
      [0, 0], [1, 0], [0, 1], [17, -23], [65535, 65535], [-1, -1], [12345, 54321], [-70000, 3],
    ];
    for (const [cx, cy] of cells) {
      expect(hashMixWith(JS_U32, wrapCell(cx) >>> 0, wrapCell(cy) >>> 0)).toEqual(
        hashMixInts(cx, cy)
      );
    }
  });

  it('the floored mod wrap equals the integer 16-bit wrap for negative cells', () => {
    // GLSL: uint(ivec2(floor(p))) & 0xFFFF. Same low 16 bits as floor(v) for any v in
    // the range a lattice cell can reach, negatives included.
    for (const v of [-1, -2, -70000, -65537, 0, 65535, 65536, 123456]) {
      expect(wrapCell(v) >>> 0).toBe(Math.floor(v) & 0xffff);
    }
  });

  it('the node graph is built (one vec2 sample field, one scalar)', () => {
    // `p` is a stand-in lattice coordinate; the builders must return node objects, not
    // numbers. Their values are checked on the 3060 by the vista pair.
    const p = { x: {}, y: {} } as unknown as Parameters<typeof hash22Tsl>[0];
    // `isNode` is the node system's own discriminant; the library type (Node) does not
    // declare it, so this one read is cast at a named const.
    const pair: { isNode?: boolean } = hash22Tsl(p);
    const scalar: { isNode?: boolean } = hash12Tsl(p);
    expect(pair.isNode).toBe(true);
    expect(scalar.isNode).toBe(true);
  });
});
