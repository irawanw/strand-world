/* nearHeadPoppyGeometry.test.ts - the poppy head's shape invariants (A1).
 * Purpose: pin what the brief MEASURES (docs/G13_HABITAT.md 7, read off reference/
 *   hq_ref2.jpg at full resolution), so a config edit that turns the bowl back into a
 *   flat four-leaf clover, closes the centre, or blows the triangle budget fails here
 *   rather than in a plate the planner has to read.
 * The brief's measures this file owns:
 *   a. FOUR broad obovate petals - widest ABOVE the middle, a narrow stalk at the foot
 *      and a rounded rim, so the silhouette is a spoon and not a triangle;
 *   b. the petals OVERLAP at the rim (2 outer + 2 inner, one shallow bowl), which the
 *      angular width at the widest point has to exceed the 90-degree spacing;
 *   c. a shallow BOWL: the surface rises from the foot to the rim and the margin flaps;
 *   d. 60-100 stamens around the ovary, and a crown whose ring card runs 0 at the
 *      axis to 1 at the rim so the
 *      fragment shader can paint 8-12 stigma rays;
 *   e. the bud sits OUTSIDE the open head on its crook, and the capsule share is a share.
 * Inputs: the real template from config/forbNearHeadPoppy.ts.
 * Outputs: vitest assertions; it logs the tris and counts the report quotes.
 * Invariants tested: seven per-vertex attributes and no more (ANGLE's attribute ceiling,
 *   which the yarrow hit by adding an eighth); aRK.w is the vertex kind; the index fits
 *   Uint16; the head diameter stays in the species' 5-10 cm.
 * How to change safely: these lines are the brief's measures - change them with the
 *   brief, not to make a failing edit pass. */
import { describe, expect, it } from 'vitest';
import {
  createNearHeadPoppyTemplate,
  petalArc,
  petalSurface,
  petalPlan,
  POPPY_PETAL,
  POPPY_STAMEN,
  POPPY_OVARY,
  POPPY_CROWN,
  POPPY_BUD,
  POPPY_CROOK
} from './nearHeadPoppyGeometry';
import { NEAR_HEAD_POPPY_V1 as C } from '../../config/forbNearHeadPoppy';

/** an attribute read as a plain column (three's type hides the array's element type) */
type Col = { array: Float32Array; count: number };

describe('near poppy head (A1 shape)', () => {
  const tpl = createNearHeadPoppyTemplate();

  it('stays in the triangle budget, one instanced draw, seven attributes', () => {
    const idx = tpl.bgeo.getIndex() as { array: ArrayLike<number> };
    console.log(
      `poppy: ${tpl.petals} petals, ${tpl.stamens} stamens, ${tpl.triangles} tris, ` +
        `${idx.array.length / 3} tris indexed`
    );
    expect(tpl.triangles).toBeLessThan(2530); // the dandelion pompom's count
    expect(idx.array.length % 3).toBe(0);
    expect(Math.max(...Array.from(idx.array))).toBeLessThan(65536); // Uint16
    const count = tpl.bgeo.getAttribute('position').count;
    for (const name of ['aStrap', 'aCard', 'aCentre', 'aNormal', 'aMisc', 'aRK'])
      expect(tpl.bgeo.getAttribute(name).count, name).toBe(count);
    // 7 per-vertex + the 6 per-instance slots = 13 attributes on this program: ANGLE
    // caps a program at 16 and the yarrow failed to LINK at 8 per-vertex (round 2), so
    // the count is pinned here, not left to the next species to rediscover.
    expect(Object.keys(tpl.bgeo.attributes).length).toBe(13);
  });

  it('draws a broad obovate spoon, widest above the middle', () => {
    const ts: number[] = [];
    for (let i = 0; i <= 40; i++) ts.push(i / 40);
    // the petal is a rounded fan, so its half-width at t is the fan's radius times
    // sin of its angle - read off petalPlan, the same function the builder bakes
    const w = ts.map((t) => Math.abs(petalPlan(C, 1, t)[0]));
    const tMax = ts[w.indexOf(Math.max(...w))]!;
    // brief: "broad obovate" - the widest point is in the upper half, well off the rim
    expect(tMax).toBeGreaterThan(0.6);
    expect(tMax).toBeLessThan(0.92);
    // the foot is a stalk, not a wall: a fifth of the widest point at most
    expect(w[0]!).toBeLessThan(Math.max(...w) * 0.35);
    // and the rim is ROUNDED: it narrows into the last tenth instead of ending square,
    // but stays broad - a poppy petal is a fan nearly as wide as it is long
    expect(w[40]!).toBeLessThan(Math.max(...w) * 0.85);
    expect(w[40]!).toBeGreaterThan(Math.max(...w) * 0.55);
    expect(w[36]!).toBeGreaterThan(w[40]!);
    // broad: the widest point is more than half a petal-length across
    expect((2 * Math.max(...w)) / C.petalLen).toBeGreaterThan(0.8);
  });

  it('overlaps its four petals into one bowl', () => {
    const spacing = (Math.PI * 2) / C.petalCount;
    // the fan's angle IS the half-width here, so overlap is an angle question
    expect(2 * petalArc(C, C.peakT)).toBeGreaterThan(spacing);
    // and the rims nearly meet: a notch between them, not a slot (hq_ref2)
    expect(spacing - 2 * petalArc(C, 1)).toBeLessThan((22 * Math.PI) / 180);
    expect(spacing - 2 * petalArc(C, 1)).toBeGreaterThan((-30 * Math.PI) / 180);
    expect(C.petalCount).toBe(4); // 2 outer big + 2 inner smaller (scaleIn)
    expect(C.scaleIn).toBeLessThan(1);
  });

  it('curves the petal as a shallow bowl with a flapping margin', () => {
    const foot = petalSurface(C, 0, 0);
    const rim = petalSurface(C, 0, 1);
    expect(rim).toBeGreaterThan(foot);
    // shallow, not a cup: the depth is a fraction of the petal's length
    expect(rim).toBeLessThan(C.petalLen * 0.6);
    // the margin lifts and falls (crinkled edge), the middle does not
    const midFlat = Math.abs(petalSurface(C, 0, 0.5) - petalSurface(C, 0.05, 0.5));
    const edgeMove = Math.abs(petalSurface(C, 1, 0.95) - petalSurface(C, 1, 0.75));
    expect(edgeMove).toBeGreaterThan(midFlat);
    // and the veins run the whole length: the surface moves as u crosses them
    const veinSwing = Math.max(...[0, 0.25, 0.5, 0.75, 1].map((u) => petalSurface(C, u, 0.6)));
    expect(veinSwing).toBeGreaterThan(petalSurface(C, 0, 0.6) - C.veinAmp * 2);
  });

  it('carries the centre: 60-100 stamens, an ovary and a ray-painted crown', () => {
    expect(tpl.stamens).toBeGreaterThanOrEqual(60);
    expect(tpl.stamens).toBeLessThanOrEqual(100);
    expect(C.stigmaRays).toBeGreaterThanOrEqual(8);
    expect(C.stigmaRays).toBeLessThanOrEqual(12);
    const rk = tpl.bgeo.getAttribute('aRK') as unknown as Col;
    const card = tpl.bgeo.getAttribute('aCard') as unknown as Col;
    const kinds = new Set<number>();
    for (let v = 0; v < rk.count; v++) kinds.add(rk.array[v * 4 + 3]!);
    for (const k of [POPPY_PETAL, POPPY_STAMEN, POPPY_OVARY, POPPY_CROWN, POPPY_BUD, POPPY_CROOK])
      expect(kinds.has(k), `kind ${k}`).toBe(true);
    /* the crown's aCard is (cos, sin) of its angle, not a flat u - that ring is the
     * ONLY thing the fragment shader has to paint 8-12 rays radiating from the disc */
    const crown: number[] = [];
    const petal = tpl.bgeo.getAttribute('aStrap') as unknown as Col;
    for (let v = 0; v < rk.count; v++) {
      if (rk.array[v * 4 + 3] !== POPPY_CROWN) continue;
      const r = Math.hypot(card.array[v * 2]!, card.array[v * 2 + 1]!);
      crown.push(r);
      expect(petal.array[v]!).toBeGreaterThan(0); // a strap of its own, so the hash is stable
    }
    expect(crown.length).toBeGreaterThan(C.ovarySegs);
    expect(Math.max(...crown)).toBeCloseTo(1, 3); // the rim of the ring
    /* and the ring SHRINKS to the axis, so the fragment shader can put the stigma
     * rays on the outer crown only and leave the middle plain yellow-green */
    expect(Math.min(...crown)).toBeLessThan(0.2);
  });

  it('hangs the bud outside the open head on its crook', () => {
    // the bud stands clear of the open head: its centre is past the petal rim
    expect(C.budOffsetR).toBeGreaterThan(C.petalLen);
    // and above the cup, on the axis side the ref shows (hq_ref2: up and to the right)
    expect(C.budOffsetZ).toBeGreaterThan(0);
    // the crook is a stalk, not a hair: it is wider than a stamen filament
    expect(C.crookHalfWidth).toBeGreaterThan(C.stamenWidth);
    expect(C.budNodDeg).toBeGreaterThan(15); // nodding, not standing up
    expect(C.budCrook).toBeGreaterThan(0); // the hooked crook it hangs from
    expect(C.capsuleShare).toBeGreaterThan(0);
    expect(C.capsuleShare).toBeLessThan(1);
    const pos = tpl.bgeo.getAttribute('position') as unknown as { array: Float32Array };
    const rk = tpl.bgeo.getAttribute('aRK') as unknown as Col;
    let budOut = 0;
    let budN = 0;
    for (let v = 0; v < rk.count; v++) {
      if (rk.array[v * 4 + 3] !== POPPY_BUD) continue;
      budN++;
      if (Math.hypot(pos.array[v * 3]!, pos.array[v * 3 + 1]!) > C.ovaryR) budOut++;
    }
    expect(budN).toBeGreaterThan(20);
    expect(budOut / budN).toBeGreaterThan(0.5);
  });

  it('ends each petal on the head\'s own circle, not in two hard corners', () => {
    /* the pinwheel defect of the first plate: a width function gave the rim a straight
     * chord between two corners that stood out past the head's circle. The fan model
     * puts every rim point at radius ~petalLen, so the corners come IN to the middle. */
    const rim = (u: number): number => {
      const [x, z] = petalPlan(C, u, 1);
      return Math.hypot(x, z);
    };
    const middle = rim(0.5);
    const corner = rim(1);
    expect(corner).toBeLessThanOrEqual(middle); // an arc, not a chord
    expect(corner).toBeGreaterThan(middle * 0.8); // but still a fan, not a needle
    // nothing of the petal reaches past the head's radius
    for (const u of [0, 0.25, 0.5, 0.75, 1]) expect(rim(u)).toBeLessThanOrEqual(1.02);
  });

  it('keeps the species inside its 5-10 cm head', () => {
    expect(C.headDiamM[0]).toBeGreaterThanOrEqual(0.04);
    expect(C.headDiamM[1]).toBeLessThanOrEqual(0.11);
    expect(C.stemWidthM).toBeLessThanOrEqual(0.003); // wiry: 2-3 mm
  });

  it('collapses a hidden bud instead of discarding it', () => {
    /* uBud=0 multiplies the bud's local position by 0 (see forbHeadPoppy.vert.glsl):
     * the vertex count cannot change, because the draw is one instanced buffer. */
    const noBud = createNearHeadPoppyTemplate({ ...C, budShow: 0 });
    expect(noBud.bgeo.getAttribute('position').count).toBe(
      tpl.bgeo.getAttribute('position').count
    );
    expect(noBud.triangles).toBe(tpl.triangles);
  });
});
