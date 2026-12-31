/* oakLab.test.ts - the OAK1 lab must be able to retune an oak WITHOUT touching the
 * game (docs/arch/OAK1_BRIEF.md: "game hero/grove values must not move"). Most of that
 * guarantee lives in the call sites (the game calls createHeroMaterials with no crown
 * row) and in the shader (the lab terms return at zeroes), and neither is easy to test
 * from Node - what CAN be pinned here is the data they read: the identity row the game
 * falls back to, the game's own leaf numbers, the lab's crown row, and the lab's SHAPE
 * row (its preset JSON: the L6 numbers, and that it is not the game's preset). Inputs:
 * config plus the two hero preset JSONs. Outputs: pass/fail. */
import { describe, expect, it } from 'vitest';
import { HERO_V1 } from './hero';
import { OAK_SCAFFOLD_V1 } from './oakScaffold';
import { OAK_SC_V1 } from './oakSC';
import { HERO_PLANT_CROWN, OAK_LAB_SHAPE, OAK_LAB_V1, OAK_LAB_MOSS, OAK_LAB_FLARE } from './oakLab';
import { mossAt, mossCoverage, bakeMossMask } from '../render/veg/mossBake';
import { flareScale, lobeAt } from '../render/veg/rootFlare';

/** The lab's preset JSON, as the mapping reads it (the keys heroPresetJson maps). */
function row(raw: string) {
  return JSON.parse(raw) as {
    seed: number;
    branch: {
      length: Record<string, number>; radius: Record<string, number>;
      start: Record<string, number>; children: Record<string, number>;
      angle: Record<string, number>;
    };
    leaves: { count: number; size: number };
  };
}

describe('the crown row the game falls back to', () => {
  it('is the identity: the shipped hero plant, term for term', () => {
    // These are the literals `createHeroMaterials` carried inline before OAK1-L3. If
    // one moves, `?hero=1` moves with it, and the golden is not the place that will
    // catch it: the worm cam frames no tree.
    expect(HERO_PLANT_CROWN.leafAo).toEqual([0.6, 1.0]);
    expect(HERO_PLANT_CROWN.crown).toEqual([0, 0, 0, 0]);
    expect(HERO_PLANT_CROWN.gain).toBe(1);
    expect(HERO_PLANT_CROWN.sat).toBe(1);
    expect(HERO_PLANT_CROWN.thickness).toBe(HERO_V1.leaf.thickness);
  });

  it('has the crown terms OFF, which is what the shader reads as "untouched"', () => {
    // heroShade.glsl's heroCrownAo/heroCrownSun return on their first line at zeroes.
    expect(HERO_PLANT_CROWN.crown.every((v) => v === 0)).toBe(true);
  });
});

describe('the game hero and grove leaf values did not move for OAK1', () => {
  it('still carries the numbers TB1/TE1/TE2 were reviewed with', () => {
    expect(HERO_V1.leaf.hueJitter).toBe(0.04);
    expect(HERO_V1.leaf.thickness).toBe(0.7);
    expect(HERO_V1.leaf.thicknessEz).toBe(0);
    expect(HERO_V1.leaf.gainEz).toBe(0.55);
    expect(HERO_V1.leaf.satEz).toBe(1.15);
    expect(HERO_V1.leaf.crownAoEz).toEqual([0.22, 0.36]);
    expect(HERO_V1.leaf.tint).toEqual([0.85, 1.0, 0.35]);
  });

  it('has no lab row hiding inside it', () => {
    // A lab value that reached the game would most likely arrive this way: someone
    // adds `lab` to HERO_V1 so both can read it. The lab row is a separate object.
    expect('lab' in HERO_V1).toBe(false);
    expect('lab' in HERO_V1.leaf).toBe(false);
    expect(OAK_LAB_V1).not.toBe(HERO_PLANT_CROWN);
  });
});

describe('the lab row is a crown SHAPE, not a brightness cheat', () => {
  it('deepens the interior and adds sun clumps, without a global leaf gain', () => {
    // L3's targets are a wide p10..p90 at the SAME mean, so the range was bought with the
    // depth/self-shadow/sun-clump terms and the gain stayed at 1 through L3-L7. L9 is the
    // first round that moves it, and only as far as the band asks: the bright decile measured
    // 181.8 against the refs' 134/98, so the gain comes down a little (a small trim, not a
    // darkening - the mean must stay in the 0.41-0.65 band, not collapse).
    expect(OAK_LAB_V1.gain).toBeLessThan(1);
    expect(OAK_LAB_V1.gain).toBeGreaterThanOrEqual(0.85);
    // sunClump is the term that put the key light on the OUTER leaves, i.e. on the bright
    // decile alone, so it comes down harder than the gain and p10 stays dark.
    expect(OAK_LAB_V1.crown[2]).toBeLessThan(4.2);
    // The AO pair is WIDENED at both ends - the interior deeper than the shipped 0.6
    // and the shell above 1.0 (the outer leaves also see the whole sky, and the mix is
    // by vDepth, so this is a shape lever, not a gain: a leaf at depth 0.5 is unchanged).
    expect(OAK_LAB_V1.leafAo[0]).toBeLessThan(HERO_PLANT_CROWN.leafAo[0]);
    expect(OAK_LAB_V1.leafAo[1]).toBeGreaterThan(HERO_PLANT_CROWN.leafAo[1]);
    const labSpread = OAK_LAB_V1.leafAo[1] - OAK_LAB_V1.leafAo[0];
    const gameSpread = HERO_PLANT_CROWN.leafAo[1] - HERO_PLANT_CROWN.leafAo[0];
    expect(labSpread).toBeGreaterThan(gameSpread);
    // selfShadow and the rake relief are strengths, so they live in [0, 1].
    // interiorDark may pass 1: past that the core stops being dark and goes BLACK,
    // which is what ref1's p10 15 asks for, and the shader clamps the multiplier at 0
    // so it can never turn around and start ADDING light (heroShade.glsl).
    // sunClump is a MULTIPLIER on leaves the sun already lit and is allowed past 1 -
    // that is how the crown gets a bright decile without lifting the interior with it.
    const [interior, selfShadow, sunClump, rake] = OAK_LAB_V1.crown;
    expect([selfShadow, rake].every((v) => v >= 0 && v <= 1)).toBe(true);
    expect(interior).toBeGreaterThan(1);
    // The cap is where the core stops being "dark" and the crown starts reading as a
    // silhouette blob. L3 needed 1.1 for a crown of sprays; the L6 mass has an actual
    // interior to darken (ref12), and 1.9 is measured against the L3 spread targets.
    expect(interior).toBeLessThanOrEqual(2);
    expect(sunClump).toBeGreaterThan(1);
  });

  it('leaves the back-light lobe the hero shipped with', () => {
    // L3 is about the crown's volume. The rim lobe is a separate look decision, and
    // moving it here would quietly re-open the TE1 leaf-glow question.
    expect(OAK_LAB_V1.thickness).toBe(HERO_V1.leaf.thickness);
  });
});

describe('the lab SHAPE row (OAK1-L6)', () => {
  const lab = row(OAK_LAB_SHAPE.raw);

  it('is a SHAPE row: a low split, thick leaders, leaf mass on the outer twigs', () => {
    // ref10/ref11/ref12, read as numbers (planner 21:00): the first big split into
    // 3-5 leaders low on a thick trunk, leaders near-horizontal, and the leaf
    // clumps out where the twigs are. A row that drifts back to the shipped tree
    // fails here before a shot round does.
    expect(lab.branch.children).toEqual({ '0': 4, '1': 5, '2': 10 });
    expect(lab.branch.start['1']).toBe(0.72);
    expect(lab.branch.angle['1']).toBe(46);
    expect(lab.branch.length['0']).toBe(21);
    expect(lab.branch.radius['0']).toBe(1.6);
    expect(lab.leaves.count).toBe(30);
    expect(lab.leaves.size).toBe(2.4);
    // ez-tree adds its own terminal leader in `deciduous`, so 4 children is 5
    // leaders, and 5 children on each of those is 330 twigs - ref10's twig cloud,
    // which is what the planner asked for at 22:10 ("ours is ~15 bare sticks").
    // `start.2 0.68` starts those twigs near the LEADER TIPS: the clumps are the
    // outer shell of ref12 and the inner crown shows limbs.
    expect(lab.branch.children['1']).toBe(5);
    expect(lab.branch.children['2']).toBe(10);
    expect(lab.branch.start['2']).toBe(0.68);
    // Many small cards, not few big ones: 0.25 m after the hero half-scale, 30 per
    // twig, so a clump is built out of leaves instead of being one flat square.
    expect(lab.branch.length['3']).toBe(9);
    // The trunk is thick but inside the refs: dbh = radius.0 x radiusScale x 2 is
    // 1.09 m on the 13.1 m the probe measures = H/12 (ref11/ref12 read H/12..H/10).
    expect(1.6 * 0.34 * 2).toBeCloseTo(1.09, 2);
  });

  it('fills every key the mapping reads, because a missing one grows a 0 m tree', () => {
    // presetFromJson maps these keys and nothing else; `at()` returns 0 for a
    // missing one, which is a silent flat tree rather than an error.
    for (const k of ['0', '1', '2', '3']) {
      expect(typeof lab.branch.length[k]).toBe('number');
      expect(typeof lab.branch.radius[k]).toBe('number');
    }
    for (const k of ['0', '1', '2']) expect(typeof lab.branch.children[k]).toBe('number');
    for (const k of ['1', '2', '3']) {
      expect(typeof lab.branch.angle[k]).toBe('number');
      expect(typeof lab.branch.start[k]).toBe('number');
    }
    expect(typeof lab.leaves.count).toBe('number');
    expect(typeof lab.leaves.size).toBe('number');
    expect(typeof lab.seed).toBe('number');
  });

  it('overrides only the two levers applyPreset pins, and never a game value', () => {
    // `sections` and `gnarl` are the row's own; there is no path from this file into
    // the shipped hero/grove numbers, which the two blocks above pin.
    // Level 0 is 24 for the L5 root flare (heroAssets sets branch.segments[0] from it:
    // 9 radial verts cannot carry 5 buttress lobes). Levels 1-3 are L6's, untouched.
    expect(OAK_LAB_SHAPE.sections).toEqual([24, 9, 3, 2]);
    expect(OAK_LAB_SHAPE.gnarl).toEqual([0.12, 0.34, 0.35, 0.3]);
    expect(OAK_LAB_SHAPE.name).toBe('oak_lab');
    expect('shape' in HERO_V1).toBe(false);
  });
});

/* ------------------------- OAK1-L5: the moss crust + root flare ------------------------
 * Both are LAB numbers, but both can silently stop doing their job and the only sign is a
 * screenshot: a moss mask whose lattice period stopped being an integer puts a seam around
 * the trunk, a crust that grew to the whole tile paints the tree green, and a flare whose
 * height reaches the first split widens LIMBS instead of roots. The geometry pass itself
 * (`render/veg/rootFlare.ts`, which needs a BufferGeometry) is not tested here - the shot's
 * `__LAB.info().flareMoved` prints how many trunk verts it moved, so a pass that found
 * nothing shows up in the round's log instead of in a screenshot days later. */
const M = OAK_LAB_MOSS.bake;

describe('the lab moss crust (OAK1-L5)', () => {
  it('wraps in u and v, so the crust has no seam around the trunk', () => {
    for (const v of [0.03, 0.27, 0.5, 0.81]) {
      expect(mossAt(1, v, M)).toBeCloseTo(mossAt(0, v, M), 12);
      expect(mossAt(v, 1, M)).toBeCloseTo(mossAt(v, 0, M), 12);
    }
    for (const p of [...M.patches, ...M.speckle.slice(0, 2)]) expect(Number.isInteger(p)).toBe(true);
  });

  it('crusts a patchy tenth to a third of the bark, never a wash and never nothing', () => {
    const cov = mossCoverage(M);
    expect(cov).toBeGreaterThan(0.1);
    expect(cov).toBeLessThan(0.4);
    // Ragged, not binary: a threshold alone gives soap bubbles, so a real spread of
    // coverage values must exist between "bare bark" and "full crust".
    const ramp = new Float64Array(400);
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) ramp[y * 20 + x] = mossAt(x / 20, y / 20, M);
    expect([...ramp].filter((m) => m > 0.08 && m < 0.92).length).toBeGreaterThan(20);
  });

  it('bakes bytes a DataTexture accepts, and the same bytes twice', () => {
    const a = bakeMossMask(M), b = bakeMossMask(M);
    expect(a.length).toBe(M.size * M.size * 4);
    expect(a).toEqual(b);
    for (let i = 0; i < 4000; i += 4) {
      expect(a[i + 3]).toBe(255);
      expect(a[i]).toBe(a[i + 1]);
    }
  });

  it('is green, is not free, and cannot reach the shipped plant', () => {
    const [r, g, b] = OAK_LAB_MOSS.color;
    expect(g).toBeGreaterThan(r);
    expect(g).toBeGreaterThan(b);
    expect(OAK_LAB_MOSS.amount).toBeGreaterThan(0.3);
    expect(OAK_LAB_MOSS.amount).toBeLessThanOrEqual(1);
    // Up-facing SHARPENED (ref3: the south face of a limb stays bare bark), and the band
    // sits on the trunk: from above the flare, to below the crown top.
    // > 1: sharpened, so a limb's underside stays bark. Under ~1.1 nothing reads on a
    // limb at all; over ~2 the leaders lost their moss entirely (l5c).
    expect(OAK_LAB_MOSS.upPower).toBeGreaterThan(1);
    expect(OAK_LAB_MOSS.yStart).toBeGreaterThan(OAK_LAB_FLARE.heightM * 0.8);
    expect(OAK_LAB_MOSS.yEnd).toBeGreaterThan(OAK_LAB_MOSS.yStart);
    expect(HERO_PLANT_CROWN.crown).toEqual([0, 0, 0, 0]);
  });
});

describe('the lab root flare (OAK1-L5)', () => {
  it('is 1.5-2x at the base, closes around the trunk, and stops below the split', () => {
    expect(OAK_LAB_FLARE.widen).toBeGreaterThanOrEqual(1.5);
    expect(OAK_LAB_FLARE.widen).toBeLessThanOrEqual(2);
    expect(Number.isInteger(OAK_LAB_FLARE.lobes)).toBe(true);
    expect(OAK_LAB_FLARE.lobes).toBeGreaterThanOrEqual(4);
    expect(OAK_LAB_FLARE.lobes).toBeLessThanOrEqual(6);
    // ref11's buttresses hug the lowest metres. The real ceiling is where the trunk's LOWEST LIMB
    // leaves it: above that the flare would widen a limb instead of roots. SC2i moved the crown's
    // FLOOR (splitFrac) down to 0.15 H, so the ceiling is no longer the split - it is the scaffold's
    // baseFrac, where the first lateral actually starts.
    expect(OAK_LAB_FLARE.heightM).toBeLessThanOrEqual(OAK_SCAFFOLD_V1.baseFrac * OAK_SC_V1.heightM * 0.9);
    const angles = [...Array(64)].map((_, i) => lobeAt((i / 64) * Math.PI * 2, OAK_LAB_FLARE));
    // 1e-3, not exact: a 64-sample ring does not land on the crest at phase 0.4 rad.
    expect(Math.max(...angles)).toBeCloseTo(1, 3);
    expect(Math.min(...angles)).toBeGreaterThan(0.1);
    expect(Math.min(...angles)).toBeLessThan(0.8);
    // At the base, ON a buttress crest, the radius nearly reaches `widen`; a flare-height
    // up there it is gone. (θ=0 is not a crest - the row's phase turns the buttresses.)
    const crest = ((angles.indexOf(Math.max(...angles)) / 64) * Math.PI * 2);
    expect(flareScale(0, crest, OAK_LAB_FLARE)).toBeGreaterThan(1 + (OAK_LAB_FLARE.widen - 1) * 0.9);
    expect(flareScale(OAK_LAB_FLARE.heightM, 0, OAK_LAB_FLARE)).toBe(1);
    expect(flareScale(OAK_LAB_FLARE.heightM * 0.5, 0, OAK_LAB_FLARE)).toBeLessThan(OAK_LAB_FLARE.widen);
  });
});
