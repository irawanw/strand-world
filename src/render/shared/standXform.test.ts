/* standXform.test.ts - §10.1: the SI xform is the SAME affine as the mesh's vegPlace.glsl.
 * Inputs: a deterministic set of local points and one non-trivial variation. Outputs: pass/fail.
 * Invariants: no Math.random (the five points are fixed), tolerance 1e-5. */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyXform, standXform } from './standXform';

/** Direct CPU port of vegPlace.glsl:23-27, independent of standXform's matrix path. */
function vegPlace(p: [number, number, number], yaw: number, scale: number,
  tx: number, tz: number): [number, number, number] {
  const scaled = p.map((v) => v * scale) as [number, number, number];
  const y = scaled[1];
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const x = c * scaled[0]! - s * scaled[2]!;
  const z = s * scaled[0]! + c * scaled[2]!;
  const q: [number, number, number] = [
    -tz * y, tz * x - tx * z, tx * y // cross((tx,0,tz), (x,y,z))
  ];
  return [x + q[0], y + q[1], z + q[2]];
}

describe('standXform matches vegPlace.glsl', () => {
  const v = { yaw: 0.73, scale: 0.92, tiltX: 0.031, tiltZ: -0.024 };
  const pts: Array<[number, number, number]> = [
    [0, 0, 0], [1, 2, 3], [-3.37, 12.6, 2.79], [12.5, 25.3, 9.1], [-8.3, 4.2, -11.4]
  ];
  const m = standXform(v, 51, 1.25, 63);
  it('places each local point within 1e-5', () => {
    for (const p of pts) {
      const got = applyXform(m, p);
      const want = vegPlace(p, v.yaw, v.scale, v.tiltX, v.tiltZ);
      expect(got[0]).toBeCloseTo(want[0] + 51, 5);
      expect(got[1]).toBeCloseTo(want[1] + 1.25, 5);
      expect(got[2]).toBeCloseTo(want[2] + 63, 5);
    }
  });
  it('B12: the blend impostor toWorld/rotDir use the mesh yaw (0.7), not the old SI sign', () => {
    const tsl = readFileSync(new URL('../veg/pack/impostorBlendTsl.ts', import.meta.url), 'utf8');
    expect(tsl).toMatch(/c\.mul\(q\.x\)\.sub\(s\.mul\(q\.z\)\)/);
    expect(tsl).toMatch(/s\.mul\(q\.x\)\.add\(c\.mul\(q\.z\)\)/);
    expect(tsl).toMatch(/c\.mul\(n\.x\)\.sub\(s\.mul\(n\.z\)\)/);
    expect(tsl).toMatch(/s\.mul\(n\.x\)\.add\(c\.mul\(n\.z\)\)/);
    // Independent JS copies of the TSL, compared with the GLSL port: yaw 0.7 must agree.
    const yaw = 0.7, c = Math.cos(yaw), s = Math.sin(yaw);
    const toWorld = (p: [number, number, number], sc: number, o: [number, number, number]) =>
      [c * p[0] * sc - s * p[2] * sc + o[0], p[1] * sc + o[1], s * p[0] * sc + c * p[2] * sc + o[2]];
    const rotDir = (n: [number, number, number]) => [c * n[0] - s * n[2], n[1], s * n[0] + c * n[2]];
    const p: [number, number, number] = [1.7, 2.4, -0.9], o: [number, number, number] = [5, 2, -4];
    const want = vegPlace(p, yaw, 1.3, 0, 0), got = toWorld(p, 1.3, o);
    expect(got[0]).toBeCloseTo(want[0] + o[0], 5);
    expect(got[1]).toBeCloseTo(want[1] + o[1], 5);
    expect(got[2]).toBeCloseTo(want[2] + o[2], 5);
    expect(rotDir([1, 0, 0])[2]).toBeCloseTo(s, 5);
  });
  it('mirrors the mesh yaw sign (not the old SI hash convention)', () => {
    const y = standXform({ yaw: Math.PI / 2, scale: 1, tiltX: 0, tiltZ: 0 }, 0, 0, 0);
    // x'=c*x-s*z, z'=s*x+c*z at yaw 90: local (1,0,0) -> world (0,0,1).
    expect(applyXform(y, [1, 0, 0])[2]).toBeCloseTo(1, 5);
    expect(applyXform(y, [1, 0, 0])[0]).toBeCloseTo(0, 5);
  });
});
