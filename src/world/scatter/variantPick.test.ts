/* variantPick.test.ts - SC1-S3d: adding a kind row must not re-deal the world.
 *
 * The grove's variant pick is rendezvous (highest-random-weight) hashing keyed by the
 * catalog row id. These tests are the reason it replaced `floor(roll * n)`: the old
 * arithmetic re-mapped EVERY roll when a species grew a variant, which S3 measured as
 * 36.8 % of broadleaf trees swapping to another EXISTING kind when a row was added.
 *
 * The ids here are synthetic ('k0'...) on purpose: the pure half must not name a kind
 * (tools/catalog_ratchet.mjs), and the property is about ids, not about which kinds.
 * Inputs: the shipped picker. Outputs: pass/fail. No DOM, no three.js. */
import { describe, expect, it } from 'vitest';
import { SCATTER_V1 } from '../../config/scatter';
import { rand } from '../../core/rng';
import type { SplatQuery } from '../materials/splatQuery';
import {
  TREE_VARIANTS_PER_SPECIES,
  pickTreeSpecies,
  rendezvousVariant,
  variantBase,
  type VariantIds
} from './trees';

const q: SplatQuery = { slopeDeg: 8, heightM: 100, curvature: -0.3, moisture: 0.6, forest: 0.3 };

/** Rolls the way the world makes them: one deterministic value per candidate. */
function rolls(seed: number, n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(rand(seed, i));
  return out;
}

/** Which species a model index belongs to, given the per-species counts. */
function speciesOf(index: number, counts: readonly number[]): number {
  let sp = 0;
  while (sp < counts.length - 1 && index >= variantBase(counts, sp + 1)) sp++;
  return sp;
}

describe('rendezvousVariant: adding a kind only ever TAKES trees', () => {
  const SIX = ['k0', 'k1', 'k2', 'k3', 'k4', 'k5'];
  const SEVEN = [...SIX, 'k6'];
  const N = 60000;
  const rs = rolls(7777, N);

  it('never hands a tree to a different existing kind', () => {
    let swapped = 0;
    let becameNew = 0;
    for (const r of rs) {
      const a = SIX[rendezvousVariant(r, SIX)]!;
      const b = SEVEN[rendezvousVariant(r, SEVEN)]!;
      if (b === a) continue;
      if (b === 'k6') becameNew++;
      else swapped++;
    }
    // The whole point: the argmax over {a..f} is untouched until 'k6' beats all six.
    expect(swapped, 'a row must not re-deal trees to other kinds').toBe(0);
    // And the new kind takes its share: 1/7 of the trees, not 1/6 and not 0.
    expect(becameNew / N).toBeGreaterThan(1 / 7 - 0.01);
    expect(becameNew / N).toBeLessThan(1 / 7 + 0.01);
  });

  it('does not move a tree when the rows change order', () => {
    // Keyed by id, so a reorder is a rename of the LIST, not of the world.
    const shuffled = [SEVEN[3]!, SEVEN[6]!, SEVEN[0]!, SEVEN[4]!, SEVEN[1]!, SEVEN[5]!, SEVEN[2]!];
    for (const r of rolls(4242, 4000))
      expect(shuffled[rendezvousVariant(r, shuffled)]).toBe(SEVEN[rendezvousVariant(r, SEVEN)]);
  });

  it('drops the log without dropping a tree: unweighted == every weight 1', () => {
    // The fast path is the same argmax (monotone transform), pinned roll by roll, so the
    // fps win cannot be a behaviour change in disguise.
    const ones = SIX.map(() => 1);
    for (const r of rolls(2024, 20000))
      expect(rendezvousVariant(r, SIX)).toBe(rendezvousVariant(r, SIX, ones));
  });

  it('gives the weight knob the last word (all kinds weigh 1 today)', () => {
    const heavy = rendezvousVariant(0.5, SIX, [0, 0, 0, 0, 0, 50]);
    expect(heavy).toBe(5);
  });

  it('is stable in kind, not in index: the same roll keeps the same id forever', () => {
    // A pin against a rewrite that would silently re-deal the grove.
    const seen = rolls(31337, 500).map((r) => SIX[rendezvousVariant(r, SIX)]!);
    expect(seen.filter((k) => k === 'k0').length).toBeGreaterThan(50);
    expect(seen.slice(0, 6).join(',')).toBe(
      rolls(31337, 6).map((r) => SIX[rendezvousVariant(r, SIX)]).join(',')
    );
  });
});

describe('pickTreeSpecies: the species pick is untouched, the ids change only the variant', () => {
  const counts6 = [3, 3, 6];
  const counts7 = [3, 3, 7];
  const ids6: VariantIds = [['a0', 'a1', 'a2'], ['b0', 'b1'], ['c0', 'c1', 'c2', 'c3', 'c4', 'c5']];
  const ids7: VariantIds = [['a0', 'a1', 'a2'], ['b0', 'b1'], [...ids6[2]!, 'c6']];

  const pick = (r1: number, r2: number, counts: number[], ids?: VariantIds): number => {
    let k = 0;
    const rng = () => (k++ === 0 ? r1 : r2);
    return pickTreeSpecies(q, rng, SCATTER_V1, counts, ids);
  };

  it('keeps every species pick identical with or without ids', () => {
    for (let i = 0; i < 20000; i++) {
      const r1 = rand(909, i);
      const r2 = rand(909, i + 100000);
      const a = pick(r1, r2, counts6, ids6);
      const b = pick(r1, r2, counts7, ids7);
      expect(speciesOf(b, counts7), `roll ${i}`).toBe(speciesOf(a, counts6));
    }
  });

  it('lets a new row take trees and nothing else', () => {
    let swapped = 0;
    let becameNew = 0;
    let broad = 0;
    for (let i = 0; i < 20000; i++) {
      const r1 = rand(909, i);
      const r2 = rand(909, i + 100000);
      const a = pick(r1, r2, counts6, ids6);
      const b = pick(r1, r2, counts7, ids7);
      if (speciesOf(a, counts6) !== 2) continue;
      broad++;
      if (a === b) continue;
      if (b === 12) becameNew++;
      else swapped++;
    }
    expect(broad).toBeGreaterThan(1000);
    expect(swapped).toBe(0);
    expect(becameNew / broad).toBeGreaterThan(1 / 7 - 0.02);
  });

  it('spends two draws whatever the species holds', () => {
    for (const ids of [ids6, ids7, undefined]) {
      let draws = 0;
      const rng = () => {
        draws += 1;
        return 0.5;
      };
      expect(pickTreeSpecies(q, rng, SCATTER_V1, ids ? counts7 : [2, 2, 2], ids)).toBeGreaterThanOrEqual(0);
      expect(draws, `ids: ${ids === undefined ? 'none' : ids.length}`).toBe(2);
    }
  });
});

describe('the invented v1 shapes keep the arithmetic the live golden is made of', () => {
  it('reproduces floor(roll * n) exactly when no ids are passed', () => {
    const counts = [2, 2, 2];
    for (let i = 0; i < 20000; i++) {
      const r1 = rand(555, i);
      const r2 = rand(555, i + 50000);
      let k = 0;
      const rng = () => (k++ === 0 ? r1 : r2);
      const got = pickTreeSpecies(q, rng, SCATTER_V1, counts);
      // The species the picker landed on, then the frozen variant line.
      const sp = speciesOf(got, counts);
      const expectOld =
        variantBase(counts, sp) + Math.min(TREE_VARIANTS_PER_SPECIES - 1, Math.floor(r2 * TREE_VARIANTS_PER_SPECIES));
      expect(got, `roll ${i}`).toBe(expectOld);
    }
  });
});
