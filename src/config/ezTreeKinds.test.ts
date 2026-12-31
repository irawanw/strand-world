/* ezTreeKinds.test.ts - pin the habitat table to the vendored preset JSONs.
 * Purpose: TE1 says the KINDS come from ez-tree as shipped. This test is the
 * guard: it re-reads every `vendor/ez-tree/presets/<file>.json` and asserts the
 * bark set, leaf sprite and level-0 trunk length in `EZ_PRESETS` still match the
 * JSON, so a re-vendor that renames a bark set, swaps a leaf or reshapes a
 * preset fails HERE (a red test naming the preset), not as a missing kind in a
 * shot a day later.
 * Inputs: the JSONs on disk (node:fs). Outputs: pass/fail. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EZ_PRESETS, EZ_SLOTS, ezPreset } from './ezTreeKinds';

const here = dirname(fileURLToPath(import.meta.url));
const presetDir = join(here, '../../vendor/ez-tree/presets');

interface PresetJson {
  bark: { type: string };
  leaves: { type: string };
  branch: { length: Record<string, number> };
}

function readJson(file: string): PresetJson {
  return JSON.parse(readFileSync(join(presetDir, `${file}.json`), 'utf8')) as PresetJson;
}

describe('ezTreeKinds: EZ_PRESETS match the shipped preset JSONs', () => {
  it('every listed preset exists in vendor and agrees on bark/leaf/trunk', () => {
    for (const p of EZ_PRESETS) {
      const j = readJson(p.file);
      expect(j.bark.type, `${p.file} bark`).toBe(p.bark);
      // ez-tree's leaf type is lower-case in the JSON ('pine'), matching EzLeaf.
      expect(j.leaves.type, `${p.file} leaf`).toBe(p.leaf);
      // level-0 branch length, to the 2 decimals the table records.
      expect(Math.round(j.branch.length['0']! * 100) / 100, `${p.file} trunk`).toBe(p.trunkM);
    }
  });

  it('ezPreset finds each by its ez-tree name and throws on a typo', () => {
    expect(ezPreset('Pine Medium').leaf).toBe('pine');
    expect(() => ezPreset('Nope Tree')).toThrow(/no shipped preset/);
  });
});

describe('ezTreeKinds: the habitat table is coherent', () => {
  it('every slot names shipped presets and a positive scale', () => {
    for (const s of EZ_SLOTS) {
      expect(s.presets.length, `${s.slot} presets`).toBeGreaterThan(0);
      for (const name of s.presets) expect(() => ezPreset(name), `${s.slot}/${name}`).not.toThrow();
      expect(s.scale, `${s.slot} scale`).toBeGreaterThan(0);
      expect(s.reason.length, `${s.slot} reason`).toBeGreaterThan(0);
    }
  });

  it('covers the four scatter slots the gates plant', () => {
    expect(EZ_SLOTS.map((s) => s.slot).sort()).toEqual(['birch', 'broadleaf', 'bush', 'pine']);
  });

  it('uses ALL 15 shipped presets - a kind can never be quietly dropped', () => {
    // The user 05:50 "use ALL of kind of tree and brush and leaves"; planner 07:15
    // "if a Large is too big for a slot, slotScale it - do not drop it".
    const used = new Set(EZ_SLOTS.flatMap((s) => s.presets));
    const all = EZ_PRESETS.map((p) => p.name);
    expect([...used].sort()).toEqual([...all].sort());
    // "At least the 15 the library ships", not "exactly 15": the count line was the last
    // thing outside the catalog a NEW KIND had to edit, and the brief's A1 is "a row, zero
    // code files". Line above still fails if a preset is planted by nobody.
    expect(used.size).toBeGreaterThanOrEqual(15);
  });
});
