/* oak_hole_probe.mjs - list every OPEN chain end of the SOTM tree (OAK3-5a, user 17:00 "hole in main body").

 * An open end is a node the tube builder gives a RING to (scTubes.planRings: a node is skipped only
 * when it is a tip at or below tipSkipFrac x trunkR) that has no child with a ring: the skin stops
 * there, and with nothing capping it the cylinder is open - you see the pale inside. chains.ts only
 * domes true tips (main < 0 AND lat < 0), and its dome's last ring is floored at the CHAIN's skip,
 * which is below the BUILDER's skip, so the last ring can be dropped and the "dome" never closes.
 *
 * Usage: node --experimental-strip-types --import ./tools/tsResolve.mjs tools/oak_hole_probe.mjs [seed] [years]
 * Writes nothing. */
import { SOTM_ROW_V1 } from '../src/config/trees/heroRow.ts';
import { OAK_SC_TUBES_V1 } from '../src/config/oakSC.ts';
import { growTo } from '../src/render/veg/tree/grow.ts';
import { pipeRadii } from '../src/render/veg/tree/radii.ts';
import { buildChains } from '../src/render/veg/tree/chains.ts';

const seed = Number(process.argv[2] ?? 4242) || 4242;
const years = Number(process.argv[3] ?? SOTM_ROW_V1.years) || SOTM_ROW_V1.years;
const t0 = Date.now();
const g = growTo(SOTM_ROW_V1, seed, years);
const radii = pipeRadii(g.sk, SOTM_ROW_V1);
const trunkR = radii.r[0] ?? 0;
const cs = buildChains(g.sk, radii, Math.min(OAK_SC_TUBES_V1.tipSkipFrac * trunkR, SOTM_ROW_V1.tipRadiusM * 0.95));
const buildSkip = OAK_SC_TUBES_V1.tipSkipFrac * trunkR;

// the builder's ring rule, replicated: a node is skipped only when it is a tip AND at/below the skip.
const kids = new Int32Array(cs.count);
for (let i = 1; i < cs.count; i++) kids[cs.parent[i]] = (kids[cs.parent[i]] ?? 0) + 1;
const hasRing = (i) => !(kids[i] === 0 && cs.radius[i] <= buildSkip);

const open = [];
for (let i = 0; i < cs.count; i++) {
  if (!hasRing(i)) continue;
  let ringKid = false;
  for (let j = i + 1; j < cs.count; j++) if (cs.parent[j] === i && hasRing(j)) { ringKid = true; break; }
  if (ringKid) continue;
  if (cs.radius[i] <= 2 * SOTM_ROW_V1.tipRadiusM) continue; // below two pipes: not the hole the user saw
  const mm = cs.metamer[i] >= 0 ? g.sk.m[cs.metamer[i]] : null;
  open.push({
    node: i,
    mm: cs.metamer[i],
    r: cs.radius[i],
    order: cs.level[i],
    y: cs.pos[i * 3 + 1],
    kids: kids[i],
    mmMain: mm ? mm.main : -9,
    mmLat: mm ? mm.lat : -9,
    apicalAlive: mm ? mm.apicalAlive : null,
    latAlive: mm ? mm.latAlive : null,
    year: mm ? mm.year : -1,
    dome: mm ? cs.metamer[i] !== i - 1 : null, // dome/synthetic nodes carry metamer -1
  });
}
open.sort((a, b) => b.r - a.r);
console.log(`seed ${seed} years ${years}: H ${g.stats.heightM.toFixed(2)} trunkR ${trunkR.toFixed(3)} builder tipSkip ${buildSkip.toFixed(4)} chains skip ${cs.count} nodes, domedTips ${cs.domedTips}`);
console.log(`OPEN ENDS with r > ${(2 * SOTM_ROW_V1.tipRadiusM * 1000).toFixed(1)} mm: ${open.length}`);
for (const o of open.slice(0, 24)) {
  console.log(`  node ${o.node} mm ${o.mm} r ${(o.r * 1000).toFixed(1)}mm order ${o.order} y ${o.y.toFixed(2)} (${(o.y / g.stats.heightM).toFixed(2)}H) kids ${o.kids} main ${o.mmMain} lat ${o.mmLat} apicalAlive ${o.apicalAlive} latAlive ${o.latAlive} grown y${o.year}${o.mm === null ? ' SYNTHETIC(dome)' : ''}`);
}
// the top of the order-0 chain, which is where the plate shows the pale ring
let top = 0;
for (let i = 0; i < g.sk.m.length; i++) if (g.sk.m[i].order === 0 && g.sk.m[i].p1[1] > g.sk.m[top].p1[1]) top = i;
const tm = g.sk.m[top];
console.log(`bole top: mm ${top} y ${tm.p1[1].toFixed(2)} (${(tm.p1[1] / g.stats.heightM).toFixed(2)}H) r ${(radii.r[top] * 1000).toFixed(1)}mm main ${tm.main} lat ${tm.lat} apicalAlive ${tm.apicalAlive} latAlive ${tm.latAlive}`);
// how many metamers are order 0 with main === -1 but a lateral (the brief's suspected cause)
let leaderEnds = 0;
for (let i = 0; i < g.sk.m.length; i++) {
  const mm = g.sk.m[i];
  if (mm.main < 0 && mm.lat >= 0 && radii.r[i] > 2 * SOTM_ROW_V1.tipRadiusM) leaderEnds++;
}
console.log(`metamers with main === -1 and a lateral, r > 2 pipes: ${leaderEnds}`);
console.log(`build ${((Date.now() - t0) / 1000).toFixed(1)} s; stats ${JSON.stringify(g.stats)}`);
