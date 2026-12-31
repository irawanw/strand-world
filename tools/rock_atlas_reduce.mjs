/* rock_atlas_reduce.mjs <raw gltf without images> <out.json>: step 1 of tools/bake_rock_atlas.sh.
 * Welds a scan by POSITION alone (its uv islands no longer block or tear the reduction) and
 * simplifies the shape to the two LOD budgets. Output: hi mesh and both low meshes, recentred the
 * way tools/fetch_models.mjs does it (XZ bbox centre, lowest point at y = 0). */
import fs from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { MeshoptSimplifier } from 'meshoptimizer';
const [, , src, out] = process.argv;
await MeshoptSimplifier.ready;
const doc = await new NodeIO().read(src);
const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0];
const P = Float32Array.from(prim.getAttribute('POSITION').getArray());
const N = prim.getAttribute('NORMAL').getArray(), T = prim.getAttribute('TEXCOORD_0').getArray(), I = prim.getIndices().getArray();
const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
for (let i = 0; i < P.length; i++) { lo[i % 3] = Math.min(lo[i % 3], P[i]); hi[i % 3] = Math.max(hi[i % 3], P[i]); }
const c = [(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2];
for (let i = 0; i < P.length; i++) P[i] -= c[i % 3];
const ids = new Map(), W = [], remap = new Uint32Array(P.length / 3);
for (let i = 0; i < remap.length; i++) {
  const k = [0, 1, 2].map((j) => Math.round(P[i * 3 + j] * 1e5)).join();
  if (!ids.has(k)) { ids.set(k, W.length / 3); W.push(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]); }
  remap[i] = ids.get(k);
}
const wi = Uint32Array.from(I, (v) => remap[v]).filter((_, k, a) => { // drop triangles the weld collapsed
  const t = k - (k % 3);
  return a[t] !== a[t + 1] && a[t + 1] !== a[t + 2] && a[t] !== a[t + 2];
});
const wp = Float32Array.from(W);
const low = [2500, 400].map((tris) => {
  const [r, err] = MeshoptSimplifier.simplify(wi, wp, 3, tris * 3, 1, []);
  console.log('lod', tris, '->', r.length / 3, 'tris, error', err.toFixed(4));
  return Array.from(r);
});
fs.writeFileSync(out, JSON.stringify({ hi: { p: Array.from(P), n: Array.from(N), t: Array.from(T), i: Array.from(I) }, wp: Array.from(wp), low }));
