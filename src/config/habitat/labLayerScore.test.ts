/* labLayerScore.test.ts - the shrub's density comes from the composition, and
 * nothing else does (docs/G13_HABITAT.md 5, H5c).
 *
 * What this pins down, in the order it would silently break:
 * 1. IDENTITY. With the habitat lab closed the rule answers `null`, which the
 *    scatter reads as "use the kind's own rule". If this ever returns a number
 *    unarmed, every shipped shrub moves and the golden shots are gone.
 * 2. The lab's answer is the layer's band score times its `plantRate`, so a brow
 *    gets a drift and a hollow gets exactly zero - the role table's "never in
 *    hollows" is a number in a composition file, not an if-statement here.
 * 3. The clustering is the KIND's cluster field, handed in as the fourth argument:
 *    the layer may lift its floor (`clusterFloor`) but never replaces the field, so
 *    a point where the noise says "no clump" still gets a drift, not a sprinkle.
 * 4. A layer the composition has no rate for stays silent: the grass and the rocks
 *    are placed by their own rules until someone gives them a `plantRate`.
 * The height field is a ramp and the query is handed in, so none of this pays for
 * a DEM - the real scatter always passes the query it already made. */
import { afterEach, describe, expect, it } from 'vitest';
import type { HeightField } from '../../world/height/height';
import type { FieldProbe, SplatQuery } from '../../world/materials/splat';
import { MEADOW_SLOPE_V1 } from './compositions/meadowSlope';
import { armHabitatLab } from '../habitatLab';
import { habitatForbHeads, habitatLayerDensity, habitatRockFoot, habitatRockSink } from './labLayerScore';
import { swardTopM, stemForHead } from './forbHeads';

const RAMP = { heightAt: (x: number, z: number) => x * 0.5 + z * 0.25 } as unknown as HeightField;
const FIELDS = {} as FieldProbe;

/** Dry, convex, steep enough: the ground the shrub layer is written for. The
 * numbers are the meadowSlope square's own ranges (tools/hab_roles.mjs, 80 m,
 * seed 7: moisture 0.57-0.82, curvature -0.58..0.56, slope 12-19 deg), because a
 * band re-centred on the ground the plot offers must be tested against THAT
 * ground - 0.45 was drier than anything this square has. */
const BROW: SplatQuery = { slopeDeg: 20, heightM: 85, curvature: 0.3, moisture: 0.65, forest: 0 };
/** Wet, concave, gentle: the hollow the role table forbids. */
const HOLLOW: SplatQuery = { slopeDeg: 3, heightM: 80, curvature: -0.3, moisture: 0.9, forest: 0 };

const bush = MEADOW_SLOPE_V1.layers.find((l) => l.slot === 'fieldBush');
const rate = bush?.plantRate;
const floor = bush?.clusterFloor;

afterEach(() => {
  armHabitatLab(false);
});

describe('composition density for a scatter kind', () => {
  it('answers nothing at all while the habitat lab is closed', () => {
    armHabitatLab(false);
    expect(habitatLayerDensity('fieldBush', RAMP, FIELDS)(10, 20, BROW, 1)).toBeNull();
    // and a closed lab means every slot, not just the one being tuned
    expect(habitatLayerDensity('swardGrass', RAMP, FIELDS)(10, 20, BROW, 1)).toBeNull();
  });

  it('gives the brow a density and abstains on the hollow', () => {
    expect(rate).toBeTypeOf('number');
    armHabitatLab(true, 'bushBench');
    const d = habitatLayerDensity('fieldBush', RAMP, FIELDS);
    const brow = d(0, 0, BROW, 1);
    expect(brow).not.toBeNull();
    expect(brow!).toBeGreaterThan(0.1 * (rate as number));
    expect(brow!).toBeLessThanOrEqual(rate as number);
    /* A rejected band is the composition ABSTAINING, not a verdict of zero: null
     * hands the ground back to the kind's own shipped rule, which still refuses a
     * hollow on its own terms. Answering 0 here emptied the frame of every shrub
     * the drift does not claim. */
    expect(d(0, 0, HOLLOW, 1)).toBeNull();
    expect(d(0, 0, HOLLOW, 0)).toBeNull();
  });

  it('lifts the floor of the kind cluster field without replacing it', () => {
    expect(floor).toBeTypeOf('number');
    armHabitatLab(true, 'bushBench');
    const d = habitatLayerDensity('fieldBush', RAMP, FIELDS);
    // the noise says "no clump here"; the layer floor, not the shipped one, answers
    expect(d(0, 0, BROW, 0)).toBeCloseTo((d(0, 0, BROW, 1) as number) * (floor as number), 9);
    /* Above the floor the field still decides, so the drift keeps thin parts. The
     * sample has to sit ABOVE the layer's own floor - the mask is a MAX, so a
     * sample under it measures the floor, not the field. The shrub layer's floor
     * is 0.8 now (planner 20:50: a drift of scattered saplings is a field whose
     * thin parts were never lifted), so this reads 0.9 and still proves the field
     * answers: 0.9 of the max, not the floor. */
    expect(d(0, 0, BROW, 0.9)).toBeCloseTo((d(0, 0, BROW, 1) as number) * 0.9, 9);
  });

  it('stays silent for a layer with no plantRate, armed or not', () => {
    armHabitatLab(true, 'bushBench');
    // the grass layer exists in the composition but is not placed by a scatter
    expect(habitatLayerDensity('swardGrass', RAMP, FIELDS)(0, 0, BROW, 1)).toBeNull();
    expect(habitatLayerDensity('no_such_slot', RAMP, FIELDS)(0, 0, BROW, 1)).toBeNull();
  });
});

/* R1 (planner 23:57): the flower heads are placed against the sward they grow in.
 * The composition states a TARGET (head top 0-8 cm above the local blade top, a
 * quarter of the heads at the bottom of that band) and config/habitat/forbHeads.ts
 * solves the stem - so the two things that must never break are the gate's
 * identity while the lab is closed, and the solve landing the head in the band. */
describe('habitatForbHeads', () => {
  it('answers null while the lab is closed - the live field keeps the species table', () => {
    armHabitatLab(false);
    expect(habitatForbHeads('daisy')).toBeNull();
    expect(habitatForbHeads('dandelion')).toBeNull();
  });

  it('answers the layer band when the lab is open, and null for a non-forb slot', () => {
    armHabitatLab(true, 'meadowSlope');
    const layer = MEADOW_SLOPE_V1.layers.find((l) => l.slot === 'daisy');
    expect(habitatForbHeads('daisy')).toEqual({
      aboveLoM: layer?.headAboveM?.[0] ?? 0,
      aboveHiM: layer?.headAboveM?.[1] ?? 0,
      hiddenFrac: layer?.hiddenFrac ?? 0
    });
    expect(habitatForbHeads('swardGrass')).toBeNull();
    armHabitatLab(false);
  });

  it('mirrors bladeHeight.glsl: the sward top is the hash mean, capped, x the fan weights', () => {
    const kind = { heightMinM: 0.15, heightMaxM: 0.35, heightExp: 1, heightCeilM: 0.35,
      carpetHeight: [0.9, 1.1] as const, clumpHeight: [0.8, 1.5] as const, tussockShare: 0 };
    // E[hash^1] = 0.5 -> base 0.25; moisture 0 -> the dry frac only; fan mean 0.85
    expect(swardTopM(kind, [0.25, 0.45], [1, 0.85, 0.7], 0)).toBeCloseTo(0.25 * 0.25 * 0.85, 9);
    // and the cap bites before the fan weights, exactly as the shader does
    expect(swardTopM({ ...kind, heightCeilM: 0.05 }, [1, 1], [1, 1, 1], 0.5)).toBeCloseTo(0.05, 9);
  });

  it('lands the head top in the band, with hiddenFrac of the heads at its floor', () => {
    const target = { aboveLoM: 0, aboveHiM: 0.08, hiddenFrac: 0.25 };
    const bladeTop = 0.076;
    const headD = 0.09;
    const above = (u: number) =>
      stemForHead(target, bladeTop, 1, headD, u) + headD * 0.5 - bladeTop;
    // the plant drawn at 0 is one of the hidden ones: its head top is at the grass
    expect(above(0)).toBeCloseTo(0, 9);
    // and the tallest draw sits at the top of the band, not above it
    expect(above(0.999)).toBeLessThanOrEqual(target.aboveHiM + 0.001);
    // over the whole draw, hiddenFrac of the heads are at the floor of the band
    const N = 400;
    const hidden = Array.from({ length: N }, (_, i) => i / N).filter((u) => above(u) <= 0).length / N;
    expect(hidden).toBeCloseTo(target.hiddenFrac, 1);
    // a species of half the stature solves to half the band, never out of it
    expect(stemForHead(target, bladeTop, 0.5, headD, 0.999)).toBeLessThanOrEqual(
      stemForHead(target, bladeTop, 1, headD, 0.999)
    );
    // and a sward taller than the head's radius still lifts the head above it
    expect(stemForHead(target, 0.4, 1, headD, 0)).toBeGreaterThan(0.35);
  });
});

/* R2 (planner 00:16): a rock's sink is a composition field, and the ONLY thing
 * that may read it is this gate. Both directions matter: armed the scatter must
 * get the layer's number, and unarmed it must get the shipped kind back - the
 * same object, not a copy - or the live field's rocks sit deeper and the golden
 * plates are gone. */
describe('habitatRockSink', () => {
  const SHIPPED = { sinkFrac: 0.35, maxPerCell: 1 } as never;

  it('is the shipped kind itself while the lab is closed', () => {
    armHabitatLab(false);
    expect(habitatRockSink(SHIPPED)).toBe(SHIPPED);
  });

  it('hands the scatter the sink the composition rock layer names', () => {
    armHabitatLab(true, 'meadowSlope');
    const layer = MEADOW_SLOPE_V1.layers.find((l) => l.slot === 'sunkRock');
    const tuned = habitatRockSink(SHIPPED);
    expect(tuned.sinkFrac).toBe(layer?.sinkFrac);
    expect(tuned).not.toBe(SHIPPED);
    /* every other field of the kind survives the copy */
    expect(tuned.maxPerCell).toBe(1);
  });

  /* the foot ring is a second question, answered per layer: the grass layer says
   * nothing, so the ring keeps the shape the composition's skirt block gives it */
  it('answers the foot for the rock layer and for no other', () => {
    armHabitatLab(true, 'meadowSlope');
    const layer = MEADOW_SLOPE_V1.layers.find((l) => l.slot === 'sunkRock');
    const foot = habitatRockFoot('sunkRock');
    expect(foot?.ringM).toBe(layer?.footRingM);
    expect(foot?.dirtFrac).toBe(layer?.footDirtFrac);
    expect(foot?.tint).toEqual(layer?.footTint);
    expect(foot?.tuckFrac).toBe(layer?.grassTuckFrac);
    expect(foot?.jitterFrac).toBe(layer?.footJitterFrac);
    expect(foot?.leanFrac).toBe(layer?.grassLeanFrac);
    expect(habitatRockFoot('swardGrass')).toBeNull();
    armHabitatLab(false);
    expect(habitatRockFoot('sunkRock')).toBeNull();
  });
});
