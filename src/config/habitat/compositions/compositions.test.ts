/* config/habitat/compositions/compositions.test.ts - the composition contract
 * (docs/G13_HABITAT.md 3b: "a unit test loads every composition file and checks
 * that every slot exists in the registry, every band is ordered, and every
 * number is finite").
 * Purpose: the day a composition is a config file, a typo stops being a silent
 * empty field and becomes a red test. This is the only thing standing between
 * "everything is data" and "a bad data file planted nothing anywhere".
 * Also pins the rule the user asked for on 11-08: a composition's grass
 * override must not touch the live grass config. */
import { describe, expect, it } from 'vitest';
import { bandIsOrdered } from '../../../world/habitat/band';
import { applyGrassOverride, validateComposition, type HabitatComposition } from '../../../world/habitat/composition';
import { HABITAT_ASSETS_V1 } from '../assets';
import { GRASS_V1 } from '../../grass';
import { HABITAT_COMPOSITION_NAMES, HABITAT_COMPOSITIONS } from './index';

const ASSET_KINDS = ['forb', 'bush', 'rock', 'grass', 'tree', 'material'] as const;

/** Snapshot taken before any composition is applied to anything. */
const GRASS_SNAPSHOT = structuredClone(GRASS_V1);

function numbersIn(node: unknown, path: string, out: Array<[string, number]>): void {
  if (typeof node === 'number') {
    out.push([path, node]);
  } else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) numbersIn(v, `${path}.${k}`, out);
  }
}

describe('habitat compositions', () => {
  it('loads at least one composition and every one validates clean', () => {
    expect(HABITAT_COMPOSITION_NAMES.length).toBeGreaterThan(0);
    for (const name of HABITAT_COMPOSITION_NAMES) {
      const comp = HABITAT_COMPOSITIONS[name]!;
      expect(validateComposition(comp, HABITAT_ASSETS_V1), `${name} rejected`).toEqual([]);
      expect(comp.name).toBe(name);
    }
  });

  it('every registry entry has a known kind and finite tint and scale', () => {
    for (const [slot, asset] of Object.entries(HABITAT_ASSETS_V1)) {
      expect(ASSET_KINDS, `slot "${slot}" kind`).toContain(asset.kind);
      expect(asset.model.length).toBeGreaterThan(0);
      const nums: Array<[string, number]> = [];
      numbersIn(asset, slot, nums);
      for (const [, n] of nums) expect(Number.isFinite(n), `${slot} tint/scale`).toBe(true);
      expect(asset.tint.length).toBe(3);
      expect(asset.scaleRange[0]).toBeLessThanOrEqual(asset.scaleRange[1]);
    }
  });

  it('every number in every composition is finite', () => {
    for (const name of HABITAT_COMPOSITION_NAMES) {
      const comp = HABITAT_COMPOSITIONS[name]!;
      const found: Array<[string, number]> = [];
      numbersIn(comp, name, found);
      expect(found.length).toBeGreaterThan(20);
      for (const [path, n] of found) expect(Number.isFinite(n), `${path} is not finite`).toBe(true);
    }
  });

  it('the grass override names real grass keys and leaves GRASS_V1 alone', () => {
    for (const name of HABITAT_COMPOSITION_NAMES) {
      const comp = HABITAT_COMPOSITIONS[name]!;
      const base = GRASS_SNAPSHOT as unknown as Record<string, unknown>;
      for (const [key, value] of Object.entries(comp.grassOverride)) {
        expect(key in base, `${name}.grassOverride.${key} is not a GRASS_V1 field`).toBe(true);
        const isArray = Array.isArray(value);
        expect(Array.isArray(base[key]), `${name}.grassOverride.${key} type mismatch`).toBe(isArray);
      }
      const overridden = applyGrassOverride(GRASS_V1, comp.grassOverride);
      expect(overridden).not.toBe(GRASS_V1);
      expect(GRASS_V1, `${name} changed the live grass config`).toEqual(GRASS_SNAPSHOT);
    }
  });

  it('the validator catches an unordered band and an unknown slot', () => {
    const comp = HABITAT_COMPOSITIONS[HABITAT_COMPOSITION_NAMES[0]!]!;
    const brokenBand: HabitatComposition = {
      ...comp,
      layers: comp.layers.map((l) => ({ ...l, bands: { ...l.bands, moisture: [0.9, 0.5, 0.2, 1] } }))
    };
    expect(validateComposition(brokenBand, HABITAT_ASSETS_V1).length).toBeGreaterThan(0);
    const brokenSlot: HabitatComposition = {
      ...comp,
      layers: comp.layers.map((l, i) => (i === 0 ? { ...l, slot: 'notASlot' } : l))
    };
    expect(validateComposition(brokenSlot, HABITAT_ASSETS_V1).join(' ')).toContain('notASlot');
  });

  /* P1e (the user walked the preview: "flower need higher a bit"). A forb layer that
   * states no band is the live species table's business, not this contract's; a layer
   * that states one must clear the sward at its FLOOR, because a floor below the head
   * radius puts the card inside the blades - which is exactly what the user saw. The
   * floor is a composition number (docs/TUNING.md), so the test reads it, never copies
   * it: it asserts the shape of the contract, not a value. */
  it('every forb head band is a band, and its floor is above the head it hangs', () => {
    for (const name of HABITAT_COMPOSITION_NAMES) {
      const comp = HABITAT_COMPOSITIONS[name] as HabitatComposition;
      for (const layer of comp.layers) {
        const band = (layer as { headAboveM?: readonly number[] }).headAboveM;
        if (!band) continue;
        expect(band.length, `${name}: headAboveM`).toBe(2);
        expect(band[1]! > band[0]!, `${name}: band must have a top above its floor`).toBe(true);
        expect(band[0]! > 0, `${name}: a floor at or below the blade top hides the head`).toBe(true);
      }
    }
  });

  it('a band the habitat model multiplies is a band the validator checks', () => {
    /* the ramp's degenerate ends are legal: [a,a,c,d] has no lower ramp. */
    expect(bandIsOrdered([0, 0, 14, 24])).toBe(true);
    expect(bandIsOrdered([0.35, 0.55, 1, 1])).toBe(true);
    expect(bandIsOrdered([0.5, 0.2, 0.8, 1])).toBe(false);
  });

  /* R2 CP2.7 (docs/realism/R2_grass.md): the grass plume is the fifth forb, and
   * the COMPOSITION - not the shipped table - is what plants it. Pinned with the
   * brief's numbers so an edit to the drift shows up here instead of in a plate. */
  it('plants the grass plume in the drifts the brief owns', () => {
    const comp = HABITAT_COMPOSITIONS['meadowSlope']!;
    const layer = comp.layers.find((l) => l.slot === 'seedPlume')!;
    expect(layer, 'meadowSlope grows a seedPlume layer').toBeTruthy();
    expect(HABITAT_ASSETS_V1.seedPlume.kind).toBe('forb');
    expect(HABITAT_ASSETS_V1.seedPlume.model).toBe('grassPlume');
    expect(layer.planted).toBe(true);
    expect(layer.density).toBe(3.5);
    expect(layer.clumpPlants).toEqual([10, 20]);
    expect(layer.clumpSigmaM).toBe(1.2);
    expect(layer.driftLongM).toBe(14);
    // the brief's band [0.35, 0.8] and [0, 28], written as the four-point ramps
    const moisture = layer.bands.moisture!;
    const slopeDeg = layer.bands.slopeDeg!;
    expect(bandIsOrdered(moisture)).toBe(true);
    expect(bandIsOrdered(slopeDeg)).toBe(true);
    expect(moisture[1]).toBe(0.35);
    expect(moisture[2]).toBe(0.8);
    expect(slopeDeg[2]).toBe(28);
  });
});
