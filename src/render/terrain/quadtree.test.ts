/* quadtree.test.ts - P1.4a acceptance: the LOD partition is complete and
 * disjoint, morph ramps hit 0/1 at the right distances, the morphed vertex
 * lattice never stretches a triangle edge beyond 3x its spacing (the
 * "lines never stretch" criterion), and traversal is deterministic. */
import { describe, expect, it } from 'vitest';
import {
  GRID,
  morphCoord,
  morphFactor,
  traverse,
  type LodNode,
  type LodOptions
} from './quadtree';
const OPTS: LodOptions = { worldSizeM: 16384, minSizeM: 64, k: 1.6 };

describe('morphFactor', () => {
  it('is 0 at the split distance and 1 one split further', () => {
    expect(morphFactor(3 * 128, 128, 3)).toBe(0);
    expect(morphFactor(6 * 128, 128, 3)).toBe(1);
    expect(morphFactor(4.5 * 128, 128, 3)).toBeCloseTo(0.5);
    expect(morphFactor(0, 128, 3)).toBe(0); // never negative
    expect(morphFactor(1e9, 128, 3)).toBe(1); // never over 1
  });
});

describe('morphCoord', () => {
  it('snaps odd vertices onto the even lattice at t=1', () => {
    for (let i = 0; i < GRID; i++) {
      expect(morphCoord(i, 0)).toBe(i);
      if (i % 2 === 0) expect(morphCoord(i, 1)).toBe(i);
      else expect(Math.abs(morphCoord(i, 1) - (i + 1))).toBeLessThan(1e-9);
    }
  });

  it('keeps every morphed lattice gap at most 2x, so edges stay under 3x', () => {
    // JS rounds .5 up, so odd vertices snap to i+1; the doubled gap sits at
    // the even side. A triangle edge spans one such gap per axis:
    // max edge = 2·√2 = 2.83 < 3 spacings.
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      let maxGap = 0;
      let prev = morphCoord(0, t);
      for (let i = 1; i < GRID; i++) {
        const c = morphCoord(i, t);
        maxGap = Math.max(maxGap, c - prev);
        prev = c;
      }
      expect(maxGap).toBeLessThanOrEqual(2);
      expect(maxGap * Math.SQRT2).toBeLessThan(3);
    }
  });
});

describe('traverse', () => {
  it('partitions the world: every probe lands in exactly one node', () => {
    const nodes = traverse(321, -87, OPTS);
    const probes: [number, number][] = [
      [0, 0],
      [321, -87],
      [-8190, 8190],
      [8191, -8191],
      [4000, 4000],
      [-777, 123]
    ];
    for (const [px, pz] of probes) {
      const hits = nodes.filter((n) => px >= n.x && px < n.x + n.size && pz >= n.z && pz < n.z + n.size);
      expect(hits).toHaveLength(1);
    }
  });

  it('respects budgets and the min size', () => {
    for (const [cx, cz] of [
      [0, 0],
      [7000, -7000],
      [-4000, 500]
    ] as [number, number][]) {
      const nodes = traverse(cx, cz, OPTS);
      expect(nodes.length).toBeLessThan(400); // draw-call budget
      for (const n of nodes) expect(n.size).toBeGreaterThanOrEqual(OPTS.minSizeM);
    }
  });

  it('gives finer nodes near the camera and coarse rings far away', () => {
    const nodes = traverse(0, 0, OPTS);
    const near = nodes.filter((n) => n.dist < 1000);
    const far = nodes.filter((n) => n.dist > 9000);
    expect(Math.max(...near.map((n) => n.size))).toBeLessThan(Math.min(...far.map((n) => n.size)));
    expect(Math.min(...near.map((n) => n.size))).toBe(OPTS.minSizeM);
  });

  it('is deterministic for identical inputs', () => {
    const a = traverse(123, 456, OPTS);
    const b = traverse(123, 456, OPTS);
    expect(a).toEqual(b);
  });
});

/* P1.6b hole guard: the drawn set may only contain nodes whose chunk data is
 * already on the GPU, and must still cover the world exactly. Before this, a
 * quadrant refined as soon as its children were *requested*, so the ground
 * under the player was empty for a few frames on every LOD switch. */
describe('traverse with streaming state', () => {
  const area = (nodes: { size: number }[]): number =>
    nodes.reduce((s, n) => s + n.size * n.size, 0);
  const keyOf = (n: { level: number; x: number; z: number; size: number }): string =>
    `${n.level}/${n.x / n.size}/${n.z / n.size}`;

  it('holds the whole world at the root while nothing is streamed', () => {
    const out: LodNode[] = [];
    const next: LodNode[] = [];
    traverse(0, 0, OPTS, out, next, () => false);
    expect(out.map((n) => n.level)).toEqual([0]);
    expect(out[0]!.size).toBe(OPTS.worldSizeM);
    expect(next).toHaveLength(4); // the root's children are what we want next
    expect(next.every((n) => n.level === 1)).toBe(true);
    expect(area(out)).toBe(OPTS.worldSizeM * OPTS.worldSizeM);
  });

  it('refines only quadrants whose four children are all resident', () => {
    // level 1 resident everywhere; level 2 resident only in the +X +Z quadrant
    const isStreamed = (level: number, x: number, z: number): boolean =>
      level <= 1 || (level === 2 && x >= 0 && z >= 0);
    const out: LodNode[] = [];
    const next: LodNode[] = [];
    traverse(0, 0, OPTS, out, next, isStreamed);
    // the resident quadrant refined to level 2, the other three hold at level 1
    expect(out.filter((n) => n.level === 2 && n.x >= 0 && n.z >= 0)).toHaveLength(4);
    expect(out.filter((n) => n.level === 1)).toHaveLength(3);
    expect(out.some((n) => n.level === 0)).toBe(false);
    expect(area(out)).toBe(OPTS.worldSizeM * OPTS.worldSizeM); // no hole, no overlap
    // every drawn node has its data resident ...
    expect(out.filter((n) => n.level > 0 && !isStreamed(n.level, n.x, n.z))).toHaveLength(0);
    // ... and the frontier only asks for chunks that are NOT resident and are
    // not already drawn (a resident one would double-draw, an unresident one
    // would open a hole).
    const drawnKeys = new Set(out.map(keyOf));
    expect(next.filter((n) => drawnKeys.has(keyOf(n)))).toHaveLength(0);
    expect(next.filter((n) => isStreamed(n.level, n.x, n.z))).toHaveLength(0);
    expect(next.some((n) => n.level === 2 && !(n.x >= 0 && n.z >= 0))).toBe(true);
  });

  it('never draws a deep node whose parent is missing', () => {
    // only one level-3 chunk exists; everything above it is still in flight
    const isStreamed = (level: number): boolean => level === 3;
    const out: LodNode[] = [];
    traverse(0, 0, OPTS, out, [], isStreamed);
    expect(out.map((n) => n.level)).toEqual([0]); // the root covers the world
    expect(area(out)).toBe(OPTS.worldSizeM * OPTS.worldSizeM);
  });

  it('partitions the world for every probe under a ragged streaming set', () => {
    // deterministic pseudo-random residency, half the chunks "missing"
    const isStreamed = (level: number, x: number, z: number, size: number): boolean => {
      if (level <= 1) return true;
      const ix = Math.round(x / size);
      const iz = Math.round(z / size);
      return hash2(ix, iz) % 5 > 1;
    };
    const out: LodNode[] = [];
    traverse(1234, -5678, OPTS, out, [], isStreamed);
    expect(area(out)).toBe(OPTS.worldSizeM * OPTS.worldSizeM);
    for (const [px, pz] of [
      [0, 0],
      [1234, -5678],
      [-8000, 8000],
      [7999, -7999],
      [500, 500]
    ] as [number, number][]) {
      const hits = out.filter(
        (n) => px >= n.x && px < n.x + n.size && pz >= n.z && pz < n.z + n.size
      );
      expect(hits).toHaveLength(1);
    }
  });
});

/** Cheap stable integer hash so the ragged test is deterministic. */
function hash2(a: number, b: number): number {
  let h = (a * 374761393 + b * 668265263) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  return Math.abs((h ^ (h >>> 16)) | 0);
}
