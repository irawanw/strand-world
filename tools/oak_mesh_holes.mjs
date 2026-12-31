/* oak_mesh_holes.mjs - find every OPEN loop in the SOTM tree's bark MESH (OAK3-5a).

 * The chain-level probe (oak_hole_probe.mjs) reasons about which nodes get a ring; this one asks
 * the emitted geometry. A boundary edge is a triangle edge used by exactly ONE triangle, so the
 * boundary-edge set is exactly the set of open loops in the surface - holes, uncapped tube ends and
 * the annulus a steep-join cone leaves behind all show up here, grouped by the node they sit on.
 *
 * Usage: node --experimental-strip-types --import ./tools/tsResolve.mjs tools/oak_mesh_holes.mjs [seed] [years]
 * Writes nothing. */
import * as THREE from 'three';
import { SOTM_ROW_V1 } from '../src/config/trees/heroRow.ts';
import { OAK_SC_TUBES_V1, OAK_SC_V1 } from '../src/config/oakSC.ts';
import { growTo } from '../src/render/veg/tree/grow.ts';
import { pipeRadii } from '../src/render/veg/tree/radii.ts';
import { buildChains } from '../src/render/veg/tree/chains.ts';
import { buildSCTubes } from '../src/render/veg/scTubes.ts';

const seed = Number(process.argv[2] ?? 4242) || 4242;
const years = Number(process.argv[3] ?? SOTM_ROW_V1.years) || SOTM_ROW_V1.years;
const g = growTo(SOTM_ROW_V1, seed, years);
const radii = pipeRadii(g.sk, SOTM_ROW_V1);
const trunkR = radii.r[0] ?? 0.4;
const cs = buildChains(g.sk, radii, Math.min(OAK_SC_TUBES_V1.tipSkipFrac * trunkR, SOTM_ROW_V1.tipRadiusM * 0.95));
const res = { scaffold: new Uint8Array(cs.count), count: cs.count, pos: cs.pos, parent: cs.parent, radius: cs.radius, level: cs.level, carry: cs.carry /* OAK3-5a rule A.1 */, stats: { nodes: cs.count, steps: 0, levels: 1, twigs: 0, crownWidthM: 0, crownHeightM: 0, widthOverHeight: 0, crownWidthP95M: 0, widthP95OverHeight: 0, splitHeightM: 0, widestY: 0, topY: 0, attractors: 0, killed: 0, ms: 0, topTaper: 0, baseTaper: 0, leaderLeanDeg: 0, leaders: 0, leaderRadii: [] } };
const { geo, info } = buildSCTubes(res, OAK_SC_TUBES_V1, { ...OAK_SC_V1, trunkRadiusM: trunkR, heightM: g.stats.heightM }, new THREE.Color(0.4, 0.3, 0.2));
const idx = geo.getIndex().array;
const vnode = geo.getAttribute('vnode').array;
const pos = geo.getAttribute('position').array;
/* Edges are counted on QUANTISED POSITIONS, not vertex indices: every ring carries a UV-seam
 * duplicate of its vertex 0 (same point, different uv), and index-keyed counting reports that seam
 * as an open edge on EVERY ring - 76k false positives on this tree. Positions are the surface. */
const Q = 1e5;
const keyOf = (v) => `${Math.round(pos[v * 3] * Q)},${Math.round(pos[v * 3 + 1] * Q)},${Math.round(pos[v * 3 + 2] * Q)}`;
const vkey = new Array(pos.length / 3);
for (let v = 0; v < pos.length / 3; v++) vkey[v] = keyOf(v);
/* Usage COUNT per edge, not a toggle: at a fork every parent-ring arc is used by the band above
 * AND by each child's band (the SC2 fork model: children share the parent ring), so a fork arc is
 * used 3+ times. That is an overlap INSIDE the crotch, not a hole - the old toggle counter flagged
 * every odd usage as a boundary and reported 13k false "holes" here. An edge is OPEN only at
 * count 1: one triangle on one side, nothing on the other. (OAK3-5a, with the band fix.) */
const seen = new Map(); // edge key -> [count, a, b]
for (let t = 0; t < idx.length; t += 3) {
  const tri = [idx[t], idx[t + 1], idx[t + 2]];
  for (let e = 0; e < 3; e++) {
    const a = tri[e], b = tri[(e + 1) % 3];
    const ka = vkey[a], kb = vkey[b];
    if (ka === kb) continue; // a degenerate ring (radius 0) or a collapsed apex quad
    const k = ka < kb ? ka + '|' + kb : kb + '|' + ka;
    const c = seen.get(k);
    if (c) c[0]++;
    else seen.set(k, [1, a, b]);
  }
}
const open = new Map(); // count-1 edges only: the real open loops
for (const [k, [c, a, b]] of seen) if (c === 1) open.set(k, [a, b]);
// group the boundary edges by the NODE they sit on (vnode), then report the biggest loops.
const byNode = new Map();
for (const [a] of open.values()) {
  const n = vnode[a];
  const e = byNode.get(n) ?? { n, count: 0, r: 0, x: 0, y: 0, z: 0 };
  e.count++;
  e.r = res.radius[n] ?? 0;
  e.x = pos[a * 3]; e.y = pos[a * 3 + 1]; e.z = pos[a * 3 + 2];
  byNode.set(n, e);
}
const rows = [...byNode.values()].sort((a, b) => b.r - a.r);
const kidCount = new Int32Array(cs.count);
for (let n = 1; n < cs.count; n++) kidCount[cs.parent[n]]++;
const isTip = (n) => kidCount[n] === 0;
console.log(`mesh: verts ${info.verts} tris ${info.tris} rings ${info.rings} steepJoins ${info.steepJoins} build ${info.ms.toFixed(0)} ms`);
console.log(`edge usages ${seen.size}; OPEN count-1 edges ${open.size} on ${byNode.size} nodes; open loops with node r > 5 mm: ${rows.filter((r) => r.r > 0.005).length}`);
for (const r of rows.slice(0, 20)) {
  const mm = r.n - 1;
  const met = mm >= 0 && mm < g.sk.m.length ? g.sk.m[mm] : null;
  // the children of this node in the MESH graph, with the join the builder gave each of them:
  // a steep join (> steepJoinRad) becomes a cone from this node's axis vertex and leaves the annulus
  // between this ring and that cone open; a thin tip child gets no ring at all (planRings skip).
  const kids = [];
  for (let n = r.n + 1; n < cs.count; n++) if (cs.parent[n] === r.n) kids.push(n);
  const why = kids.map((n) => {
    const cm = g.sk.m[n - 1];
    const dot = met && cm ? Math.max(-1, Math.min(1, met.dir[0] * cm.dir[0] + met.dir[1] * cm.dir[1] + met.dir[2] * cm.dir[2])) : 1;
    const deg = (Math.acos(dot) * 180) / Math.PI;
    const skipped = (cs.radius[n] ?? 0) <= OAK_SC_TUBES_V1.tipSkipFrac * trunkR && isTip(n);
    return `${n}(r${((cs.radius[n] ?? 0) * 1000).toFixed(0)}mm ${deg.toFixed(0)}deg${skipped ? ' SKIPPED' : ''}${cs.carry[n] ? ' CARRY' : deg > (OAK_SC_TUBES_V1.steepJoinRad * 180) / Math.PI ? ' STEEP' : ''})`;
  }).join(' ');
  console.log(`  node ${r.n} mm ${mm} r ${(r.r * 1000).toFixed(1)}mm edges ${r.count} y ${r.y.toFixed(2)} (${(r.y / g.stats.heightM).toFixed(2)}H) order ${met ? met.order : '-'} main ${met ? met.main : '-'} lat ${met ? met.lat : '-'} apicalAlive ${met ? met.apicalAlive : '-'} latAlive ${met ? met.latAlive : '-'} grown y${met ? met.year : '-'} kids: ${why || 'NONE'}`);
}
const big = rows.filter((r) => r.r > 0.005);
const hist = new Map();
for (const r of big) hist.set(r.n, r);
console.log(`open loops r > 5 mm: ${big.length}; > 20 mm: ${rows.filter((r) => r.r > 0.02).length}; > 50 mm: ${rows.filter((r) => r.r > 0.05).length}`);

// --- detail: for the N biggest open loops, dump the open edges' endpoints so the pattern (a full
// ring circle? a longitudinal seam? the axis vertex?) is visible, not guessed.
const DETAIL = Number(process.env.DETAIL ?? 2);
const top = rows.slice(0, DETAIL);
const byNodeEdges = new Map();
for (const [k, [a, b]] of open) {
  const n = vnode[a];
  if (!byNodeEdges.has(n)) byNodeEdges.set(n, []);
  byNodeEdges.get(n).push(`${k}  v${a}(node ${vnode[a]}) v${b}(node ${vnode[b]})`);
}
for (const r of top) {
  console.log(`DETAIL node ${r.n} r ${(r.r * 1000).toFixed(1)}mm y ${r.y.toFixed(2)} edges ${r.count}`);
  for (const k of (byNodeEdges.get(r.n) ?? []).slice(0, 8)) {
    console.log(`   ${k}`);
  }
}
