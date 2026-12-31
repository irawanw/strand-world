/* lodManager.test.ts - P4: 3-state LOD, one-step transitions, hysteresis, dirty variants. */
import { describe, expect, it } from 'vitest';
import { createLodManager, S, lodScaleForHeight } from './lodManager';
import { INSTANCE_STRIDE, I } from './placeSquare';

const inst = (xs: number[], variant = 0): Float32Array => {
  const out = new Float32Array(xs.length * INSTANCE_STRIDE);
  xs.forEach((x, i) => {
    out[i * INSTANCE_STRIDE + I.X] = x;
    out[i * INSTANCE_STRIDE + I.VARIANT] = variant;
  });
  return out;
};

describe('lod manager', () => {
  it('lodScale clamps height/16 to [0.25,1.2]', () => {
    expect(lodScaleForHeight(1)).toBe(0.25);
    expect(lodScaleForHeight(16)).toBe(1);
    expect(lodScaleForHeight(99)).toBe(1.2);
  });

  it('moves a plant one state at a time as the camera approaches', () => {
    // a single 12 m plant (ls=0.75); lod 50 band 12 => a=33, b=46.5
    const m = createLodManager(inst([0]), [12]);
    m.step(100, 0);
    expect(m.state[0]).toBe(S.Impostor);
    m.step(40, 0); // between b and b+h1=45 => Both
    expect(m.state[0]).toBe(S.Both);
    m.step(0, 0);  // inside a-h2=31 => Mesh
    expect(m.state[0]).toBe(S.Mesh);
    expect(Array.from(m.active)).toEqual([0]);
  });

  it('hysteresis: a plant at the boundary does not flip-flop', () => {
    const m = createLodManager(inst([0]), [16]);
    m.step(60, 0); // far -> Impostor
    const before = m.state[0];
    m.step(57, 0); // tiny move, inside h1 band
    expect(m.state[0]).toBe(before);
  });

  it('reports only dirty variants and leaves far plants inactive', () => {
    const data = inst([0, 300], 0);
    const m = createLodManager(data, [12]);
    m.step(0, 0); // Impostor -> Both
    expect(Array.from(m.dirtyVariants)).toEqual([0]);
    expect(Array.from(m.active).every((i) => i === 0)).toBe(true);
    m.step(0, 0); // Both -> Mesh (one state per step)
    expect(m.changes).toBe(1);
    m.step(0, 0); // settled: no changes
    expect(m.changes).toBe(0);
    expect(m.dirtyVariants.length).toBe(0);
  });
});
