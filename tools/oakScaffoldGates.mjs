/* oakScaffoldGates.mjs - the Weber-Penn scaffold gates (OAK2-SC2g/SC2h), read off the GROWN tree.

   The planner's gates are about what the mesh and the pictures will show, so every number here is
   measured on the grown skeleton - `res.scaffold` marks the authored nodes - never on the row that
   asked for them. Called from tools/oak_sc_probe.mjs; it grows nothing and writes nothing.

   How to change safely: a "chain" is a maximal run of same-level scaffold children, which is how
   scaffold.ts authors them and how the SC mesh draws them.
*/
import { OAK_SCAFFOLD_V1 } from '../src/config/oakScaffold.ts';
import { OAK_SC_V1 } from '../src/config/oakSC.ts';

import { printTwigGates } from './oakTwigGates.mjs';

export function printScaffoldGates(r, row) {
  const H = row.heightM,
    trunkR = r.radius[0],
    scaf = r.scaffold;
  const kidsSame = new Map(); // a scaffold chain continues through the child of the same level
  for (let i = 0; i < r.count; i++) {
    const p = r.parent[i];
    if (!scaf[i] || p < 0 || !scaf[p] || r.level[i] !== r.level[p]) continue;
    if (!kidsSame.has(p)) kidsSame.set(p, i);
  }
  const chainOf = (head) => {
    const c = [head];
    let i = head;
    while (kidsSame.has(i)) {
      i = kidsSame.get(i);
      c.push(i);
    }
    return c;
  };
  let leadTop = 0;
  for (let i = 0; i < r.count; i++) if (scaf[i] && r.level[i] === 0 && r.radius[i] >= 0.35 * trunkR) leadTop = Math.max(leadTop, r.pos[i * 3 + 1]);
  const lat = [];
  for (let i = 0; i < r.count; i++) if (scaf[i] && r.level[i] === 1 && r.level[r.parent[i]] === 0) lat.push(i);
  lat.sort((a, b) => r.pos[a * 3 + 1] - r.pos[b * 3 + 1]);
  // SC2h: the leader's own division at the top of the trunk is not a lateral; the gate counts the limbs
  // that leave the trunk over the authored lateral band (0.22-0.6 H).
  const crownLimbs = lat.filter((i) => r.pos[i * 3 + 1] > OAK_SCAFFOLD_V1.topFrac * H + 0.05);
  for (let i = lat.length - 1; i >= 0; i--) if (r.pos[lat[i] * 3 + 1] > OAK_SCAFFOLD_V1.topFrac * H + 0.05) lat.splice(i, 1);
  // The azimuth of a limb is the direction it LEAVES its host, not the bearing of its first node from
  // the world origin: the trunk leans and curves, and one step out of a stem that is itself 0.5 m off
  // the axis reads as a completely different azimuth.
  const azOf = (i) => Math.atan2(r.pos[i * 3 + 2] - r.pos[r.parent[i] * 3 + 2], r.pos[i * 3] - r.pos[r.parent[i] * 3]);
  const gaps = [];
  for (let k = 1; k < lat.length; k++) {
    const d = azOf(lat[k]) - azOf(lat[k - 1]);
    gaps.push(Math.round((Math.abs(d) > Math.PI ? 2 * Math.PI - Math.abs(d) : Math.abs(d)) * (180 / Math.PI)));
  }
  console.log(`  SC2g central leader reaches ${(leadTop / H).toFixed(2)} H at r >= 0.35 x the trunk base (gate >= 0.55 H)`);
  console.log(`  SC2g laterals ${lat.length} base heights ${lat.map((i) => (r.pos[i * 3 + 1] / H).toFixed(2)).join(' ')} H (gate 6-9 over 0.22-0.6 H)`);
  console.log(`  SC2g azimuth gaps ${gaps.join(' ')} deg (gate 110-170)  radii ${lat.map((i) => (r.radius[i] / trunkR).toFixed(2)).join(' ')} x trunk BASE, ${lat.map((i) => (r.radius[i] / r.radius[r.parent[i]]).toFixed(2)).join(' ')} x the LOCAL trunk (ref10: 0.4-0.5 at the junction)`);
  leaderDivision(r, scaf, lat, chainOf, H, trunkR, crownLimbs.length);
  chainGates(r, scaf, lat, chainOf);
  crownGates(r, scaf, H);
}

/** SC2h item 1: the leader must THIN and DIVIDE, no chain may end blunt, and the low limbs must reach
 * the crown edge. */
function leaderDivision(r, scaf, lat, chainOf, H, trunkR, crownLimbs) {
  let hTop = 0;
  for (let i = 0; i < r.count; i++) if (scaf[i] && r.level[i] === 0 && r.pos[i * 3 + 1] > r.pos[hTop * 3 + 1]) hTop = i;
  // The division is spread over the last few nodes of the leader (one limb per node, as an oak does
  // it), so the gate counts rising limbs leaving the top twentieth of the height.
  const zone = r.pos[hTop * 3 + 1] - 0.05 * H;
  let dividing = 0;
  for (let i = 1; i < r.count; i++) {
    const p = r.parent[i];
    if (scaf[i] && r.level[i] === 1 && r.level[p] === 0 && r.pos[p * 3 + 1] >= zone && r.pos[i * 3 + 1] > r.pos[p * 3 + 1]) dividing++;
  }
  const hasKid = new Uint8Array(r.count);
  for (let i = 1; i < r.count; i++) hasKid[r.parent[i]] = 1;
  let tipMax = 0;
  for (let i = 0; i < r.count; i++) if (!hasKid[i] && r.level[i] >= 3) tipMax = Math.max(tipMax, r.radius[i]);
  let blunt = 0,
    bluntWorst = 0;
  for (let i = 0; i < r.count; i++) if (!hasKid[i] && r.radius[i] > 2 * tipMax) {
    blunt++;
    bluntWorst = Math.max(bluntWorst, r.radius[i]);
  }
  const w = r.stats.crownWidthM;
  // The reach is measured DOWN the limb (the chain), not up to the trunk: the gate is how far out of
  // the crown the lowest limbs actually get.
  const low = lat.slice(0, 3).map((head) => Math.max(...chainOf(head).map((i) => Math.hypot(r.pos[i * 3], r.pos[i * 3 + 2]))) / w);
  console.log(`  SC2h leader ends at ${(r.pos[hTop * 3 + 1] / H).toFixed(2)} H with r ${(r.radius[hTop] / trunkR).toFixed(2)} x trunk base and ${dividing} crowning limbs (gate <= 0.3 x trunk, >= 2, ${crownLimbs} authored)`);
  console.log(`  SC2h blunt ends (leaf r > 2 x the twig tip ${tipMax.toFixed(3)}): ${blunt}, worst ${(bluntWorst / trunkR).toFixed(2)} x trunk (gate: none)`);
  console.log(`  SC2h reach of the lowest 3 laterals ${low.map((v) => v.toFixed(2)).join(' ')} x crown W (gate >= 0.38)`);
  const t = twigTurn(r, scaf);
  console.log(`  SC2h twig total turn over its run: max ${t.max.toFixed(0)} deg over ${t.n} thin chains, ${t.over} past ${OAK_SC_V1.twigTurnTotalDeg} (gate: none)`);
}

/** The turn a thin chain accumulates from its fork - what makes a hook or a circle at the crown edge. */
function twigTurn(r, scaf) {
  const kid = kidMap(r);
  const thin = OAK_SC_V1.thickRadiusFrac * OAK_SC_V1.trunkRadiusM;
  let max = 0,
    over = 0,
    n = 0;
  for (let head = 2; head < r.count; head++) {
    const p0 = r.parent[head];
    if (p0 < 2 || (kid.get(p0)?.length ?? 0) !== 1) continue;
    if (r.radius[head] > thin || scaf[head]) continue;
    const ch = [head];
    let cur = head;
    for (;;) {
      const nx = kid.get(cur) ?? [];
      if (nx.length !== 1) break;
      cur = nx[0];
      ch.push(cur);
    }
    let turn = 0,
      prev = null;
    for (let k = 1; k < ch.length; k++) {
      const [dx, dy, dz, dl] = seg(r, ch[k - 1], ch[k]);
      if (prev) turn += (Math.acos(Math.max(-1, Math.min(1, (dx * prev[0] + dy * prev[1] + dz * prev[2]) / dl))) * 180) / Math.PI;
      prev = [dx / dl, dy / dl, dz / dl];
    }
    n++;
    if (turn > max) max = turn;
    if (turn > OAK_SC_V1.twigTurnTotalDeg) over++;
  }
  return { max, over, n };
}

/** The shape of each authored limb: how it leaves the trunk, how straight it runs, where it elbows,
 *  and whether anything hangs off it. */
function chainGates(r, scaf, lat, chainOf) {
  const ang = [],
    hgt = [],
    chordArc = [],
    elbows = [];
  for (const head of lat) {
    const ch = chainOf(head);
    let len = 0,
      elb = 0,
      a3 = 0,
      n3 = 0,
      prev = null;
    for (let k = 1; k < ch.length; k++) {
      const [dx, dy, dz, dl] = seg(r, ch[k - 1], ch[k]);
      len += dl;
      if (prev) {
        const dot = (dx * prev[0] + dy * prev[1] + dz * prev[2]) / (dl * Math.hypot(...prev) || 1);
        if ((Math.acos(Math.max(-1, Math.min(1, dot))) * 180) / Math.PI >= 15) elb++;
      }
      if (k <= Math.max(1, Math.round((ch.length - 1) / 3))) {
        a3 += (Math.acos(Math.max(-1, Math.min(1, dy / (dl || 1)))) * 180) / Math.PI;
        n3++;
      }
      prev = [dx, dy, dz];
    }
    const straight = Math.hypot(r.pos[ch[ch.length - 1] * 3] - r.pos[head * 3], r.pos[ch[ch.length - 1] * 3 + 1] - r.pos[head * 3 + 1], r.pos[ch[ch.length - 1] * 3 + 2] - r.pos[head * 3 + 2]);
    ang.push(a3 / Math.max(1, n3));
    hgt.push(r.pos[head * 3 + 1]);
    chordArc.push(straight / Math.max(0.5, len));
    elbows.push(elb);
  }
  const rho = spearman(ang, hgt);
  // Side branches hang off EVERY node of the limb, not off its head: count the scaffold children of the
  // whole subtree, which is what "no bare rod sections" is about.
  const subs = lat.map((head) => {
    const own = new Set(chainOf(head));
    for (const nd of own) for (let i = 0; i < r.count; i++) if (r.parent[i] === nd && r.scaffold[i] && r.level[i] === 2) own.add(i);
    return [...own].filter((i) => r.level[i] === 2).length;
  });
  console.log(`  SC2g angle from vertical, first third: low ${ang[0].toFixed(0)} high ${ang[ang.length - 1].toFixed(0)} deg (gate low >= 70, high <= 50)  Spearman vs height ${rho.toFixed(2)} (gate <= -0.7)`);
  console.log(`  SC2g chord/arc ${chordArc.map((v) => v.toFixed(2)).join(' ')} (gate 0.82-0.92)  elbows ${elbows.join(' ')} (gate >= 4 of 15-35 deg)`);
  console.log(`  SC2g side branches per lateral ${subs.join(' ')} (gate >= 1 per 0.8 m from 0.1 of the limb)`);
}

/** The segment from node a to node b: [dx, dy, dz, length]. */
export function seg(r, a, b) {
  const dx = r.pos[b * 3] - r.pos[a * 3],
    dy = r.pos[b * 3 + 1] - r.pos[a * 3 + 1],
    dz = r.pos[b * 3 + 2] - r.pos[a * 3 + 2];
  return [dx, dy, dz, Math.hypot(dx, dy, dz) || 1];
}

/** Spearman's rho. The rank must sit AT THE ORIGINAL INDEX - mapping it to the sorted index returns the
 * identity permutation and every rho reads +1. */
function spearman(xs, ys) {
  const rank = (v) => {
    const o = v.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]);
    const out = new Array(v.length);
    o.forEach((e, i) => {
      out[e[1]] = i;
    });
    return out;
  };
  const ra = rank(xs),
    rh = rank(ys);
  const n = xs.length,
    ma = ra.reduce((s, x) => s + x, 0) / n,
    mh = rh.reduce((s, x) => s + x, 0) / n;
  let num = 0,
    da = 0,
    dh = 0;
  for (let i = 0; i < n; i++) {
    num += (ra[i] - ma) * (rh[i] - mh);
    da += (ra[i] - ma) ** 2;
    dh += (rh[i] - mh) ** 2;
  }
  return num / Math.max(1e-6, Math.sqrt(da * dh));
}

/** SC2i gates (planner 10:15): the DOME silhouette, fork-ended limbs, short fractal twigs, and the
 * leader's step-down above each limb. */
function crownGates(r, scaf, H) {
  silhouette(r, H);
  const kid = kidMap(r);
  twigs(r, scaf, kid);
  tips(r, scaf, kid);
  printTwigGates(r, scaf, H);
}

/** SC2i item 1 gate: the widest row of the silhouette, and how wide the crown still is at 0.2 H. */
function silhouette(r, H) {
  const nb = 50;
  const band = new Float32Array(nb);
  for (let i = 0; i < r.count; i++) {
    const b = Math.floor((r.pos[i * 3 + 1] / H) * nb);
    if (b < 0 || b >= nb) continue;
    band[b] = Math.max(band[b], Math.hypot(r.pos[i * 3], r.pos[i * 3 + 2]) * 2);
  }
  let wi = 0;
  for (let b = 1; b < nb - 1; b++) if (band[b] > band[wi]) wi = b;
  const at = (f) => band[Math.round(f * nb)] ?? 0;
  console.log(`  SC2i silhouette widest row ${(wi / nb).toFixed(2)} H (gate 0.30-0.40), width at 0.2 H ${(at(0.2) / band[wi]).toFixed(2)} x widest (gate >= 0.75), at 0.9 H ${(at(0.9) / band[wi]).toFixed(2)}`);
}

/** Walk a thin chain from `head` to its end: [length fork-to-fork, total turn, end node]. */
function walkRun(r, kid, head, p0) {
  let len = Math.hypot(r.pos[head * 3] - r.pos[p0 * 3], r.pos[head * 3 + 1] - r.pos[p0 * 3 + 1], r.pos[head * 3 + 2] - r.pos[p0 * 3 + 2]);
  let turn = 0,
    cur = head,
    prev = null;
  for (;;) {
    const nx = kid.get(cur) ?? [];
    if (nx.length !== 1) break;
    const n = nx[0];
    const dx = r.pos[n * 3] - r.pos[cur * 3],
      dy = r.pos[n * 3 + 1] - r.pos[cur * 3 + 1],
      dz = r.pos[n * 3 + 2] - r.pos[cur * 3 + 2],
      dl = Math.hypot(dx, dy, dz) || 1;
    len += dl;
    if (prev) turn += (Math.acos(Math.max(-1, Math.min(1, (dx * prev[0] + dy * prev[1] + dz * prev[2]) / dl))) * 180) / Math.PI;
    prev = [dx / dl, dy / dl, dz / dl];
    cur = n;
  }
  return [len, turn, cur];
}

/** SC2i item 3 gate: how long a twig is between forks, and how thick the ends are in the outer shell. */
function twigs(r, scaf, kid) {
  const thin = OAK_SC_V1.thickRadiusFrac * OAK_SC_V1.trunkRadiusM;
  const runs = [];
  let ends = 0,
    loops = 0;
  const wR = r.stats.crownWidthM * 0.5;
  for (let head = 2; head < r.count; head++) {
    const p0 = r.parent[head];
    if (p0 < 2 || (kid.get(p0)?.length ?? 0) !== 1) continue;
    if (r.radius[head] > thin || scaf[head]) continue;
    const [len, turn, end] = walkRun(r, kid, head, p0);
    runs.push(len);
    if (turn > 180) loops++;
    const rr = Math.hypot(r.pos[end * 3], r.pos[end * 3 + 2]);
    if (rr > wR - 1 && rr <= wR) ends++;
  }
  runs.sort((a, b) => a - b);
  const H = r.stats.crownHeightM + 1;
  const vol = Math.max(1, 2 * Math.PI * (wR - 0.5) * 1 * Math.max(1, H * 0.5)); // the 1 m shell, as an annulus of half the crown
  console.log(`  SC2i twig runs ${runs.length} median ${(runs[Math.floor(runs.length / 2)] ?? 0).toFixed(2)} m (gate 0.2-0.4), loops > 180 deg: ${loops} (gate 0), twig ends in the outer 1 m shell ${(ends / vol).toFixed(2)} / m3 (gate >= 3 x SC2h)`);
}

/** SC2i item 2 gate: no thick leaf, and no hard bend where the limb should be easing out. */
function tips(r, scaf, kid) {
  const hasKid = new Uint8Array(r.count);
  for (let i = 1; i < r.count; i++) hasKid[r.parent[i]] = 1;
  let tipMax = 0;
  for (let i = 0; i < r.count; i++) if (!hasKid[i] && r.level[i] >= 3) tipMax = Math.max(tipMax, r.radius[i]);
  let stubs = 0;
  for (let i = 0; i < r.count; i++) if (scaf[i] && !hasKid[i] && r.radius[i] > 3 * tipMax) stubs++;
  let lastElbow = 0;
  for (let i = 0; i < r.count; i++) {
    if (!scaf[i] || !hasKid[i]) continue;
    const ch = [i];
    let cur = i;
    for (;;) {
      const nx = kid.get(cur) ?? [];
      if (nx.length !== 1 || !scaf[nx[0]]) break;
      cur = nx[0];
      ch.push(cur);
    }
    let prev = null;
    for (let k = Math.max(1, ch.length - 3); k < ch.length; k++) {
      const [dx, dy, dz, dl] = seg(r, ch[k - 1], ch[k]);
      if (prev) lastElbow = Math.max(lastElbow, (Math.acos(Math.max(-1, Math.min(1, (dx * prev[0] + dy * prev[1] + dz * prev[2]) / dl))) * 180) / Math.PI);
      prev = [dx / dl, dy / dl, dz / dl];
    }
  }
  console.log(`  SC2i scaffold stubs (leaf r > 3 x twig tip ${(3 * tipMax).toFixed(3)}): ${stubs} (gate 0)  worst elbow in the last 3 nodes ${lastElbow.toFixed(0)} deg (gate <= 35)`);
}

/** Every node's children, as a map - the gate module walks the tree in four places and this is the
 * one place that builds the index. */
export function kidMap(r) {
  const kid = new Map();
  for (let i = 1; i < r.count; i++) {
    const p = r.parent[i];
    const l = kid.get(p);
    if (l) l.push(i);
    else kid.set(p, [i]);
  }
  return kid;
}
