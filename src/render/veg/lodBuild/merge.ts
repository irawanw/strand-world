/* merge.ts - concatenate the connected parts and baked elements of one level into a
 *   single indexed geometry with the renderer's attribute set.
 * Purpose: one draw per (kind, level) - the flat draw-count rule. aPart tells the shared
 *   shader which branch to shade; aAxis/aLight/aRank carry wind and per-piece variation.
 * Inputs: simplified connected parts (node already mapped to axis) + optional baked elements.
 * Outputs: MergedArrays with Uint32 indices. Invariants: pure; every array is parallel;
 *   element indices are offset by the connected vertex count. No three.js, no kind names.
 * How to change safely: add an attribute here AND in the runtime vertex layout together. */
import type { ConnectedPart, MergedArrays } from './types';
import type { BakedElements } from './elements';

/** Empty geometry (used when a kind has no connected part and no elements at this level). */
export function emptyMerged(): MergedArrays {
  return {
    pos: new Float32Array(0), nrm: new Float32Array(0), uv: new Float32Array(0),
    aPart: new Float32Array(0), aAxis: new Float32Array(0), aLight: new Float32Array(0),
    aRank: new Float32Array(0), idx: new Uint32Array(0)
  };
}

export function mergeArrays(parts: readonly ConnectedPart[], elem: BakedElements | null): MergedArrays {
  let vertices = 0, indices = 0;
  for (const p of parts) { vertices += p.pos.length / 3; indices += p.idx.length; }
  if (elem) { vertices += elem.count === 0 ? 0 : elem.pos.length / 3; indices += elem.idx.length; }
  if (vertices === 0) return emptyMerged();
  const out = {
    pos: new Float32Array(vertices * 3), nrm: new Float32Array(vertices * 3),
    uv: new Float32Array(vertices * 2), aPart: new Float32Array(vertices),
    aAxis: new Float32Array(vertices), aLight: new Float32Array(vertices),
    aRank: new Float32Array(vertices), idx: new Uint32Array(indices)
  };
  let v = 0, t = 0;
  for (const p of parts) {
    out.pos.set(p.pos, v * 3); out.nrm.set(p.nrm, v * 3); out.uv.set(p.uv, v * 2);
    out.aAxis.set(p.node, v);
    for (let i = 0; i < p.pos.length / 3; i++) out.aPart[v + i] = 0;
    for (let i = 0; i < p.idx.length; i++) out.idx[t + i] = p.idx[i]! + v;
    v += p.pos.length / 3; t += p.idx.length;
  }
  if (elem && elem.count > 0) {
    out.pos.set(elem.pos, v * 3); out.nrm.set(elem.nrm, v * 3); out.uv.set(elem.uv, v * 2);
    out.aPart.fill(1, v, v + elem.pos.length / 3);
    out.aAxis.set(elem.aAxis, v); out.aLight.set(elem.aLight, v); out.aRank.set(elem.aRank, v);
    for (let i = 0; i < elem.idx.length; i++) out.idx[t + i] = elem.idx[i]! + v;
  }
  return out;
}
