/* spaceColonize.ts - OAK2 SC1: the oak BRANCH SKELETON, by space colonization.
 *
 * The method is published: Runions, Lane, Prusinkiewicz, "Modeling Trees with a Space
 * Colonization Algorithm", Eurographics NPH 2007. Attractors (here: points inside a crown
 * envelope) pull the nearest node within an influence radius; each pulled node grows one step
 * toward the mean of its attractors; attractors within a kill distance of any node die. Repeat
 * until the cloud is spent. ez-tree stops at 3 branch levels, which is why the lab oak stayed
 * skinny at every set of values (docs/arch/OAK1_REPORT.md L6, L10a); this grows 5+ levels and a
 * dense outer twig shell, which is what ref10/ref11 show.
 *
 * PURE: no three.js, no DOM, no Math.random, no Date. Every random number is core/rng's
 * rand(seed, ...), so one seed is one tree in the browser, in a worker and in the probe, and a
 * shot is repeatable. All numbers come from the `OakSC` row (src/config/oakSC.ts).
 *
 * Output: flat node arrays - position, parent index (-1 = root), radius, level (0 = trunk) -
 * plus the shape numbers the SC1 gate asks for. SC2 meshes tubes along these chains; SC3 puts
 * the L10a leaf LOD on the twig tips. Nothing here is wired into the game.
 *
 * Invariants: a child's index is always greater than its parent's (so the pipe model solves in
 * one reverse pass), no crown node is outside the envelope, and the loop always terminates
 * (maxSteps, maxNodes, an empty cloud, or a step that grows nothing).
 *
 * How to change safely: `influenceM` and `killM` are the two shape knobs and they trade against
 * each other - a big influence with a small kill makes long straight leaders that overshoot the
 * envelope, a big kill leaves the twig shell sparse. The grid is rebuilt EVERY step because nodes
 * move, and ScGrid's cell must stay >= influenceM or nearest lookups miss nodes. */
import type { OakSC } from '../../config/oakSC';
import { hashString, rand } from '../../core/rng';
import { ScGrid } from './scGrid';
import { growTrunkAndLeaders } from './scLeaders';
import { OAK_SCAFFOLD_V1 } from '../../config/oakScaffold';
import { scaffoldRadii, growScaffold } from './scaffold';
import { spreadHubs, subTwigs } from './scTwigOrder';
import { limitCurvature, limitTurn, smoothChains, straightenThickChains, subtreeCount, untwirlTips, subtreeTopY, unhookTips, type Grow } from './scShape';
import { TAG, envelopeHalfWidth, sampleAttractors } from './scEnvelope';

/** The skeleton: flat arrays, so SC2 can upload them and a worker can build them. */
export interface SCResult {
  /** SC2g: 1 where the node is an authored Weber-Penn scaffold node (see veg/scaffold.ts). The probe
   * reads the scaffold gates off it; the mesh does not care. */
  scaffold: Uint8Array;

  count: number;
  /** xyz per node, length count * 3. */
  pos: Float32Array;
  /** parent index, -1 for the root node. */
  parent: Int32Array;
  /** radius in metres, solved by the pipe model. */
  radius: Float32Array;
  /** 0 = trunk, 1 = primary limb, 2 = secondary, ... */
  level: Uint16Array;
  /** OAK3-5a rule A.1 (tree/chains.ts): 1 = this node carries its parent's chain (thickest surviving
   * child). The mesh builder never makes a carry join a steep cone. Optional: SC grows without it. */
  carry?: Uint8Array;
  stats: SCStats;
}

/** What the SC1 gate measures: levels, twigs, crown box, split height, cost. */
export interface SCStats {
  nodes: number; steps: number; levels: number; twigs: number;
  crownWidthM: number; crownHeightM: number; widthOverHeight: number;
  /** SC2: the ragged edge means the TRUE max width is set by a few fans, so the silhouette number
   * is the width that holds 95 % of the crown nodes. Report both; gate on this one. */
  crownWidthP95M: number; widthP95OverHeight: number;
  splitHeightM: number; widestY: number; topY: number;
  attractors: number; killed: number; ms: number;
  /** SC1c silhouette gates: width at 0.85 / 0.1 of the crown height over the widest width. ref10's
   * dome sits at topTaper 0.50-0.60 and baseTaper 0.70-0.85; SC1b's lampshade measured ~0.8 / ~0.93. */
  topTaper: number; baseTaper: number;
  /** SC1c: mean angle from vertical, degrees, over each leader's first 3 m (ref10: 30-50). */
  leaderLeanDeg: number;
  /** SC1b gate: children of the split at least `leaderMinRadius` thick (ref10 shows 3-5). */
  leaders: number; leaderRadii: number[];
}

/** The node arrays mid-grow (SC2's tube builder reads the finished arrays, not this). */

/* rng domain tag. It is deliberately NOT spelled with the species word: arch_check counts a
 * species name in CODE (string literals), and a kind is catalog DATA, not a code constant. */

/** Which attractors this step should be asked about, and the stamp that keeps the list unique. */
interface Reach { active: number[]; seen: Int32Array; stamp: number }

/** The bare trunk: straight-ish up to the split with a seeded lean. Attractors start above it. */

/** SC1b: hand the trunk over to `leaders` fanned leader tips at the split (see the row's comment).
 * They are ordinary children, so the attractor loop, the pipe model and SC2's tube builder need to
 * know nothing about them. */

/** One attractor: kill it if a node is on top of it, otherwise let it pull that node. */
function attract(a: Float32Array, g: Grow, grid: ScGrid, cand: number[], o: OakSC, ai: number): boolean {
  const ax = a[ai * 3]!, ay = a[ai * 3 + 1]!, az = a[ai * 3 + 2]!;
  grid.query(ax, ay, az, cand);
  let best = -1, bestD2 = Infinity, dx = 0, dy = 0, dz = 0;
  for (const n of cand) {
    const ex = ax - g.pos[n * 3]!, ey = ay - g.pos[n * 3 + 1]!, ez = az - g.pos[n * 3 + 2]!;
    const d2 = ex * ex + ey * ey + ez * ez;
    if (d2 < bestD2) { bestD2 = d2; best = n; dx = ex; dy = ey; dz = ez; }
  }
  if (best < 0) return true;
  if (bestD2 <= o.killM * o.killM) return false;
  if (bestD2 > o.influenceM * o.influenceM) return true;
  // SC2j item 1: a node that already carries two children is not a growing tip, so it takes no pull.
  // Without this the attractors re-pick the same hub every step and the loop burns 10x the steps
  // (measured: 414 steps and 1.54 s against 42 steps and 0.38 s) for nothing.
  if ((g.kids[best] ?? 0) >= 2 && (g.level[best] ?? 0) >= 2) return true;
  const d = Math.sqrt(bestD2) || 1e-6;
  g.pullX[best] = (g.pullX[best] ?? 0) + dx / d;
  g.pullY[best] = (g.pullY[best] ?? 0) + dy / d;
  g.pullZ[best] = (g.pullZ[best] ?? 0) + dz / d;
  if ((g.pullN[best] ?? 0) === 0) g.pulled.push(best);
  g.pullN[best] = (g.pullN[best] ?? 0) + 1;
  return true;
}

/** Steer a pull: the branch's OWN heading (SC2 - inherited, so a limb curves smoothly instead of
 * zigzagging on per-step white noise), then negative gravitropism on low limbs. */
function steer(g: Grow, n: number, o: OakSC, out: number[]): void {
  let dx = (g.pullX[n] ?? 0) + o.headingBias * (g.hx[n] ?? 0);
  let dy = (g.pullY[n] ?? 0) + o.headingBias * (g.hy[n] ?? 0);
  let dz = (g.pullZ[n] ?? 0) + o.headingBias * (g.hz[n] ?? 0);
  const len = Math.hypot(dx, dy, dz) || 1;
  dx /= len; dy /= len; dz /= len;
  const y = g.pos[n * 3 + 1]!, band = o.gravityFrac * o.heightM;
  const k = y < band ? o.gravitropism * (1 - y / band) : 0; // flatten toward horizontal, low down
  const h = Math.hypot(dx, dz) || 1e-4;
  out[0] = dx + (dx / h - dx) * k;
  out[1] = dy * (1 - k) + o.upBias * k;
  out[2] = dz + (dz / h - dz) * k;
}

/** The attractors worth asking about this step: those within influence + one step of a node that
 * was just grown. Everything else was already asked and cannot change its answer, which is what
 * keeps 420 steps of 5k attractors out of the tens of milliseconds. */
function reach(g: Grow, aGrid: ScGrid, fresh: number[], o: OakSC, cand: number[], r: Reach): void {
  for (const n of fresh) {
    aGrid.query(g.pos[n * 3]!, g.pos[n * 3 + 1]!, g.pos[n * 3 + 2]!, cand);
    for (const ai of cand) if (r.seen[ai] !== r.stamp) { r.seen[ai] = r.stamp; r.active.push(ai); }
  }
  r.stamp++;
}

/** Grow every pulled node one step. Returns the new-node count (0 = nothing more will grow). */
function stepOnce(g: Grow, grid: ScGrid, o: OakSC, seed: number, dir: number[]): number {
  let grown = 0;
  for (const n of g.pulled) {
    if (g.pos.length / 3 >= o.maxNodes) break;
    steer(g, n, o, dir);
    // SC2-fix: clamp the elbow BEFORE the position is taken - clamping after would move the
    // direction and leave the node where the unclamped pull pointed, which is what the probe caught
    // (p95 turn 121 deg against a 29 deg cap).
    if (!limitTurn(g, n, dir, o)) continue; // clamps dir in place; false = it coils back on itself
    const nx = g.pos[n * 3]! + dir[0]! * o.stepM;
    const ny = g.pos[n * 3 + 1]! + dir[1]! * o.stepM;
    const nz = g.pos[n * 3 + 2]! + dir[2]! * o.stepM;
    const hw = envelopeHalfWidth(ny, o);
    // SC2: the ragged edge - past the wall only where there IS a wall, so the poles stay closed.
    const allow = hw > o.wallFrac * o.heightM ? hw + o.edgeOutM : hw;
    if (ny >= o.heightM || Math.hypot(nx, nz) > allow * 1.02) continue;
    // SC2j item 1: a node that already carries two children is not a growing tip. Letting one node
    // throw a new segment every step is what left 40 twigs out of a single point - a witch's broom.
    if ((g.kids[n] ?? 0) >= 2 && (g.level[n] ?? 0) >= 2) continue;
    const i = g.pos.length / 3;
    g.pos.push(nx, ny, nz); g.parent.push(n); g.level.push((g.level[n] ?? 0) + 1);
    g.kids.push(0); g.kids[n] = (g.kids[n] ?? 0) + 1;
    const hb = (k: number): number => (rand(seed, i, k) - 0.5) * 2 * o.headingKickRad;
    g.hx.push((g.hx[n] ?? 0) + hb(51)); g.hy.push((g.hy[n] ?? 0) + hb(52)); g.hz.push((g.hz[n] ?? 0) + hb(53));
    grid.insert(i, nx, ny, nz); // nodes never move, so the grid only ever grows
    grown++;
  }
  return grown;
}

/** Pipe model, r_parent^n = sum(r_child^n), in ONE reverse pass: a child always ranks above its
 * parent, so by the time a node is visited every child has already added its contribution. */
function applyRadii(g: Grow, o: OakSC, splitY: number): Float32Array {
  const count = g.pos.length / 3;
  const r = new Float32Array(count), acc = new Float32Array(count);
  const inv = 1 / o.pipeN;
  for (let i = count - 1; i >= 0; i--) {
    r[i] = (g.kids[i] ?? 0) === 0 ? o.tipRadiusM : Math.max(o.tipRadiusM, Math.pow(acc[i]!, inv));
    const p = g.parent[i]!;
    if (p >= 0) acc[p] = (acc[p] ?? 0) + Math.pow(r[i]!, o.pipeN);
  }
  const trunkTop = lastTrunk(g);
  for (let i = 0; i <= trunkTop; i++) {
    const u = Math.min(1, (g.pos[i * 3 + 1] ?? 0) / Math.max(1e-3, splitY));
    const child = i < trunkTop ? r[i + 1]! : r[i]!;
    r[i] = o.trunkRadiusM * (1 - u) + child * u; // the row's radius at the ground, the pipe's at the split
  }
  return r;
}

/** Index of the last trunk node (the level-0 run that starts at the root). */
function lastTrunk(g: Grow): number {
  let i = 0;
  while (i + 1 < g.level.length && (g.level[i + 1] ?? 0) === 0) i++;
  return i;
}

/** Mean angle from vertical (degrees) over each leader's first 3 m of arc, following the child that
 /** The radius a child of the split must reach to count as a leader (see `statsOf`). */
/** The leader THRESHOLD: a limb born off the trunk (level 1) is a leader when it carries at least
 * `leaderMinRatio` of the thickest one. SC2fix2 item C spread the leaders over a band of trunk, so
 * the set is every limb born off the trunk, not the children of a single split node. */
/** A LEADER is a chain that leaves the trunk: its own level is 1 and its parent is trunk (level 0).
   * Without the parent test every node of a leader's own pre-grow chain counts as a leader, which is
   * how the SC2fix2 count came out at 34 for a tree with 5. */
function isLeaderHead(g: Grow, i: number): boolean {
  const p = g.parent[i]!;
  return g.level[i] === 1 && p >= 0 && g.level[p] === 0;
}

function leaderOf(g: Grow, r: Float32Array, o: OakSC): number {
  let maxKid = 0;
  for (let i = 0; i < g.pos.length / 3; i++) if (isLeaderHead(g, i)) maxKid = Math.max(maxKid, r[i]!);
  return maxKid * o.leaderMinRatio;
}


/** Mean angle from vertical (degrees) over each leader's first 3 m of arc, following the child that
 * continues the direction. ref10's gate is 30-50: leaders that shoot straight up read as a
 * candelabra, and this number says so without needing a picture. */
function leaderLean(g: Grow, r: Float32Array, o: OakSC, split: number): number {
  const leaderR = leaderOf(g, r, o);
  const count = g.pos.length / 3;
  const first = new Int32Array(count).fill(-1), next = new Int32Array(count).fill(-1);
  for (let i = 0; i < count; i++) {
    const p = g.parent[i]!;
    if (p >= 0) { next[i] = first[p]!; first[p] = i; }
  }
  let acc = 0, n = 0;
  for (let c = 0; c < count; c++) {
    if (g.parent[c] !== split || r[c]! < leaderR) continue;
    let prev = split, cur = c, arc = 0, cosSum = 0;
    while (arc < 3 && cur >= 0) {
      const dx = g.pos[cur * 3]! - g.pos[prev * 3]!, dy = g.pos[cur * 3 + 1]! - g.pos[prev * 3 + 1]!;
      const dz = g.pos[cur * 3 + 2]! - g.pos[prev * 3 + 2]!, len = Math.hypot(dx, dy, dz);
      if (len < 1e-6) break;
      cosSum += dy;
      arc += len;
      let best = -1, bestDot = -2;
      for (let k = first[cur]!; k >= 0; k = next[k]!) {
        const ex = g.pos[k * 3]! - g.pos[cur * 3]!, ey = g.pos[k * 3 + 1]! - g.pos[cur * 3 + 1]!;
        const ez = g.pos[k * 3 + 2]! - g.pos[cur * 3 + 2]!, el = Math.hypot(ex, ey, ez) || 1e-6;
        const dot = (ex * dx + ey * dy + ez * dz) / (el * len);
        if (dot > bestDot) { bestDot = dot; best = k; }
      }
      if (best < 0) break;
      prev = cur; cur = best;
    }
    if (arc > 0.5) { acc += (Math.acos(Math.max(-1, Math.min(1, cosSum / arc))) * 180) / Math.PI; n++; }
  }
  return n > 0 ? acc / n : 0;
}

/** The gate's numbers, measured off the skeleton (widestY is the envelope's widest band). */
function statsOf(g: Grow, r: Float32Array, o: OakSC, steps: number, killed: number, cloud: number, ms: number): SCStats {
  const count = g.pos.length / 3;
  // BRANCH ORDERS, not steps: a limb that runs 60 nodes is still one branch, and the gate's
  // "5+ levels" is the published Strahler order (a twig is 1; a node joins two streams of equal
  // order only then rises). Computed in one reverse pass because a parent always ranks below its
  // child: top1/top2 are a node's two highest child orders.
  const top1 = new Int32Array(count), top2 = new Int32Array(count), order = new Int32Array(count);
  let levels = 0, twigs = 0, minX = 0, maxX = 0, minY = o.heightM, maxY = 0, widestY = 0, widest = 0;
  for (let i = count - 1; i >= 0; i--) {
    const l = (g.kids[i] ?? 0) === 0 ? 1 : top1[i]! === top2[i]! ? top1[i]! + 1 : top1[i]!;
    order[i] = l;
    if (l > levels) levels = l;
    if (l === 1) twigs++;
    const p = g.parent[i]!;
    if (p >= 0) {
      if (l > top1[p]!) { top2[p] = top1[p]!; top1[p] = l; } else if (l > top2[p]!) top2[p] = l;
    }
  }
  for (let i = 0; i < count; i++) {
    const x = g.pos[i * 3]!, y = g.pos[i * 3 + 1]!;
    if ((g.level[i] ?? 0) > 0) { // the CROWN box: everything above the trunk split
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const w = envelopeHalfWidth(y, o) * 2;
    if (w > widest) { widest = w; widestY = y; }
  }
  const width = maxX - minX, height = maxY - minY;
  const ax: number[] = [];
  for (let i = 0; i < count; i++) if ((g.level[i] ?? 0) > 0) ax.push(Math.abs(g.pos[i * 3]!));
  ax.sort((a, b) => a - b);
  const p95 = ax.length > 8 ? ax[Math.floor(ax.length * 0.95)]! * 2 : width;
  const split = lastTrunk(g);
  /* A LEADER is a child of the split at least `leaderMinRatio` as thick as the thickest child there:
   * self-normalizing, so the gate means the same thing on a 4 m sapling and a 20 m veteran (SC-P). */
  let maxKid = 0;
  for (let i = 0; i < count; i++) if (g.parent[i] === split) maxKid = Math.max(maxKid, r[i]!);
  const leaderR = maxKid * o.leaderMinRatio;
  const y0 = o.splitFrac * o.heightM, hc = o.heightM - y0, wW = envelopeHalfWidth(o.widestFrac * o.heightM, o);
  const taper = (y: number): number => (wW > 0 ? envelopeHalfWidth(y, o) / wW : 0);
  const leaderRadii: number[] = [];
  // SC2fix2 item C: the leaders no longer leave the trunk at ONE node, so the set is every limb born
  // off the trunk INSIDE the leader band (that is what "children of the split" meant when the split
  // was a point), and it must still carry leaderMinRatio of the thickest and climb to the crown.
  const reach = subtreeTopY(g), own = subtreeCount(g);
  const bandTop = g.pos[split * 3 + 1]! + o.leaderBandFrac * o.heightM;
  let reachMax = 0;
  for (let i = 0; i < count; i++) if (isLeaderHead(g, i)) reachMax = Math.max(reachMax, reach[i]!);
  const share = count * o.leaderMinShare;
  for (let i = 0; i < count; i++) {
    if (!isLeaderHead(g, i)) continue;
    const py = g.pos[g.parent[i]! * 3 + 1]!;
    if (py < bandTop && own[i]! >= share && reach[i]! >= reachMax * 0.85 && r[i]! >= leaderR) leaderRadii.push(r[i]!);
  }
  leaderRadii.sort((a, b) => b - a);
  return {
    nodes: count, steps, levels, twigs, crownWidthM: width, crownHeightM: height,
    widthOverHeight: height > 0 ? width / height : 0,
    crownWidthP95M: p95, widthP95OverHeight: height > 0 ? p95 / height : 0, splitHeightM: o.splitFrac * o.heightM,
    widestY, topY: maxY, attractors: cloud, killed, ms,
    topTaper: taper(y0 + 0.85 * hc), baseTaper: taper(y0 + 0.1 * hc),
    leaderLeanDeg: leaderLean(g, r, o, split),
    leaders: leaderRadii.length, leaderRadii: leaderRadii.slice(0, 8)
  };
}

/** Grow the skeleton. One seed, one tree - in the browser, in a worker, or in the probe. */
export function growOakSC(o: OakSC): SCResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
  const seed = (hashString(`${TAG}.grow`) ^ Math.imul(o.seed, 668265263)) >>> 0;
  const g: Grow = { pos: [], parent: [], level: [], kids: [], pullX: [], pullY: [], pullZ: [], pullN: [],
    pulled: [], hx: [], hy: [], hz: [] };
  /* SC2g (user 09:40: "the big branch too long and straight.. BIG main trunk too"): ref10's skeleton is
   * authored, not colonised. The scaffold is ordinary nodes of the same Grow structure, so the
   * attractor loop, the pipe model and the tube builder see nothing new - and every scaffold node is in
   * the grid from the first step, which is what puts side branches along the WHOLE limb. */
  const scaffoldNodes = o.scaffold === 'weberPenn' ? growScaffold(o, OAK_SCAFFOLD_V1, g) : (growTrunkAndLeaders(o, g), []);
  const a = sampleAttractors(o);
  const alive = new Uint8Array(a.length / 3).fill(1);
  const grid = new ScGrid(o.influenceM);
  const cand: number[] = [], dir = [0, 0, 0];
  const reachR: Reach = { active: [], seen: new Int32Array(alive.length).fill(-1), stamp: 0 };
  const aGrid = new ScGrid(o.influenceM);
  for (let i = 0; i < alive.length; i++) aGrid.insert(i, a[i * 3]!, a[i * 3 + 1]!, a[i * 3 + 2]!);
  const fresh: number[] = []; // step 1 asks about the whole trunk, so every trunk node is "fresh"
  for (let n = 0; n < g.pos.length / 3; n++) { grid.insert(n, g.pos[n * 3]!, g.pos[n * 3 + 1]!, g.pos[n * 3 + 2]!); fresh.push(n); }
  let steps = 0, killed = 0, left = alive.length;
  for (let s = 0; s < o.maxSteps && left > 0; s++) {
    steps = s + 1;
    reachR.active.length = 0;
    // Only attractors a node grown LAST step can still see - except every `fullSweepEvery` steps,
    // when the shortcut is dropped so no sector can be stranded by a paused step.
    if (s % o.fullSweepEvery === 0) {
      for (let i = 0; i < alive.length; i++) if (alive[i]) reachR.active.push(i);
    } else reach(g, aGrid, fresh, o, cand, reachR);
    for (const i of reachR.active) {
      if (!alive[i]) continue;
      if (!attract(a, g, grid, cand, o, i)) { alive[i] = 0; left--; killed++; }
    }
    fresh.length = 0;
    const before = g.pos.length / 3;
    if (stepOnce(g, grid, o, seed, dir) === 0) break;
    for (let n = before; n < g.pos.length / 3; n++) fresh.push(n);
    for (const n of g.pulled) g.pullN[n] = 0;
    g.pulled.length = 0;
  }
  subTwigs(g, o, seed); // SC2i item 3: the fine outer order, before the radii see the leaves
  spreadHubs(g, o); // SC2j item 1: no witch's broom - a hub of twigs spreads up the run it hangs off
  const splitY = o.splitFrac * o.heightM;
  smoothChains(g, o); // SC2-fix: straighten the chains before anything reads them as geometry
  const radius = applyRadii(g, o, splitY);
  if (scaffoldNodes.length) scaffoldRadii(g, radius, OAK_SCAFFOLD_V1, scaffoldNodes); // ref10: 0.4-0.5 x trunk at the junction
  limitCurvature(g, radius, o); // SC2fix2 item B: now that the radii exist, hold curvature per metre
  straightenThickChains(g, radius, o); // SC2fix3 item 1: thick chains straightened between their pins
  untwirlTips(g, radius, o); // SC2h item 5: unwind the twig hooks the growth left behind
  unhookTips(g, o.unhookMaxRad, o); // SC2j item 3: no hair-pin left by any pass above
  return {
    count: g.pos.length / 3, pos: new Float32Array(g.pos), parent: Int32Array.from(g.parent),
    radius, level: Uint16Array.from(g.level),
    scaffold: Uint8Array.from(g.scaffold ?? new Array(g.pos.length / 3).fill(0)),
    stats: statsOf(g, radius, o, steps, killed, alive.length, (typeof performance !== 'undefined' ? performance.now() : 0) - t0)
  };
}
