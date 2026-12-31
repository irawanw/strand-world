/* budEnv.ts - what every bud perceives this year (OAK3 step 1a), the input to allocation.
 *
 * Method: Palubicki, Karagol, Ijiri, Iba & Greller, "Self-organizing tree models for image
 * synthesis" (SIGGRAPH 2009). Each live bud (the apical one at a metamer's p1 heading along
 * its dir; the lateral one at p1 heading at branchAngleDeg off dir, rolled by phyllotaxisDeg
 * around the axis's parallel-transported uRef frame) perceives markers within perceptR inside
 * a cone of perceptAngleDeg. Competition rule: a marker belongs to the CLOSEST perceiving bud
 * only - a bud's Q is min(1, wins / qSat) (qSat = 1 is the paper's binary form: won anything
 * = 1), and its optimal direction V is the normalised sum of (marker - bud) over its winners.
 * Q is deliberately NOT normalised by the global biggest winner: one dense marker spot would
 * dim every other bud and make the tree's total vigour depend on the marker count.
 * Occupancy rule (Runions et al. 2007): markers inside occupancyR of any existing internode
 * are dropped before perception, so an old crown never attracts regrowth into space it
 * already fills. Markers themselves are the year's TARGET silhouette cloud (the envelope is a
 * per-year goal the buds grow toward, never a wall anything is clamped to): sampleMarkers
 * builds it, and the year loop scales the shape by min(1, year / years) in its halfWidthAt
 * closure.
 *
 * Inputs: Skeleton (read-only - perceive never writes into it), a marker cloud (xyz triples,
 * the same layout as the old attractor cloud), the row. Output: BudEnv - qA/qL per metamer =
 * min(1, wins/qSat), winsA/winsL the raw counts for the gates, vOptA/vOptL unit vectors
 * ((0,0,0) when that bud won nothing), plus winners[] per marker.
 *
 * Invariants: each marker is won by AT MOST ONE bud (winners has one entry per marker); the
 * result is a pure function of (skeleton state, markers, row) - no mutation, no Math.random,
 * no Date, worker-safe; ties break to the lower bud index (apical before lateral), so the
 * same inputs always give byte-identical arrays.
 *
 * How to change safely: the ScGrid cell must stay >= perceptR (query radius) for perception
 * and >= the prune coverage bound documented at pruneOccupied, or lookups silently miss.
 * perceptAngleDeg is the FULL apex angle of the cone (90 -> a 45 deg half-angle). Bud order is
 * apical-then-lateral by metamer index; keep that order or winners[] indices shift. The
 * phyllotaxis azimuth lives in the transported uRef frame (axisURefs), NOT a world-frame
 * reference - a world reference flips when an axis crosses it and two successive buds on a
 * bending limb land on the same side. */
import { rand } from '../../../core/rng';
import { ScGrid } from '../scGrid';
import { distPointSegSq } from './types';
import type { Skeleton, Vec3 } from './types';

const DEG2RAD = Math.PI / 180;

/** The perception knobs; a subset of the species row (step 2 assembles the whole row). */
export interface BudEnvRow {
  /** perception radius, metres (~4-6 internodes). */
  perceptR: number;
  /** FULL apex angle of the perception cone, degrees (90 = 45 deg half-angle off the bud's
   * heading), split apical/lateral (OAK3-2d): a NARROWER apical cone than the lateral one
   * (apical < lateral) so lateral buds win the markers off to the side and BREAK, instead of
   * the apical bud - sitting one internode ahead - winning every marker and growing a rod. */
  perceptAngleDeg: { apical: number; lateral: number };
  /** occupancy kill radius, metres: markers this close to any internode are not perceivable. */
  occupancyR: number;
  /** lateral insertion angle per CHILD order, degrees - the lateral bud's heading starts here. */
  branchAngleDeg: number[];
  /** azimuth roll between successive lateral buds down one axis, degrees (137.5 = 2/5 spiral). */
  phyllotaxisDeg: number;
  /** markers that saturate a bud's Q: Q = min(1, wins / qSat). 1 = the paper's binary form. */
  qSat: number;
}

/** What the buds won this year; arrays indexed by metamer (vOpt* by 3*metamer). */
export interface BudEnv {
  /** Q won by the apical bud: min(1, wins / qSat). */
  qA: Float32Array;
  /** Q won by the lateral bud, same rule. */
  qL: Float32Array;
  /** raw marker counts behind qA / qL, for the gates. */
  winsA: Uint32Array;
  winsL: Uint32Array;
  /** optimal growth direction for the apical bud (unit); (0,0,0) when qA = 0. */
  vOptA: Float32Array;
  /** optimal growth direction for the lateral bud; (0,0,0) when qL = 0. */
  vOptL: Float32Array;
  /** per marker: the bud that won it, or -1. The gate "each marker won by exactly one bud"
   * reads this plus a brute-force cross-check. */
  winners: Int32Array;
}

/** The live buds of a skeleton, in deterministic order (metamer index, apical before lateral). */
export interface Buds {
  /** bud positions, xyz triples. */
  pos: Float32Array;
  /** bud headings, unit xyz triples. */
  dir: Float32Array;
  /** bud -> owning metamer index. */
  owner: Int32Array;
  /** 1 = apical bud, 0 = lateral bud. */
  apical: Uint8Array;
  count: number;
}

/** Per-axis lateral roll counter: position of each metamer along its own axis, so successive
 * lateral buds on one axis roll by phyllotaxisDeg and a lateral child starts at 0 on its NEW
 * axis. One forward pass (invariant 3: parent < index). */
export function axisRoll(sk: Skeleton): Int32Array {
  const n = sk.m.length;
  const roll = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const mm = sk.m[i]!;
    const p = mm.parent;
    roll[i] = p >= 0 && sk.m[p]?.main === i ? (roll[p] ?? 0) + 1 : 0;
  }
  return roll;
}

/** Rodrigues: rotate `v` by `ang` about the UNIT axis k. Shared with extend's per-metamer jitter. */
export function rodrigues(v: Vec3, k: Vec3, ang: number): Vec3 {
  const c = Math.cos(ang), s = Math.sin(ang), k1 = 1 - c;
  const d = k[0] * v[0] + k[1] * v[1] + k[2] * v[2];
  return [
    v[0] * c + (k[1] * v[2] - k[2] * v[1]) * s + k[0] * d * k1,
    v[1] * c + (k[2] * v[0] - k[0] * v[2]) * s + k[1] * d * k1,
    v[2] * c + (k[0] * v[1] - k[1] * v[0]) * s + k[2] * d * k1,
  ];
}

/** `v` carried by the MINIMAL rotation that maps unit `a` onto unit `b` - the same parallel
 * transport rule scFrames uses for the bark uv, so a frame carried down a bending axis never
 * spins. a ~ b: identity. a ~ -b: rotate by pi about any axis perpendicular to a (a fixed
 * reference, deterministic). */
export function rotateFromTo(v: Vec3, a: Vec3, b: Vec3): Vec3 {
  const la = Math.hypot(a[0], a[1], a[2]) || 1;
  const lb = Math.hypot(b[0], b[1], b[2]) || 1;
  const ax = a[0] / la, ay = a[1] / la, az = a[2] / la;
  const bx = b[0] / lb, by = b[1] / lb, bz = b[2] / lb;
  const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
  const sn = Math.hypot(cx, cy, cz);
  const c = Math.max(-1, Math.min(1, ax * bx + ay * by + az * bz));
  if (sn < 1e-12) {
    if (c > 0) return [v[0], v[1], v[2]]; // a ~ b: identity
    const t: Vec3 = Math.abs(ay) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    let kx = ay * t[2] - az * t[1], ky = az * t[0] - ax * t[2], kz = ax * t[1] - ay * t[0];
    const kl = Math.hypot(kx, ky, kz) || 1;
    kx /= kl; ky /= kl; kz /= kl;
    return rodrigues(v, [kx, ky, kz], Math.PI);
  }
  return rodrigues(v, [cx / sn, cy / sn, cz / sn], Math.atan2(sn, c));
}

/** The azimuth reference per metamer, 3 floats each (a side array, not a Metamer field):
 * root = world +X projected off dir (+Y when the root points along X); a MAIN child carries
 * the parent's uRef through the minimal rotation parent.dir -> child.dir; a LATERAL child
 * starts from its insertion azimuth vector - the direction it visibly left the parent in,
 * projected off its own dir. One forward pass; every uRef is unit and perpendicular to that
 * metamer's dir. */
export function axisURefs(sk: Skeleton): Float32Array {
  const n = sk.m.length;
  const u = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    const mm = sk.m[i]!;
    const d = mm.dir;
    if (mm.parent < 0) {
      const ref: Vec3 = Math.abs(d[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0];
      const dp = ref[0] * d[0] + ref[1] * d[1] + ref[2] * d[2];
      const ux = ref[0] - dp * d[0], uy = ref[1] - dp * d[1], uz = ref[2] - dp * d[2];
      const ul = Math.hypot(ux, uy, uz) || 1;
      u[i * 3] = ux / ul; u[i * 3 + 1] = uy / ul; u[i * 3 + 2] = uz / ul;
      continue;
    }
    const p = sk.m[mm.parent]!;
    const pu: Vec3 = [u[mm.parent * 3] ?? 0, u[mm.parent * 3 + 1] ?? 0, u[mm.parent * 3 + 2] ?? 0];
    let ux: number, uy: number, uz: number;
    if (p.main === i) {
      [ux, uy, uz] = rotateFromTo(pu, p.dir, d); // parallel transport down the axis
    } else {
      // The insertion azimuth vector: the direction the lateral visibly left the parent in,
      // projected off the child's own dir so uRef stays perpendicular to it.
      const dp = d[0] * p.dir[0] + d[1] * p.dir[1] + d[2] * p.dir[2];
      const ax = d[0] - dp * p.dir[0], ay = d[1] - dp * p.dir[1], az = d[2] - dp * p.dir[2];
      const ad = ax * d[0] + ay * d[1] + az * d[2];
      ux = ax - ad * d[0];
      uy = ay - ad * d[1];
      uz = az - ad * d[2];
      if (Math.hypot(ux, uy, uz) < 1e-9) [ux, uy, uz] = rotateFromTo(pu, p.dir, d); // 0/180-deg lat: contract-invalid anyway, stay finite
    }
    const ul = Math.hypot(ux, uy, uz) || 1;
    u[i * 3] = ux / ul; u[i * 3 + 1] = uy / ul; u[i * 3 + 2] = uz / ul;
  }
  return u;
}

/** The lateral bud's insertion heading: branchAngleDeg[childOrder] off hostDir, azimuth
 * rollIndex * phyllotaxisDeg measured in the axis's transported uRef frame (u = uRef projected
 * off dir, w = dir x u). Because the frame is carried along the axis instead of derived from a
 * world vector, the roll keeps its meaning around a bending limb. extend (step 1c) grows the
 * first lateral metamer along THIS vector (with its jitter), so perception and growth can
 * never drift apart. */
export function lateralBudDir(
  hostDir: Vec3,
  uRef: Vec3,
  childOrder: number,
  rollIndex: number,
  row: Pick<BudEnvRow, 'branchAngleDeg' | 'phyllotaxisDeg'>,
  out?: Vec3,
): Vec3 {
  let hx = hostDir[0], hy = hostDir[1], hz = hostDir[2];
  const hl = Math.hypot(hx, hy, hz);
  if (hl < 1e-12) {
    hx = 0; hy = 1; hz = 0; // degenerate host dir: the basic checks report it; stay finite
  } else {
    hx /= hl; hy /= hl; hz /= hl;
  }
  // u = uRef off the host axis; if the caller passed a degenerate uRef, rebuild it from a
  // fixed reference so the result stays finite and deterministic.
  const dp = uRef[0] * hx + uRef[1] * hy + uRef[2] * hz;
  let ux = uRef[0] - dp * hx, uy = uRef[1] - dp * hy, uz = uRef[2] - dp * hz;
  if (Math.hypot(ux, uy, uz) < 1e-9) {
    const rx = Math.abs(hy) < 0.9 ? 0 : 1, ry = Math.abs(hy) < 0.9 ? 1 : 0;
    ux = hy * 0 - hz * ry; uy = hz * rx - hx * 0; uz = hx * ry - hy * rx;
  }
  const ul = Math.hypot(ux, uy, uz) || 1;
  ux /= ul; uy /= ul; uz /= ul;
  const wx = hy * uz - hz * uy, wy = hz * ux - hx * uz, wz = hx * uy - hy * ux; // host x u
  const nominal = row.branchAngleDeg[Math.min(Math.max(0, childOrder), row.branchAngleDeg.length - 1)] ?? 0;
  const th = nominal * DEG2RAD;
  const ph = rollIndex * row.phyllotaxisDeg * DEG2RAD;
  const s = Math.sin(th), c = Math.cos(th);
  const cp = Math.cos(ph), sp = Math.sin(ph);
  let dx = c * hx + s * (cp * ux + sp * wx);
  let dy = c * hy + s * (cp * uy + sp * wy);
  let dz = c * hz + s * (cp * uz + sp * wz);
  const dl = Math.hypot(dx, dy, dz) || 1;
  dx /= dl; dy /= dl; dz /= dl;
  const o: Vec3 = out ?? [0, 0, 0];
  o[0] = dx; o[1] = dy; o[2] = dz;
  return o;
}

/** Collect the live buds. A dormant lateral (latAlive true, insertion rejected earlier) still
 * perceives: it is alive, just not activated - activation is extend's decision, not ours. */
export function collectBuds(sk: Skeleton, row: BudEnvRow, roll?: Int32Array, uRefs?: Float32Array): Buds {
  const n = sk.m.length;
  const pos = new Float32Array(2 * n * 3);
  const dir = new Float32Array(2 * n * 3);
  const owner = new Int32Array(2 * n);
  const apical = new Uint8Array(2 * n);
  const rollIdx = roll ?? axisRoll(sk);
  const uRef = uRefs ?? axisURefs(sk);
  let b = 0;
  const tmp: Vec3 = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const mm = sk.m[i]!;
    if (mm.apicalAlive) {
      pos[b * 3] = mm.p1[0]; pos[b * 3 + 1] = mm.p1[1]; pos[b * 3 + 2] = mm.p1[2];
      dir[b * 3] = mm.dir[0]; dir[b * 3 + 1] = mm.dir[1]; dir[b * 3 + 2] = mm.dir[2];
      owner[b] = i; apical[b] = 1; b++;
    }
    if (mm.latAlive) {
      const d = lateralBudDir(mm.dir, [uRef[i * 3] ?? 0, uRef[i * 3 + 1] ?? 0, uRef[i * 3 + 2] ?? 0], mm.order + 1, rollIdx[i] ?? 0, row, tmp);
      pos[b * 3] = mm.p1[0]; pos[b * 3 + 1] = mm.p1[1]; pos[b * 3 + 2] = mm.p1[2];
      dir[b * 3] = d[0]; dir[b * 3 + 1] = d[1]; dir[b * 3 + 2] = d[2];
      owner[b] = i; apical[b] = 0; b++;
    }
  }
  return { pos, dir, owner, apical, count: b };
}

/** One year of perception: cones, competition, Q and V. The skeleton is read-only. */
export function perceive(sk: Skeleton, markers: Float32Array, row: BudEnvRow): BudEnv {
  const n = sk.m.length;
  const qA = new Float32Array(n);
  const qL = new Float32Array(n);
  const winsA = new Uint32Array(n);
  const winsL = new Uint32Array(n);
  const vOptA = new Float32Array(3 * n);
  const vOptL = new Float32Array(3 * n);
  const winners = new Int32Array(Math.floor(markers.length / 3)).fill(-1);
  const empty: BudEnv = { qA, qL, winsA, winsL, vOptA, vOptL, winners };
  const buds = collectBuds(sk, row);
  if (buds.count === 0 || markers.length < 3) return empty;
  if (!(row.perceptR > 0) || !(row.perceptAngleDeg.apical > 0) || !(row.perceptAngleDeg.lateral > 0)) return empty;

  const grid = new ScGrid(Math.max(1e-3, row.perceptR)); // cell >= query radius (scGrid rule)
  for (let b = 0; b < buds.count; b++) grid.insert(b, buds.pos[b * 3]!, buds.pos[b * 3 + 1]!, buds.pos[b * 3 + 2]!);
  // per-BUD cone: apical buds see a narrow forward cone, lateral buds a wide one (OAK3-2d), so
  // the off-to-the-side markers a lateral could break on are not stolen by the apical ahead.
  const halfCosA = Math.cos(row.perceptAngleDeg.apical * DEG2RAD * 0.5);
  const halfCosL = Math.cos(row.perceptAngleDeg.lateral * DEG2RAD * 0.5);
  const r2 = row.perceptR * row.perceptR;
  const wins = new Int32Array(buds.count);
  const sums = new Float32Array(buds.count * 3);
  const cand: number[] = [];
  for (let mi = 0; mi < winners.length; mi++) {
    const mx = markers[mi * 3]!, my = markers[mi * 3 + 1]!, mz = markers[mi * 3 + 2]!;
    grid.query(mx, my, mz, cand);
    let best = -1, bestD2 = Infinity;
    for (const b of cand) {
      const dx = mx - buds.pos[b * 3]!, dy = my - buds.pos[b * 3 + 1]!, dz = mz - buds.pos[b * 3 + 2]!;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r2 || d2 < 1e-18) continue; // too far, or coincident: no heading to judge a cone by
      const hc = buds.apical[b] === 1 ? halfCosA : halfCosL;
      if ((dx * buds.dir[b * 3]! + dy * buds.dir[b * 3 + 1]! + dz * buds.dir[b * 3 + 2]!) < hc * Math.sqrt(d2)) continue;
      if (d2 < bestD2 || (d2 === bestD2 && b < best)) { best = b; bestD2 = d2; }
    }
    if (best < 0) continue;
    winners[mi] = best;
    wins[best] = (wins[best] ?? 0) + 1;
    const dx = mx - buds.pos[best * 3]!, dy = my - buds.pos[best * 3 + 1]!, dz = mz - buds.pos[best * 3 + 2]!;
    sums[best * 3] = (sums[best * 3] ?? 0) + dx;
    sums[best * 3 + 1] = (sums[best * 3 + 1] ?? 0) + dy;
    sums[best * 3 + 2] = (sums[best * 3 + 2] ?? 0) + dz;
  }
  const sat = row.qSat > 0 ? row.qSat : 1;
  for (let b = 0; b < buds.count; b++) {
    const o = buds.owner[b]!;
    const w = wins[b] ?? 0;
    const q = Math.min(1, w / sat); // NOT normalised by maxWins: one dense spot must not dim every other bud
    if (buds.apical[b] === 1) { qA[o] = q; winsA[o] = w; } else { qL[o] = q; winsL[o] = w; }
    const sx = sums[b * 3]!, sy = sums[b * 3 + 1]!, sz = sums[b * 3 + 2]!;
    const sl = Math.hypot(sx, sy, sz);
    const dst = buds.apical[b] === 1 ? vOptA : vOptL;
    if (sl > 0) { dst[o * 3] = sx / sl; dst[o * 3 + 1] = sy / sl; dst[o * 3 + 2] = sz / sl; }
  }
  return { qA, qL, winsA, winsL, vOptA, vOptL, winners };
}

/** The occupancy prune (the O5 guard): drop markers within occupancyR of ANY internode, not
 * only of new tips, so re-sampling a crown year after year cannot attract regrowth into space
 * the tree already fills. Coverage: each segment is sampled every occupancyR/2, so a point
 * within occupancyR of the segment is within sqrt(R^2 + (R/2)^2) < 1.12 R <= cell (1.25 R) of
 * some sample - the grid query can never miss the internode; the prune decision itself uses
 * the exact point-to-segment distance. A no-op (the same array back) when occupancyR <= 0 or
 * there is nothing to prune against. `from` restricts the test to internodes at index >= from,
 * which is how extend kills markers around only THIS year's new wood (the shared grid, so the
 * cost is linear in the new segments, not quadratic against the whole tree). */
export function pruneOccupied(markers: Float32Array, sk: Skeleton, occupancyR: number, from = 0): Float32Array {
  if (!(occupancyR > 0) || markers.length < 3 || sk.m.length <= from) return markers;
  const n = sk.m.length;
  const grid = new ScGrid(occupancyR * 1.25);
  for (let i = from; i < n; i++) {
    const mm = sk.m[i]!;
    const len = Math.hypot(mm.p1[0] - mm.p0[0], mm.p1[1] - mm.p0[1], mm.p1[2] - mm.p0[2]);
    const steps = Math.max(1, Math.ceil(len / (occupancyR * 0.5)));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      grid.insert(i, mm.p0[0] + (mm.p1[0] - mm.p0[0]) * t, mm.p0[1] + (mm.p1[1] - mm.p0[1]) * t, mm.p0[2] + (mm.p1[2] - mm.p0[2]) * t);
    }
  }
  const r2 = occupancyR * occupancyR;
  const stamp = new Int32Array(n);
  let epoch = 0;
  const cand: number[] = [];
  const out: number[] = [];
  for (let mi = 0; mi + 2 < markers.length; mi += 3) {
    const mx = markers[mi]!, my = markers[mi + 1]!, mz = markers[mi + 2]!;
    epoch++;
    grid.query(mx, my, mz, cand);
    let occupied = false;
    for (const i of cand) {
      if (stamp[i] === epoch) continue;
      stamp[i] = epoch;
      const mm = sk.m[i]!;
      if (distPointSegSq(mx, my, mz, mm.p0, mm.p1) < r2) { occupied = true; break; }
    }
    if (!occupied) out.push(mx, my, mz);
  }
  return Float32Array.from(out);
}

/** One year's marker cloud inside a target silhouette. The shape arrives as a closure
 * (halfWidthAt), so the year loop can scale it by min(1, year / years) without this file
 * knowing what a crown is; halfWidthAt(y) = 0 outside the crown. Points are area-uniform in
 * each disc (r = hw * sqrt(u)); `shellShare` of them are kept in the OUTER `shellFrac` of the
 * radius (a shell: the silhouette edge rides the outside, the middle stays see-through).
 * Deterministic: rand(seed, i, k), so one (row, seed, shape) is one cloud. Returns xyz
 * triples; fewer than `count` points if maxTries runs out on a thin shape. */
export interface MarkerField {
  count: number;
  y0: number;
  y1: number;
  halfWidthAt: (y: number) => number;
  shellShare: number;
  shellFrac: number;
  maxTries: number;
  /** OAK3-5e E1: optional azimuth lobes. hw(y,az) = hw(y) * (1 + sum a_k cos(k*az + phase_k)).
   * Applied HERE (to the marker cloud the buds grow toward), not in the branches, so the
   * asymmetry is a target the tree grows into rather than a post-hoc displacement. */
  azAmp?: readonly number[] | undefined;
  azPhase?: readonly number[] | undefined;
  /** OAK3-5f2 H1: a Thomas/Neyman-Scott CLUSTER process for the marker cloud. Buds compete
   * for clusters, so leaf masses GROW at the cluster sites and the space between them starves
   * and sheds - the gaps come from growth, not from deleting leaves off living wood.
   * `centres` are xyz triples in this year's crown (already scaled). */
  clusters?: { centres: Float32Array; sigmaM: number } | undefined;
  /** markers may sit up to this fraction OUTSIDE the envelope, with a linear density fall-off:
   * terminal shoots overshoot the shell, breaking the clipped-dome silhouette. */
  overshoot?: number | undefined;
}

/** Box-Muller normal from two independent core/rng draws (seeded, never Math.random). */
function gauss(seed: number, i: number, a: number, b: number, sigma: number): number {
  const u1 = Math.max(1e-6, rand(seed, i, a));
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * rand(seed, i, b)) * sigma;
}

/** H1: sample around each cluster centre, allowing a soft overshoot past the envelope. */
function sampleClustered(f: MarkerField, seed: number): Float32Array {
  const c = f.clusters!.centres;
  const nC = c.length / 3;
  const out: number[] = [];
  const o = f.overshoot ?? 0;
  for (let i = 0; out.length < f.count * 3 && i < f.maxTries; i++) {
    const k = Math.floor(rand(seed, i, 5) * nC) % nC;
    const x = c[3 * k]! + gauss(seed, i, 11, 12, f.clusters!.sigmaM);
    const y = c[3 * k + 1]! + gauss(seed, i, 13, 14, f.clusters!.sigmaM);
    const z = c[3 * k + 2]! + gauss(seed, i, 15, 16, f.clusters!.sigmaM);
    const hw = f.halfWidthAt(y);
    if (!(hw > 0)) continue;
    const r = Math.hypot(x, z) / hw; // 1 = on the envelope
    if (r > 1 + o) continue;
    if (r > 1 && rand(seed, i, 6) > 1 - (r - 1) / o) continue; // linear fall-off outside
    out.push(x, y, z);
  }
  return Float32Array.from(out);
}

export function sampleMarkers(f: MarkerField, seed: number): Float32Array {
  if (f.clusters && f.clusters.centres.length >= 3) return sampleClustered(f, seed);
  return sampleUniform(f, seed);
}

/** The original area-uniform / shell cloud (shipped behaviour; also the no-clumps path). */
function sampleUniform(f: MarkerField, seed: number): Float32Array {
  const out: number[] = [];
  const inner = 1 - f.shellFrac;
  for (let i = 0; out.length < f.count * 3 && i < f.maxTries; i++) {
    const y = f.y0 + rand(seed, i, 1) * (f.y1 - f.y0);
    let hw = f.halfWidthAt(y);
    if (!(hw > 0)) continue;
    const band = Math.sqrt(rand(seed, i, 2)); // 0 = on the axis, 1 = on the wall
    if (rand(seed, i, 3) < f.shellShare ? band < inner : band >= inner) continue;
    const ang = rand(seed, i, 4) * Math.PI * 2;
    if (f.azAmp) {
      // E1: one seed = one lopsided crown. The phase is seed-drawn (growTo), fixed across
      // years, so a lobe grows in the same direction as the tree ages instead of rotating.
      let m = 1;
      for (let k = 0; k < f.azAmp.length; k++) m += f.azAmp[k]! * Math.cos((k + 1) * ang + (f.azPhase?.[k] ?? 0));
      hw *= Math.max(0.2, m);
    }
    out.push(Math.cos(ang) * band * hw, y, Math.sin(ang) * band * hw);
  }
  return Float32Array.from(out);
}
