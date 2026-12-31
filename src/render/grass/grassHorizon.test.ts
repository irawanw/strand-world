/* grassHorizon.test.ts - the ridge cull: hidden behind a ridge, never near,
 * never when the sight line clears. Synthetic fields, no world seed. */
import { describe, expect, it } from 'vitest';
import type { MacroField } from '../../world/macro/macroMap';
import { HorizonCuller } from './grassHorizon';

/** Flat `base` field with a 3-texel ridge wall of height `ridgeH` centred on
 * texel column `wallI`; n=32 over 512 m = the shipped 16 m cell. */
function field(ridgeH: number, wallI: number, base = 0): MacroField {
  const n = 32;
  const heights = new Float32Array(n * n).fill(base);
  for (let j = 0; j < n; j++) for (const i of [wallI - 1, wallI, wallI + 1]) heights[j * n + i] = ridgeH;
  return { n, worldSizeM: 512, heights };
}

const culler = new HorizonCuller();
// texel centre x(i) = -256 + (i + 0.5) * 16; wall at i=10 spans x in [-104, -56]
const WALL_I = 10;

describe('HorizonCuller.occluded', () => {
  it('culls a far patch behind a tall ridge', () => {
    expect(culler.occluded(field(20, WALL_I), -200, 5, 0, 100, 0, 2)).toBe(true);
  });
  it('keeps the same patch when the ridge is lower than the sight line', () => {
    expect(culler.occluded(field(1, WALL_I), -200, 5, 0, 100, 0, 2)).toBe(false);
  });
  it('keeps a flat-ground patch of any distance', () => {
    expect(culler.occluded(field(0, WALL_I), -200, 5, 0, 100, 0, 2)).toBe(false);
    expect(culler.occluded(field(20, 2), -200, 5, 0, 100, 0, 2)).toBe(false); // wall at x=-216..-184: behind the camera
  });
  it('never culls inside the near margin', () => {
    // patch 50 m out, wall between: d < 60 m -> never culled
    expect(culler.occluded(field(20, WALL_I), -140, 5, 0, -90, 0, 2)).toBe(false);
  });
  it('skips the last march step so a ridge at the patch cannot self-occlude', () => {
    // wall only in the last 32 m before the patch: the march stops short of
    // it, so the patch stays (conservative by design)
    expect(culler.occluded(field(20, 14), -200, 5, 0, -20, 0, 2)).toBe(false);
  });
  it('respects the margin: a ridge just under the sight line does not cull', () => {
    // the march samples the wall at t=96 (losY 4.04) and t=128 (losY 3.72):
    // a ridge of 6.6 stays under both sight-line + 3 m margins, 7 breaks t=128
    expect(culler.occluded(field(6.6, WALL_I), -200, 5, 0, 100, 0, 2)).toBe(false);
    expect(culler.occluded(field(7, WALL_I), -200, 5, 0, 100, 0, 2)).toBe(true);
  });
});
