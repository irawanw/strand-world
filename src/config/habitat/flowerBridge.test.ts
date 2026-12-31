/* flowerBridge.test.ts - the composition's forb layers reach the flower map,
 * and the shipped map is never touched (docs/G13_HABITAT.md 4 H5, 3b).
 *
 * What this pins down: the two ways the bridge could lie. (1) Unarmed must return
 * the SAME object, not an equal copy - the forb bake keys its caches on identity
 * and the golden shots must stay byte-identical. (2) The base map must survive the
 * call unchanged, because the lab and the shipped field read it in the same page.
 * Then the useful part: every number the drift model reads for a species comes
 * from that species' LAYER, so the gate tool and the field cannot describe two
 * different meadows. */
import { describe, expect, it } from 'vitest';
import { FLOWER_COMPOSITION_V1 } from '../flowerComposition';
import { MEADOW_SLOPE_V1 } from './compositions/meadowSlope';
import { FORB_SLOTS, flowerCompositionWithLayers } from './flowerBridge';

/** A composition that says one thing only: daisy grows on a 60 m ribbon. */
const ONE_LAYER = {
  ...MEADOW_SLOPE_V1,
  layers: [
    {
      ...MEADOW_SLOPE_V1.layers.find((l) => l.slot === 'daisy')!,
      driftLongM: 60
    }
  ]
};

describe('the flower bridge', () => {
  it('is the identity with no composition', () => {
    // not toEqual - the SAME object, so nothing downstream can tell it apart
    expect(flowerCompositionWithLayers(FLOWER_COMPOSITION_V1, null)).toBe(FLOWER_COMPOSITION_V1);
  });

  it('never mutates the map the shipped field reads', () => {
    const before = structuredClone(FLOWER_COMPOSITION_V1);
    flowerCompositionWithLayers(FLOWER_COMPOSITION_V1, MEADOW_SLOPE_V1);
    expect(FLOWER_COMPOSITION_V1).toEqual(before);
  });

  it('takes every drift and band number from the layer of the same name', () => {
    const out = flowerCompositionWithLayers(FLOWER_COMPOSITION_V1, ONE_LAYER);
    const daisy = MEADOW_SLOPE_V1.layers.find((l) => l.slot === 'daisy')!;
    expect(out.species.daisy.driftLongM).toBe(60);
    expect(out.species.daisy.moisture).toEqual(daisy.bands.moisture);
    expect(out.species.daisy.sun).toEqual(daisy.bands.sun);
    expect(out.species.daisy.curvature).toEqual(daisy.bands.curvature);
    expect(out.species.daisy.slopeDeg).toEqual(daisy.bands.slopeDeg);
    expect(out.species.daisy.patchM).toBe(daisy.patchM);
    expect(out.species.daisy.clumpPlants).toEqual(daisy.clumpPlants);
    expect(out.sunFacingRad).toBe(MEADOW_SLOPE_V1.sunFacingRad);
  });

  it('leaves a species no layer mentions exactly as it was', () => {
    const out = flowerCompositionWithLayers(FLOWER_COMPOSITION_V1, ONE_LAYER);
    expect(out.species.yarrow).toEqual(FLOWER_COMPOSITION_V1.species.yarrow);
    expect(out.species.dandelion).toEqual(FLOWER_COMPOSITION_V1.species.dandelion);
  });

  it('carries the rock co-location gain into the row that reserves it', () => {
    const out = flowerCompositionWithLayers(FLOWER_COMPOSITION_V1, MEADOW_SLOPE_V1);
    const daisy = MEADOW_SLOPE_V1.layers.find((l) => l.slot === 'daisy')!;
    const rock = daisy.colocate?.find((r) => r.near === 'rock');
    expect(out.species.daisy.rockBonus).toBe(rock?.gain);
    // a layer with no rock rule keeps the shipped number rather than inventing 1
    expect(out.species.yarrow.rockBonus).toBe(FLOWER_COMPOSITION_V1.species.yarrow.rockBonus);
  });

  it('has a layer for every species the shipped map plants', () => {
    // the point of the bridge: a species with no layer is placed by the old table
    // while the gate tool measures nothing, which is the drift H5 exists to close
    for (const slot of FORB_SLOTS) {
      expect(MEADOW_SLOPE_V1.layers.some((l) => l.slot === slot)).toBe(true);
    }
  });

  it('plants a species the shipped table parks, when a layer asks for it', () => {
    // The mechanism, pinned with a layer of the test's own: the meadowSlope poppy
    // layer is currently HELD at `planted: false` (planting a species-3 plant
    // faults the GPU process on the 3060 - docs/TUNING.md GPU TRAP, R4), so this
    // must not read that file's answer or it would fail for the wrong reason.
    expect(FLOWER_COMPOSITION_V1.species.poppy.planted).toBe(false);
    const poppyRow = MEADOW_SLOPE_V1.layers.find((l) => l.slot === 'poppy')!;
    const plants = {
      ...MEADOW_SLOPE_V1,
      layers: [...MEADOW_SLOPE_V1.layers.filter((l) => l.slot !== 'poppy'), { ...poppyRow, planted: true }]
    };
    expect(flowerCompositionWithLayers(FLOWER_COMPOSITION_V1, plants).species.poppy.planted).toBe(
      true
    );
    // and the shipped map still says parked: both maps live in the same page
    expect(FLOWER_COMPOSITION_V1.species.poppy.planted).toBe(false);
  });

  it('holds the meadowSlope poppy parked until the species-3 draw is fixed', () => {
    // Not a tautology: this pins the BLOCKER. Flip the layer to `planted: true`
    // only with a plate that proves the 3060 renders a poppy plant at all.
    expect(MEADOW_SLOPE_V1.layers.find((l) => l.slot === 'poppy')!.planted).toBe(false);
  });

  it('keeps a parked species parked when the composition says nothing about it', () => {
    const noPoppy = {
      ...MEADOW_SLOPE_V1,
      layers: MEADOW_SLOPE_V1.layers.filter((l) => l.slot !== 'poppy')
    };
    expect(flowerCompositionWithLayers(FLOWER_COMPOSITION_V1, noPoppy).species.poppy.planted).toBe(
      false
    );
  });

  it('maps the seedPlume slot onto the grassPlume row (R2 CP2.7)', () => {
    /* The one slot whose NAME differs from its species row: the composition
     * speaks of the seed-plume LAYER, the forb field of the `grassPlume`
     * species (config/habitat/assets.ts -> model 'grassPlume'). A bridge that
     * indexed by slot name would silently plant nothing. */
    const out = flowerCompositionWithLayers(FLOWER_COMPOSITION_V1, MEADOW_SLOPE_V1);
    const layer = MEADOW_SLOPE_V1.layers.find((l) => l.slot === 'seedPlume')!;
    expect(layer.planted, 'the plume layer plants its species').toBe(true);
    expect(out.species.grassPlume.planted).toBe(true);
    expect(out.species.grassPlume.driftLongM).toBe(layer.driftLongM);
    expect(out.species.grassPlume.clumpPlants).toEqual(layer.clumpPlants);
    expect(out.species.grassPlume.moisture).toEqual(layer.bands.moisture);
    expect(out.species.grassPlume.slopeDeg).toEqual(layer.bands.slopeDeg);
    // and the SHIPPED table is untouched by the layer - both maps live in one page
    expect(FLOWER_COMPOSITION_V1.species.grassPlume.planted).toBe(false);
  });
});
