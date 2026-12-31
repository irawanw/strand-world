/* bladeAdapter.ts - express a field of blades (the second kind on the shared builder)
 *   as KindParts, so the SAME buildLevels() path that handles branches handles a sward.
 * Purpose: a blade patch has no connected body; every blade is an element with an outline
 *   per tier (curved ribbon -> flat ribbon -> quad). The builder then emits merged levels
 *   with a measured screen error, exactly as for any other kind.
 * Inputs: generic blade placements + tier outlines + a build config. Outputs: KindLevels.
 * Invariants: pure, worker-safe; no family or kind name in this file's code; deterministic.
 * How to change safely: the blade tier order is tier 0 = finest; keep it in lockstep with the
 *   config's `tier[k]` column. */
import type { ElementSet, ElementTemplate, KindLevel, KindParts, LodBuildCfg } from './types';
import { buildLevels } from './build';
import type { Simplifier } from './connected';

/** One blade placement, in patch space. `q` is the (x,y,z,w) basis quaternion. */
export interface BladePlacement {
  p: readonly [number, number, number];
  q: readonly [number, number, number, number];
  /** blade length in metres */
  size: number;
  /** template id (a blade family outline) */
  tmpl: number;
  /** light and rank, carried through to the merged geometry */
  light: number;
  rank: number;
}

export function bladeParts(blades: readonly BladePlacement[],
  outlines: ReadonlyArray<ReadonlyArray<Float32Array>>): KindParts {
  const n = blades.length;
  const p = new Float32Array(n * 3), q = new Float32Array(n * 4);
  const size = new Float32Array(n), tmpl = new Uint16Array(n);
  const axis = new Float32Array(n), extra = new Float32Array(n * 2);
  blades.forEach((b, i) => {
    p.set(b.p, i * 3); q.set(b.q, i * 4);
    size[i] = b.size; tmpl[i] = b.tmpl; axis[i] = 0;
    extra[i * 2] = b.light; extra[i * 2 + 1] = b.rank;
  });
  const elements: ElementSet = { p, q, size, tmpl, axis, extra };
  const templates: ElementTemplate[] = outlines.map((tiers) => {
    const list: [Float32Array, ...Float32Array[]] = [tiers[0] ?? new Float32Array(0)];
    for (let i = 1; i < tiers.length; i++) list.push(tiers[i]!);
    return { outline: list };
  });
  return { connected: [], elements: [elements], templates, axes: null };
}

/** Closed quad outline of a straight blade: half-width 1 at the root, 0 at the tip.
 *  `rows` adds intermediate points on each edge (a curved tier uses more rows). */
export function ribbonOutline(rows: number): Float32Array {
  const n = Math.max(2, rows), pts: number[] = [];
  for (let i = 0; i < n; i++) { const t = i / (n - 1); pts.push(-1 + t, t); }
  for (let i = n - 1; i >= 0; i--) { const t = i / (n - 1); pts.push(1 - t, t); }
  return new Float32Array(pts);
}

export function buildBladeLevels(blades: readonly BladePlacement[],
  outlines: ReadonlyArray<ReadonlyArray<Float32Array>>, cfg: LodBuildCfg,
  simp: Simplifier): KindLevel[] {
  return buildLevels(bladeParts(blades, outlines), cfg, simp);
}
