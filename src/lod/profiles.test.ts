/**
 * lod/profiles.test.ts - SC1-S1's acceptance: the profiles are well formed AND they
 * are today's numbers, asserted against the objects that produce them right now.
 * "Values identical" is the whole safety argument for step 1, so it is not written as
 * a comment here; it is computed from `ringsFor`, `TREE3D_V1` and `SCATTER_V1` in the
 * same expression the profile uses, which is what makes a drift fail.
 */
import { describe, expect, it } from 'vitest';
import { DETAIL_RINGS, applyDetailRings, ringsFor } from '../config/detailRings';
import { SCATTER_V1 } from '../config/scatter';
import { TREE3D_V1 } from './tree3d';
import { checkProfile, lodEdges, lodProfile, lodProfiles, profileIdFor, treeLikeKinds, type LodKindKey } from './profiles';

const R = () => ringsFor(DETAIL_RINGS.ringM);
/** Read at module load: the ring test below calls applyDetailRings, which OVERWRITES
 * SCATTER_V1.tree.drawM with the ring value - so the literal has to be caught before
 * anything can write it. */
const TREE_DRAW_M_LITERAL = SCATTER_V1.tree.drawM;

describe('the LOD profiles are well formed', () => {
  // A 'swap' is the one transition with marginM 0 on purpose (the rock); checkProfile
  // requires > 0 for the banded ones and = 0 for a swap, so this covers both rules.
  it('every profile is ordered, every margin and duration is positive', () => {
    const ps = lodProfiles();
    expect(ps.length).toBeGreaterThanOrEqual(4);
    for (const p of ps) expect(checkProfile(p)).toEqual([]);
  });

  it('every scatter kind the config has gets a profile, and the tree has both behaviours', () => {
    const ps = lodProfiles();
    expect([...new Set(ps.map((p) => p.id))].sort())
      .toEqual(['bush', 'rock', 'tree3d', 'tree_v1b']);
    // Derived from the config's shape, so a fifth kind cannot be forgotten silently.
    const shape = SCATTER_V1 as unknown as Record<string, unknown>;
    const keys = Object.keys(shape).filter(
      (k) => typeof shape[k] === 'object' && shape[k] !== null && 'lodM' in (shape[k] as object)
    ) as LodKindKey[];
    expect(keys.length).toBeGreaterThanOrEqual(4);
    for (const k of keys) expect(profileIdFor(k), `kind ${k}`).toBeTruthy();
  });

  it('every hand-over plays on the stream reveal clock', () => {
    for (const p of lodProfiles()) {
      for (const r of p.reps) expect(r.timeS).toBe(SCATTER_V1.revealS);
    }
  });
});

describe('the numbers are today\'s numbers', () => {
  it('tree3d: the bucket edges are lodM and TREE3D_V1.midM, each band 2 x overlapM', () => {
    const p = lodProfile('tree3d')!;
    const r = R();
    expect(p.reps.map((x) => x.rep)).toEqual(['near', 'mid', 'far']);
    // The bands, in the distances the systems use today: mid enters at lodM - overlapM,
    // near leaves at lodM + overlapM (treeSystem's meshOffSq / midOnSq).
    expect(lodEdges(p)[0]).toEqual({
      rep: 'near', at: r.treeLodM - TREE3D_V1.overlapM, farM: r.treeLodM + TREE3D_V1.overlapM
    });
    expect(lodEdges(p)[1]).toEqual({
      rep: 'mid', at: TREE3D_V1.midM - TREE3D_V1.overlapM, farM: TREE3D_V1.midM + TREE3D_V1.overlapM
    });
    // The draw edge: the kept leaf fraction dissolves over the kind's fade band.
    expect(p.reps[2]!.farM).toBe(r.treeDrawM);
    expect(p.reps[2]!.marginM).toBe(r.treeFadeM);
    expect(p.reps[2]!.transition).toBe('horizon');
  });

  it('tree (V1b): the pair band is the fadeM the systems pass to setFades', () => {
    const p = lodProfile('tree_v1b')!;
    const r = R();
    // setFades(cfg.lodM, cfg.drawM * scale, cfg.fadeM): the mesh dissolves out over
    // [lodM, lodM+fadeM] while the billboard fades in over the same band.
    expect(lodEdges(p)[0]).toEqual({ rep: 'near', at: r.treeLodM, farM: r.treeLodM + r.treeFadeM });
    expect(p.reps[1]!.farM).toBe(r.treeDrawM);
    expect(p.reps[1]!.marginM).toBe(r.treeFadeM);
  });

  it('a kind that copies the tree ring draws with the tree profile', () => {
    // There is no palm profile, on purpose: the config says of that kind "same
    // distances as the tree kind ... a palm must not appear or vanish on a different
    // ring edge than a pine next to it", and treeLikeKinds reads that claim back out of
    // the numbers instead of trusting a name written next to it.
    const like = treeLikeKinds();
    expect(like.length).toBeGreaterThanOrEqual(2);
    const copy = like.find((k) => k !== 'tree')!;
    expect(profileIdFor(copy)).toBe('tree_v1b');
    expect(profileIdFor('tree')).toBe('tree3d'); // what ?real=1 ships
    expect(profileIdFor('bush')).toBe('bush');
    expect(profileIdFor('rock')).toBe('rock');
  });

  it('bush: mesh to card over lodCrossfadeM, the card out to drawM over fadeM', () => {
    const p = lodProfile('bush')!;
    const r = R();
    // bushSystem: "mesh -> card over [lodM, lodM + lodCrossfadeM]", and bushMaterial
    // setFades(lodM, lodCrossfadeM, drawM, fadeM).
    expect(lodEdges(p)[0]).toEqual({
      rep: 'near', at: r.bushLodM, farM: r.bushLodM + r.bushLodCrossfadeM
    });
    expect(p.reps[1]!.farM).toBe(r.bushDrawM);
    expect(p.reps[1]!.marginM).toBe(r.bushFadeM);
    expect(p.reps.length).toBe(2); // no middle form exists for a shrub today
  });

  it('rock: a POINT swap to the decimated mesh at lodM, then the draw-edge dissolve', () => {
    const p = lodProfile('rock')!;
    const r = R();
    // S2e corrects what S1 wrote down here. `lodCrossfadeM: 0` does not mean "no second
    // form", it means the hand-over has no BAND: the rock kind packs `def.lod[0]` and
    // `def.lod[1]` (2500 and ~400 tris per instance in a golden dump) and `lodBuckets`
    // swaps them exactly at `lodM`. One rep would have kept the heavy mesh to `drawM`.
    expect(p.reps.length).toBe(2);
    expect(lodEdges(p)[0]).toEqual({ rep: 'near', at: r.rockLodM, farM: r.rockLodM });
    expect(lodEdges(p)[1]).toEqual({
      rep: 'far', at: r.rockDrawM - r.rockFadeM, farM: r.rockDrawM
    });
    expect(p.reps[0]!.transition).toBe('swap');
    expect(p.reps[1]!.transition).toBe('horizon');
  });

  it('the profiles follow the detail ring, they are not frozen at 200 m', () => {
    const before = lodProfile('bush')!.reps[1]!.farM;
    applyDetailRings(120);
    try {
      const r = ringsFor(120);
      const p = lodProfile('bush')!;
      expect(p.reps[1]!.farM).toBe(r.bushDrawM);
      expect(p.reps[0]!.farM).toBe(r.bushLodM + r.bushLodCrossfadeM);
      expect(lodProfile('tree3d')!.reps[0]!.farM).toBe(r.treeLodM + TREE3D_V1.overlapM);
      expect(checkProfile(p)).toEqual([]);
      expect(before).toBe(ringsFor(200).bushDrawM);
    } finally {
      applyDetailRings(200);
    }
    expect(lodProfile('bush')!.reps[1]!.farM).toBe(before);
  });

  it('KNOWN, not fixed by this step: TREE_TUNING.drawM reads 800, the ring writes 2000', () => {
    // config/scatterKindValues.ts says the `= detailRings` comments are load-bearing
    // ("a mismatch means the first frames and the steady state draw different
    // distances"); for the tree kind the literal is a quarter of the ring value. The
    // profiles take the ring value, because that is what draws in the steady state.
    // When somebody moves the literal to match, this test fails - delete it then.
    expect(TREE_DRAW_M_LITERAL).toBeLessThan(R().treeDrawM);
  });
});
