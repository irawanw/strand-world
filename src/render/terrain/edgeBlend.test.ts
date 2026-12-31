/* edgeBlend.test.ts - the binary rim rule (P2.0b1): +1 only on an edge whose
 * neighbour cell is covered by a one-level-coarser drawn node, -1 on every other
 * edge. Wrong in the +1 direction leaves the ring crease (the fine rim keeps its
 * own channel while the coarse neighbour shades the parent-step field); wrong in
 * the -1 direction lets the per-node morph ramp move an edge that its neighbour
 * does not move, which is the same crease seen from the other side, and blending
 * everywhere paints the coarse field along every border - the tile grid. */
import { describe, expect, it } from 'vitest';
import { edgeBlendFor } from './edgeBlend';
import { LOD_V1 } from '../../config/terrain';
import type { LodNode } from './quadtree';

function node(level: number, ix: number, iz: number): LodNode {
  const size = LOD_V1.worldSizeM / 2 ** level;
  return { level, x: ix * size, z: iz * size, size, morph: 0, dist: 0 };
}

describe('edgeBlendFor', () => {
  it('+1 on the edge whose neighbour is the one-level-coarser cell', () => {
    // (6/0/0), every sibling drawn except north, where the partition stops at
    // level 5: the coarser cell covering that cell is (5/0/-1) - the FLOOR of
    // half the neighbour index, since level-6 cell (0,-1) lies inside level-5
    // cell (0,-1). Using nx/2 looked up (0,-0.5), which is never drawn, so the
    // +1 silently never fired and the ring crease stayed.
    const index = new Set(['6/0/0', '6/-1/0', '6/1/0', '6/0/1', '5/0/-1']);
    expect(edgeBlendFor(node(6, 0, 0), index)).toEqual([0, 0, 1, 0].map((v) => (v === 0 ? -1 : v)));
  });

  it('-1 on every edge of a fully refined node', () => {
    // shading these rims from zw would paint the coarse field along a border
    // that already agrees - the tile grid the fix exists to remove
    const index = new Set(['6/0/0', '6/-1/0', '6/1/0', '6/0/-1', '6/0/1']);
    expect(edgeBlendFor(node(6, 0, 0), index)).toEqual([-1, -1, -1, -1]);
  });

  it('-1 on an edge facing finer children', () => {
    // the finer rim blends onto THIS node's own channel, so ours must not move
    const index = new Set(['5/2/-1', '6/3/-2', '6/3/-1']);
    expect(edgeBlendFor(node(5, 2, -1), index)).toEqual([-1, -1, -1, -1]);
  });

  it('-1 on the world border, where nothing is drawn beside the edge', () => {
    expect(edgeBlendFor(node(6, 0, 0), new Set(['6/0/0']))).toEqual([-1, -1, -1, -1]);
  });

  it('the root has no coarse-facing edge', () => {
    const index = new Set(['0/-0.5/-0.5', '1/-1/-1', '1/0/-1', '1/-1/0', '1/0/0']);
    expect(edgeBlendFor(node(0, -0.5, -0.5), index)).toEqual([-1, -1, -1, -1]);
  });
});
