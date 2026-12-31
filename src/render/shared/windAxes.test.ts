/* windAxes.test.ts - OAK4 Step C1 gates: the axis table the wind pose pass walks.
 * A tree is parent-first; a level change starts a new axis. The tests pin the CPU<->GPU
 * contract (3 texels/axis, parent indices, finite values, determinism) so the pose shader
 * can never be handed a cycle or a NaN. */
import { describe, expect, it } from 'vitest';
import { buildWindAxes, axisHash01, axisTexel } from './windAxes';
import type { ChainSet } from '../veg/tree/chains';

/** root(0) -> trunk(1) -> trunk(2), limb(3) off trunk(1), twig(4) off limb(3). */
function tree(): ChainSet {
  return {
    count: 5,
    pos: Float32Array.from([0, 0, 0, 0, 1, 0, 0, 2, 0, 0.5, 1.5, 0, 0.8, 2.2, 0]),
    parent: Int32Array.from([-1, 0, 1, 1, 3]),
    radius: Float32Array.from([0.5, 0.45, 0.3, 0.2, 0.05]),
    level: Uint16Array.from([0, 0, 0, 1, 2]),
    metamer: Int32Array.from([-1, 0, 1, 2, 3]),
    domedTips: 0,
    carry: Uint8Array.from([0, 1, 1, 0, 0])
  };
}

describe('windAxes: hierarchy contract', () => {
  it('every node maps to an axis; a level change starts a new one', () => {
    const w = buildWindAxes(tree());
    expect(w.count).toBe(3); // trunk run (0-2), limb (3), twig (4)
    expect(Array.from(w.nodeAxis)).toEqual([0, 0, 0, 1, 2]);
    expect(w.rest.length).toBe(3 * 12);
  });

  it('parent axis indices are valid, smaller, and the root axis parents to itself', () => {
    const w = buildWindAxes(tree());
    for (let a = 0; a < w.count; a++) {
      const parent = w.rest[a * 12 + 3]!;
      expect(parent <= a).toBe(true);
    }
    expect(w.rest[3]!).toBe(0); // root axis: p<0 -> parent = its own axis id 0 (self-loop break)
  });

  it('texels are finite, unit dirs, positive lengths, and the table is deterministic', () => {
    const w = buildWindAxes(tree());
    for (let a = 0; a < w.count; a++) {
      for (let k = 0; k < 12; k++) expect(Number.isFinite(w.rest[a * 12 + k]!)).toBe(true);
      const dx = w.rest[a * 12 + 4]!, dy = w.rest[a * 12 + 5]!, dz = w.rest[a * 12 + 6]!;
      expect(Math.hypot(dx, dy, dz)).toBeCloseTo(1, 5);
      expect(w.rest[a * 12 + 7]!).toBeGreaterThan(0);
    }
    expect(Array.from(buildWindAxes(tree()).rest)).toEqual(Array.from(w.rest));
  });

  it('axis hash is in [0,1) and stable', () => {
    for (let a = 0; a < 50; a++) {
      const h = axisHash01(a);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(1);
      expect(axisHash01(a)).toBe(h);
    }
  });

  it('axisTexel packs a*3+k into a wide row-major texture', () => {
    expect(axisTexel(0, 0, 256)).toEqual([0, 0]);
    expect(axisTexel(1, 2, 256)).toEqual([5, 0]);
    expect(axisTexel(300, 1, 256)).toEqual([901 % 768, Math.floor(901 / 768)]);
  });

  it('rejects a broken (non parent-first) chain instead of producing a cycle', () => {
    const bad = tree();
    bad.parent[1] = 3;
    expect(() => buildWindAxes(bad)).toThrow(/parent-first/);
  });

  it('C5: iLevel packs/unpacks axis and removal level without loss (float32 exact)', () => {
    // GPU decodes level = mod(iLevel,64), axis = floor(iLevel/64). Pin that round-trip for
    // every (axis, level) the hero can emit (levels 0..6, axes < 4096).
    for (let axis = 0; axis < 4096; axis += 97) {
      for (let level = 0; level < 7; level++) {
        const packed = Math.fround(level + 64 * axis);
        expect(Math.floor(packed / 64)).toBe(axis);
        expect(packed % 64).toBe(level);
      }
    }
  });

  it('C5: a rigid pose preserves the petiole-to-twig distance exactly (< 1 mm)', () => {
    // Both the wood vertex and its leaf are transformed by the SAME axis pose (a rigid
    // rotation + translation), so the distance is invariant by construction. Verify the
    // quaternion rotation used in windPose.glsl is length-preserving, i.e. no stretch that
    // could pull a leaf off its twig.
    const cross = (a: number[], b: number[]): number[] => [
      a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!
    ];
    const q = (ax: number[], ang: number): number[] => {
      const s = Math.sin(ang / 2);
      return [ax[0]! * s, ax[1]! * s, ax[2]! * s, Math.cos(ang / 2)];
    };
    // Exact shader formula: v + 2*cross(q.xyz, cross(q.xyz, v) + q.w*v).
    const rot = (quat: number[], v: number[]): number[] => {
      const qv = quat.slice(0, 3), w = quat[3]!;
      const inner = cross(qv, v).map((c, i) => c + w * v[i]!);
      const outer = cross(qv, inner);
      return v.map((c, i) => c + 2 * outer[i]!);
    };
    const quat = q([0.3, 0.9, 0.31], 0.12); // a typical max-gain twig rotation
    const twig = [0.5, 2.1, -0.3], petiole = [0.53, 2.14, -0.28];
    const before = Math.hypot(petiole[0]! - twig[0]!, petiole[1]! - twig[1]!, petiole[2]! - twig[2]!);
    const rt = rot(quat, twig), rp = rot(quat, petiole);
    const after = Math.hypot(rp[0]! - rt[0]!, rp[1]! - rt[1]!, rp[2]! - rt[2]!);
    expect(Math.abs(after - before)).toBeLessThan(1e-4); // << 1 mm
  });
});
