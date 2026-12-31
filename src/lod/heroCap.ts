/* heroCap.ts - OAK4 Step D: at most HERO_CAP trees keep the full-detail L0 band.
 *
 * Purpose: the near, lobed leaf tier (L0) is the expensive one (48 outline samples per
 * leaf). In a stand only the few trees that are big ON SCREEN are worth paying it for;
 * the rest should reach the cheap rounded/blade tiers sooner. This module holds the
 * DATA + the one continuous rule that moves a tree's L0 band edge - no species names,
 * so a future grass/flower kind can use the same cap.
 *
 * Inputs: per-tree projected crown size (crown radius / camera distance), and whether a
 * tree is one of the top `HERO_CAP` by that measure. Outputs: the set of hero ids, and
 * the next L0 band scale for a tree (1 = full reach, < 1 = edge eased inward).
 *
 * Invariants:
 * - `rankHeroes` is pure and deterministic: ties break by id, so a seeded stand always
 *   elects the same heroes and its screenshots stay comparable.
 * - The band scale is CONTINUOUS (the budgetScale grow/shrink rule): a tree crossing the
 *   cap does not pop from one L0 band to another, its edge walks over several frames.
 *   `min <= scale <= 1` for any input; a non-finite `prev` falls back to 1.
 *
 * How to change safely: the shrink/grow/min numbers live in budgetScale.ts, not here.
 * The per-instance shader that reads this scale is wired by the governor (step H); this
 * module only elects and prices the heroes. */
import { nextScale } from './budgetScale';

/** How many trees in a stand keep the full-detail L0 leaf band. */
export const HERO_CAP = 2;

export interface HeroCandidate {
  /** Stable id (a tree index) - used only to break projected-size ties. */
  readonly id: number;
  /** Projected crown size = crown radius / camera distance; larger = bigger on screen. */
  readonly projected: number;
}

/** The ids of the top `cap` candidates by projected crown size. Pure, deterministic. */
export function rankHeroes(cs: readonly HeroCandidate[], cap = HERO_CAP): Set<number> {
  const n = Math.max(0, Math.round(cap));
  return new Set([...cs].sort((a, b) => b.projected - a.projected || a.id - b.id)
    .slice(0, n).map((c) => c.id));
}

/** Next L0 band scale for one tree: a hero eases back toward 1, a non-hero eases toward
 *  `min`. Uses budgetScale's asymmetric rule (small additive grow, multiplicative shrink),
 *  so the band edge moves continuously and never flips a tree's detail in one frame. */
export function heroL0Band(hero: boolean, prev = 1): number {
  const p = Number.isFinite(prev) ? prev : 1;
  // A hero at full use -> nextScale(prev, used=0, cap=1) = grow; a non-hero at over-use
  // -> nextScale(prev, used=1, cap=1) = shrink. Reusing the rule keeps one source of
  // truth for the fade curve (docs/TUNING-style: one number change in budgetScale.ts).
  return hero ? nextScale(p, 0, 1) : nextScale(p, 1, 1);
}
