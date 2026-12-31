/* shoreMap.test.ts - the contract of the shore bake.
 * What it pins, in the order the risk sits:
 *  1. the FRAME. The shore fields are sampled in their own window, and the shader
 *     inverts `((i + 0.5)/size - 0.5) * extent` offsets from `uShoreCentre`. A texel of
 *     the height channel must equal the depth window's own bilinear height at exactly
 *     that world point - with the window centre far from the origin, so a frame error
 *     cannot pass by luck. Get this wrong and the surf zone sits on the wrong beach.
 *  2. the SIGNS. sdf > 0 offshore and < 0 on land (positive GROWS seaward, so its
 *     gradient points offshore and `shoreWaves` can gate on it); tau > 0 offshore and
 *     < 0 on land - that negative half is what lets one wave run up the sand without a
 *     phase break - and tau grows with distance from the waterline, because it is a
 *     travel time. `shaders/lib/shore.glsl` gates on all three; reversed, breakers
 *     would march inland.
 *  3. the sdf GRADIENT is a unit vector on a straight coast (after the smoothing
 *     passes), because the shader reads it as the front direction.
 *  4. the coast GATE: land and water both present, and dry land at least `coastDepthM`
 *     above the sea line. This is what stops a 2 km window of open ocean (or of inland
 *     hills) paying for a fast-sweeping solver whose output every shader gate rejects.
 *  5. determinism (AGENTS.md): the same window twice gives identical bytes, so a seed
 *     reproduces its coastline exactly.
 *  6. the RGBA16F PACKING, including tau's divisor: the bytes the worker posts are the
 *     bytes the texture holds, and `shore.glsl` multiplies tau back by the same
 *     constant. A silent change here shifts every breaker's phase.
 * How to change safely: 1-3 and 6 are the shader's contract (shaders/lib/shore.glsl,
 * which cites this file); the vendored algorithm itself is
 * `third_party/ultra-water/ShoreMap.ts` and is not re-tested here beyond the signs. */
import { describe, expect, it } from 'vitest';
import { halfToFloat } from '../../core/half';
import { depthAt, type DepthWindow } from './depthField';
import { bakeShore, coastInWindow, packShore, SHORE_TRAVEL_SCALE } from './shoreMap';

/** A planar beach: the bed slopes up inland (toward -Z) at `slope` m per metre, and the
 * waterline sits `waterOffsetM` BELOW the window centre (positive = the centre is in
 * water, so `+extent` puts the whole window under the sea and `-extent` on dry land).
 * Built as a `DepthWindow` (metres of water, corner lattice, row-major +X/+Z) so the
 * shore bake sees the kind of bytes `bakeDepthWindow` produces. The default relief is
 * tens of metres over 2 km, i.e. a real beach, not a puddle. */
function planarBeach(
  n: number,
  extentM: number,
  centreX = 0,
  centreZ = 0,
  slope = 0.08,
  waterOffsetM = 0
): DepthWindow {
  const data = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = centreX - extentM / 2 + (i / (n - 1)) * extentM;
      const z = centreZ - extentM / 2 + (j / (n - 1)) * extentM;
      data[j * n + i] =
        slope * (z - centreZ + waterOffsetM) + 0.001 * (x - centreX);
    }
  }
  return { n, centreX, centreZ, extentM, data };
}

/** World position of a texel CENTRE of a shore bake (the mapping shore.glsl inverts). */
function texelWorld(win: DepthWindow, size: number, i: number, j: number): [number, number] {
  return [
    win.centreX + ((i + 0.5) / size - 0.5) * win.extentM,
    win.centreZ + ((j + 0.5) / size - 0.5) * win.extentM
  ];
}

const EXTENT = 2048;
const SIZE = 64; // 32 m texels: the sweeps are the cost, not the signs
/** Rows of the bake, at the centre and well out on each side of the waterline. */
const LAND_J = 8;
const NEAR_J = 34;
const OFF_J = 56;
const I = 32;
const ch = (bake: { shore: Float32Array }, j: number, c: number): number =>
  bake.shore[(j * SIZE + I) * 4 + c]!;
const tch = (bake: { travel: Float32Array }, j: number, c: number): number =>
  bake.travel[(j * SIZE + I) * 4 + c]!;

describe('coastInWindow - the re-bake gate', () => {
  it('wants both land and water in the window', () => {
    expect(coastInWindow(planarBeach(64, EXTENT, 0, 0), -2).hasCoast).toBe(true);
    // All sea: the waterline 2 km below the window, so nothing inside it can break.
    expect(coastInWindow(planarBeach(64, EXTENT, 0, 0, 0.08, EXTENT), -2).hasCoast).toBe(
      false
    );
    // All land: the waterline 2 km above it - inland hills have no surf either.
    expect(coastInWindow(planarBeach(64, EXTENT, 0, 0, 0.08, -EXTENT), -2).hasCoast).toBe(
      false
    );
  });

  it('ignores a shore too flat to be a coast', () => {
    // 25 cm of relief across 2 km: every shader gate would reject the result, so the
    // gate must not pay for the bake at all.
    expect(coastInWindow(planarBeach(64, EXTENT, 0, 0, 0.00025), -2).hasCoast).toBe(false);
  });

  it('reports the extremes it decided from', () => {
    const c = coastInWindow(planarBeach(64, EXTENT, 0, 0), -2);
    expect(c.minDepthM).toBeLessThan(-80); // inland rises ~82 m above the sea line
    expect(c.maxDepthM).toBeGreaterThan(80); // and 82 m of water lies offshore
  });
});

describe('bakeShore - the two fields', () => {
  const win = planarBeach(128, EXTENT, 1234.5, -5678.25);
  const bake = bakeShore(win, SIZE);

  it('bakes the height channel in the window it was asked for', () => {
    // A frame error cannot survive an off-origin centre and an off-centre texel.
    for (const [i, j] of [
      [3, 61],
      [31, 33],
      [60, 4]
    ] as [number, number][]) {
      const [x, z] = texelWorld(win, SIZE, i, j);
      const expected = -depthAt(win, x, z);
      expect(bake.shore[(j * SIZE + i) * 4]!).toBeCloseTo(expected, 1);
    }
  });

  it('puts positive signed distance offshore and negative on land', () => {
    expect(ch(bake, OFF_J, 1)).toBeGreaterThan(300); // ~816 m out, in metres
    expect(ch(bake, LAND_J, 1)).toBeLessThan(-300);
    expect(ch(bake, NEAR_J, 1)).toBeGreaterThan(0);
  });

  it('gives a straight coast a unit gradient that points offshore', () => {
    const gx = ch(bake, NEAR_J, 2)!;
    const gz = ch(bake, NEAR_J, 3)!;
    const len = Math.hypot(gx, gz);
    expect(len).toBeGreaterThan(0.85); // the smoothing passes may shave a little
    expect(len).toBeLessThan(1.15);
    expect(gz).toBeGreaterThan(0.9); // sdf grows seaward (+Z here), so the front normal
    expect(Math.abs(gx)).toBeLessThan(0.1); // does not tilt along a straight shore
  });

  it('runs travel time positive offshore, negative on land, and up with distance', () => {
    const near = tch(bake, NEAR_J, 0);
    const far = tch(bake, OFF_J, 0);
    expect(near).toBeGreaterThan(0);
    expect(far).toBeGreaterThan(near); // a front needs longer to come further in
    expect(tch(bake, LAND_J, 0)).toBeLessThan(0); // the negative half keeps the phase continuous
  });

  it('reports a positive shoaling factor where the swell still arrives', () => {
    // ~1.0 in water deep enough to carry the swell, and it rises toward the surge zone.
    expect(tch(bake, OFF_J, 3)).toBeGreaterThan(0.8);
    expect(tch(bake, NEAR_J, 3)).toBeGreaterThan(0.8);
  });

  it('is deterministic for the same window', () => {
    const again = bakeShore(win, SIZE);
    expect(Array.from(again.shore)).toEqual(Array.from(bake.shore));
    expect(Array.from(again.travel)).toEqual(Array.from(bake.travel));
  });
});

describe('packShore - the bytes the textures hold', () => {
  const win = planarBeach(128, EXTENT, 1234.5, -5678.25);
  const bake = bakeShore(win, SIZE);
  const packed = packShore(bake);

  it('round-trips the shore field through half-float bits', () => {
    // Half has an 11-bit mantissa, so the test is relative: the values reach hundreds of
    // metres (signed distance) and one part in a thousand is 0.5 m, far under a texel.
    for (let k = 0; k < bake.shore.length; k += 977) {
      const v = bake.shore[k]!;
      expect(Math.abs(halfToFloat(packed.shore[k]!) - v)).toBeLessThan(
        Math.max(0.02, Math.abs(v) * 0.002)
      );
    }
  });

  it('divides tau by the shader constant and leaves the other channels alone', () => {
    const k = (OFF_J * SIZE + I) * 4;
    const tau = bake.travel[k]!;
    // 1 % of tau is the bound half-floats actually give here (the stored value is tau/8,
    // so its quantum is 8 * 2^-10 * tau/8); in phase terms that is ~0.07 rad.
    expect(Math.abs(halfToFloat(packed.travel[k]!) * SHORE_TRAVEL_SCALE - tau)).toBeLessThan(
      Math.max(0.02, Math.abs(tau) * 0.01)
    );
    for (const c of [1, 2, 3]) {
      expect(halfToFloat(packed.travel[k + c]!)).toBeCloseTo(bake.travel[k + c]!, 3);
    }
  });

  it('emits exactly two textures of RGBA16F bytes', () => {
    expect(packed.shore.length).toBe(SIZE * SIZE * 4);
    expect(packed.travel.length).toBe(SIZE * SIZE * 4);
  });
});
