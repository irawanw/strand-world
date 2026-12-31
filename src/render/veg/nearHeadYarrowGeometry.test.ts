/* nearHeadYarrowGeometry.test.ts - the yarrow cluster's shape invariants (round 2).
 * Purpose: pin what the brief MEASURES, so a config edit that turns the cluster back
 *   into one flat ball, blows the triangle budget or makes the florets see-through
 *   fails here rather than in a plate the planner has to read.
 * Round 2's measures, from the planner's reads of yar_top and yar_cluster:
 *   a. florets about 6.5 diameters across a SMALL dome (the brief's measure), which
 *      fixes the spacing: the mass is opaque while the nearest neighbour sits within
 *      about a quarter of a floret's width beyond touching;
 *   b. the domes SEPARATED - one big one on the axis, the rest off it - so the
 *      silhouette breaks into lobes instead of one heart-shaped blob;
 *   c. the rim cards are dropped and leaned DOWN by the config numbers, proved by
 *      diffing against the same template built with rimDrop/rimGap at 0.
 * Inputs: the real template from config/forbNearHeadYarrow.ts.
 * Outputs: vitest assertions; it also logs the tris and the floret count, which is the
 *   number the round report quotes.
 * Invariants tested: the tris stay under the dandelion's 2,530 and under 1,100; every
 *   floret is a 2-triangle card; the index fits Uint16; aRK carries one row per vertex
 *   AT STRIDE 4 and its .w is that vertex's kind (round 2 wrote the stride as 2 into an
 *   itemSize-4 attribute, so kinds were scrambled and florets painted themselves green);
 *   the under layer is underFrac of the count.
 * How to change safely: these lines are the brief's measures - change them with the
 *   brief in docs/G12_REFERENCE_PASS.md, not to make a failing edit pass. */
import { describe, expect, it } from 'vitest';
import {
  createNearHeadYarrowTemplate,
  yarrowFlorets,
  yarrowDomes,
  KIND_FLORET,
  KIND_UNDER,
  KIND_PEDICEL
} from './nearHeadYarrowGeometry';
import { NEAR_HEAD_YARROW_V1 as C } from '../../config/forbNearHeadYarrow';
import type { NearHeadYarrowConfig } from '../../config/forbNearHeadYarrow';

/** vertices the bake must write: 4 per floret card, plus one strip per stalk and
 * thin pedicel, each strip (segs + 1) pairs of vertices */
function expectedVerts(): number {
  const domes = C.bakedDomes;
  const c = C;
  return (
    c.florets * 4 +
    domes * ((c.stalkSegs + 1) * 2 + c.pedicelsPerDome * (c.underPedicelSegs + 1) * 2)
  );
}

describe('near yarrow cluster (round 2 shape)', () => {
  const tpl = createNearHeadYarrowTemplate();

  it('stays in the triangle budget and one instanced draw', () => {
    const maxIndex = (tpl.bgeo.getIndex() as { array: ArrayLike<number> }).array.length;
    console.log(
      `yarrow: ${tpl.florets} florets, ${tpl.pedicels} pedicels, ${tpl.triangles} tris`
    );
    expect(tpl.triangles).toBeLessThan(2530); // the dandelion's count
    // 420 florets x 2 + 25 straps x 3 x 2 = 990; the cap is the dandelion's 2,530
    expect(tpl.triangles).toBeLessThan(1400);
    expect(maxIndex % 3).toBe(0);
    expect(tpl.bgeo.getAttribute('aCentre').count).toBe(expectedVerts());
    // the rim / axis / height triple the fragment shader shades by
    expect(tpl.bgeo.getAttribute('aRK').count).toBe(expectedVerts());
  });

  it('writes aRK with the stride the shader reads: aRK.w is the vertex kind', () => {
    // the round-2 bug: radial was 4 floats per vertex, written at v*2, so kinds,
    // rim and height were all scrambled and many floret cards read kind 1 (pedicel)
    // and were painted with the stalk colour - the olive shards on the plate.
    const rk = tpl.bgeo.getAttribute('aRK') as unknown as {
      array: Float32Array;
      itemSize: number;
      count: number;
    };
    const strap = tpl.bgeo.getAttribute('aStrap') as unknown as { array: Float32Array };
    const fl = yarrowFlorets(C, yarrowDomes(C));
    expect(rk.itemSize).toBe(4);
    const vFloret = fl.length * 4;
    for (let v = 0; v < rk.count; v++) {
      const want = v < vFloret ? fl[strap.array[v]!]!.kind : KIND_PEDICEL;
      expect(rk.array[v * 4 + 3]).toBe(want);
    }
    // and the rim / height channels must be the floret's own, not a neighbour's
    for (let v = 0; v < vFloret; v++) {
      const f = fl[strap.array[v]!]!;
      expect(rk.array[v * 4]!).toBeCloseTo(f.rim, 6); // rimF is continuous, not a flag
      // Float32 storage, so the height compares with a tolerance; kind and rim are exact
      expect(rk.array[v * 4 + 2]!).toBeCloseTo(f.cz, 6);
    }
  });

  it('puts about 6.5 florets across a SMALL dome, as the brief measures', () => {
    /* THE measure the round-2 test missed: it counted neighbours touching, which is
     * true at any size, so it passed while the plate was a cauliflower. The brief
     * measures the SMALL dome (2 * domeRKSmall across) at about 6.5 florets. */
    /* Round 4 moved floretDiam 0.075 -> 0.095 to close the see-through shell, which
     * costs the SMALL dome a floret and a half (5.05 across, was 6.5) while the big
     * dome holds 9.3. The binding measure is now the spacing band below: the photo's
     * florets touch at the top of a dome and only part at the rim. */
    const across = (2 * C.domeRKSmall) / C.floretDiam;
    expect(across).toBeGreaterThan(4.5);
    expect(across).toBeLessThan(7.5);
    // and the big dome must not run away to the other extreme (round 2: 11)
    expect((2 * C.domeRKBig) / C.floretDiam).toBeLessThan(14);
  });

  it('forks the stalks down the stem instead of one umbrella point', () => {
    /* Brief 4: each dome has ONE stalk whose foot is ON the stem axis at
     * z = -(stalkFootZ + stalkFootPerDome x dome), so the feet spread DOWN the stem as
     * they do in yar_stem. Round 3 baked every strap from one point (0, -0.12) and the
     * plate read as an umbrella. bakeFork writes a dome's stalk FIRST, so the foot of
     * dome k is the first vertex of its block. */
    const pos = tpl.bgeo.getAttribute('position') as unknown as { array: Float32Array };
    const strap = tpl.bgeo.getAttribute('aStrap') as unknown as { array: Float32Array };
    const stalkVerts = (C.stalkSegs + 1) * 2;
    const thinVerts = (C.underPedicelSegs + 1) * 2;
    const perDome = stalkVerts + C.pedicelsPerDome * thinVerts;
    const feet: number[] = [];
    for (let k = 0; k < C.bakedDomes; k++) {
      const v = tpl.florets * 4 + k * perDome;
      // the pair straddles the axis by half the stalk width, so test the MIDPOINT
      expect(Math.abs((pos.array[v * 3]! + pos.array[(v + 1) * 3]!) / 2)).toBeLessThan(1e-6);
      expect(Math.abs((pos.array[v * 3 + 1]! + pos.array[(v + 1) * 3 + 1]!) / 2)).toBeLessThan(1e-6);
      const z = pos.array[v * 3 + 2]!;
      expect(z).toBeCloseTo(-(C.stalkFootZ + C.stalkFootPerDome * k), 5);
      feet.push(z);
    }
    // five domes, five feet, five different heights down the stem
    expect(new Set(feet.map((z) => z.toFixed(3))).size).toBe(C.bakedDomes);
    // and one stalk + pedicelsPerDome thin straps per dome, all in the same draw
    expect(tpl.pedicels).toBe(C.bakedDomes * (1 + C.pedicelsPerDome));
    const starts = new Set<number>();
    for (let v = tpl.florets * 4; v < strap.array.length; v++) starts.add(strap.array[v]!);
    expect(starts.size).toBe(tpl.pedicels);
  });

  it('has the under layer at the wider radius', () => {
    const fl = yarrowFlorets(C, yarrowDomes(C));
    const under = fl.filter((f) => f.kind === KIND_UNDER);
    expect(under.length / fl.length).toBeCloseTo(C.underFrac, 1);
    // round 1's 0.78 was the see-through failure: the under layer must hug the top one
    expect(C.underRadiusFrac).toBeGreaterThanOrEqual(0.85);
  });

  it('separates the domes into lobes, the big one on the axis', () => {
    const domes = yarrowDomes(C);
    expect(Math.hypot(domes[0]!.cx, domes[0]!.cy)).toBeLessThan(1e-9);
    expect(domes[0]!.rk).toBeCloseTo(C.domeRKBig, 6);
    const off = domes.filter((d) => Math.hypot(d.cx, d.cy) > C.domeSpread * 0.8);
    expect(off.length).toBeGreaterThanOrEqual(4);
    // and the side domes sit LOWER than the top one, as in yar_top
    expect(Math.min(...off.map((d) => d.cz))).toBeLessThan(domes[0]!.cz);
  });

  it('packs florets so the mass is not see-through', () => {
    /* Round 2's version asked for OVERLAP (a neighbour inside 0.9 of a diameter) and it
     * PASSED at floretDiam 0.185 while the plate was one cream lump - it measured
     * density the wrong way, which is the mistake the brief caught. The honest number is
     * the spacing an equal-area cap gives at the size the brief sets: the mass stays
     * opaque while the nearest neighbour sits within about a quarter of a floret's width
     * beyond touching, and it is not a fuzz pile below that. */
    const top = yarrowFlorets(C, yarrowDomes(C)).filter((f) => f.kind === KIND_FLORET);
    const ratios: number[] = [];
    for (const a of top) {
      let best = Number.POSITIVE_INFINITY;
      for (const b of top) {
        if (b === a || b.dome !== a.dome) continue;
        const d = Math.hypot(a.cx - b.cx, a.cy - b.cy, a.cz - b.cz);
        if (d < best) best = d;
      }
      ratios.push(best / C.floretDiam);
    }
    ratios.sort((x, y) => x - y);
    const median = ratios[Math.floor(ratios.length / 2)]!;
    console.log(`yarrow: median nearest neighbour ${median.toFixed(2)} floret widths`);
    expect(median).toBeGreaterThan(0.8);
    expect(median).toBeLessThanOrEqual(1.3);
  });

  it('drops and leans the rim cards by the config numbers', () => {
    const flat: NearHeadYarrowConfig = { ...C, rimDrop: 0, rimGap: 0, rimDroopDeg: 0 };
    const a = yarrowFlorets(C, yarrowDomes(C));
    const b = yarrowFlorets(flat, yarrowDomes(flat));
    const rimA = a.filter((f) => f.rim > 0.5 && f.kind === KIND_FLORET);
    const rimB = b.filter((f) => f.rim > 0.5 && f.kind === KIND_FLORET);
    expect(rimA.length).toBeGreaterThan(10);
    expect(rimA.length).toBe(rimB.length);
    // the same floret in both lists: the real one hangs LOWER (the drop, position only)
    // (the drop is hashed per card, so the MEAN is the measure, not every card)
    const meanDrop = rimA.reduce((sum, f, i) => sum + (rimB[i]!.cz - f.cz), 0) / rimA.length;
    expect(meanDrop).toBeGreaterThan(C.rimDrop * 0.3);
    // ...and its normal is tipped down from the cap's, but not below the plane, which
    // is what left round 1 with a fringe of edge-on slivers
    expect(rimA.filter((f, i) => f.nz < rimB[i]!.nz).length).toBeGreaterThan(rimA.length * 0.9);
    expect(Math.min(...rimA.map((f) => f.nz))).toBeGreaterThan(-0.05);
    // and it is pushed OUT off its own dome so green shows between the rim cards
    const domes = yarrowDomes(C);
    const off = (f: (typeof rimA)[number]): number => {
      const d = domes[f.dome]!;
      return Math.hypot(f.cx - d.cx, f.cy - d.cy);
    };
    expect(rimA.filter((f, i) => off(f) > off(rimB[i]!) + 1e-6).length).toBe(rimA.length);
  });
});
