/* scShape.ts - the SHAPE RULES of a chain (OAK2 SC2-fix): the mid-grow node struct, the turn
 * clamp that stops elbows and coils, and the Laplacian pass that takes the zigzag out of a chain.
 * Split out of spaceColonize.ts to keep both files inside the caps; nothing here reads the
 * envelope or the attractors, it only bends and straightens the node arrays.
 * PURE: no three.js, no DOM, no Math.random, no Date. */
import { envelopeHalfWidth } from './scEnvelope';
import type { OakSC } from '../../config/oakSC';

/** SC2fix2 item C: with the leaders spread over a band, RADIUS alone no longer separates a leader
 * from an incidental limb born off the trunk - every one of them is a single child, so the pipe
 * model gives them all about the same radius. What separates them is REACH: a leader climbs to the
 * crown. One reverse pass gives each node the highest point its own subtree reaches. */
/** Nodes in each node's own subtree (itself included): one reverse pass, and the only fair way to
 * tell a leader from an incidental limb once the leaders are spread over a band - a leader OWNS a
 * sector of the crown. */
export function subtreeCount(g: Grow): Int32Array {
  const count = g.pos.length / 3;
  const n = new Int32Array(count).fill(1);
  for (let i = count - 1; i > 0; i--) { const p = g.parent[i]!; if (p >= 0) n[p] = n[p]! + n[i]!; }
  return n;
}

export function subtreeTopY(g: Grow): Float32Array {
  const count = g.pos.length / 3;
  const top = new Float32Array(count);
  for (let i = 0; i < count; i++) top[i] = g.pos[i * 3 + 1]!;
  for (let i = count - 1; i > 0; i--) {
    const p = g.parent[i]!;
    if (p >= 0 && top[i]! > top[p]!) top[p] = top[i]!;
  }
  return top;
}


export interface Grow {
  pos: number[]; parent: number[]; level: number[]; kids: number[];
  pullX: number[]; pullY: number[]; pullZ: number[]; pullN: number[]; pulled: number[];
  /** SC2: the branch's own heading, inherited from the parent (integrated, not per-step noise). */
  hx: number[]; hy: number[]; hz: number[];
  /** SC2g: 1 at the authored Weber-Penn nodes (see veg/scaffold.ts). The straightener and the
   * Laplacian skip those - the oak's elbow growth is the whole point of ref10, and smoothing is
   * exactly what turned the limbs into rods. */
  scaffold?: number[];
}

/** The direction from node `n` back to the ancestor `hops` up its chain (normalized into `out`). */
function backHeading(g: Grow, n: number, hops: number, out: number[]): boolean {
  let cur = n, hopsLeft = hops;
  while (hopsLeft-- > 0) { const p = g.parent[cur]!; if (p < 0) return false; cur = p; }
  const dx = g.pos[n * 3]! - g.pos[cur * 3]!, dy = g.pos[n * 3 + 1]! - g.pos[cur * 3 + 1]!, dz = g.pos[n * 3 + 2]! - g.pos[cur * 3 + 2]!;
  const l = Math.hypot(dx, dy, dz);
  if (l < 1e-6) return false;
  out[0] = dx / l; out[1] = dy / l; out[2] = dz / l;
  return true;
}

/** SC2-fix: a limb CURVES, it does not elbow, and it must not double back into a corkscrew.
 * The turn at a node is CLAMPED to `maxTurnRad` (rotating the incoming heading toward the pull, so
 * growth survives - rejecting a sharp pull simply killed the tree), and a step that points back at
 * where the chain came from 3 nodes up (dot < `backDotMin`) is dropped. */
const BACK: number[] = [0, 0, 0];

export function limitTurn(g: Grow, n: number, dir: number[], o: OakSC): boolean {
  const dl = Math.hypot(dir[0]!, dir[1]!, dir[2]!) || 1;
  let dx = dir[0]! / dl, dy = dir[1]! / dl, dz = dir[2]! / dl; // steer() does not normalize; do it here
  const p = g.parent[n]!;
  if (p < 0) return true;
  const ix = g.pos[n * 3]! - g.pos[p * 3]!, iy = g.pos[n * 3 + 1]! - g.pos[p * 3 + 1]!, iz = g.pos[n * 3 + 2]! - g.pos[p * 3 + 2]!;
  const il = Math.hypot(ix, iy, iz) || 1e-6;
  const ux = ix / il, uy = iy / il, uz = iz / il;
  const c = dx * ux + dy * uy + dz * uz;
  // SC2fix2 item B: the cap is CURVATURE PER METRE, not per step - a coil is many small turns, and
  // a per-step limit lets each one through. Per metre of arc, thick limbs (generation <=
  // curvThickLevel, the only thickness proxy that exists before the pipe pass) are held to
  // curvThickDegPerM, twigs to curvTwigDegPerM; maxTurnRad stays as the absolute per-node ceiling.
  const degPerM = (g.level[n] ?? 0) <= o.curvThickLevel ? o.curvThickDegPerM : o.curvTwigDegPerM;
  const lim = Math.cos(Math.min(o.maxTurnRad, (degPerM * Math.PI) / 180 * o.stepM));
  if (c < lim) {
    // bend the incoming heading toward the pull by exactly the maximum turn
    let px = dx - ux * c, py = dy - uy * c, pz = dz - uz * c;
    const pl = Math.hypot(px, py, pz);
    if (pl < 1e-6) return false;
    px /= pl; py /= pl; pz /= pl;
    const m = Math.acos(Math.max(-1, Math.min(1, lim)));
    dx = ux * Math.cos(m) + px * Math.sin(m);
    dy = uy * Math.cos(m) + py * Math.sin(m);
    dz = uz * Math.cos(m) + pz * Math.sin(m);
    dir[0] = dx; dir[1] = dy; dir[2] = dz;
  }
  return !(backHeading(g, p, 3, BACK) && dx * BACK[0]! + dy * BACK[1]! + dz * BACK[2]! < o.backDotMin);
}


/** SC2-fix: fine twigs zigzagged because every node was one independent pull. Three Laplacian
 * passes along each chain - a node moves toward the midpoint of its parent and its single child -
 * with FORKS, TIPS and the ROOT pinned, so the crown keeps its shape and only the elbow inside a
 * chain goes away. Runs after growth, when the grid is finished and nothing else reads positions. */
/** SC2fix2 item B, the pass that actually holds: after the pipe model every node knows its radius,
 * so curvature is measured and limited PER METRE of arc, by thickness band. A chain whose net
 * heading change over a metre exceeds the band's deg/m is relaxed toward the midpoint of its
 * neighbours, in proportion to the excess - a straight chain does not move, a corkscrew unwinds.
 * Forks and tips are pinned, so the crown outline survives. */
export function limitCurvature(g: Grow, radius: Float32Array, o: OakSC): void {
  const count = g.pos.length / 3;
  const kid = new Int32Array(count).fill(-1);
  for (let i = 1; i < count; i++) { const p = g.parent[i]!; if (g.kids[p] === 1) kid[p] = i; }
  const thickR = o.curvThickFrac * o.trunkRadiusM;
  for (let pass = 0; pass < o.curvPasses; pass++) {
    for (let i = 2; i < count; i++) {
      const p = g.parent[i]!, c = kid[i]!;
      if (c < 0 || (g.kids[i] ?? 0) !== 1 || (g.kids[p] ?? 0) !== 1) continue; // pin forks, tips, joins
      if (g.scaffold?.[i]) continue; // SC2g: never smooth an authored elbow
      // the heading now, and the heading a metre of arc below
      let arc = 0, cur = i, end = i;
      while (cur !== p && arc < 1) {
        const q = g.parent[cur]!;
        if (q < 0) break;
        arc += Math.hypot(g.pos[cur * 3]! - g.pos[q * 3]!, g.pos[cur * 3 + 1]! - g.pos[q * 3 + 1]!, g.pos[cur * 3 + 2]! - g.pos[q * 3 + 2]!);
        end = cur; cur = q;
      }
      if (arc < 0.5) continue;
      const ax = g.pos[i * 3]! - g.pos[p * 3]!, ay = g.pos[i * 3 + 1]! - g.pos[p * 3 + 1]!, az = g.pos[i * 3 + 2]! - g.pos[p * 3 + 2]!;
      const pe = g.parent[end]!; if (pe < 0) continue;
      const bx = g.pos[end * 3]! - g.pos[pe * 3]!, by = g.pos[end * 3 + 1]! - g.pos[pe * 3 + 1]!, bz = g.pos[end * 3 + 2]! - g.pos[pe * 3 + 2]!;
      const la = Math.hypot(ax, ay, az), lb = Math.hypot(bx, by, bz);
      if (la < 1e-6 || lb < 1e-6) continue;
      const deg = (Math.acos(Math.max(-1, Math.min(1, (ax * bx + ay * by + az * bz) / (la * lb)))) * 180) / Math.PI / arc;
      const limit = radius[i]! > thickR ? o.curvThickDegPerM : o.curvTwigDegPerM;
      if (deg <= limit) continue;
      const k = o.curvRelaxK * Math.min(1, (deg - limit) / deg);
      for (let m = 0; m < 3; m++) {
        const mid = (g.pos[p * 3 + m]! + g.pos[c * 3 + m]!) * 0.5;
        g.pos[i * 3 + m] = g.pos[i * 3 + m]! + (mid - g.pos[i * 3 + m]!) * k;
      }
    }
  }
}

/** SC2fix3 item 1: the pass the per-node relaxation could not do. A THICK chain (any node of it
 * fatter than `thickRadiusFrac` of the trunk radius) is straightened BETWEEN ITS PINNED ENDS - the
 * fork it grew from and the fork or tip it ends at stay put and every node in between is pulled to
 * the neighbours' midpoint, repeatedly. That lowers curvature per metre for real (the window's arc
 * barely shortens because the ends are fixed), which is exactly what relaxing a single node failed
 * to do. Twigs are untouched, so the crown keeps its crooked fine net. */
export function straightenThickChains(g: Grow, radius: Float32Array, o: OakSC): void {
  const count = g.pos.length / 3;
  const kid = new Int32Array(count).fill(-1);
  for (let i = 1; i < count; i++) { const p = g.parent[i]!; if (g.kids[p] === 1) kid[p] = i; }
  const thick = o.thickRadiusFrac * o.trunkRadiusM;
  for (let head = 2; head < count; head++) {
    const p0 = g.parent[head]!;
    if (p0 < 2 || (g.kids[p0] ?? 0) !== 1 || (g.kids[head] ?? 0) !== 1) continue; // only segment heads
    const seg = [head];
    let cur = head;
    for (;;) {
      const c = kid[cur]!;
      if (c < 0 || (g.kids[c] ?? 0) !== 1) break;
      seg.push(c);
      cur = c;
    }
    let fat = radius[p0]! > thick;
    for (const i of seg) if (radius[i]! > thick) fat = true;
    if (!fat || g.scaffold?.[head]) continue; // SC2g: scaffold chains keep their elbows
    const far = kid[cur]!; // the far pin (a fork, or -1 at a tip)
    for (let pass = 0; pass < o.thickStraightPasses; pass++) {
      for (let k = 0; k < seg.length; k++) {
        const i = seg[k]!;
        const a = k === 0 ? p0 : seg[k - 1]!, b = k + 1 < seg.length ? seg[k + 1]! : far;
        if (b < 0) continue;
        for (let m = 0; m < 3; m++) {
          const mid = (g.pos[a * 3 + m]! + g.pos[b * 3 + m]!) * 0.5;
          g.pos[i * 3 + m] = g.pos[i * 3 + m]! + (mid - g.pos[i * 3 + m]!) * 0.5;
        }
      }
    }
  }
}

export function smoothChains(g: Grow, o: OakSC): void {
  const count = g.pos.length / 3;
  const kid = new Int32Array(count).fill(-1);
  for (let i = 1; i < count; i++) { const p = g.parent[i]!; if (g.kids[p] === 1) kid[p] = i; }
  for (let pass = 0; pass < o.smoothPasses; pass++) {
    for (let i = 2; i < count; i++) {
      const p = g.parent[i]!, c = kid[i]!;
      if (c < 0 || (g.kids[i] ?? 0) !== 1 || (g.kids[p] ?? 0) !== 1) continue; // pin forks, tips, joins
      for (let k = 0; k < 3; k++) {
        const mid = (g.pos[p * 3 + k]! + g.pos[c * 3 + k]!) * 0.5;
        g.pos[i * 3 + k] = g.pos[i * 3 + k]! + (mid - g.pos[i * 3 + k]!) * o.smoothK;
      }
    }
  }
}


/** SC2h item 5 (ref10: twigs fan out and up, fairly straight; ours curl into hooks and circles at the
 * crown edge). Walk each THIN chain from its fork; the moment the turn accumulated since that fork
 * passes the row's budget, everything past it is re-laid straight on the direction the chain still had
 * at that node. A hook is not smoothed away - it is unwound, so the twig keeps its length and its
 * bearing and simply stops curling. Thick chains are the frame and are left alone, and so is every
 * authored scaffold chain, whose elbows are the point of the tree. */
export function untwirlTips(g: Grow, radius: Float32Array, o: OakSC): void {
  const count = g.pos.length / 3;
  const kid = new Int32Array(count).fill(-1);
  for (let i = 1; i < count; i++) { const p = g.parent[i]!; if (g.kids[p] === 1) kid[p] = i; }
  const thin = o.thickRadiusFrac * o.trunkRadiusM;
  const done = new Uint8Array(count);
  for (let head = 2; head < count; head++) {
    if (done[head]) continue;
    const p0 = g.parent[head]!;
    if (p0 < 2 || (g.kids[p0] ?? 0) !== 1) continue; // only the head of a segment
    if (radius[head]! > thin || g.scaffold?.[head]) continue;
    const chain = [head];
    let cur = head;
    for (;;) { const c = kid[cur]!; if (c < 0 || (g.kids[c] ?? 0) !== 1) break; chain.push(c); cur = c; }
    // SC2i item 3: a SHORT run has a tighter turn budget - a 0.4 m twig that turns 100 deg is already
    // a circle at the crown edge, which is the thing the planner keeps pointing at.
    let run = 0;
    for (let k = 1; k < chain.length; k++) {
      const a = chain[k - 1]!, b = chain[k]!;
      run += Math.hypot(g.pos[b * 3]! - g.pos[a * 3]!, g.pos[b * 3 + 1]! - g.pos[a * 3 + 1]!, g.pos[b * 3 + 2]! - g.pos[a * 3 + 2]!);
    }
    const budget = run < o.shortTwigM ? Math.min(o.twigTurnTotalDeg, o.shortTwigTurnDeg) : o.twigTurnTotalDeg;
    let turn = 0, at = -1;
    for (let k = 1; k < chain.length; k++) {
      const a = chain[k - 1]!, b = chain[k]!, q = k === 1 ? p0 : chain[k - 2]!;
      const ax = g.pos[a * 3]! - g.pos[q * 3]!, ay = g.pos[a * 3 + 1]! - g.pos[q * 3 + 1]!, az = g.pos[a * 3 + 2]! - g.pos[q * 3 + 2]!;
      const bx = g.pos[b * 3]! - g.pos[a * 3]!, by = g.pos[b * 3 + 1]! - g.pos[a * 3 + 1]!, bz = g.pos[b * 3 + 2]! - g.pos[a * 3 + 2]!;
      const la = Math.hypot(ax, ay, az), lb = Math.hypot(bx, by, bz);
      if (la < 1e-6 || lb < 1e-6) break;
      turn += (Math.acos(Math.max(-1, Math.min(1, (ax * bx + ay * by + az * bz) / (la * lb)))) * 180) / Math.PI;
      if (turn > budget) { at = k; break; }
    }
    for (const i of chain) done[i] = 1;
    if (at < 1) continue;
    /* The lengths come from the positions BEFORE anything is written: the walk re-lays a node and then
     * reads its own fresh position as the "previous" one, which makes each step as long as everything
     * already displaced - the run doubled its own step every node and flung a leader 160 m out. */
    const lens: number[] = [];
    for (let k = at; k < chain.length; k++) {
      const i = chain[k]!, q = chain[k - 1]!;
      lens.push(Math.hypot(g.pos[i * 3]! - g.pos[q * 3]!, g.pos[i * 3 + 1]! - g.pos[q * 3 + 1]!, g.pos[i * 3 + 2]! - g.pos[q * 3 + 2]!));
    }
    const anchor = chain[at - 1]!, prev = at === 1 ? p0 : chain[at - 2]!;
    let dx = g.pos[anchor * 3]! - g.pos[prev * 3]!, dy = g.pos[anchor * 3 + 1]! - g.pos[prev * 3 + 1]!, dz = g.pos[anchor * 3 + 2]! - g.pos[prev * 3 + 2]!;
    const dl = Math.hypot(dx, dy, dz) || 1;
    dx /= dl; dy /= dl; dz /= dl;
    // SC2j item 3: the straight run eases IN over two nodes instead of starting on a corner.
    const oi = chain[at]!;
    let ox = g.pos[oi * 3]! - g.pos[anchor * 3]!, oy = g.pos[oi * 3 + 1]! - g.pos[anchor * 3 + 1]!, oz = g.pos[oi * 3 + 2]! - g.pos[anchor * 3 + 2]!;
    const ol = Math.hypot(ox, oy, oz) || 1;
    ox /= ol;
    oy /= ol;
    oz /= ol;
    // The ease is capped at 40 deg of deviation: easing toward a twig that was coiling straight back
    // put a 178 deg corner exactly where item 3 says not to.
    const easeAng = (Math.acos(Math.max(-1, Math.min(1, dx * ox + dy * oy + dz * oz))) * 180) / Math.PI;
    const easeCap = easeAng > 1e-6 ? Math.min(1, 40 / easeAng) : 0;
    let bx = g.pos[anchor * 3]!, by = g.pos[anchor * 3 + 1]!, bz = g.pos[anchor * 3 + 2]!;
    for (let k = at; k < chain.length; k++) {
      const i = chain[k]!, len = lens[k - at]!, w = Math.min(1, (k - at + 1) / 3), e = (1 - w) * easeCap;
      const mx = dx + (ox - dx) * e, my = dy + (oy - dy) * e, mz = dz + (oz - dz) * e;
      const ml = Math.hypot(mx, my, mz) || 1;
      dx = mx / ml; dy = my / ml; dz = mz / ml;
      bx += dx * len; by += dy * len; bz += dz * len;
      g.pos[i * 3] = bx; g.pos[i * 3 + 1] = by; g.pos[i * 3 + 2] = bz;
      g.hx[i] = dx; g.hy[i] = dy; g.hz[i] = dz;
    }
  }
}

/** Append one node to the growing tree: position, parent, level, its own heading, and the parent's
 * child count. The single place a node is created, so `scaffold` and `kids` cannot drift - the
 * authored scaffold (veg/scaffold.ts) and the fine twig order (veg/scTwigOrder.ts) both come here,
 * and only the authored one is flagged as scaffold. */
export function growNode(g: Grow, x: number, y: number, z: number, dir: number[], parent: number, level: number, isScaffold: boolean): number {
  const i = g.pos.length / 3;
  g.pos.push(x, y, z);
  g.parent.push(parent);
  g.level.push(level);
  g.kids.push(0);
  g.pullX.push(0);
  g.pullY.push(0);
  g.pullZ.push(0);
  g.hx.push(dir[0]!);
  g.hy.push(dir[1]!);
  g.hz.push(dir[2]!);
  if (isScaffold && g.scaffold) g.scaffold[i] = 1;
  if (parent >= 0) g.kids[parent] = (g.kids[parent] ?? 0) + 1;
  return i;
}

/** Translate a node and everything hanging off it, as one rigid piece - nothing is deleted and no
 * index moves, so this is safe to run after the radii. When a row is passed the crown's wall (plus the
 * ragged-edge band, where there is a wall) is respected, which is what keeps the envelope test true
 * after a swing. The single copy, shared with the twig order's hub spreading. */
export function shiftSubtree(g: Grow, kids: Map<number, number[]>, root: number, dx: number, dy: number, dz: number, o?: OakSC): boolean {
  // Refuse the whole move if any node of the subtree would leave the air or the crown's ceiling: a
  // twig parked under the ground still passes the radial test (the wall there is 0), and the crown's
  // height measure reads it as a tree 1 m taller than the row - which is exactly what it did.
  if (o) {
    const pre = [root];
    while (pre.length > 0) {
      const n = pre.pop()!;
      const y = g.pos[n * 3 + 1]! + dy;
      if (y < 0.02 || y > o.heightM - 1e-3) return false; // a Float32 12.6 rounds ABOVE 12.6
      for (const c of kids.get(n) ?? []) pre.push(c);
    }
  }
  const stack = [root];
  while (stack.length > 0) {
    const i = stack.pop()!;
    g.pos[i * 3] = g.pos[i * 3]! + dx;
    g.pos[i * 3 + 1] = g.pos[i * 3 + 1]! + dy;
    g.pos[i * 3 + 2] = g.pos[i * 3 + 2]! + dz;
    if (o) {
      const hw = envelopeHalfWidth(g.pos[i * 3 + 1]!, o);
      const rr = Math.hypot(g.pos[i * 3]!, g.pos[i * 3 + 2]!);
      const lim = hw > o.wallFrac * o.heightM ? hw + o.edgeOutM : hw;
      if (rr > lim) {
        // no "only where there is a wall" exemption: a node moved into the closed part
        const k = lim / rr;
        g.pos[i * 3] = g.pos[i * 3]! * k;
        g.pos[i * 3 + 2] = g.pos[i * 3 + 2]! * k;
      }
    }
    for (const c of kids.get(i) ?? []) stack.push(c);
  }
  return true;
}

/** Every node's children, as a map. The one place a tree gets indexed this way - the twig order's hub
 * spreading and the unhook pass both walk down, and the radii walk up. */
export function childIndex(g: Grow): Map<number, number[]> {
  const count = g.pos.length / 3;
  const kids = new Map<number, number[]>();
  for (let i = 1; i < count; i++) {
    const l = kids.get(g.parent[i]!);
    if (l) l.push(i);
    else kids.set(g.parent[i]!, [i]);
  }
  return kids;
}

/** The swing for one hair-pinned node, or null when the join is fine: [old dx dy dz, new dx dy dz].
 * The new segment keeps its length and turns toward the run's incoming direction until the join is at
 * the cap - which is what removes the corner without shortening the twig. */
function unhookDelta(g: Grow, i: number, p: number, q: number, cosCap: number): number[] | null {
  const ax = g.pos[i * 3]! - g.pos[p * 3]!,
    ay = g.pos[i * 3 + 1]! - g.pos[p * 3 + 1]!,
    az = g.pos[i * 3 + 2]! - g.pos[p * 3 + 2]!;
  const la = Math.hypot(ax, ay, az);
  if (la < 1e-6) return null;
  const bx = g.pos[p * 3]! - g.pos[q * 3]!,
    by = g.pos[p * 3 + 1]! - g.pos[q * 3 + 1]!,
    bz = g.pos[p * 3 + 2]! - g.pos[q * 3 + 2]!;
  const lb = Math.hypot(bx, by, bz);
  if (lb < 1e-6) return null;
  const dot = (ax * bx + ay * by + az * bz) / (la * lb);
  if (dot > cosCap) return null; // the turn is inside the cap
  const k = (la * cosCap - dot * la) / (1 - cosCap);
  const nx = ax + (bx / lb) * k,
    ny = ay + (by / lb) * k,
    nz = az + (bz / lb) * k,
    nl = Math.hypot(nx, ny, nz) || 1;
  return [ax, ay, az, (nx / nl) * la, (ny / nl) * la, (nz / nl) * la];
}

/** SC2j item 3, the last pass: a hair-pin. Where a thin run doubles back on itself in ONE node - the
 * signature the planner saw as a right-angle stair in trunkUp - the node and everything hanging off it
 * swing back toward the run's own direction, so the join is at most `maxRad`. A node whose parent
 * carries two children is a fork and keeps its angle: that is where a twig is ALLOWED to leave. Runs
 * after every other pass, because the passes are what create these joins.
 * How to change safely: the swing moves a whole subtree rigidly (see `shiftSubtree`) and clamps to the
 * crown's wall, so the envelope test stays true. */
export function unhookTips(g: Grow, maxRad: number, o: OakSC): void {
  const count = g.pos.length / 3,
    kids = childIndex(g);
  for (let i = 2; i < count; i++) {
    const p = g.parent[i]!,
      q = g.parent[p]!;
    if (q < 0 || (kids.get(p)?.length ?? 0) >= 2) continue; // a fork join keeps its angle
    const d = unhookDelta(g, i, p, q, Math.cos(maxRad));
    if (d === null) continue;
    const ax = d[0]!,
      ay = d[1]!,
      az = d[2]!,
      nx = d[3]!,
      ny = d[4]!,
      nz = d[5]!;
    if (!shiftSubtree(g, kids, i, nx - ax, ny - ay, nz - az, o)) continue; // stays hooked rather than leave the air
    const l = Math.hypot(nx, ny, nz) || 1;
    g.hx[i] = nx / l;
    g.hy[i] = ny / l;
    g.hz[i] = nz / l;
  }
}
