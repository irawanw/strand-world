/* te3_lod_probe.mjs - TE3 measurement (planner 13:26: "fill the tree3d mid/far buckets
 * from ez-tree's OWN createGeometry(detail) levels = config EZ_LOD_DETAIL ... measure
 * tris per instance per bucket + build ms per variant").
 * Grows every shipped tree preset headless at the three EZ_LOD_DETAIL levels and prints,
 * per preset and level: triangles, leaf cards, and the createGeometry wall time. The
 * triangle number IS the per-instance per-bucket cost the GPU pays, and the build time is
 * what the loader spends per variant - both without a browser or a GPU.
 * The levels are READ from src/config/ezTreeKinds.ts (not retyped), so the probe cannot
 * drift from what the loader uses.
 * Usage: node tools/te3_lod_probe.mjs   (repo root; no browser, no GPU) */
import fs from 'node:fs';
import { Tree } from '../vendor/ez-tree/ez-tree.es.js';

/** The three detail levels, lifted out of the config table by name. */
function levels() {
  const src = fs.readFileSync('src/config/ezTreeKinds.ts', 'utf8');
  const body = src.slice(src.indexOf('EZ_LOD_DETAIL'), src.indexOf('} as const', src.indexOf('EZ_LOD_DETAIL')));
  const out = {};
  for (const k of ['near', 'mid', 'far']) {
    const m = body.match(new RegExp(`${k}:\\s*\\{([^}]*)\\}`));
    if (!m) throw new Error(`EZ_LOD_DETAIL.${k} not found in the config`);
    out[k] = Object.fromEntries([...m[1].matchAll(/(\w+):\s*([\d.]+)/g)].map(([, a, b]) => [a, Number(b)]));
  }
  return out;
}

const LEVELS = levels();
const PRESETS = ['Ash Small', 'Ash Medium', 'Ash Large', 'Aspen Small', 'Aspen Medium', 'Aspen Large',
  'Oak Small', 'Oak Medium', 'Oak Large', 'Pine Small', 'Pine Medium', 'Pine Large'];
console.log(`levels: ${JSON.stringify(LEVELS)}`);
console.log('preset\tnear tris\tmid tris\tfar tris\tnear leaves\tmid\tfar\t' +
  'build near ms\tmid ms\tfar ms\tmid/near\tfar/near');
const tot = { near: 0, mid: 0, far: 0, bn: 0, bm: 0, bf: 0 };
for (const name of PRESETS) {
  const row = [];
  const build = [];
  const leaves = [];
  for (const k of ['near', 'mid', 'far']) {
    const t = new Tree();
    t.loadPreset(name);
    const t0 = process.hrtime.bigint();
    const g = t.createGeometry({ ...LEVELS[k] });
    build.push(Number(process.hrtime.bigint() - t0) / 1e6);
    leaves.push(g.leaves.getAttribute('position').count / 4);
    row.push(((g.branches.index?.count ?? 0) + (g.leaves.index?.count ?? 0)) / 3);
    g.branches.dispose();
    g.leaves.dispose();
  }
  tot.near += row[0]; tot.mid += row[1]; tot.far += row[2];
  tot.bn += build[0]; tot.bm += build[1]; tot.bf += build[2];
  console.log(`${name}\t${row[0]}\t${row[1]}\t${row[2]}\t${leaves[0]}\t${leaves[1]}\t${leaves[2]}\t` +
    `${build[0].toFixed(1)}\t${build[1].toFixed(1)}\t${build[2].toFixed(1)}\t` +
    `${(row[1] / row[0]).toFixed(2)}\t${(row[2] / row[0]).toFixed(2)}`);
}
console.log(`TOTAL\t${tot.near}\t${tot.mid}\t${tot.far}\t\t\t\t` +
  `${tot.bn.toFixed(0)}\t${tot.bm.toFixed(0)}\t${tot.bf.toFixed(0)}\t` +
  `${(tot.mid / tot.near).toFixed(2)}\t${(tot.far / tot.near).toFixed(2)}`);

/* What the SAME buckets cost BEFORE TE3. The rank cut only ever dropped leaf cards -
 * `farMesh` is the near mesh with a simplified bark index - so the mid/far instance kept
 * every branch ring and radial segment and paid `cap x leaves + bark`. The caps are read
 * from src/lod/tree3d.ts so this cannot drift from what the stream uses. */
const lodSrc = fs.readFileSync('src/lod/tree3d.ts', 'utf8');
const cap = (k) => Number(lodSrc.match(new RegExp(k + ':\\s*([0-9.]+)'))?.[1]);
const [CAP_MID, CAP_FAR] = [cap('capMid'), cap('capFar')];
let leafTris = 0;
for (const name of PRESETS) {
  const t = new Tree();
  t.loadPreset(name);
  const g = t.createGeometry({ ...LEVELS.near });
  leafTris += (g.leaves.index?.count ?? 0) / 3;
  g.leaves.dispose();
  g.branches.dispose();
}
const bark = tot.near - leafTris;
const row = (label, leaves, branches) =>
  console.log(`${label}\t${leaves.toFixed(0)} + bark ${branches.toFixed(0)} = ` +
    `${(leaves + branches).toFixed(0)} tris\t${((leaves + branches) / tot.near).toFixed(2)}x near`);
console.log(`\ncaps: mid ${CAP_MID}, far ${CAP_FAR}; near split: leaves ${leafTris.toFixed(0)} ` +
  `(${(100 * leafTris / tot.near).toFixed(0)} %), branches ${bark.toFixed(0)}`);
row('mid  BEFORE (rank prefix)', CAP_MID * leafTris, bark);
row('mid  TE3    (own level)  ', tot.mid, 0);
row('far  BEFORE (rank prefix)', CAP_FAR * leafTris, bark);
row('far  TE3    (own level)  ', tot.far, 0);
