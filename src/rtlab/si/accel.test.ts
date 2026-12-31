/* accel.test.ts - P1: the CPU oracle agrees with brute force on a tiny pack, and the
 * closed test box has zero leaks. The 10^6-ray GPU-vs-oracle gate runs on the 3060. */
import { describe, expect, it } from 'vitest';
import { buildAccel, inverseMat4, mat4FromXform, type GpuAccel } from './accel';
import { traceOracle, triT, type Hit } from '../../../tools/si/traceOracle';
import type { MtreePack } from './mtree';

const pack: MtreePack = {
  meshes: [{
    name: 'box',
    positions: new Float32Array([
      -1, -1, -1, 1, -1, -1, 1, 1, -1, -1, 1, -1,
      -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1
    ]),
    normals: new Float32Array(24 * 3).fill(0),
    uvs: new Float32Array(24 * 2),
    indices: new Uint32Array([
      0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6,
      0, 4, 5, 0, 5, 1, 3, 2, 6, 3, 6, 7,
      0, 3, 7, 0, 7, 4, 1, 5, 6, 1, 6, 2
    ]),
    materials: new Uint8Array(12)
  }],
  trees: [{ name: 'oak-0', bmin: [-1, -1, -1], bmax: [1, 1, 1], parts: [{ mesh: 0, xform: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]) }] }]
};

function brute(accel: GpuAccel, o: number[], d: number[]): number {
  let best = 1e4;
  for (let t = 0; t < accel.indices.length / 3; t++) {
    const a = accel.indices[t * 3]! * 3, b = accel.indices[t * 3 + 1]! * 3, c = accel.indices[t * 3 + 2]! * 3;
    const hit = triT(o, d, [accel.verts[a]!, accel.verts[a + 1]!, accel.verts[a + 2]!],
      [accel.verts[b]!, accel.verts[b + 1]!, accel.verts[b + 2]!], [accel.verts[c]!, accel.verts[c + 1]!, accel.verts[c + 2]!], best);
    if (hit >= 0) best = hit;
  }
  return best;
}

describe('accel + traceOracle', () => {
  const accel = buildAccel(pack, { gallery: false });
  it('finds the same closest triangle as brute force', () => {
    for (const [o, d] of [
      [[5, 0, 0], [-1, 0, 0]], [[0, 5, 0], [0, -1, 0]], [[0, 0, 5], [0, 0, -1]],
      [[5, 5, 5], [-1, -1, -1]]
    ] as Array<[number[], number[]]>) {
      const want = brute(accel, o, d);
      const sink: Hit[] = [];
      traceOracle(accel, o, d, 1e4, false, sink);
      const tris = sink.filter((h) => h.kind === 0);
      const got = tris.length ? Math.min(...tris.map((h) => h.t)) : Infinity;
      expect(Math.abs(got - want) / Math.max(1e-4, want)).toBeLessThan(1e-5);
    }
  });
  it('closed box has zero leaks', () => {
    let leaks = 0;
    for (let i = 0; i < 200; i++) {
      const a = i * 0.0314 * 2, y = 9 + (i % 7) * 0.5;
      const o = [8 * Math.cos(a), y, 8 * Math.sin(a)];
      const d = [-o[0]!, 10 - y, -o[2]!];
      const len = Math.hypot(d[0]!, d[1]!, d[2]!);
      const h = traceOracle(accel, o, [d[0]! / len, d[1]! / len, d[2]! / len], 1e4, true);
      if (h.inst === 0xffffffff) leaks++;
    }
    expect(leaks).toBe(0);
  });
});

// The world->object matrix must be the true inverse of the instance xform; a transposed
// cofactor matrix used to rotate every yawed forest impostor by +2*yaw.
const mul4 = (m: Float32Array, v: number[]): number[] => [0, 1, 2].map((r) =>
  m[r]! * v[0]! + m[4 + r]! * v[1]! + m[8 + r]! * v[2]! + m[12 + r]! * v[3]!);
const yawXform = (yaw: number, scale: number, t: number[]): Float32Array => {
  const c = Math.cos(yaw) * scale, sn = Math.sin(yaw) * scale;
  return new Float32Array([c, 0, sn, t[0]!, 0, scale, 0, t[1]!, -sn, 0, c, t[2]!]);
};
describe('instance xform inverse', () => {
  it('round-trips 20 random yaw/scale/translation instances', () => {
    let seed = 12345;
    const rnd = (): number => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    for (let i = 0; i < 20; i++) {
      const xf = yawXform(rnd() * Math.PI * 2, 0.4 + rnd() * 2, [rnd() * 100, rnd() * 20, rnd() * 100]);
      const p = [rnd() * 10, rnd() * 10, rnd() * 10];
      const q = mul4(inverseMat4(xf), [...p, 1]);
      const back = mul4(mat4FromXform(xf), [q[0]!, q[1]!, q[2]!, 1]);
      back.forEach((v, k) => expect(v).toBeCloseTo(p[k]!, 5));
    }
  });
  it('round-trips the yaw-90 forest row case', () => {
    const xf = new Float32Array([0, 0, 1, 5, 0, 1, 0, 2, -1, 0, 0, 7]);
    const q = mul4(inverseMat4(xf), [1, 2, 3, 1]);
    const back = mul4(mat4FromXform(xf), [q[0]!, q[1]!, q[2]!, 1]);
    back.forEach((v, k) => expect(v).toBeCloseTo([1, 2, 3][k]!, 5));
  });
});

describe('I2c: forest instances use the stand xforms, not hash-random yaw/scale', () => {
  it('places the impostor at the exact stand yaw/scale when forest.xforms is supplied', () => {
    const p: MtreePack = { meshes: [], trees: [0, 1, 2, 3].map((i) => ({
      name: `imp_${i}`, bmin: [-2, 0, -2] as [number, number, number],
      bmax: [2, 25, 2] as [number, number, number], parts: [] })) };
    // one stand tree, yaw 90deg, scale 0.7, at (51, 0, 63)
    const c = 0, s = 0.7;
    const xforms = new Float32Array([c, 0, s, 51, 0, 0.7, 0, 0, -s, 0, c, 63]);
    const A = buildAccel(p, { impostors: true, forest: { n: 1,
      boxes: new Float32Array([49, 0, 61, 0, 53, 25, 65, 0]), xforms } });
    // The instance's word 8..11 is its row-major 3x4; the seat y comes from the box (0 here).
    expect(A.instances.length).toBeGreaterThan(35);
    let found = false;
    for (let k = 0; k < A.instances.length / 36; k++) {
      const row = new Float32Array(A.instances.buffer, k * 36 * 4, 36);
      const kind = new Uint32Array(A.instances.buffer, (k * 36 + 35) * 4, 1)[0]!;
      if (kind !== 5) continue;
      expect([...row.slice(16, 32)]).toEqual([...mat4FromXform(xforms)]); found = true;
    }
    expect(found).toBe(true);
  });
});
