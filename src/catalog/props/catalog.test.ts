/* catalog.test.ts (SC1-S3) - the catalog derives the grove's tables, unchanged.
 *
 * The one risky thing S3 does is move a table that the MODEL INDEX is built from. These
 * tests are the safety net: they pin the derived `EZ_PRESETS`, `EZ_SLOTS` and
 * `EZ_BUSH_SCALE` to the literal values that shipped before the move (15 presets in
 * order, 4 slots in order, 3 scales), so a row that is reordered, renamed or dropped
 * fails here in milliseconds instead of showing up as a golden diff nobody can explain. */
import { readdirSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { EZ_BUSH_SCALE, EZ_PRESETS, EZ_SLOTS } from '../../config/ezTreeKinds';
import { lodProfile } from '../../lod/profiles';
import { PROPS, SLOTS, propsInSlot, propById } from './index';

/** The table as it shipped at the end of TE3, copied out of `config/ezTreeKinds.ts`
 * before the move. If you are changing this, you are changing which tree is which. */
const PINNED_PRESETS: [string, string, string, string, number][] = [
  ['Ash Small', 'ash_small', 'Bark001', 'ash', 23.87],
  ['Ash Medium', 'ash_medium', 'Bark001', 'ash', 43.47],
  ['Ash Large', 'ash_large', 'Bark001', 'ash', 45],
  ['Aspen Small', 'aspen_small', 'Bark002', 'aspen', 23.99],
  ['Aspen Medium', 'aspen_medium', 'Bark002', 'aspen', 50],
  ['Aspen Large', 'aspen_large', 'Bark002', 'aspen', 69.6],
  ['Oak Small', 'oak_small', 'Bark001', 'oak', 28.08],
  ['Oak Medium', 'oak_medium', 'Bark001', 'oak', 37.24],
  ['Oak Large', 'oak_large', 'Bark001', 'oak', 47.7],
  ['Pine Small', 'pine_small', 'Bark003', 'pine', 39.55],
  ['Pine Medium', 'pine_medium', 'Bark003', 'pine', 50],
  ['Pine Large', 'pine_large', 'Bark003', 'pine', 65.25],
  ['Bush 1', 'bush_1', 'Bark001', 'ash', 0.1],
  ['Bush 2', 'bush_2', 'Bark001', 'aspen', 0.1],
  ['Bush 3', 'bush_3', 'Bark001', 'pine', 10.96]
];

const PINNED_SLOTS: [string, string[], number][] = [
  ['birch', ['Aspen Small', 'Aspen Medium', 'Aspen Large'], 0.126],
  ['pine', ['Pine Small', 'Pine Medium', 'Pine Large'], 0.29],
  ['broadleaf', ['Oak Small', 'Oak Medium', 'Oak Large', 'Ash Small', 'Ash Medium', 'Ash Large'], 0.145],
  ['bush', ['Bush 1', 'Bush 2', 'Bush 3'], 1]
];

describe('the props catalog derives the grove tables', () => {
  /* Pinned as a PREFIX, not an equality, and that is the brief's rule, not laziness: an
   * exact-length pin would make a new kind require an edit to THIS file, and A1 is "a new
   * kind is a row, zero code files". What must never move is the shipped 15 - their order
   * is the model index - so the assertion is that they are still the first 15 in order,
   * and that a slot's list only ever grows by appending. */
  it('keeps the 15 shipped presets, in order, with the values they shipped', () => {
    // A SUBSEQUENCE, not a prefix: a new row is appended to its family's file, and the
    // shrubs come after the trees, so the shipped 15 stay in order without staying
    // contiguous. Order is what the model index cares about; position is not.
    const live = EZ_PRESETS.map((p) => [p.name, p.file, p.bark, p.leaf, p.trunkM]);
    let at = 0;
    for (const want of PINNED_PRESETS) {
      while (at < live.length && JSON.stringify(live[at]) !== JSON.stringify(want)) at++;
      expect(at < live.length, `${want[0]} is gone from EZ_PRESETS or moved out of order`).toBe(true);
      at++;
    }
    expect(EZ_PRESETS.length).toBeGreaterThanOrEqual(PINNED_PRESETS.length);
  });

  it('keeps the 4 grove slots in order and their shipped variants in place', () => {
    const grove = EZ_SLOTS.filter((s) => PINNED_SLOTS.some(([name]) => name === s.slot));
    expect(grove.map((s) => s.slot)).toEqual(PINNED_SLOTS.map(([name]) => name));
    for (const [slot, presets, scale] of PINNED_SLOTS) {
      const live = grove.find((s) => s.slot === slot)!;
      expect([...live.presets].slice(0, presets.length), slot).toEqual(presets);
      expect(live.scale, slot).toBe(scale);
    }
    // The shore and the scree are not the grove's loader's business.
    expect(EZ_SLOTS.some((s) => s.slot === 'shore' || s.slot === 'scree')).toBe(false);
  });

  it('gives every variant a name of its own - a second seed is not a duplicate', () => {
    const names = EZ_PRESETS.map((p) => p.name);
    expect(new Set(names).size).toBe(names.length);
    for (const s of EZ_SLOTS) expect(new Set(s.presets).size).toBe(s.presets.length);
  });

  it('produces the same three shrub scales', () => {
    expect(EZ_BUSH_SCALE).toEqual({ 'Bush 1': 0.039, 'Bush 2': 0.035, 'Bush 3': 0.052 });
  });
});

describe('the catalog is internally sound', () => {
  it('has a unique id per kind', () => {
    const seen = new Set<string>();
    for (const r of PROPS) {
      expect(seen.has(r.id), `duplicate row id ${r.id}`).toBe(false);
      seen.add(r.id);
    }
  });

  it('plants only kinds that exist, and every kind is planted by exactly one slot', () => {
    const planted = new Map<string, number>();
    for (const s of SLOTS) {
      for (const r of propsInSlot(s.slot)) planted.set(r.id, (planted.get(r.id) ?? 0) + 1);
    }
    for (const r of PROPS) expect(planted.get(r.id), `${r.id} is planted by no slot`).toBe(1);
  });

  it('names a profile that the LOD owner actually has', () => {
    for (const r of PROPS) expect(lodProfile(r.profile), `${r.id} profile ${r.profile}`).toBeDefined();
  });

  it('carries a reason and a size band per row - the row must be readable alone', () => {
    for (const r of PROPS) {
      expect(r.reason.length, r.id).toBeGreaterThan(20);
      const [lo, hi] = r.size;
      expect(lo, r.id).toBeGreaterThan(0);
      expect(hi, r.id).toBeGreaterThanOrEqual(lo);
    }
  });

  it('asks ez-tree only for presets the vendored library actually ships', () => {
    // Generic on purpose: it names no kind, so a new row cannot make it stale, and the
    // ratchet keeps counting it as zero. A row whose `preset` has no JSON is a grove with
    // a hole in it - the loader would throw at boot, on the 3060, at the golden.
    const shipped = new Set(readdirSync('vendor/ez-tree/presets'));
    for (const r of PROPS) {
      if (r.source.lib !== 'eztree') continue;
      const json = `${r.source.preset.toLowerCase().replace(/\s+/g, '_')}.json`;
      expect(shipped.has(json), `${r.id} asks for ${json}, which vendor/ez-tree does not ship`).toBe(true);
    }
  });

  it('refuses a slot that does not exist, rather than planting nothing quietly', () => {
    expect(() => propsInSlot('tundra')).toThrow(/no slot named/);
    expect(propById('nope')).toBeUndefined();
  });
});
