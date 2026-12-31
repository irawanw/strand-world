/* shadow.test.ts - the three pins the 2c review asked for: a metamer shades DOWNWARD only,
 * a dense stack above drives Q to 0, and lifting a shed axis's shade restores the light.
 * Plus the open-sky identity: the "+ a" in Q cancels the metamer's own q=0 pyramid exactly.
 * shadowA is the leaf's opacity, tuned small: one leaf (a) never beats the +a bias, only a
 * dense stack sums past C + a and reaches Q = 0. */
import { describe, expect, it } from 'vitest';
import { addShade, applyLight, leastShadeDir, lightQ, newShadowField, shadeAt } from './shadow';
import type { ShadowRow } from './shadow';
import type { BudEnv } from './budEnv';
import type { Metamer, Skeleton, Vec3 } from './types';

const ROW: ShadowRow = { shadowA: 0.1, shadowB: 2, shadowQMax: 3, lightC: 1, voxelM: 1 };

function field() {
  return newShadowField({ halfXZ: 10, maxY: 20 }, ROW);
}

describe('shadow grid', () => {
  it('a single metamer shades the cells BELOW its tip only', () => {
    const sf = field();
    addShade(sf, [0, 10, 0]); // cell (10, 10, 10)
    expect(shadeAt(sf, [0, 11, 0])).toBe(0); // above: untouched
    expect(shadeAt(sf, [0, 10, 0])).toBeCloseTo(0.1, 6); // own cell: a
    expect(shadeAt(sf, [0, 9, 0])).toBeCloseTo(0.05, 6); // depth 1: a/b
    expect(shadeAt(sf, [1, 9, 1])).toBeCloseTo(0.05, 6); // inside the 3x3: same
    expect(shadeAt(sf, [3, 9, 0])).toBe(0); // footprint at depth 1 is 3x3: 3 cells away misses
    expect(shadeAt(sf, [0, 6, 0])).toBe(0); // below qMax: nothing
  });

  it('a dense stack above drives Q to 0; open sky is exactly 1', () => {
    const sf = field();
    expect(lightQ(sf, [0, 10, 0])).toBe(1); // no shade: (C - 0 + a)/C clamps to 1
    addShade(sf, [0, 10, 0]);
    expect(lightQ(sf, [0, 10, 0])).toBeCloseTo(1, 6); // own pyramid cancels (+ a; Float32 0.1 rounds)
    for (let k = 0; k < 50; k++) addShade(sf, [0, 12, 0]); // 50 * a * b^-2 = 1.25 > C + a
    expect(lightQ(sf, [0, 10, 0])).toBe(0); // dense stack above: darkness
  });

  it('lifting a shed axis (sign -1) restores the light exactly', () => {
    const sf = field();
    for (let k = 0; k < 50; k++) addShade(sf, [0, 12, 0]); // 50 * a * b^-2 = 1.25 > C + a
    expect(lightQ(sf, [0, 10, 0])).toBe(0);
    for (let k = 0; k < 50; k++) addShade(sf, [0, 12, 0], -1);
    expect(shadeAt(sf, [0, 10, 0])).toBeCloseTo(0, 6);
    expect(lightQ(sf, [0, 10, 0])).toBe(1);
  });

  it('leastShadeDir points at the darker neighbour, or false when there is none', () => {
    const sf = field();
    const d: Vec3 = [0, 0, 0];
    expect(leastShadeDir(sf, [0, 10, 0], d)).toBe(false); // open sky: nothing darker
    addShade(sf, [0, 12, 0]); // shades the bud's cell from above
    expect(leastShadeDir(sf, [0, 10, 0], d)).toBe(true); // sides/below are lighter
    expect(d[1]).toBeLessThanOrEqual(0); // never toward the shade: not up
  });

  it('applyLight dims the marker Q and leaves dead buds at 0', () => {
    const sf = field();
    const mm: Metamer = {
      parent: -1, main: -1, lat: -1, p0: [0, 9, 0], p1: [0, 10, 0], dir: [0, 1, 0],
      order: 0, year: 0, q: 0, v: 0, apicalAlive: true, latAlive: false,
    };
    const sk: Skeleton = { m: [mm] };
    const env: BudEnv = {
      qA: new Float32Array(1), qL: new Float32Array(1),
      winsA: new Uint32Array(1), winsL: new Uint32Array(1),
      vOptA: new Float32Array(3), vOptL: new Float32Array(3), winners: new Int32Array(1),
    };
    env.qA[0] = 1; // perceive: the apical bud won its markers
    for (let k = 0; k < 15; k++) addShade(sf, [0, 11, 0]); // 15 * a * b^-1 = 0.75: partial shade
    applyLight(sk, env, sf);
    expect(env.qA[0]!).toBeGreaterThan(0); // Q = marker Q * light: alive bud, dimmed
    expect(env.qA[0]!).toBeLessThan(1);
    expect(env.qL[0]).toBe(0); // perceive zeroed the dead lateral bud; light cannot revive it
  });
});
