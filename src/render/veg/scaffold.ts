/* scaffold.ts - the Weber-Penn SCAFFOLD of the oak: trunk, big laterals, sub-limbs (OAK2-SC2g).

   ref10 is not a vase of rods. It is ONE central leader that keeps going to ~0.63 H, big laterals
   leaving it one at a time at different heights ~140 deg apart, the low ones near horizontal, every
   limb elbowing 15-35 deg every tenth of its length, and side branches along the whole limb. Space
   colonization cannot produce that from a fork: it optimises toward attractors, which makes smooth
   arcs of even thickness. So the skeleton is authored first, with the parameters of

     Weber, O. & Penn, J. (1995). "Creation and Rendering of Realistic Trees". (The model Blender's
     Sapling add-on is built on: trunk / branches / sub-branches, each with length, angle, rotate,
     curve, curveRes, curveV.)

   and SC then fills the fine net from EVERY scaffold node (they are ordinary nodes of the same Grow
   structure, so the attractor loop, the pipe model and the tube builder need to know nothing new).

   Inputs: the SC row (height, dome envelope, seed), the scaffold row, an empty Grow.
   Outputs: nodes appended to `g` with `g.scaffold[i] = 1`, and the list of their indices.
   Deterministic: every random number is rand(seed, chainIndex, k) from core/rng.ts.

   Invariants:
    - the trunk is chain 0, level 0, and it is the LONGEST chain (the central leader gate walks it);
    - a lateral's first node is a child of a trunk node, at the trunk's own radius there;
    - no scaffold node leaves the crown envelope (limb tips stop at the wall, like the attractors);
    - the kinks are NOT smoothed: scShape's straightening and Laplacian skip `g.scaffold` nodes.

   How to change safely: all numbers are in config/oakScaffold.ts. Limb LENGTH is bounded by the
   envelope, so widening the crown widens the limbs; do not add a length cap here as well.
*/
import { rand } from '../../core/rng';
import { envelopeHalfWidth } from './scEnvelope';
import { growNode } from './scShape';
import { blendTrunkSteps, capOffScaffold, fadeScaffoldEnds } from './scRadii';
import type { OakScaffold } from '../../config/oakScaffold';
import type { OakSC } from '../../config/oakSC';
import type { Grow } from './scShape';

const D2R = Math.PI / 180;

/** Rotate `v` about the unit `axis` by `ang` (Rodrigues, "Finite rotation formula", Euler 1775). */
function rot(v: number[], axis: number[], ang: number): void {
  const c = Math.cos(ang),
    s = Math.sin(ang);
  const d = axis[0]! * v[0]! + axis[1]! * v[1]! + axis[2]! * v[2]!;
  const cx = axis[1]! * v[2]! - axis[2]! * v[1]!,
    cy = axis[2]! * v[0]! - axis[0]! * v[2]!,
    cz = axis[0]! * v[1]! - axis[1]! * v[0]!;
  v[0] = v[0]! * c + cx * s + axis[0]! * d * (1 - c);
  v[1] = v[1]! * c + cy * s + axis[1]! * d * (1 - c);
  v[2] = v[2]! * c + cz * s + axis[2]! * d * (1 - c);
}

function norm(v: number[]): void {
  const l = Math.hypot(v[0]!, v[1]!, v[2]!) || 1;
  v[0] = v[0]! / l;
  v[1] = v[1]! / l;
  v[2] = v[2]! / l;
}

/** Append one node. `dir` is the branch's own heading, which SC inherits (see scShape `steer`). */
function push(g: Grow, x: number, y: number, z: number, dir: number[], parent: number, level: number): number {
  return growNode(g, x, y, z, dir, parent, level, true); // one place creates a node - see scShape.growNode
}

/** Outside the dome, or above the tree? A limb stops where an attractor would stop. BELOW the crown's
 * bottom (the split) the envelope is 0 by definition, but ref10's lowest limbs leave the trunk at
 * 0.22 H - so the clamp there is the crown's own bottom width, not nothing. */
function outside(x: number, y: number, z: number, o: OakSC, level: number): boolean {
  if (y >= o.heightM * 0.995) return true;
  if (level === 0) return false;
  // The envelope's own bottom is `splitFrac * H`, where its half-width is 0 by definition; the width a
  // limb may use down there is the width the envelope has a tenth of the way INTO the crown.
  const yFloor = o.splitFrac * o.heightM + 0.1 * (o.heightM - o.splitFrac * o.heightM);
  /* SC2h item 3 (ref10: the LOWEST limbs reach the crown edge, nearly horizontal): the dome narrows to
   * nothing at its bottom, but an oak's low limbs spread at the full width of the crown, well BELOW the
   * widest band. So a scaffold limb may use the width the dome has at its widest, less a margin. */
  const low = 0.95 * envelopeHalfWidth(o.widestFrac * o.heightM, o);
  const hw = Math.max(envelopeHalfWidth(Math.max(y, yFloor), o), low);
  return hw <= 0 || Math.hypot(x, z) > hw * 0.98;
}

/** Walk one scaffold chain. `plane` is the chain's fixed plane normal, so the ALTERNATING kinks stay
 * in the plane the limb was born in (ref10's elbows are up/down on a horizontal limb, not corkscrews).
 * Returns the node indices, tip last. */
function growChain(g: Grow, o: OakSC, s: OakScaffold, seed: number, ci: number, x: number, y: number, z: number, dir: number[], parent: number, level: number, lenM: number, kinkRad: number, droopRad: number, plane: number[], out: number[]): number {
  const segs = Math.max(3, s.segs);
  const step = lenM / segs;
  const v = [dir[0]!, dir[1]!, dir[2]!];
  let node = parent;
  out.length = 0;
  const axis = [0, 0, 0];
  for (let k = 0; k < segs; k++) {
    if (k > 0) {
      // the elbow: alternating kink in the limb's own plane
      axis[0] = plane[0]!;
      axis[1] = plane[1]!;
      axis[2] = plane[2]!;
      // The first two segments keep the limb's INSERTION angle (ref10: the lowest limbs leave the trunk
      // near horizontal); the elbows start above the junction.
      // SC2j (planner 10:40: "chord/arc wins - the big branch too long and straight"): the 15-35 deg
      // elbows run the WHOLE length of the limb again, and each is capped under 35 deg so no limb ends
      // in the hard bend the SC2i gate was about.
      rot(v, axis, (k % 2 === 0 ? -1 : 1) * kinkRad * (0.7 + 0.45 * rand(seed, ci, 40 + k)) * (k <= 2 ? 0.35 : 1));
      // The limb's own arch (ref10: a limb is an arc, and the low ones hang). This, not the elbow, is
      // what puts chord/arc in the 0.82-0.92 band: an alternating kink alone cancels itself out.
      // The droop is a small downward bias on EVERY elbow, not one arch at the end - that is how a
      // limb that elbows all the way out still finishes hanging.
      rot(v, axis, droopRad / segs);
      // curveV: a small wobble about a random axis perpendicular to the run
      axis[0] = -v[2]!;
      axis[1] = 0.25;
      axis[2] = v[0]!;
      norm(axis);
      rot(v, axis, (rand(seed, ci, 60 + k) - 0.5) * 2 * s.wobbleDeg * D2R);
      norm(v);
    }
    x += v[0]! * step;
    y += v[1]! * step;
    z += v[2]! * step;
    if (outside(x, y, z, o, level)) break;
    node = push(g, x, y, z, v, node, level);
    out.push(node);
  }
  return node;
}

/** The scaffold. Chain 0 is the central leader; laterals and their sub-limbs follow. */
export function growScaffold(o: OakSC, s: OakScaffold, g: Grow): number[] {
  const seed = (o.seed * 2654435761) >>> 0;
  g.scaffold = g.scaffold ?? [];
  const all: number[] = [];
  const trunkTop = s.trunkFrac * o.heightM;
  // --- trunk: a gentle S in one plane, a lean, and wobble. Level 0, the longest chain.
  const leanAz = rand(seed, 0, 1) * Math.PI * 2;
  const sPlane = [Math.cos(leanAz), 0, Math.sin(leanAz)]; // the S bends within this vertical plane
  const v = [Math.sin(s.trunkLeanDeg * D2R) * sPlane[0]!, Math.cos(s.trunkLeanDeg * D2R), Math.sin(s.trunkLeanDeg * D2R) * sPlane[2]!];
  norm(v);
  let node = push(g, 0, 0, 0, v, -1, 0);
  all.push(node);
  const segs = Math.max(6, Math.round(trunkTop / s.stepM));
  const step = trunkTop / segs;
  const axis = [0, 0, 0];
  let x = 0,
    y = 0,
    z = 0;
  const trunkNodes: number[] = [node];
  for (let k = 0; k < segs; k++) {
    if (k > 0) {
      // the S: a sine of heading across the run, so the trunk curves one way then back (Weber-Penn curve)
      const sAng = Math.sin((k / segs) * Math.PI * 2) * s.trunkCurveDeg * D2R / segs * 4;
      axis[0] = sPlane[0]!;
      axis[1] = 0;
      axis[2] = sPlane[2]!;
      rot(v, axis, sAng);
      axis[0] = -v[2]!;
      axis[1] = 0.3;
      axis[2] = v[0]!;
      norm(axis);
      rot(v, axis, (rand(seed, 0, 20 + k) - 0.5) * 2 * s.trunkWobbleDeg * D2R * 0.35);
      norm(v);
    }
    x += v[0]! * step;
    y += v[1]! * step;
    z += v[2]! * step;
    node = push(g, x, y, z, v, node, 0);
    all.push(node);
    trunkNodes.push(node);
  }

  const subAt: { node: number; az: number; t: number; lenM: number }[] = [];
  growLaterals(g, o, s, seed, trunkNodes, all, subAt);
  for (let i = 0; i < subAt.length; i++) {
    const sb = subAt[i]!;
    const fromV = (s.subAngleLowDeg + (s.subAngleHighDeg - s.subAngleLowDeg) * rand(seed, 200 + i, 8)) * D2R;
    const hx = Math.sin(fromV),
      hy = Math.cos(fromV);
    const dir = [Math.cos(sb.az) * hx, hy, Math.sin(sb.az) * hx];
    norm(dir);
    const plane = [-Math.sin(sb.az), 0, Math.cos(sb.az)];
    const chain: number[] = [];
    growChain(g, o, s, seed, 300 + i, g.pos[sb.node * 3]!, g.pos[sb.node * 3 + 1]!, g.pos[sb.node * 3 + 2]!, dir, sb.node, 2, sb.lenM, s.kinkDeg * 0.8 * D2R, 0, plane, chain);
    all.push(...chain);
  }
  growCrownLimbs(g, o, s, seed, trunkNodes, v, all);
  forkTips(g, o, s, seed, all);
  return all;
}

/** The scaffold's own thickness (ref10: first laterals 0.4-0.5 x the trunk at the junction, mid-length
 * <= 0.6 x the base). The pipe model runs first and gives the twigs their mass; this only LIFTS the
 * authored chains, because a limb's thickness in an oak is a matter of its own age, not of how many
 * twigs hang off it. */
export function scaffoldRadii(g: Grow, radius: Float32Array, s: OakScaffold, nodes: number[]): void {
  const set = new Set(nodes);
  // A chain head is a scaffold node born off a LOWER level (a lateral off the trunk, a sub-limb off a
  // limb): those are the junctions ref10's thickness rule is about.
  const heads: number[] = [];
  for (const i of nodes) {
    const p = g.parent[i]!;
    if (p >= 0 && g.level[i]! > g.level[p]!) heads.push(i);
  }
  // The scaffold child of a scaffold node continues its chain; SC-grown children do not.
  const next = new Map<number, number>();
  for (const i of nodes) {
    const p = g.parent[i]!;
    if (p >= 0 && set.has(p) && g.level[i] === g.level[p] && !next.has(p)) next.set(p, i);
  }
  // The trunk itself: ref10's central leader is still THICK where the crown starts (the gate wants
  // >= 0.35 of the base radius at 0.55 H), which the pipe model does not give - it tapers by the mass
  // each node carries, and a leader carrying twigs still thins faster than an oak's stem does.
  const base = radius[0]!;
  let top = 0.001;
  for (const i of nodes) if (g.level[i] === 0) top = Math.max(top, g.pos[i * 3 + 1]!);
  /* SC2i item 4: the stem thins ABOVE EVERY LIMB - a step at each junction (read off ref10: the trunk
   narrows where a limb leaves it), not the smooth cone the pipe model gives. Walking the trunk chain
   from its base and stepping the floor at each host also keeps the leader thick low and thin at the
   top without a taper constant to tune. */
  const hosts = new Set<number>();
  for (const head of heads) if (g.level[head] === 1) hosts.add(g.parent[head]!);
  let stem = -1;
  for (const i of nodes) if (g.level[i] === 0 && (g.parent[i]! < 0 || g.level[g.parent[i]!] !== 0)) stem = i;
  blendTrunkSteps(g, radius, s, hosts, heads, next, base, top, stem);
  capOffScaffold(g, radius, s);
  // SC2k items 1 and 3: what the pipe model alone gave, before any authored floor is laid on it.
  const pipe = radius.slice(0);
  for (const head of heads) {
    const rp = radius[g.parent[head]!]!;
    /* SC2h item 2: the authored radius is a MINIMUM (the pipe model may ask for more, never less).
     * A chain born near the TOP of the trunk is the leader DIVIDING, so it keeps a share of the
     * trunk's own base radius; a lateral is a limb off a stem and takes radiusFrac of that stem. */
    const crown = g.level[head] === 1 && g.pos[head * 3 + 1]! > 0.92 * top;
    const want = Math.max(rp * (g.level[head] === 1 ? s.radiusFrac : s.subRadiusFrac), crown ? s.upperFloorFrac * base : 0);
    const head0 = Math.max(radius[head]!, want);
    let i = head,
      k = 0;
    while (i >= 0) {
      const t = Math.min(1, k / Math.max(2, s.segs));
      radius[i] = Math.max(radius[i]!, head0 * (1 - (1 - s.taperMid) * t));
      const nx = next.get(i);
      if (nx === undefined) break;
      i = nx;
      k++;
    }
  }
  fadeScaffoldEnds(g, radius, pipe, s.endFadeFrac * top);
}

/** The laterals: one at a time up the trunk, ~140 deg apart, low ones near horizontal (see the row). */
function growLaterals(g: Grow, o: OakSC, s: OakScaffold, seed: number, trunkNodes: number[], all: number[], subAt: { node: number; az: number; t: number; lenM: number }[]): void {
  // --- laterals: one at a time, ~140 deg apart, low ones near horizontal, upper ones steeper.
  const y0 = s.baseFrac * o.heightM,
    y1 = s.topFrac * o.heightM;
  const nLat = Math.max(3, Math.round(s.laterals));
  let az = rand(seed, 1, 2) * Math.PI * 2;
  for (let i = 0; i < nLat; i++) {
    const ty = y0 + (y1 - y0) * (nLat === 1 ? 0.5 : i / (nLat - 1)); // spread over the limb zone
    let host = trunkNodes[0]!;
    for (const tn of trunkNodes) if (Math.abs(g.pos[tn * 3 + 1]! - ty) < Math.abs(g.pos[host * 3 + 1]! - ty)) host = tn;
    az += s.rotateDeg * D2R + (rand(seed, i, 3) - 0.5) * 2 * s.rotateVarDeg * D2R;
    const t = i / Math.max(1, nLat - 1); // 0 = the lowest lateral
    const fromV = (s.downLowDeg + (s.downHighDeg - s.downLowDeg) * t + (rand(seed, i, 4) - 0.5) * 2 * s.downVarDeg) * D2R;
    const hx = Math.sin(fromV),
      hy = Math.cos(fromV);
    const dir = [Math.cos(az) * hx, hy, Math.sin(az) * hx];
    norm(dir);
    // Weber-Penn shape ratio: the low limbs reach the crown edge, the upper ones are shorter.
    const lenM = s.lenFrac * o.heightM * (1 - s.lenTaper * t) * (0.85 + 0.3 * rand(seed, i, 5));
    // Every limb arcs; the low ones arc hardest (ref10: near-horizontal with hanging tips). An upper
    // limb that rises and then levels off is the same curvature sign.
    const droop = -(0.75 + 0.25 * (1 - t)) * s.tipDroopDeg * D2R;
    const plane = [-Math.sin(az), 0, Math.cos(az)]; // horizontal, perpendicular to the run
    const px = g.pos[host * 3]!,
      py = g.pos[host * 3 + 1]!,
      pz = g.pos[host * 3 + 2]!;
    // The first node sits a step out of the trunk, so no limb starts INSIDE the stem it leaves.
    const first = push(g, px + dir[0]! * s.stepM, py + dir[1]! * s.stepM, pz + dir[2]! * s.stepM, dir, host, 1);
    const rest: number[] = [];
    growChain(g, o, s, seed, 10 + i, g.pos[first * 3]!, g.pos[first * 3 + 1]!, g.pos[first * 3 + 2]!, dir, first, 1, lenM, s.kinkDeg * D2R, droop, plane, rest);
    const chain = [first, ...rest];
    all.push(first, ...rest);
    // side branches along the WHOLE limb, from 0.1 of its length
    const nSub = Math.round(s.subLow + (s.subHigh - s.subLow) * rand(seed, i, 6));
    for (let k = 0; k < nSub; k++) {
      const f = s.subFromFrac + (0.92 - s.subFromFrac) * (nSub === 1 ? 0.3 : k / (nSub - 1));
      const sn = chain[Math.min(chain.length - 1, Math.round(f * (chain.length - 1)))];
      if (sn === undefined) continue;
      subAt.push({ node: sn, az: az + (rand(seed, i, 7 + k) - 0.5) * 60 * D2R, t, lenM: lenM * s.subLenFrac });
    }
  }
}

/** SC2h item 1: the leader does not stop. It thins (see scaffoldRadii) and DIVIDES into `upperLimbs`
 * crowning limbs that carry on to the crown top - ref10's crown is carried by limbs, and a trunk that
 * ends in mid-air on a flat disc is the "cut pole" the planner saw at 0.63 H. */
function growCrownLimbs(g: Grow, o: OakSC, s: OakScaffold, seed: number, trunkNodes: number[], v: number[], all: number[]): void {
  const topAz = Math.atan2(v[2]!, v[0]!);
  const hostTop = trunkNodes.length - 1;
  for (let i = 0; i < s.upperLimbs; i++) {
    const host = trunkNodes[Math.max(1, hostTop - (s.upperLimbs - 1 - i))]!;
    const az = topAz + ((i * 2 * Math.PI) / s.upperLimbs + (rand(seed, 500 + i, 9) - 0.5) * 0.6);
    const fromV = (s.upperAngleLowDeg + (s.upperAngleHighDeg - s.upperAngleLowDeg) * rand(seed, 510 + i, 9)) * D2R;
    const dir = [Math.cos(az) * Math.sin(fromV), Math.cos(fromV), Math.sin(az) * Math.sin(fromV)];
    norm(dir);
    const chain: number[] = [];
    const lenM = (o.heightM - g.pos[host * 3 + 1]!) * s.upperLenFrac * (0.85 + 0.3 * rand(seed, 520 + i, 9));
    growChain(g, o, s, seed, 530 + i, g.pos[host * 3]!, g.pos[host * 3 + 1]!, g.pos[host * 3 + 2]!, dir, host, 1, lenM, s.kinkDeg * 0.5 * D2R, 0, [-Math.sin(az), 0, Math.cos(az)], chain);
    all.push(...chain);
  }

}

/** SC2h item 1, second half (the blunt cut end of the lowest left lateral): no authored chain may END -
 * its tip forks, so a limb divides into the twig mass instead of stopping on a flat cap. */
function forkTips(g: Grow, o: OakSC, s: OakScaffold, seed: number, all: number[]): void {
  const kidsOf = new Map<number, number>();
  for (let i = 1; i < g.pos.length / 3; i++) kidsOf.set(g.parent[i]!, (kidsOf.get(g.parent[i]!) ?? 0) + 1);
  const tips: number[] = [];
  // SC2i item 2: down to level 3, because a forked tip is itself a scaffold leaf - a thick leaf of
  // ANY scaffold level is the blunt cap this pass exists to remove (the gate counts them all).
  for (const i of all) if (!kidsOf.get(i) && g.level[i]! >= 1 && g.level[i]! <= 3) tips.push(i);
  for (let ti = 0; ti < tips.length; ti++) {
    const n = tips[ti]!;
    const lv = g.level[n]! + 1;
    for (let k = 0; k < 2; k++) {
      const a = (k === 0 ? 1 : -1) * s.tipForkDeg * D2R;
      const dir = [g.hx[n]! * Math.cos(a) - g.hz[n]! * Math.sin(a), g.hy[n]! * 0.94 + 0.06, g.hx[n]! * Math.sin(a) + g.hz[n]! * Math.cos(a)];
      norm(dir);
      const az = Math.atan2(dir[2]!, dir[0]!);
      const chain: number[] = [];
      growChain(g, o, s, seed, 700 + ti * 2 + k, g.pos[n * 3]!, g.pos[n * 3 + 1]!, g.pos[n * 3 + 2]!, dir, n, lv, s.tipForkLenM, s.kinkDeg * 0.6 * D2R, 0, [-Math.sin(az), 0, Math.cos(az)], chain);
      if (!chain.length) {
        // The fork ran straight into the crown wall; an oak tip that cannot go out goes DOWN, and a
        // tip that goes nowhere is exactly the blunt cap this pass exists to remove.
        // SC2i item 2: an oak tip that meets the crown wall spreads OUT and slightly UP; a tip pushed
        // DOWN is the thick downward hook stub the gate is about.
        dir[1] = dir[1]! * 0.55 + 0.06;
        norm(dir);
        growChain(g, o, s, seed, 700 + ti * 2 + k, g.pos[n * 3]!, g.pos[n * 3 + 1]!, g.pos[n * 3 + 2]!, dir, n, lv, s.tipForkLenM, s.kinkDeg * 0.6 * D2R, 0, [-Math.sin(az), 0, Math.cos(az)], chain);
      }
      if (!chain.length) {
        // Last resort: one node, pushed, at a shallower step. A tip with no child is the blunt cap
        // this whole pass exists to remove, and one node of 0.16 m inside the crown costs nothing.
        const st = s.stepM * 0.75;
        push(g, g.pos[n * 3]! + dir[0]! * st, g.pos[n * 3 + 1]! + dir[1]! * st, g.pos[n * 3 + 2]! + dir[2]! * st, dir, n, lv);
      }
      all.push(...chain);
    }
  }
}
