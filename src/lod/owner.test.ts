/**
 * lod/owner.test.ts - the scripted-camera proof for SC1-S2.
 *
 * The owner is pure, so the whole rule is testable without a renderer: walk a camera
 * through the edges and count the form changes. That count IS the brief's gate A4
 * ("<= 1 form change per instance on a fly route"), and it is the only way to prove
 * the hysteresis rather than admire it.
 *
 * The second half matters as much as the first: `drawn` must equal what the systems
 * compute TODAY (lodBuckets.ts / tree3dBuckets), or step 2 moves pixels and the golden
 * gate fails. It is asserted against those functions, not against a copy of them.
 */
import { describe, expect, it } from 'vitest';
import { lodBuckets, tree3dBuckets } from '../render/scatter/lodBuckets';
import { DETAIL_RINGS, ringsFor } from '../config/detailRings';
import { TREE3D_V1 } from './tree3d';
import { lodProfile, type LodProfile, type LodRepName } from './profiles';
import { decide, decideInto, drawnReps, lodBoundaries, primaryIndex, primaryRep, repIndexAt } from './owner';

const R = () => ringsFor(DETAIL_RINGS.ringM);

/** Walk a scripted camera, carrying the instance's own memory the way the stream
 * record carries it, and report the reps it was, the changes, and the clock second of
 * each change. */
function walk(p: LodProfile, dists: number[]): { reps: LodRepName[]; changes: number; stamps: number[] } {
  let prev: LodRepName | null = null;
  const reps: LodRepName[] = [];
  const stamps: number[] = [];
  dists.forEach((d, i) => {
    const dec = decide(p, d, prev, 10 + i); // a clock that only has to increase
    if (dec.startS > 0) stamps.push(dec.startS);
    reps.push(dec.rep);
    prev = dec.rep;
  });
  return { reps, changes: stamps.length, stamps };
}

describe('the owner decides once, with history', () => {
  it('a camera crossing an edge back and forth INSIDE the margin changes once', () => {
    const p = lodProfile('tree3d')!;
    const b = lodBoundaries(p)[0]!; // near -> mid: the mid appears at 60, the near stops at 100
    expect(b.joinAtM).toBe(R().treeLodM - TREE3D_V1.overlapM);
    expect(b.leaveAtM).toBe(R().treeLodM + TREE3D_V1.overlapM);

    // Orbit entirely inside the band: the answer never moves.
    const orbit = walk(p, [40, 55, 65, 72, 88, 95, 99, 92, 80, 70, 66, 61, 63, 75, 90]);
    expect(orbit.changes).toBe(0);
    expect(new Set(orbit.reps)).toEqual(new Set<LodRepName>(['near']));

    // Cross to the far side once, then walk back into the band and out again: the
    // ONE change is the crossing, and coming back inside does not undo it.
    const cross = walk(p, [40, 65, 95, 120, 95, 80, 120, 130, 99, 101]);
    expect(cross.changes).toBe(1);
    expect(cross.reps).toEqual([
      'near', 'near', 'near', 'mid', 'mid', 'mid', 'mid', 'mid', 'mid', 'mid'
    ]);
    expect(cross.stamps).toEqual([13]);
  });

  it('the same orbit on a bare distance test would flicker every frame', () => {
    const p = lodProfile('tree3d')!;
    const b = lodBoundaries(p)[0]!;
    const path = [b.leaveAtM - 1, b.leaveAtM + 1, b.leaveAtM - 1, b.leaveAtM + 1,
      b.leaveAtM - 1, b.leaveAtM + 1];
    const naive = path.map((d) => repIndexAt(p, d));
    let naiveFlips = 0;
    naive.forEach((v, i) => {
      if (i > 0 && v !== naive[i - 1]) naiveFlips++;
    });
    expect(naiveFlips).toBe(5); // every frame changes its mind: this is the pop
    expect(walk(p, path).changes).toBe(1); // the owner: one crossing, then it holds
  });

  it('a monotone run outward costs one change per boundary, and stamps its second', () => {
    const w = walk(lodProfile('tree3d')!, [40, 70, 120, 130, 200, 260, 340, 400, 900, 1500]);
    expect(w.reps).toEqual(['near', 'near', 'mid', 'mid', 'mid', 'mid', 'far', 'far', 'far', 'far']);
    expect(w.changes).toBe(2);
    expect(w.stamps).toEqual([12, 16]); // the caller's clock, at the frame it changed
  });

  it('a fly route out and back costs one change per boundary crossed', () => {
    const out: number[] = [];
    for (let d = 0; d <= 2000; d += 25) out.push(d);
    for (let d = 1975; d >= 0; d -= 25) out.push(d);
    const w = walk(lodProfile('tree3d')!, out);
    expect(w.changes).toBe(4); // near->mid->far out, far->mid->near back, nothing else
    expect(w.reps[0]).toBe('near');
    expect(w.reps[w.reps.length - 1]).toBe('near');
  });

  it('an arriving record has no history and takes the plain distance answer', () => {
    const p = lodProfile('bush')!;
    const dec = decide(p, 250, null, 5);
    expect(dec.rep).toBe('far');
    expect(dec.startS).toBe(0); // nothing plays: it was born in this form
    expect(dec.from).toBe(dec.to);
    expect(dec.beyond).toBe(true); // past the card's outer limit; the stream culls
    expect(dec.drawn).toEqual([]);
    expect(decide(p, 30, null, 5).rep).toBe('near');
  });

  it('past the draw edge an instance answers its last rep, reports `beyond`, draws nothing', () => {
    const p = lodProfile('rock')!;
    const d = decide(p, R().rockDrawM + 500, 'far', 3);
    expect(d.rep).toBe('far'); // culling is not a form choice
    expect(d.beyond).toBe(true);
    expect(d.drawn).toEqual([]);
    expect(d.startS).toBe(0); // it was already the last form: nothing to stamp
  });

  it('a swap has no memory: it answers the plain threshold from either side', () => {
    const p = lodProfile('rock')!;
    const e = lodBoundaries(p)[0]!;
    expect(e.leaveAtM - e.joinAtM).toBe(0); // margin 0 = no band (lodCrossfadeM = 0)
    // Crossing it answers the other form whatever the instance remembers, which is
    // today's behaviour and the reason the rock's margin is written 0 instead of a
    // tidy little band: a band there would move the swap and change how rocks look.
    expect(primaryIndex(p, e.joinAtM - 0.5, 1)).toBe(0);
    expect(primaryIndex(p, e.joinAtM + 0.5, 0)).toBe(1);
  });

  it('the hysteresis IS cellEdge.cellIn on the boundary band', () => {
    const p = lodProfile('bush')!;
    const b = lodBoundaries(p)[0]!;
    for (const was of ['near', 'far'] as LodRepName[]) {
      const idx = p.reps.findIndex((r) => r.rep === was);
      for (let d = b.joinAtM - 5; d <= b.leaveAtM + 5; d += 1) {
        const inside = d >= b.joinAtM && d <= b.leaveAtM;
        const want = inside ? idx : d < b.joinAtM ? 0 : 1;
        expect(primaryRep(p, d, was), `d=${d} prev=${was}`).toBe(want);
      }
    }
  });
});

describe('the fused hot answer is the two separate answers', () => {
  it('decideInto == primaryIndex + drawnInto for every profile, memory and distance', () => {
    const out: number[] = [];
    for (const id of ['tree3d', 'tree_v1b', 'bush', 'rock']) {
      const p = lodProfile(id)!;
      const far = p.reps[p.reps.length - 1]!.farM;
      for (let d = 0; d <= far + 40; d += 3) {
        for (let prev = -1; prev < p.reps.length + 2; prev++) {
          const want = drawnReps(p, d).map((r) => p.reps.findIndex((x) => x.rep === r));
          const got = decideInto(p, d, prev, out);
          expect([got, [...out]], `${id} d=${d} prev=${prev}`).toEqual([primaryIndex(p, d, prev), want]);
        }
      }
    }
  });
});

describe('the drawn set is today\'s drawn set', () => {
  it('bush and the tree/palm pair: `drawn` equals lodBuckets at every distance', () => {
    const r = R();
    const cases = [
      // bushSystem: crossfadeM = lodCrossfadeM, so the card arrives at lodM and the
      // mesh stops at lodM + lodCrossfadeM.
      { id: 'bush', cardOnSq: r.bushLodM ** 2, meshOffSq: (r.bushLodM + r.bushLodCrossfadeM) ** 2, drawM: r.bushDrawM },
      // The tree/palm pair: the billboard arrives at lodM, the mesh stops at lodM+fadeM.
      { id: 'tree_v1b', cardOnSq: r.treeLodM ** 2, meshOffSq: (r.treeLodM + r.treeFadeM) ** 2, drawM: r.treeDrawM },
      // The rock: crossfadeM is 0, so both thresholds are `lodM` and one form is always
      // swapped for the other - the case a single-rep profile would have got wrong.
      { id: 'rock', cardOnSq: r.rockLodM ** 2, meshOffSq: r.rockLodM ** 2, drawM: r.rockDrawM }
    ];
    const out: number[] = [];
    for (const c of cases) {
      const p = lodProfile(c.id)!;
      for (let d = 0; d < c.drawM; d += 7) {
        lodBuckets(0, d * d, c.cardOnSq, c.meshOffSq, out);
        const want = out.map((i) => (i === 0 ? 'near' : 'far'));
        expect(drawnReps(p, d), `${c.id} d=${d}`).toEqual(want);
      }
      // Past the draw edge the owner says nothing; today the stream culls the record.
      expect(drawnReps(p, c.drawM)).toEqual([]);
    }
  });

  it('tree3d: `drawn` equals tree3dBuckets at every distance', () => {
    const r = R();
    const ov = TREE3D_V1.overlapM;
    const p = lodProfile('tree3d')!;
    const out: number[] = [];
    for (let d = 0; d < r.treeDrawM; d += 7) {
      tree3dBuckets(0, d * d, (r.treeLodM + ov) ** 2, (r.treeLodM - ov) ** 2,
        (TREE3D_V1.midM + ov) ** 2, (TREE3D_V1.midM - ov) ** 2, out);
      const want = out.map((i) => (i === 0 ? 'near' : i === 1 ? 'mid' : 'far'));
      expect(drawnReps(p, d), `d=${d}`).toEqual(want);
    }
    expect(drawnReps(p, r.treeDrawM)).toEqual([]);
  });
});
