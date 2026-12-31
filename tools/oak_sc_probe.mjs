/* oak_sc_probe.mjs - grow the OAK2 space-colonization row headless and print the SC1 numbers.
 *
 * The shot round costs a minute and this costs a second, so the envelope / attractor / growth
 * values get tried here and only the winner is shot (the same rule as tools/oak_shape_probe.mjs,
 * which measures the ez-tree row - this one measures the SC skeleton instead).
 *
 * It imports the TypeScript straight through Node's type stripping, so the probe cannot drift
 * from what the lab grows: the row, the generator and the grid are the shipped files.
 *
 * Usage (repo root):
 *   node --experimental-strip-types --import ./tools/tsResolve.mjs tools/oak_sc_probe.mjs [--set splitFrac=.24,.27,.3] \
 *       [--set attractors=4200] [--json]
 * A path with one value is fixed into the row, a comma list is swept over those values.
 * Writes nothing. How to change safely: read-only; src/config/oakSC.ts stays the source of truth. */
import { OAK_SC_V1, OAK_SC_TUBES_V1, oakSCAt } from '../src/config/oakSC.ts';
import { printScaffoldGates } from './oakScaffoldGates.mjs';
import { growOakSC } from '../src/render/veg/spaceColonize.ts';
import { oakBarkAt } from '/home/user/voxel_3js/strand/src/config/oakBark.ts';
import { buildSCBarkAtlas } from '/home/user/voxel_3js/strand/src/render/veg/scBarkAtlas.ts';
import { bakeSCBarkMaps } from '/home/user/voxel_3js/strand/src/render/veg/scBarkPattern.ts';
import { buildSCTubes } from '../src/render/veg/scTubes.ts';
import { envelopeHalfWidth } from '../src/render/veg/scEnvelope.ts';

const argv = process.argv.slice(2);
const json = argv.includes('--json');
/* `--set k=v`, `--set k=v` (two args) and `--set=k=v` all work, so the shell's word splitting
 * cannot silently drop a sweep - a probe that quietly measures the wrong row is worse than none. */
const sets = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--set' || a === '--set='.slice(0, 5)) { if (argv[i + 1]) sets.push(argv[++i]); continue; }
  if (a.startsWith('--set ')) { sets.push(a.slice(6)); continue; }
  if (a.startsWith('--set=')) { sets.push(a.slice(6)); continue; }
}


/** Unit direction from node i's parent up to node i (null at the root). */
function dirAt(r, i) {
  const p = r.parent[i];
  if (p < 0) return null;
  const dx = r.pos[i * 3] - r.pos[p * 3], dy = r.pos[i * 3 + 1] - r.pos[p * 3 + 1], dz = r.pos[i * 3 + 2] - r.pos[p * 3 + 2];
  const l = Math.hypot(dx, dy, dz);
  return l < 1e-6 ? null : [dx / l, dy / l, dz / l];
}

/** Angle, deg, between two unit directions. */
function angleDeg(a, b) {
  if (!a || !b) return 0;
  return (Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * 180) / Math.PI;
}

/** Net heading change, deg, between a node and the node `reachM` of arc below it (0 when the chain
 * is shorter than the window, so short chains never count). The one place this is computed. */
function netHeading(r, i, reachM) {
  let arc = 0, cur = i, end = i;
  while (cur >= 0 && arc < reachM) {
    const p = r.parent[cur];
    if (p < 0) return 0;
    arc += Math.hypot(r.pos[cur * 3] - r.pos[p * 3], r.pos[cur * 3 + 1] - r.pos[p * 3 + 1], r.pos[cur * 3 + 2] - r.pos[p * 3 + 2]);
    end = cur;
    cur = p;
  }
  if (arc < reachM * 0.6) return 0;
  return angleDeg(dirAt(r, i), dirAt(r, end));
}

/** Net heading change, deg, within ONE chain: walking back up to `reachM` stops at the node the
 * chain grew from, because a bend AT A FORK is a branch, not an elbow - the SC2fix3 rule is about a
 * chain turning on itself. */
function kidsOf(r) {
  const k = new Int32Array(r.count);
  for (let i = 1; i < r.count; i++) k[r.parent[i]] += 1;
  return k;
}

function chainWindow(r, kids, i, reachM) {
  let arc = 0, cur = i;
  for (;;) {
    const p = r.parent[cur];
    if (p < 0) return null;
    arc += Math.hypot(r.pos[cur * 3] - r.pos[p * 3], r.pos[cur * 3 + 1] - r.pos[p * 3 + 1], r.pos[cur * 3 + 2] - r.pos[p * 3 + 2]);
    if (arc >= reachM || kids[p] !== 1) return { end: cur, arc }; // the chain ends at a junction
    cur = p;
  }
}

function netHeadingInChain(r, kids, i, reachM) {
  const w = chainWindow(r, kids, i, reachM);
  if (!w || w.arc < reachM * 0.5) return 0;
  return angleDeg(dirAt(r, i), dirAt(r, w.end));
}

/** Chains that REVERSE: counted at the onset node, so one coil is one count, not forty. */
function reversalCount(r, reachM, maxDeg) {
  let n = 0;
  for (let i = 0; i < r.count; i++) {
    if (!netHeading(r, i, reachM)) continue;
    const p = r.parent[i];
    if (netHeading(r, i, reachM) > maxDeg && (p < 0 || netHeading(r, p, reachM) <= maxDeg)) n++;
  }
  return n;
}

/** The turn at every node, degrees, in one pass (shared by the turn report and the coil count). */
function turnAngles(r) {
  const out = [];
  for (let i = 0; i < r.count; i++) {
    const p = r.parent[i];
    const d = angleDeg(dirAt(r, p), dirAt(r, i));
    if (d > 0) out.push(d);
  }
  return out;
}


function coilCount(r, reachM, maxDeg) {
  let n = 0;
  for (let i = 0; i < r.count; i++) if (netHeading(r, i, reachM) > maxDeg) n++;
  return n;
}

/** `--height=4.5,8,12.6,20` rebuilds the WHOLE row at each size (SC-P: one number, a sane tree),
 * so the scaling rule is measurable and not just a comment. */
function base() {
  const h = argv.find((a) => a.startsWith('--height='));
  if (!h) return [{ ...OAK_SC_V1, name: 'OAK_SC_V1' }];
  return h.slice(9).split(',').map((v) => {
    const row = oakSCAt(Number(v));
    if (!Number.isFinite(row.heightM)) throw new Error(`bad --height ${v}`);
    return { ...row, name: `oakSCAt(${v})` };
  });
}

/** Apply `--set key=v` / `--set key=v1,v2,v3`; unknown keys are a hard error, not a shrug. */
function variants() {
  const out = base();
  for (const s of sets) {
    const [path, raw] = s.split('=');
    if (!path || raw === undefined) throw new Error(`bad --set ${s}`);
    if (!(path in out[0])) throw new Error(`no OakSC field "${path}"`);
    const vals = raw.split(',').map((v) => Number(v));
    if (vals.some((v) => !Number.isFinite(v))) throw new Error(`--set ${path} needs numbers`);
    const next = [];
    for (const row of out) for (const v of vals) next.push({ ...row, [path]: v, name: `${row.name} ${path}=${v}` });
    out.length = 0;
    out.push(...next);
  }
  return out;
}

const rows = variants();
const report = [];
for (const row of rows) {
  const t0 = Date.now();
  const r = growOakSC(row);
  const wall = Date.now() - t0;
  const s = r.stats;
  const line = {
    name: row.name, ms: Math.round(s.ms), wallMs: wall, nodes: s.nodes, steps: s.steps,
    levels: s.levels, twigs: s.twigs, crownW: +s.crownWidthM.toFixed(2),
    crownH: +s.crownHeightM.toFixed(2), W_H: +s.widthOverHeight.toFixed(2),
    crownW95: +s.crownWidthP95M.toFixed(2), W95_H: +s.widthP95OverHeight.toFixed(2),
    splitY: +s.splitHeightM.toFixed(2), widestY: +s.widestY.toFixed(2),
    envelopeW: +(envelopeHalfWidth(s.widestY, row) * 2).toFixed(2),
    topY: +s.topY.toFixed(2), topTaper: +s.topTaper.toFixed(2), baseTaper: +s.baseTaper.toFixed(2),
    leaderLeanDeg: +s.leaderLeanDeg.toFixed(1), attractors: s.attractors, killedPct: +((100 * s.killed) / Math.max(1, s.attractors)).toFixed(1),
    rBase: +r.radius[0].toFixed(3), rTwig: +Math.min(...r.radius).toFixed(3),
    leaders: s.leaders, leaderRadii: s.leaderRadii.map((v) => +v.toFixed(3)),
    leaderMinRatio: row.leaderMinRatio
  };
  report.push(line);
  if (!json) {
    console.log(`${line.name}`);
    console.log(`  nodes ${line.nodes}  steps ${line.steps}  build ${line.ms} ms (wall ${line.wallMs})`);
    console.log(`  levels ${line.levels}  twigs ${line.twigs}  attractors ${line.attractors} killed ${line.killedPct}%`);
    console.log(`  crown W ${line.crownW} x H ${line.crownH} (W/H ${line.W_H})  silhouette W95 ${line.crownW95} (W95/H ${line.W95_H} - the 95 % silhouette, narrower than crown W/H by the ragged edge band; the planner's 1.0-1.1 gate is on crown W/H)  split ${line.splitY}  widest band ${line.widestY} (envelope ${line.envelopeW})  top ${line.topY}`);
    console.log(`  silhouette topTaper ${line.topTaper} (gate 0.50-0.60)  baseTaper ${line.baseTaper} (gate 0.70-0.85)`);
    console.log(`  radius base ${line.rBase} twig ${line.rTwig}`);
    /* SC2-fix numbers, computed off the node arrays: how sharp the elbows are, whether anything
   * coils back on itself, and whether the trunk is thick enough for the crown. */
  const turns = turnAngles(r).filter((d) => d > 0);
  turns.sort((a, b) => a - b);
  const coilOnsets = coilCount(r, 1, 150);
  const tubes = buildSCTubes(r, OAK_SC_TUBES_V1, row, { r: 0.4, g: 0.3, b: 0.2 });
  const trunkOverCrown = (2 * row.trunkRadiusM) / s.crownWidthP95M;
  console.log('  SC2-fix turn per step: max ' + turns[turns.length - 1].toFixed(1) + ' deg  p95 ' + turns[Math.floor(turns.length * 0.95)].toFixed(1) + ' deg  (cap ' + ((row.maxTurnRad * 180) / Math.PI).toFixed(0) + ')');
  /* SC2fix2 item A/B numbers: how thick the mid-crown limbs are next to the trunk, how much the
   * chains curve per metre in each thickness band, and how many still reverse on themselves. */
  const mid = [];
  const bands = [[0.05, 10], [0.02, 0.05], [0, 0.02]];
  const curv = bands.map(() => []);
  for (let i = 0; i < r.count; i++) {
    const y = r.pos[i * 3 + 1];
    if (r.level[i] > 0 && r.level[i] <= 2 && y > 2 && y < 8) mid.push(r.radius[i]);
    const deg1 = netHeading(r, i, 1);
    if (deg1 <= 0) continue;
    const deg = deg1;
    const rad = r.radius[i];
    for (let b = 0; b < bands.length; b++) if (rad >= bands[b][0] && rad < bands[b][1]) curv[b].push(deg);
  }
  mid.sort((a, b) => a - b);
  const p95 = (a) => (a.length ? a.sort((x, y) => x - y)[Math.floor(a.length * 0.95)] : NaN);
  const rev = reversalCount(r, 2, 180);
  console.log('  SC2fix2 mid-crown limb r median ' + mid[Math.floor(mid.length / 2)].toFixed(3) + ' m = ' + (mid[Math.floor(mid.length / 2)] / row.trunkRadiusM).toFixed(2) + ' x trunk (ref10: leaders ~0.3-0.45, twigs far below)');
  console.log('  SC2fix2 curvature p95 deg/m: thick(>5cm) ' + p95(curv[0]).toFixed(0) + '  limb(2-5cm) ' + p95(curv[1]).toFixed(0) + '  twig(<2cm) ' + p95(curv[2]).toFixed(0) + '  (gate: thick <= 35)');
  /* SC2fix3 item 2 (planner 06:32): is the crown centred over the trunk, does the trunk divide into
   * leaders of SIMILAR size leaving in DIFFERENT azimuths, and does anything thick still elbow? */
  const splitY = row.splitFrac * row.heightM;
  let trunkTopX = 0, trunkTopZ = 0, nCrown = 0, cx = 0, cz = 0;
  for (let i = 0; i < r.count; i++) {
    const y = r.pos[i * 3 + 1];
    if (r.level[i] === 0 && y <= splitY + 1e-6) { trunkTopX = r.pos[i * 3]; trunkTopZ = r.pos[i * 3 + 2]; }
  }
  for (let i = 0; i < r.count; i++) {
    if (r.level[i] < 2) continue;
    cx += r.pos[i * 3]; cz += r.pos[i * 3 + 2]; nCrown++;
  }
  cx /= nCrown; cz /= nCrown;
  const off = Math.hypot(cx - trunkTopX, cz - trunkTopZ) / s.crownWidthP95M;
  // The leader SET, as the code defines it: born off the trunk inside the leader band, carrying a
  // real sector of the crown (leaderMinShare of the nodes) and climbing to the top.
  const own = new Int32Array(r.count).fill(1);
  for (let i = r.count - 1; i > 0; i--) { const p = r.parent[i]; if (p >= 0) own[p] += own[i]; }
  const topY = new Float32Array(r.count);
  for (let i = 0; i < r.count; i++) topY[i] = r.pos[i * 3 + 1];
  for (let i = r.count - 1; i > 0; i--) { const p = r.parent[i]; if (p >= 0) topY[p] = Math.max(topY[p], topY[i]); }
  let lmax = 0;
  for (let i = 0; i < r.count; i++) if (r.level[i] === 1 && r.level[r.parent[i]] === 0) lmax = Math.max(lmax, topY[i]);
  const lead = [];
  for (let i = 0; i < r.count; i++) {
    if (r.level[i] !== 1 || r.level[r.parent[i]] !== 0) continue; // a leader HEAD, not its chain
    const p = r.parent[i], py = r.pos[p * 3 + 1];
    if (py < splitY - 1e-6 || py > splitY + row.leaderBandFrac * row.heightM) continue;
    if (own[i] < r.count * row.leaderMinShare || topY[i] < lmax * 0.85) continue;
    lead.push({ r: r.radius[i], az: Math.atan2(r.pos[i * 3 + 2] - r.pos[p * 3 + 2], r.pos[i * 3] - r.pos[p * 3]) });
  }
  lead.sort((a, b) => b.r - a.r);
  const thick = row.thickRadiusFrac * row.trunkRadiusM;
  const kids = kidsOf(r);
  let thickTurn = 0;
  for (let i = 0; i < r.count; i++) if (r.radius[i] > thick) thickTurn = Math.max(thickTurn, netHeadingInChain(r, kids, i, 1));
  const azs = lead.map((l) => l.az).sort((a, b) => a - b);
  let gap = 0;
  for (let i = 0; i < azs.length; i++) gap = Math.max(gap, i + 1 < azs.length ? azs[i + 1] - azs[i] : azs[0] + Math.PI * 2 - azs[i]);
  const spread = azs.length > 1 ? 360 - (gap * 180) / Math.PI : 0;
  console.log('  SC2fix3 crown centroid offset ' + off.toFixed(3) + ' x crown width (gate <= 0.10)  trunk top (' + trunkTopX.toFixed(2) + ',' + trunkTopZ.toFixed(2) + ') crown centre (' + cx.toFixed(2) + ',' + cz.toFixed(2) + ')');
  console.log('  SC2fix3 leaders ' + lead.length + ' radii [' + lead.slice(0, 6).map((l) => l.r.toFixed(2)).join(' ') + '] largest/2nd ' + (lead.length > 1 ? (lead[0].r / lead[1].r).toFixed(2) : 'n/a') + ' (gate <= 1.4)  azimuth spread ' + spread.toFixed(0) + ' deg (gate >= 200)');
  console.log('  SC2fix3 max turn WITHIN A CHAIN within 1 m, r > ' + thick.toFixed(3) + ' m: ' + thickTurn.toFixed(0) + ' deg (gate <= 30)');
  console.log('  SC2fix2 reversals: ' + rev + ' chains turn > 180 deg over 2 m (gate 0)');
  console.log('  SC2-fix coils: ' + coilOnsets + ' chains REVERSE (net heading change > 150 deg over 1 m) (gate 0)  trunk/crown width ' + trunkOverCrown.toFixed(3) + ' (ref10 ~0.11)');
  /* SC2b: the per-tree bark atlas - one rectangle per fat chain, constant texel density, thin ones
   * plain, and the bake's own cost (the browser bakes it in a worker; this is the same function). */
  const bark = oakBarkAt(row.heightM);
  const atlas = buildSCBarkAtlas(r, row, bark);
  const bake = bakeSCBarkMaps(r, { w: atlas.w, h: atlas.h, plain: atlas.plain, chains: atlas.chains, patterned: atlas.patterned }, row.heightM, bark);
  console.log('  SC2b bark atlas: ' + atlas.w + 'x' + atlas.h + ' px at ' + atlas.pxPerM + ' px/m, '
    + atlas.patterned + ' chain rects + ' + atlas.plainChains + ' plain (overflow ' + atlas.overflow + '), '
    + atlas.areaM2.toFixed(1) + ' m^2 of patterned bark, ' + (4 * atlas.w * atlas.h * 4 / 1048576).toFixed(1) + ' MB of maps, bake ' + bake.ms.toFixed(0) + ' ms');
  const trunk = atlas.chains.reduce((a, b) => (b.rMax > a.rMax ? b : a), atlas.chains[0]);
  const lag = (across) => {
    const n = across ? trunk.w : trunk.h, m = across ? trunk.h : trunk.w;
    const line = [];
    for (let k = 0; k < n; k++) { let s = 0; for (let j = 0; j < m; j++) s += bake.albedo[(((trunk.y + (across ? j : k)) * atlas.w) + trunk.x + (across ? k : j)) * 4]; line.push(s / m); }
    const mean = line.reduce((x, y) => x + y, 0) / n;
    let den = 0; for (const v of line) den += (v - mean) * (v - mean);
    for (let L = 1; L < n; L++) { let num = 0; for (let k = 0; k + L < n; k++) num += (line[k] - mean) * (line[k + L] - mean); if (num / den < 0.3) return L; }
    return n;
  };
  const across = lag(true), along = lag(false);
  console.log('  SC2b plate anisotropy on the trunk: decorrelates after ' + (across / atlas.pxPerM * 100).toFixed(1)
    + ' cm ACROSS the limb vs ' + (along / atlas.pxPerM * 100).toFixed(1) + ' cm ALONG it (' + (along / across).toFixed(1) + 'x, ref4/ref5 plates 3-8 cm wide, 10-40 cm long)');
  console.log('  mesh: ' + tubes.info.verts + ' verts ' + tubes.info.tris + ' tris ' + Math.round(tubes.info.ms) + ' ms  steep joins -> cone ' + tubes.info.steepJoins);
  /* SC2e (user item 4): the count a reviewer can actually COUNT in `?sc=lines&minR=0.03`, which draws
   * every node of r >= minR as a constant-width line: the children of the split that are thick enough
   * to be leaders (>= LEADER_M absolute, not a fraction of the thickest), with their radii and the
   * sinuosity of the chain each one heads (path length over straight distance: 1.00 is a plumb line).
   * Target 3-5 leaders, sinuous. */
  const eLEADER_M = 0.12;
  const eKids = new Map();
  for (let i = 1; i < r.count; i++) {
    const q = r.parent[i];
    if (!eKids.has(q)) eKids.set(q, []);
    eKids.get(q).push(i);
  }
  const eTrunk = new Set();
  {
    let cur = 0;
    for (let g = 0; g < 5000; g++) {
      eTrunk.add(cur);
      const ks = eKids.get(cur) ?? [];
      if (!ks.length) break;
      cur = ks.reduce((a, b) => (r.radius[a] >= r.radius[b] ? a : b));
    }
  }
  const eSplitY = row.splitFrac * row.heightM;
  const eThick = [];
  for (let i = 1; i < r.count; i++) {
    if (!eTrunk.has(r.parent[i]) || eTrunk.has(i)) continue; // a LEADER leaves the trunk; it is not the trunk
    if (r.pos[r.parent[i] * 3 + 1] < eSplitY) continue; // born at or above the split
    if (r.radius[i] >= eLEADER_M) eThick.push(i);
  }
  eThick.sort((a, b) => r.radius[b] - r.radius[a]);
  const eSin = eThick.slice(0, 8).map((i) => {
    let n = i, len = 0, px = r.pos[i * 3], py = r.pos[i * 3 + 1], pz = r.pos[i * 3 + 2];
    const sx = px, sy = py, sz = pz;
    for (let g = 0; g < 900; g++) {
      const ks = (eKids.get(n) ?? []).filter((c) => r.radius[c] >= 0.03);
      if (!ks.length) break;
      n = ks.reduce((a, b) => (r.radius[a] >= r.radius[b] ? a : b));
      const nx = r.pos[n * 3], ny = r.pos[n * 3 + 1], nz = r.pos[n * 3 + 2];
      len += Math.hypot(nx - px, ny - py, nz - pz);
      px = nx; py = ny; pz = nz;
    }
    return len / Math.max(0.5, Math.hypot(px - sx, py - sy, pz - sz));
  });
  console.log(`  SC2e leaders >= ${eLEADER_M} m of the split (what ?sc=lines&minR=0.03 shows): ${eThick.length} -> [${eThick.slice(0, 8).map((i) => r.radius[i].toFixed(3)).join(' ')}]  sinuosity [${eSin.map((v) => v.toFixed(2)).join(' ')}] (target 3-5 leaders, sinuous > 1.05)`);
  printScaffoldGates(r, row);
  console.log(`  leaders (children of the split >= ${row.leaderMinRatio} x the thickest): ${line.leaders} -> [${line.leaderRadii.join(' ')}]  lean ${line.leaderLeanDeg} deg from vertical over the first 3 m (gate 30-50)`);
  }
}
if (json) console.log(JSON.stringify(report, null, 1));
