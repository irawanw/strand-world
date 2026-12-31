/**
 * scRadii.ts - the two SC2j rules about THICKNESS, kept out of scaffoldRadii so that function stays
 * about the authored floors. `capOffScaffold` is the scaffold's dominance (nothing the colonizer grows
 * off a limb is more than `scChildFrac` of it); `blendTrunkSteps` is the trunk's surface (no radius
 * step inside one ring where a limb leaves). Both edit the radius array in place and run before the
 * authored floors, which are a minimum the pipe model may exceed.
 * Inputs: a grown tree and its radius array. Invariant: a node is never fatter than its parent.
 * How to change safely: the trunk chain walk needs the same `next` map the floors use - one child per
 * node, the chain's continuation - and holds the base ring so the trunk cannot grow.
 */
import type { OakScaffold } from '../../config/oakScaffold';
import { childIndex, type Grow } from './scShape';

/** SC2j item 4 (user: "the big branch too long and straight"; the crown read as a ball of
 * medium-thick rods): every branch the colonizer grows OFF a scaffold limb is at most `scChildFrac` of
 * the limb where it leaves it, and a tighter share one order deeper, so the 5-7 limbs are visibly the
 * heaviest thing after the trunk. Then the whole tree is re-clamped in index order - a parent is
 * always a lower index than its child - so no cap leaves a node fatter than the branch it hangs off.
 * It runs BEFORE the authored floors below, which are a minimum the pipe model may exceed. */
export function capOffScaffold(g: Grow, radius: Float32Array, s: OakScaffold): void {
  const count = g.pos.length / 3;
  // The thinnest ring in the tree is a twig tip; a cap may not cut below it (the pipe model's floor).
  let floor = Infinity;
  for (let i = 0; i < count; i++) floor = Math.min(floor, radius[i]!);
  for (let i = 1; i < count; i++) {
    const p = g.parent[i]!;
    if (p < 0 || !g.scaffold?.[p] || g.scaffold[i]) continue;
    const cap = Math.max(floor, (g.level[i]! === 1 ? s.scChildFrac : s.scChildFrac * 0.8) * radius[p]!);
    if (radius[i]! > cap) radius[i] = cap;
  }
  for (let i = 1; i < count; i++) {
    const p = g.parent[i]!;
    if (p >= 0 && radius[i]! > radius[p]!) radius[i] = radius[p]!;
  }
}

/** SC2j item 2: the trunk must not STEP where a limb leaves it. Two things used to step inside one
 * ring - the authored `stepDownFrac` floor, and the pipe model's own drop at the junction, which is
 * the one the eye caught in trunkUp as a straight-edged shoulder. The floor is walked with a
 * smoothstep over at least 0.6 m (a thin child's 1.5 diameters is under one ring spacing, stepM
 * 0.16 m, and a step inside one ring is the seam all over again: 1.5 diameters alone left the worst
 * ring at 12.8 %); then two 3-tap passes over the trunk's own chain spread the pipe-model step the
 * same way. The base is held and the profile stays monotone, so the trunk still tapers. */
export function blendTrunkSteps(g: Grow, radius: Float32Array, s: OakScaffold, hosts: Set<number>, heads: number[], next: Map<number, number>, base: number, top: number, stem: number): void {
  let f = 1,
    stepFrom = -1,
    stepTo = 1,
    blendM = 0,
    yFrom = 0;
  const stemChain: number[] = [];
  for (let i = stem; i >= 0; ) {
    stemChain.push(i);
    const y = g.pos[i * 3 + 1]!;
    if (hosts.has(i)) {
      stepFrom = f;
      stepTo = f * s.stepDownFrac;
      yFrom = y;
      const kid = heads.find((h) => g.parent[h] === i);
      blendM = kid === undefined ? 0.6 : Math.max(0.6, 1.5 * 2 * radius[kid]!);
      f = stepTo;
    }
    const t = stepFrom < 0 ? 1 : Math.min(1, (y - yFrom) / Math.max(0.05, blendM));
    const ease = t * t * (3 - 2 * t); // smoothstep over the blend run
    const fl = stepFrom < 0 ? f : stepFrom + (stepTo - stepFrom) * ease;
    radius[i] = Math.max(radius[i]!, base * fl * (1 - s.trunkTaper * Math.min(1, y / top) * 0.35));
    const nx = next.get(i);
    if (nx === undefined) break;
    i = nx;
  }
  for (let pass = 0; pass < 2; pass++)
    for (let k = 1; k < stemChain.length - 1; k++) {
      const i = stemChain[k]!,
        lo = radius[stemChain[k - 1]!]!,
        hi = radius[stemChain[k + 1]!]!;
      radius[i] = Math.min(lo, Math.max(hi, (lo + radius[i]! + hi) / 3));
    }
}

/** SC2k item 1 (planner: "sawn-off stubs on the scaffold - the eye sees 4, the gate said 1"): the
 * authored floor is carried to the last ring, so a limb ends in a thick disc while its own fork
 * children are thin. The floor now FADES to the pipe value over the last `s.endFadeM` of every
 * scaffold chain, and the end node is capped at Da Vinci's rule - the square root of the sum of its
 * children's squares, and never more - so an end is at most 1.2 x its thickest child, and a childless
 * end is at most 2 x a twig tip. `pipe` is the radius array as the pipe model left it, before any
 * authored floor. Monotone by construction: the fade only lowers, and it lowers MORE toward the end. */
export function fadeScaffoldEnds(g: Grow, radius: Float32Array, pipe: Float32Array, fadeM: number): void {
  const count = g.pos.length / 3;
  let floor = Infinity;
  for (let i = 0; i < count; i++) floor = Math.min(floor, radius[i]!);
  // Children before parents: a node's index is always above its parent's, so walking the scaffold
  // nodes from the top of the index down caps a child end before its parent is measured against it -
  // the only order in which the cap is exact on the first pass.
  const kids = childIndex(g); // one index for the whole pass: this runs over every node of a 28k-node tree
  const ends: number[] = [];
  for (let i = count - 1; i >= 0; i--) if (g.scaffold?.[i]) ends.push(i);
  for (const end of ends) {
    const ks = kids.get(end) ?? [];
    if (ks.some((c) => g.scaffold?.[c])) continue; // not the end of a scaffold chain
    // Da Vinci: an end ring is its children, never more - 1.2 x the thickest, or 2 x a twig tip when
    // the chain simply stops, which is what reads as a saw cut at 40 m.
    let sumSq = 0,
      big = 0;
    for (const c of ks) {
      sumSq += radius[c]! * radius[c]!;
      big = Math.max(big, radius[c]!);
    }
    radius[end] = Math.min(radius[end]!, Math.max(floor, ks.length === 0 ? 2 * floor : Math.min(Math.sqrt(sumSq), 1.2 * big)));
    // ...and the authored floor that made it thick fades to the pipe value over the last fadeM.
    let arc = 0,
      i = g.parent[end]!;
    while (i >= 0 && g.scaffold?.[i] && arc < fadeM) {
      const q = g.parent[i]!;
      const t = Math.min(1, arc / Math.max(0.05, fadeM)); // 0 at the end, 1 fadeM up the chain
      radius[i] = Math.max(pipe[i]!, Math.min(radius[i]!, pipe[i]! + (radius[i]! - pipe[i]!) * t));
      if (q < 0) break;
      arc += Math.hypot(g.pos[i * 3]! - g.pos[q * 3]!, g.pos[i * 3 + 1]! - g.pos[q * 3 + 1]!, g.pos[i * 3 + 2]! - g.pos[q * 3 + 2]!);
      i = q;
    }
  }
  // A faded end may now be fatter than the ring below it: re-clamp up the tree, parents first.
  for (let pass = 0; pass < 2; pass++)
    for (let i = 1; i < count; i++) {
      const p = g.parent[i]!;
      if (p >= 0 && radius[i]! > radius[p]!) radius[i] = radius[p]!;
    }
}
