/**
 * oakTwigGates.mjs - the SC2j gates: witch's-broom tufts, who owns the thick end of the tree, the
 * worst corner in a run that is not a fork, and how much the trunk's ring radius jumps ring to ring.
 * Read-only over a grown result; called from oak_sc_probe.mjs through oakScaffoldGates.mjs.
 */
import { OAK_SC_V1 } from '../src/config/oakSC.ts';
import { kidMap } from './oakScaffoldGates.mjs';
import { seg } from './oakScaffoldGates.mjs';

export function printTwigGates(r, scaf, H) {
  jGates(r, scaf);
  trunkRingStep(r, scaf);
  sc2kGates(r, H);
}
/** SC2j gates (planner 10:40): no witch's-broom bristles, the scaffold dominates the thickness, and
 * no corner in a twig that is not a fork. */
function jGates(r, scaf) {
  const kid = kidMap(r);
  const thin = OAK_SC_V1.thickRadiusFrac * OAK_SC_V1.trunkRadiusM;
  let maxKids = 0,
    maxKidsAt = -1,
    bristles = 0;
  for (const [p, kids] of kid) {
    if (r.radius[p] > thin) continue;
    if (kids.length > maxKids) {
      maxKids = kids.length;
      maxKidsAt = p;
    }
    for (let a = 0; a < kids.length; a++)
      for (let b = a + 1; b < kids.length; b++) {
        const va = dirTo(r, p, kids[a]),
          vb = dirTo(r, p, kids[b]);
        const deg = (Math.acos(Math.max(-1, Math.min(1, va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2]))) * 180) / Math.PI;
        const mid = Math.hypot(r.pos[kids[a] * 3] - r.pos[kids[b] * 3], r.pos[kids[a] * 3 + 1] - r.pos[kids[b] * 3 + 1], r.pos[kids[a] * 3 + 2] - r.pos[kids[b] * 3 + 2]);
        if (deg < 5 && mid < 0.2) bristles++;
      }
  }
  // The scaffold must own the thick end of the tree: who has a base radius over 0.3 x the trunk?
  // A chain's BASE is where it leaves something: a fork, or the trunk. Who is over 0.3 x the trunk?
  const heavy = { scaf: 0, other: 0 };
  for (let i = 1; i < r.count; i++) {
    const p = r.parent[i];
    if ((kid.get(p)?.length ?? 0) < 2) continue; // mid-chain, so not a base
    if (r.radius[i] <= 0.3 * r.radius[0]) continue;
    if (scaf[i]) heavy.scaf++;
    else heavy.other++;
  }
  // Turn per node, anywhere, except where a chain starts at a fork.
  let corner = 0,
    cornerAt = -1;
  for (let i = 2; i < r.count; i++) {
    const p = r.parent[i],
      q = r.parent[p];
    // "except at a fork" (planner): the FIRST node off a node that carries two children is the fork
    // itself, and its angle is the branch leaving. Mid-chain nodes are what this gate is about.
    if (q < 0 || (kid.get(p)?.length ?? 0) >= 2) continue;
    const [dx, dy, dz, dl] = seg(r, p, i),
      [ex, ey, ez, el] = seg(r, q, p);
    const deg = (Math.acos(Math.max(-1, Math.min(1, (dx * ex + dy * ey + dz * ez) / (dl * el)))) * 180) / Math.PI;
    if (deg > corner) {
      corner = deg;
      cornerAt = i;
    }
  }
  console.log(`  SC2j thin node with most children: ${maxKids} (gate <= 2) at y ${(r.pos[maxKidsAt * 3 + 1] / 12.6).toFixed(2)} H; bristle pairs (< 5 deg, < 20 cm): ${bristles} (gate 0)`);
  console.log(`  SC2j chains over 0.3 x trunk r at their base: scaffold ${heavy.scaf} (gate <= 9), off-scaffold ${heavy.other} (gate 0)`);
  console.log(`  SC2j worst turn per node off a fork: ${corner.toFixed(0)} deg at y ${(r.pos[cornerAt * 3 + 1] / 12.6).toFixed(2)} H, node ${cornerAt} r ${r.radius[cornerAt].toFixed(3)} (gate <= 40, forks exempt)`);
}

/** Unit direction from node `a` to node `b`. */
function dirTo(r, a, b) {
  const dx = r.pos[b * 3] - r.pos[a * 3],
    dy = r.pos[b * 3 + 1] - r.pos[a * 3 + 1],
    dz = r.pos[b * 3 + 2] - r.pos[a * 3 + 2],
    l = Math.hypot(dx, dy, dz) || 1;
  return [dx / l, dy / l, dz / l];
}

/** SC2j item 2, as far as the node data can see it: how much the trunk's ring radius jumps from one
 * ring to the next. The collar offset lives in the tube builder and is NOT in this number - the
 * number is the authored radius, which is where the stepDownFrac step was. */
function trunkRingStep(r, scaf) {
  const stem = [];
  for (let i = 0; i < r.count; i++) if (scaf[i] && r.level[i] === 0) stem.push(i);
  stem.sort((a, b) => r.pos[a * 3 + 1] - r.pos[b * 3 + 1]);
  const inStem = new Set(stem),
    kid = kidMap(r);
  let worst = 0,
    over = 0,
    pairs = 0,
    worstY = 0;
  for (let k = 1; k < stem.length; k++) {
    const a = r.radius[stem[k - 1]],
      b = r.radius[stem[k]];
    if (a <= 0 || b <= 3 * OAK_SC_V1.tipRadiusM || r.parent[stem[k]] !== stem[k - 1]) continue; // tip rings are a taper, not a seam // only true neighbours: the trunk's own chain
    // The top ring of the stem is a taper to the leader's tip, not a seam: require the upper ring to
    // have its own ring above it.
    if (!(kid.get(stem[k]) ?? []).some((c) => inStem.has(c))) continue;
    const d = Math.abs(b - a) / a;
    pairs++;
    if (d > worst) {
      worst = d;
      worstY = r.pos[stem[k] * 3 + 1];
    }
    if (d > 0.08) over++;
  }
  console.log(`  SC2j trunk ring step (authored radius only): worst ${(worst * 100).toFixed(1)} % per ring at ${(worstY / 12.6).toFixed(2)} H, ${over} of ${pairs} rings over 8 % (gate <= 8)`);
}

/* SC2k gates (planner 11:20). Three measures the SC2j numbers did not cover: what a scaffold chain
 ENDS on (a saw-cut disc reads as a sawn branch), how much the trunk's surface steps from ring to ring
 measured on the EMITTED vertices - collar, flare and all, because the radius array lies once a collar
 exists - and the crown's width as the CAMERA sees it, which is the only width the review photo has. */
function sc2kGates(r, H) {
  endStubs(r, H);
}

/** 1. Every scaffold chain end: its ring radius against its thickest child, or against a twig tip when
 * it has none (the gate: <= 1.2 x the child, <= 2 x the tip). The worst five, with where they are. */
function endStubs(r, H) {
  const n = r.count,
    tip = Math.min(...r.radius.subarray(0, n));
  const kid = kidMap(r),
    worst = [];
  for (let i = 0; i < n; i++) {
    if (!r.scaffold[i]) continue;
    const ks = (kid.get(i) ?? []).filter((c) => r.scaffold[c]);
    if (ks.length > 0) continue; // not an end of a scaffold chain
    const kids = kid.get(i) ?? [];
    const big = kids.length === 0 ? tip : Math.max(...kids.map((c) => r.radius[c]));
    worst.push({ i, v: r.radius[i] / big, y: r.pos[i * 3 + 1] / H, x: r.pos[i * 3], z: r.pos[i * 3 + 2], kids: kids.length });
  }
  worst.sort((a, b) => b.v - a.v);
  // 1e-3: the cap is written into a Float32 array, so a capped end reads 1.20000005 and would all
  // count as over on a strict compare.
  const over = worst.filter((w) => (w.kids === 0 ? w.v > 2 + 1e-3 : w.v > 1.2 + 1e-3)).length;
  const top = worst.slice(0, 5).map((w) => `${w.v.toFixed(2)}x at ${w.y.toFixed(2)} H (${w.x.toFixed(1)}, ${w.z.toFixed(1)})`).join(', ');
  console.log(`  SC2k sawn ends: ${over} of ${worst.length} scaffold chain ends over the cap (end r <= 1.2 x its thickest child, <= 2 x a twig tip if childless); worst five: ${top}`);
}

/* 2. The trunk's surface step, measured on the EMITTED ring vertices (the planner's gate), is NOT
 implementable on today's mesh: buildSCTubes keeps the vertex -> node index (`vnode`) as a local and
 never puts it on the geometry, so a ring of vertices cannot be attributed to the node that authored
 it. Every workaround tried this round (height bins, radial bands, medians, maxima) either cancelled
 the collar - a cos round a ring has the ring's own radius as its median - or read a limb's
 cross-section as trunk. What is reported instead: the SC2j gate on the authored radius array, plus
 the plates. The fix belongs in OAK3: emit `vnode` as a buffer attribute and read the ring step off
 it. Recorded in docs/arch/OAK1_REPORT.md and carried into the OAK3 audit. */
