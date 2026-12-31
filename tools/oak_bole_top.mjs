/* oak_bole_top.mjs - OAK3-5a report: (1) the children of the bole-top node mm 214 and why the thick
 * ones are not skinned to its ring; (2) every ring thicker than 20 mm that rule A.1 still leaves
 * capped (all children steep-or-thin), i.e. the flat lids that remain. Mirrors scTubes.planCaps +
 * the carry guard in emitSkin. Usage: node --experimental-strip-types --import ./tools/tsResolve.mjs tools/oak_bole_top.mjs [seed] */
import { SOTM_ROW_V1 } from '../src/config/trees/heroRow.ts';
import { OAK_SC_TUBES_V1 } from '../src/config/oakSC.ts';
import { growTo } from '../src/render/veg/tree/grow.ts';
import { pipeRadii } from '../src/render/veg/tree/radii.ts';
import { buildChains } from '../src/render/veg/tree/chains.ts';
const seed = Number(process.argv[2] ?? 4242) || 4242;
const g = growTo(SOTM_ROW_V1, seed, SOTM_ROW_V1.years);
const radii = pipeRadii(g.sk, SOTM_ROW_V1);
const trunkR = radii.r[0] ?? 0.4;
const cs = buildChains(g.sk, radii, Math.min(OAK_SC_TUBES_V1.tipSkipFrac * trunkR, SOTM_ROW_V1.tipRadiusM * 0.95));
const n = cs.count;
const skip = OAK_SC_TUBES_V1.tipSkipFrac * trunkR;
const kids = new Map();
for (let i = 1; i < n; i++) { const p = cs.parent[i]; if (!kids.has(p)) kids.set(p, []); kids.get(p).push(i); }
const deg = (a, b) => (Math.acos(Math.max(-1, Math.min(1, cs.pos[a * 3] * cs.pos[b * 3] + cs.pos[a * 3 + 1] * cs.pos[b * 3 + 1] + cs.pos[a * 3 + 2] * cs.pos[b * 3 + 2]))) * 180) / Math.PI;
const STEEP = (OAK_SC_TUBES_V1.steepJoinRad * 180) / Math.PI;
// node tangent = direction parent -> node, same as chainFrames
const tan = (i) => { const p = cs.parent[i]; if (p < 0) return [0, 1, 0]; return [cs.pos[i * 3] - cs.pos[p * 3], cs.pos[i * 3 + 1] - cs.pos[p * 3 + 1], cs.pos[i * 3 + 2] - cs.pos[p * 3 + 2]]; };
const steepAt = (i) => {
  if (cs.carry[i]) return false;
  const a = tan(i), b = tan(cs.parent[i]);
  const la = Math.hypot(...a) || 1e-6, lb = Math.hypot(...b) || 1e-6;
  return deg(a.map((v) => v / la), b.map((v) => v / lb)) > STEEP;
};
const hasRing = (i) => !((kids.get(i)?.length ?? 0) === 0 && cs.radius[i] <= skip);
const kidsOf = (i) => (kids.get(i) ?? []).filter(hasRing);
// (1) mm 214 = node 215
for (const mm of [214, 14]) {
  const nd = mm + 1;
  console.log(`mm ${mm} node ${nd} r ${(cs.radius[nd] * 1000).toFixed(1)}mm order ${cs.level[nd]} y ${cs.pos[nd * 3 + 1].toFixed(2)} (${(cs.pos[nd * 3 + 1] / g.stats.heightM).toFixed(2)}H)`);
  for (const k of kids.get(nd) ?? []) {
    const m = g.sk.m[k - 1];
    console.log(`   child node ${k} mm ${k - 1} r ${(cs.radius[k] * 1000).toFixed(1)}mm order ${cs.level[k]} join ${steepAt(k) ? 'STEEP' : 'skinned'}${cs.carry[k] ? ' CARRY' : ''}${!hasRing(k) ? ' NO-RING(tip skip)' : ''} kind ${m && g.sk.m[mm].main === k - 1 ? 'main' : m && g.sk.m[mm].lat === k - 1 ? 'lat' : 'other'} year ${m?.year} apicalAlive ${m?.apicalAlive} latAlive ${m?.latAlive}`);
  }
}
// (2) capped rings r > 20 mm (excluding node 0, the base cap)
let big = 0;
for (let p = 1; p < n; p++) {
  if (!hasRing(p) || cs.radius[p] <= 0.02) continue;
  if (kidsOf(p).some((c) => !steepAt(c))) continue; // covered by a skinned child
  big++;
  if (big <= 10) console.log(`CAPPED r ${(cs.radius[p] * 1000).toFixed(1)}mm node ${p} y ${cs.pos[p * 3 + 1].toFixed(2)} order ${cs.level[p]} kids: ${(kidsOf(p) ?? []).map((c) => `${(cs.radius[c] * 1000).toFixed(0)}mm${steepAt(c) ? ' steep' : ' thin'}`).join(' ') || 'none'}`);
}
console.log(`capped rings r > 20 mm: ${big}; r > 50 mm: ${[...Array(n).keys()].filter((p) => p > 0 && hasRing(p) && cs.radius[p] > 0.05 && !kidsOf(p).some((c) => !steepAt(c))).length}`);
