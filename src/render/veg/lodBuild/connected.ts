/* connected.ts - simplify one connected part while keeping its wind-node id per vertex.
 * Purpose: meshopt edge-collapse on wood/stem/body meshes, preserving normal + uv so the
 *   existing material still shades the result. The node id is carried through the SAME
 *   remap as every other attribute, so a surviving vertex still knows its wind axis.
 * Inputs: a ConnectedPart, target triangles, absolute error (m), attribute weights, a
 *   loaded simplifier. Output: a new, compacted ConnectedPart.
 * Invariants: pure; index buffer stays Uint32; unused vertices are dropped; no three.js.
 * How to change safely: keep the attribute order [nrm.xyz, uv.xy] in lockstep with weights. */
import type { ConnectedPart } from './types';

/** Type-only: the wasm simplifier is loaded by the caller, never at module import. */
export type Simplifier = typeof import('meshoptimizer/simplifier').MeshoptSimplifier;

const ATTR_STRIDE = 5;

function packAttributes(nrm: Float32Array, uv: Float32Array): Float32Array {
  const n = nrm.length / 3;
  const out = new Float32Array(n * ATTR_STRIDE);
  for (let v = 0; v < n; v++) {
    const a = v * ATTR_STRIDE, n3 = v * 3, u2 = v * 2;
    out[a] = nrm[n3]!; out[a + 1] = nrm[n3 + 1]!; out[a + 2] = nrm[n3 + 2]!;
    out[a + 3] = uv[u2]!; out[a + 4] = uv[u2 + 1]!;
  }
  return out;
}

/** remap[old] = new, or 0xffffffff for a dropped vertex. Copy one interleaved attribute. */
function remapAttribute(src: Float32Array, stride: number, remap: Uint32Array, count: number): Float32Array {
  const out = new Float32Array(count * stride);
  for (let old = 0; old < remap.length; old++) {
    const to = remap[old]!;
    if (to === 0xffffffff) continue;
    const s = old * stride, d = to * stride;
    for (let c = 0; c < stride; c++) out[d + c] = src[s + c]!;
  }
  return out;
}

/** Return a compact copy unchanged (simplifier unavailable or nothing to drop). */
function copyPart(p: ConnectedPart): ConnectedPart {
  return {
    pos: p.pos.slice(), nrm: p.nrm.slice(), uv: p.uv.slice(),
    idx: p.idx.slice(), node: p.node.slice()
  };
}

/** Simplify + compact one connected part. A simplifier that refuses (unsupported, empty
 *   result) falls back to an unchanged copy: a heavier level, never a broken one. */
export function simplifyConnected(
  part: ConnectedPart,
  targetTris: number,
  errorM: number,
  weights: readonly number[],
  simp: Simplifier
): ConnectedPart {
  const tris = part.idx.length / 3;
  if (!simp.supported || targetTris >= tris || tris === 0) return copyPart(part);
  const attr = packAttributes(part.nrm, part.uv);
  const target = Math.max(3, Math.round(targetTris) * 3);
  const [idx] = simp.simplifyWithAttributes(
    part.idx, part.pos, 3, attr, ATTR_STRIDE,
    [...weights], null, target, errorM, ['ErrorAbsolute', 'Prune']
  );
  if (idx.length < 3 || idx.length % 3 !== 0) return copyPart(part);
  // compactMesh MUTATES idx in place to dense ids and returns [remap, vertexCount].
  const [remap, nv] = simp.compactMesh(idx);
  return {
    pos: remapAttribute(part.pos, 3, remap, nv),
    nrm: remapAttribute(part.nrm, 3, remap, nv),
    uv: remapAttribute(part.uv, 2, remap, nv),
    node: remapAttribute(part.node, 1, remap, nv),
    idx
  };
}
