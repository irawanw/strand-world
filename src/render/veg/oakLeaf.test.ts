/* oakLeaf.test.ts - the L7 near-leaf generator: the SHAPE, the stamp, and determinism.
 * Why: the leaf is built in the browser and judged in a screenshot, so what is pinned here
 *   is everything that can rot without a screenshot showing it: that the profile really has
 *   `lobes` ROUNDED lobes (the brief's 5-7 - a smooth blob renders perfectly too), that it
 *   is obovate (widest below the middle) and has a stalk; that the appended vertices carry
 *   the `aPart` the shader keys on - leave (1.25, 1.5) and the near leaves either get the
 *   card's stochastic shrink and dome normal (flat again) or become the ground mark; that a
 *   card quad yields ONE leaf, not two; that a leaf inherits its card's crown depth (the AO
 *   reads it); and that the same cards grow the same leaves twice (the repo's determinism
 *   rule - shots must be repeatable).
 * Not tested: how it LOOKS - `tools/oak_lab_shots.sh <tag> --pair` on `leaf`/`trunkUp`,
 *   against refs 6/7 in ~/voxel_3js/strand_refs/oak_1115. */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { OAK_LAB_LEAF } from '../../config/oakLab';
import { appendOakLeaves, halfWidth } from './oakLeaf';

const O = OAK_LAB_LEAF;

/** Local maxima of the half-width profile: the lobes. */
function lobeCount(o: typeof O): number {
  let n = 0;
  const N = 600;
  for (let i = 1; i < N - 1; i++) {
    const t = i / N;
    if (halfWidth(t, o) > halfWidth(t - 1 / N, o) && halfWidth(t, o) >= halfWidth(t + 1 / N, o) &&
      halfWidth(t, o) > 0.08) n++;
  }
  return n;
}

/** One leaf card: a 0.12 x 0.16 quad, split into two triangles, with the hero attributes. */
/** `n` leaf cards, each a 0.12 x 0.16 quad, laid out a metre apart along x. */
function oneCardTree(n = 1): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array([0, 0, 0, 0.12, 0, 0, 0.12, 0.16, 0, 0, 0.16, 0]);
  const nrm = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
  const uv = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
  const part = new Float32Array([1, 1, 1, 1]);
  const depth = new Float32Array([0.8, 0.8, 0.8, 0.8]);
  const rank = new Float32Array([0.2, 0.2, 0.2, 0.2]);
  const height = new Float32Array([5, 5, 5, 5]);
  const bark = new Float32Array([0.4, 0.35, 0.3, 0.4, 0.35, 0.3, 0.4, 0.35, 0.3, 0.4, 0.35, 0.3]);
  const leafC = new Float32Array([0.06, 0.08, 0, 0.06, 0.08, 0, 0.06, 0.08, 0, 0.06, 0.08, 0]);
  const many = (src: Float32Array, item: number, shift: number): Float32Array => {
    const out = new Float32Array(src.length * n);
    for (let c = 0; c < n; c++) for (let i = 0; i < src.length; i++) out[c * src.length + i] = src[i]! + (i % 3 === 0 ? c * shift : 0);
    return out;
  };
  const idx: number[] = [];
  for (let c = 0; c < n; c++) idx.push(4 * c, 4 * c + 1, 4 * c + 2, 4 * c, 4 * c + 2, 4 * c + 3);
  g.setAttribute('position', new THREE.BufferAttribute(many(pos, 3, 1), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(many(nrm, 3, 0), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(many(uv, 2, 0), 2));
  g.setAttribute('aPart', new THREE.BufferAttribute(many(part, 1, 0), 1));
  g.setAttribute('aDepth', new THREE.BufferAttribute(many(depth, 1, 0), 1));
  g.setAttribute('aRank', new THREE.BufferAttribute(many(rank, 1, 0), 1));
  g.setAttribute('aHeight', new THREE.BufferAttribute(many(height, 1, 0), 1));
  g.setAttribute('aBark', new THREE.BufferAttribute(many(bark, 3, 0), 3));
  g.setAttribute('aLeafC', new THREE.BufferAttribute(many(leafC, 3, 1), 3));
  g.setIndex(idx);
  return g;
}

describe('the procedural oak leaf (OAK1-L7)', () => {
  it('has the brief 5-7 rounded lobes, an obovate profile and a stalk', () => {
    // The envelope eats the two end lobes (an oak's first and last lobes ARE small), so
    // the count that matters is the one you can see: 5-7, and within one of the row.
    const lobes = lobeCount(O);
    expect(lobes).toBeGreaterThanOrEqual(5);
    expect(lobes).toBeLessThanOrEqual(7);
    expect(lobes).toBeGreaterThanOrEqual(O.lobes - 1);
    let best = 0, bestT = 0;
    for (let i = 1; i < 200; i++) {
      const w = halfWidth(i / 200, O);
      if (w > best) { best = w; bestT = i / 200; }
    }
    expect(bestT).toBeGreaterThan(0.3);   // widest below the middle: the oak silhouette
    expect(bestT).toBeLessThan(0.62);
    expect(halfWidth(1, O)).toBeLessThan(best * 0.25); // and it closes to a short point
    expect(halfWidth(-0.1, O)).toBeGreaterThan(0);     // the stalk exists...
    expect(halfWidth(-0.1, O)).toBeLessThan(best * 0.2); // ...and it is thin
    // The sinuses pinch but never to zero: a leaf with a zero-width waist is two shapes.
    let min = 1;
    // The middle band only: near the tip the envelope collapses the width anyway.
    for (let i = 30; i < 150; i++) min = Math.min(min, halfWidth(i / 200, O) / best);
    expect(min).toBeGreaterThan(0.2);
  });

  it('stamps the near leaves with the aPart the shader keys on, inside (1.25, 1.5)', () => {
    expect(O.part).toBe(1); // the leaf shading path, the card's own terms
    expect(O.rankFlag).toBeLessThan(0); // aRank < 0 is what the vertex shader keys on
    const g = oneCardTree();
    const r = appendOakLeaves(g, O);
    expect(r.cards).toBe(1);       // one quad = ONE card, not one per triangle
    expect(r.leaves).toBe(O.cluster); // and a card is a CLUSTER, so it grows a spray
    expect(r.tris).toBeGreaterThan(8);
    expect(r.cardH).toBeCloseTo(0.16, 3); // the LONG SIDE of a 0.12 x 0.16 quad, not its diagonal
    const part = g.getAttribute('aPart') as THREE.BufferAttribute;
    expect(part.getX(0)).toBe(1);  // the card is still a card
    // Float32 storage, so the stamp is compared with a tolerance, not bitwise.
    for (let i = 4; i < part.count; i++) expect(part.getX(i)!).toBeCloseTo(O.part, 5);
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    const nrm = g.getAttribute('normal') as THREE.BufferAttribute;
    for (let i = 4; i < pos.count; i++) {
      expect(Number.isFinite(pos.getX(i)!)).toBe(true);
      expect(Math.hypot(pos.getX(i)!, pos.getY(i)!, pos.getZ(i)!)).toBeLessThan(2);
      const len = Math.hypot(nrm.getX(i)!, nrm.getY(i)!, nrm.getZ(i)!);
      expect(len).toBeGreaterThan(0.9); // unit-ish: a degenerate normal shades as black
      expect(len).toBeLessThan(1.1);
    }
    // A real leaf is not flat: the crease and the curl must push verts out of the card plane.
    let spread = 0;
    for (let i = 4; i < pos.count; i++) spread = Math.max(spread, Math.abs(pos.getZ(i)!));
    expect(spread).toBeGreaterThan(0.0005);
    // The card that GREW leaves is marked (aBark.x = 1): the fragment fades exactly that
    // card out as its leaves fade in, and every unmarked card keeps drawing - the unmarked
    // ones fading too is what thinned the crown to bare twigs inside the band.
    const barkA = g.getAttribute('aBark') as THREE.BufferAttribute;
    for (let i = 0; i < 4; i++) expect(barkA.getX(i)!).toBe(1);
    // It inherits the card's crown depth (the leaf AO reads it) and its leaf centre.
    const depth = g.getAttribute('aDepth') as THREE.BufferAttribute;
    expect(depth.getX(6)).toBeCloseTo(0.8, 6);
    const leafC = g.getAttribute('aLeafC') as THREE.BufferAttribute;
    expect(leafC.getX(6)).toBeCloseTo(0.06, 6);
  });

  it('sprays a cluster around its card and samples the crown by stride, not prefix', () => {
    const g = oneCardTree(6);
    const r = appendOakLeaves(g, { ...O, maxLeaves: 3, cluster: 1 });
    expect(r.cards).toBe(6);
    expect(r.leaves).toBe(3); // stride 2 over 6 cards: every other card, so all crown sides
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    const leafC = g.getAttribute('aLeafC') as THREE.BufferAttribute;
    for (let i = 4 * 6; i < pos.count; i++) {
      // A leaf stays on its own card: within a leaf length of the card centre it carries.
      const d = Math.hypot(pos.getX(i)! - leafC.getX(i)!, pos.getY(i)! - leafC.getY(i)!, pos.getZ(i)! - leafC.getZ(i)!);
      expect(d).toBeLessThan(O.leafM * (1 + O.sizeJitter) + O.spread * 0.2 + 0.02);
    }
    const keptX = new Set<number>();
    for (let i = 4 * 6; i < pos.count; i++) keptX.add(Math.round(leafC.getX(i)!));
    expect(keptX.size).toBe(3); // three DIFFERENT cards, not three leaves on one
    const barkA = g.getAttribute('aBark') as THREE.BufferAttribute;
    let marked = 0;
    for (let c = 0; c < 6; c++) if (barkA.getX(4 * c)! > 0.5) marked++;
    expect(marked).toBe(r.leaves); // marked cards == cards that grew leaves, never more
  });

  it('is deterministic, and the depth filter really is the twig-end filter', () => {
    const a = oneCardTree(), b = oneCardTree();
    expect(appendOakLeaves(a, O)).toEqual(appendOakLeaves(b, O));
    expect((a.getAttribute('position') as THREE.BufferAttribute).array)
      .toEqual((b.getAttribute('position') as THREE.BufferAttribute).array);
    const deep = oneCardTree();
    // interior, not shell: a BufferAttribute fills through its array. L10a sets the row's
    // depthMin to 0 (EVERY card is geometry now), so the filter is pinned with a row that has
    // one: the mechanism must still work for whoever narrows the shell again.
    (deep.getAttribute('aDepth') as THREE.BufferAttribute).array.fill(0.1);
    expect(appendOakLeaves(deep, { ...O, depthMin: 0.62 }).leaves).toBe(0);
  });
});
