/* aliasing.test.ts - the tooth measure behind the P2.0b2b shot gate. A plane and
 * a constant slope must read zero (neither is a staircase); a one-cell zigzag
 * must read exactly its tooth height in metres; and the pixel figure the harness
 * gates (tools/shots.mjs ALIAS_MAX_PX) must scale with the focal length and
 * inversely with the 3D distance to the cell, which is the whole claim of a
 * screen-space gate. */
import { describe, expect, it } from 'vitest';
import { aliasingStats, cellZigzag, type AliasNode } from './aliasing';
import { GRID } from './quadtree';

const SIZE = 256; // a level-2 node: 4 m lattice
const STEP = SIZE / (GRID - 1);
const CAM: readonly [number, number] = [4 * SIZE, SIZE / 2];

/** GRID x GRID lattice in the uploaded RG32F layout (two floats per texel),
 * filled by f(x, z) in BOTH channels, metres: that is what a node whose parent
 * draws the same field looks like. */
function lattice(f: (x: number, z: number) => number): Float32Array {
  return latticeRG(f, f);
}

/** Same, with a different function in the parent channel: rgb = the three cuts
 * at the own step, a = what the parent lattice draws there (the real upload
 * layout, workers/terrainJob.ts). */
function latticeRG(
  own: (x: number, z: number) => number,
  parent: (x: number, z: number) => number
): Float32Array {
  const h = new Float32Array(GRID * GRID * 4);
  for (let j = 0; j < GRID; j++) {
    for (let i = 0; i < GRID; i++) {
      const k = (j * GRID + i) * 4;
      const o = own(i * STEP, j * STEP);
      h[k] = o;
      h[k + 1] = o;
      h[k + 2] = o;
      h[k + 3] = parent(i * STEP, j * STEP);
    }
  }
  return h;
}

/** A node at the world origin with the stats camera on it, so the cut blend is
 * evaluated at the same distance the metric projects with. */
function node(heights: Float32Array | null): AliasNode {
  return { level: 2, x: 0, z: 0, size: SIZE, heights, camX: CAM[0], camZ: CAM[1] };
}

/** Every other lattice column 3 m high: a one-cell staircase. */
const zigzag = lattice((x) => (Math.round(x / STEP) % 2 === 0 ? 0 : 3));

const stats = (heights: Float32Array, camX: number, focalPx: number, camY = 0) =>
  aliasingStats(7, [node(heights)], camX, camY, CAM[1], 3000, 8, focalPx);

describe('cellZigzag', () => {
  it('is zero on a plane and on a constant slope', () => {
    const flat = lattice(() => 12);
    const slope = lattice((x, z) => 0.3 * x - 2.1 * z + 5);
    for (let j = 1; j < GRID - 1; j += 7) {
      for (let i = 1; i < GRID - 1; i += 7) {
        expect(cellZigzag(flat, i, j, 4)).toBe(0);
        // the lattice is float32: a linear ramp survives to its rounding only
        expect(cellZigzag(slope, i, j, 4)).toBeLessThan(1e-4);
      }
    }
  });

  it('is the tooth height of a one-cell zigzag', () => {
    expect(cellZigzag(zigzag, 2, 2, 4)).toBeCloseTo(6, 6);
  });

});

describe('aliasingStats', () => {
  it('measures the staircase of the drawn lattice in metres', () => {
    const row = stats(zigzag, CAM[0], 1000).rows[0]!;
    expect(row.level).toBe(2);
    expect(row.stepM).toBeCloseTo(STEP, 6);
    expect(row.meanZigzagM).toBeCloseTo(6, 6);
    expect(row.maxZigzagM).toBeCloseTo(6, 6);
    expect(row.perCell).toBeCloseTo(6 / STEP, 3);
  });

  it('reads the tooth angle per pixel of focal length', () => {
    const near = stats(zigzag, CAM[0], 1000).rows[0]!;
    const halfFocal = stats(zigzag, CAM[0], 500).rows[0]!;
    expect(near.maxPx).toBeGreaterThan(0);
    expect(halfFocal.maxPx).toBeCloseTo(near.maxPx / 2, 6);
  });

  it('shrinks the tooth angle as the camera pulls back', () => {
    const near = stats(zigzag, CAM[0], 1000).rows[0]!;
    const far = stats(zigzag, 2 * CAM[0], 1000).rows[0]!;
    // the sampled cells are the same lattice cells, so doubling the camera's x
    // more than doubles the distance to every one of them
    expect(far.maxPx).toBeLessThan(near.maxPx / 2);
  });

  it('sees no staircase on flat ground', () => {
    const s = stats(lattice(() => 7), CAM[0], 1000);
    expect(s.rows[0]!.maxZigzagM).toBe(0);
    expect(s.worstPx).toBe(0);
  });

  it('measures the tooth angle from the 3D distance, not the plan distance', () => {
    // The camera directly above the node: the plan distance is a few metres and
    // floors at one cell, while the real one is 400 m. Gating on the plan
    // distance failed every flying pose (PT2: `side` at y 416, `top` at y 790)
    // on teeth of a few pixels' true screen size.
    const level = aliasingStats(7, [node(zigzag)], SIZE / 2, 0, SIZE / 2, 3000, 8, 1000);
    const above = aliasingStats(7, [node(zigzag)], SIZE / 2, 400, SIZE / 2, 3000, 8, 1000);
    expect(level.rows[0]!.maxPx).toBeGreaterThan(100);
    expect(above.rows[0]!.maxPx).toBeLessThan(level.rows[0]!.maxPx / 20);
  });

  it('skips unstreamed nodes and nodes outside the radius', () => {
    expect(stats(zigzag, CAM[0], 1000).rows.length).toBe(1);
    const far = { ...node(zigzag), x: 20_000, z: 20_000 };
    expect(aliasingStats(7, [far], 0, 0, 0, 1000, 8, 1000).rows).toHaveLength(0);
    expect(aliasingStats(7, [node(null)], CAM[0], 0, CAM[1], 4 * SIZE, 8, 1000).rows).toHaveLength(
      0
    );
  });
});
