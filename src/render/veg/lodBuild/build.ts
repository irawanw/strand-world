/* build.ts - the generic LOD builder entry point.
 * Purpose: turn one kind's parts into K merged levels, each with its screen error and
 *   triangle count. Connected parts are meshopt-simplified; elements are Morton-thinned,
 *   grown to hold coverage and rebaked at a coarser outline tier; the two are merged into
 *   one indexed geometry per level. Runs in a worker: no three.js, no DOM, no clock.
 * Inputs: KindParts + a per-kind LodBuildCfg (from the catalog row) + a loaded simplifier.
 * Outputs: KindLevel[]. Invariants: deterministic for the same inputs; index is Uint32.
 * How to change safely: bump the builder version in the cache key when this changes. */
import type { WindAxes } from '../../shared/windAxes';
import type { ConnectedPart, KindLevel, KindParts, LodBuildCfg } from './types';
import type { Simplifier } from './connected';
import { simplifyConnected } from './connected';
import { bakeElements, buildElementLevels, flattenElements } from './elements';
import { mergeArrays } from './merge';

/** Load the wasm simplifier on the caller's side (worker or main); never at import time. */
export async function loadSimplifier(): Promise<Simplifier> {
  const mod = await import('meshoptimizer/simplifier');
  await mod.MeshoptSimplifier.ready;
  return mod.MeshoptSimplifier;
}

/** A connected part's `node` is a scaffold node id; the renderer needs its wind axis id. */
function axisify(p: ConnectedPart, axes: WindAxes | null): ConnectedPart {
  if (!axes) return p;
  const node = new Float32Array(p.node.length);
  for (let i = 0; i < p.node.length; i++) node[i] = axes.nodeAxis[Math.round(p.node[i]!)] ?? 0;
  return { pos: p.pos, nrm: p.nrm, uv: p.uv, idx: p.idx, node };
}

/** Screen error of an element = its grown size times the nanites LEAF_ERR ratio (0.175):
 *   an element stays correct until that error reaches ~1 px. */
function elementError(parts: KindParts, growth: number, k: number, cfg: LodBuildCfg): number {
  let max = 0;
  for (const s of parts.elements) for (let i = 0; i < s.size.length; i++) {
    if (s.size[i]! > max) max = s.size[i]!;
  }
  return max * growth * 0.175 + (cfg.pxM[k] ?? 0) * 0.001;
}

/** Build all levels. An empty connected or element list is legal - a kind may be only one. */
export function buildLevels(parts: KindParts, cfg: LodBuildCfg, simp: Simplifier): KindLevel[] {
  const levels: KindLevel[] = [];
  const flat = parts.elements.length ? flattenElements(parts.elements) : null;
  const elems = flat ? buildElementLevels(flat, cfg.maxGrowth) : null;
  for (let k = 0; k < cfg.levelCount; k++) {
    const keep = cfg.keepFrac[k] ?? 1;
    const conn = parts.connected.map((p) => {
      const target = (p.idx.length / 3) * keep;
      return axisify(simplifyConnected(p, target, cfg.errorM[k] ?? 0, cfg.attrWeights, simp), parts.axes);
    });
    const growth = elems ? elems.growth[Math.min(k, elems.growth.length - 1)] ?? 1 : 1;
    const baked = elems && flat && flat.n
      ? bakeElements(elems, k, cfg.tier[k] ?? 0, 1, parts.templates, parts.axes)
      : null;
    const geo = mergeArrays(conn, baked);
    const connectedTris = conn.reduce((n, p) => n + p.idx.length / 3, 0);
    const err = parts.elements.length ? elementError(parts, growth, k, cfg) : cfg.errorM[k] ?? 0;
    levels.push({ k, geo, errorM: Math.max(cfg.errorM[k] ?? 0, err), tris: geo.idx.length / 3,
      elements: baked?.count ?? 0, connectedTris });
  }
  return levels;
}
