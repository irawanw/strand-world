/* extend.ts - one year of growth (OAK3 step 1c): every bud allocate gave v >= 1 shoots out.
 *
 * Method (Palubicki et al. 2009 §3.2 + docs/arch/TREE_ARCH.md §3.4): a bud with vigour v grows
 * n = min(floor(v), maxMetamersPerYear[order]) metamers of total length internodeM[order] *
 * min(v, cap * maxStretch) - the shoot's TOTAL length scales with vigour (its metamer count is
 * capped), and the maxStretch clamp stops a vigorous bud from stretching a few internodes into
 * long rods. Both are PER ORDER (OAK3-2d): outer twigs get short internodes and few metamers,
 * Direction per new
 * metamer: dir = normalize(dirPrev + xi*V + eta[order]*g) with g = (0,-1,0) (eta < 0 grows up);
 * dirPrev carries weight 1 and xi, |eta| ~ 0.1-0.3, so the turn per metamer is bounded by
 * construction - no smoothing pass exists to forget. THE ONE EXCEPTION (invariant 2, types.ts):
 * the FIRST metamer of a LATERAL axis grows along the insertion heading from lateralBudDir
 * EXACTLY (plus jitter) - tropism and V steer it only from its second internode on, or the
 * branchAngle band fails on correct trees. Each new metamer carries exactly one lateral bud
 * (latAlive true, lat -1 until it too wins vigour). After the year, markers within occupancyR
 * of any NEW internode are killed (Runions' occupancy rule): next year's buds perceive the
 * space this growth did not fill.
 *
 * Inputs: Skeleton (grown in place - append only, no existing node is ever moved), the year's
 * BudEnv (V per bud) and allocate's BudVigour (v per bud), this year's marker cloud, the row,
 * the growth seed, the year number. Output: the surviving marker cloud (a NEW Float32Array;
 * the input array is not modified).
 *
 * Invariants: the result passes checkSkeleton - invariant 1 (a bud that grew links exactly one
 * main or lat child), invariant 2 (first lateral metamer on the insertion heading; apical
 * continuation near-parallel), invariant 3 (appends are younger than everything before them);
 * new metamers enter with q = v = 0 (allocate writes those next year) and year = the year
 * grown; a parent's apicalAlive/latAlive goes false when its bud shoots - a dormant bud keeps
 * its flag and simply tries again next year (there is no retry counter to keep); the turn
 * between consecutive metamers of one chain <= asin(xi + |eta|) + jitterDeg (needs
 * xi + |eta| <= 1, which the row values ~0.1-0.3 satisfy); same inputs give
 * a byte-identical skeleton (every random draw is rand(seed, metamerIndex, k)).
 *
 * How to change safely: read roll/uRef BEFORE appending (axisRoll, axisURefs) - a lateral's
 * azimuth is the position it had when the bud formed, not after this year's growth. Keep
 * growChain append-only and link-once: host.main / host.lat are written by the caller exactly
 * when still -1. Marker killing covers NEW segments only; old segments were pruned when they
 * grew (pruneOccupied), and re-killing around them would erase the cloud as the tree ages. */
import { rand } from '../../../core/rng';
import { axisRoll, axisURefs, lateralBudDir, pruneOccupied, rodrigues } from './budEnv';
import type { BudEnv, BudEnvRow } from './budEnv';
import type { BudVigour } from './allocate';
import type { Metamer, Skeleton, Vec3 } from './types';

const DEG2RAD = Math.PI / 180;

/** The growth knobs; a subset of the species row (src/config/trees/ in step 2). */
export interface ExtendRow extends Pick<BudEnvRow, 'branchAngleDeg' | 'phyllotaxisDeg'> {
  /** base internode length PER ORDER (clamped index), metres; the shoot's total length is
   * internodeM[order] * v, clamped by maxStretch below. Shorter for high orders (OAK3-2d):
   * twigs are short and crooked, not the 1-3 m "noodles" one internode-per-order gave. */
  internodeM: number[];
  /** a very vigorous bud of this ORDER grows at most this many metamers in one year. */
  maxMetamersPerYear: number[];
  /** how far one internode may STRETCH past internodeM under the cap: the shoot's total length
   * is internodeM * min(v, maxMetamersPerYear * maxStretch), so a vigorous bud grows MORE
   * metamers, not endless rods (the rejected "too long and straight" defect). */
  maxStretch: number;
  /** weight of the perceived V in the new direction (dirPrev weighs 1). */
  xi: number;
  /** OAK3-N5b: per-order override of the light weight (a conifer leader ignores the cloud). */
  xiByOrder?: readonly number[] | undefined;
  /** OAK3-N5b: a bud whorl at the end of each annual shoot of orders <= `order`. `perYear`
   * is the inclusive range of limbs per whorl; the extra buds are zero-length metamers stacked
   * at the shoot tip so the existing one-lateral-per-metamer model is unchanged. */
  whorl?: { readonly perYear: readonly [number, number]; readonly order: number } | undefined;
  /** tropism weight per ORDER (clamped index); g = (0,-1,0), so eta < 0 grows up. */
  eta: number[];
  /** 2f negative gravitropism: a growing tip may not point more than this many degrees BELOW
   * horizontal - below that, real shoots reorient UP (tension wood), and a chain of eta steps
   * otherwise curdles into a willow strand (0.12 rad/internode x 20 internodes = 67+ deg).
   * 0 disables. Applied to the GROWN direction only; bending has its own posture limit. */
  maxDownGrowDeg: number;
  /** max random turn per metamer, degrees. */
  jitterDeg: number;
  /** markers this close to a new internode are killed (Runions occupancy). */
  occupancyR: number;
}

interface YearCtx {
  row: ExtendRow;
  seed: number;
  year: number;
  env: BudEnv;
}

/** Grow one year. Returns the marker cloud with the survivors of this year's occupancy kill. */
export function extend(
  sk: Skeleton,
  env: BudEnv,
  vig: BudVigour,
  markers: Float32Array,
  row: ExtendRow,
  seed: number,
  year: number,
): Float32Array {
  const n0 = sk.m.length;
  const roll = axisRoll(sk); // azimuth position BEFORE this year's appends
  const uRefs = axisURefs(sk);
  const ctx: YearCtx = { row, seed, year, env };
  const grownMain = new Set<number>(); // only THIS year's new shoots end in a whorl
  for (let i = 0; i < n0; i++) {
    const mm = sk.m[i]!;
    const vA = vig.vBudA[i] ?? 0;
    if (mm.apicalAlive && mm.main < 0 && vA >= 1) {
      mm.main = growChain(sk, i, mm.dir, vA, readV(ctx.env.vOptA, i), mm.order, ctx, false);
      grownMain.add(i);
      mm.apicalAlive = false; // the bud BECAME the shoot; the apical bud now sits at the new tip
    }
    const vL = vig.vBudL[i] ?? 0;
    if (mm.latAlive && mm.lat < 0 && vL >= 1) {
      const heading = uprightHeading(
        lateralBudDir(
          mm.dir,
          [uRefs[i * 3] ?? 0, uRefs[i * 3 + 1] ?? 0, uRefs[i * 3 + 2] ?? 0],
          mm.order + 1,
          roll[i] ?? 0,
          row,
        ),
        mm.dir,
        row.branchAngleDeg[Math.min(mm.order + 1, row.branchAngleDeg.length - 1)] ?? 45,
        row.maxDownGrowDeg,
      );
      mm.lat = growChain(sk, i, heading, vL, readV(ctx.env.vOptL, i), mm.order + 1, ctx, true);
      mm.latAlive = false;
    }
  }
  /* OAK3-N5b: a generic bud WHORL at the end of each annual shoot of orders <= whorl.order.
   * Extra laterals are zero-length bud metamers stacked at the shoot tip: the one-lateral-per-
   * metamer invariant is untouched and next year they grow at their own phyllotaxis azimuth.
   * No whorl row -> this block never runs and the oak skeleton is bit-identical. */
  if (row.whorl) {
    const [lo, hi] = row.whorl.perYear;
    for (let i = 0; i < n0; i++) {
      const mm = sk.m[i]!;
      if (mm.order > row.whorl.order || mm.main < 0 || !grownMain.has(i)) continue;
      let tip = mm.main;
      while (sk.m[tip]!.main >= 0) tip = sk.m[tip]!.main;
      const n = lo + Math.floor(rand(seed, 991 + i, 3) * (hi - lo + 1));
      // A short but NON-ZERO internode: zero length gives chain frames a null tangent (NaN wood).
      const step = (row.internodeM[Math.min(mm.order, row.internodeM.length - 1)] ?? 0.1) * 0.15;
      let host = tip;
      for (let k = 1; k < n; k++) {
        const h = sk.m[host]!;
        const d = h.dir;
        const z: Metamer = {
          parent: host, main: -1, lat: -1, p0: [...h.p1] as Vec3,
          p1: [h.p1[0] + d[0] * step, h.p1[1] + d[1] * step, h.p1[2] + d[2] * step],
          dir: d, order: mm.order, year, q: 0, v: 0, apicalAlive: false, latAlive: true,
        };
        h.main = sk.m.length;
        sk.m.push(z);
        host = sk.m.length - 1;
      }
    }
  }
  // the shared occupancy grid (budEnv), this year's new internodes only: linear, not quadratic.
  return n0 >= sk.m.length ? markers : pruneOccupied(markers, sk, row.occupancyR, n0);
}

/** Append the n-metamer chain growing out of hostIdx's p1 along `heading`; returns the first
 * new index. exactFirst = lateral axis: its first metamer keeps the insertion heading. */
function growChain(
  sk: Skeleton,
  hostIdx: number,
  heading: Vec3,
  v: number,
  vOpt: Vec3,
  order: number,
  ctx: YearCtx,
  exactFirst: boolean,
): number {
  const { row, seed, year } = ctx;
  const oi = Math.min(Math.max(0, order), row.internodeM.length - 1);
  const internodeM = row.internodeM[oi] ?? 0.1;
  const cap = row.maxMetamersPerYear[Math.min(Math.max(0, order), row.maxMetamersPerYear.length - 1)] ?? 1;
  const n = Math.min(Math.max(1, Math.floor(v)), Math.max(1, cap)); // v >= 1 is the caller's gate; never divide by 0
  const total = internodeM * Math.min(v, cap * row.maxStretch); // rods are capped: length beyond the cap is NOT grown
  const len = total / n;
  const eta = row.eta[Math.min(Math.max(0, order), row.eta.length - 1)] ?? 0;
  const xi = row.xiByOrder?.[Math.min(Math.max(0, order), row.xiByOrder.length - 1)] ?? row.xi;
  const host = sk.m[hostIdx]!;
  let p: Vec3 = [host.p1[0], host.p1[1], host.p1[2]];
  let dirPrev = heading;
  let link = hostIdx;
  let first = -1;
  for (let k = 0; k < n; k++) {
    const idx = sk.m.length;
    let dir: Vec3;
    if (k === 0 && exactFirst) {
      // insertion heading, tropism NOT yet; 2f: even the FIRST segment may not be planted
      // below horizontal past the negative-gravitropism limit (a bud on a hanging twig that
      // starts at 89 deg below horizontal is the willow strand of the 2e plate).
      dir = clampDown(jitter(dirFrom(heading), seed, idx, row.jitterDeg), row.maxDownGrowDeg);
    } else {
      // dir + xi*V + eta*g, g = (0,-1,0): eta < 0 pushes the y component UP.
      dir = clampDown(jitter(dirFrom([
        dirPrev[0] + xi * vOpt[0],
        dirPrev[1] + xi * vOpt[1] - eta,
        dirPrev[2] + xi * vOpt[2],
      ]), seed, idx, row.jitterDeg), row.maxDownGrowDeg);
    }
    const p1: Vec3 = [p[0] + dir[0] * len, p[1] + dir[1] * len, p[2] + dir[2] * len];
    const mm: Metamer = {
      parent: link, main: -1, lat: -1, p0: [p[0], p[1], p[2]], p1, dir,
      order, year, q: 0, v: 0, apicalAlive: true, latAlive: true,
    };
    sk.m.push(mm);
    if (k === 0) first = idx; else sk.m[link]!.main = idx;
    link = idx;
    dirPrev = dir;
    p = p1;
  }
  return first;
}

/** Turn `dir` by a deterministic random angle in [-jitterDeg, jitterDeg] about a random axis
 * perpendicular to it. The perpendicular basis uses a world reference (which flips near it):
 * a few degrees of jitter make that flip harmless, unlike the phyllotaxis azimuth. */
function jitter(dir: Vec3, seed: number, idx: number, jitterDeg: number): Vec3 {
  if (!(jitterDeg > 0)) return dir;
  const ang = (rand(seed, idx, 1) * 2 - 1) * jitterDeg * DEG2RAD;
  const th = rand(seed, idx, 2) * Math.PI * 2;
  const ref: Vec3 = Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const dp = ref[0] * dir[0] + ref[1] * dir[1] + ref[2] * dir[2];
  let ux = ref[0] - dp * dir[0], uy = ref[1] - dp * dir[1], uz = ref[2] - dp * dir[2];
  const ul = Math.hypot(ux, uy, uz) || 1;
  ux /= ul; uy /= ul; uz /= ul;
  const wx = dir[1] * uz - dir[2] * uy, wy = dir[2] * ux - dir[0] * uz, wz = dir[0] * uy - dir[1] * ux;
  const kx = Math.cos(th) * ux + Math.sin(th) * wx;
  const ky = Math.cos(th) * uy + Math.sin(th) * wy;
  const kz = Math.cos(th) * uz + Math.sin(th) * wz;
  const kl = Math.hypot(kx, ky, kz) || 1;
  return rodrigues(dir, [kx / kl, ky / kl, kz / kl], ang);
}

/** Unit copy of a direction (never alias the caller's tuple). */
function dirFrom(d: Vec3): Vec3 {
  const l = Math.hypot(d[0], d[1], d[2]) || 1;
  return [d[0] / l, d[1] / l, d[2] / l];
}

/** Read one (x,y,z) out of a per-metamer xyz Float32Array. */
function readV(arr: Float32Array, i: number): Vec3 {
  return [arr[i * 3] ?? 0, arr[i * 3 + 1] ?? 0, arr[i * 3 + 2] ?? 0];
}

/** Hold a grown direction at maxDeg below horizontal (negative gravitropism). maxDeg <= 0: off. */
function clampDown(dir: Vec3, maxDeg: number): Vec3 {
  if (!(maxDeg > 0) || dir[1] >= 0) return dir;
  const horiz = Math.hypot(dir[0], dir[2]);
  if (horiz < 1e-9) return [0, -1, 0];
  const maxRad = (maxDeg * Math.PI) / 180;
  const dy = -horiz * Math.tan(maxRad);
  if (dir[1] >= dy) return dir;
  return dirFrom([dir[0], dy, dir[2]]);
}

/** 2f negative gravitropism at INSERTION: a bud on the underside of a drooping host is aimed
 * almost straight down (heading = host dir rotated bandDeg around the phyllotaxis azimuth -
 * the 2e plate's hanging strands started exactly there). The bud SCAR geometry (the insertion
 * ANGLE, invariant 2) is sacred, so the heading does not flatten - it SLIDES along the
 * insertion cone to the nearest azimuth whose world down-angle respects maxDownDeg. Upper-side
 * buds win; the band check still passes because the cone keeps the angle. maxDeg <= 0: off. */
function uprightHeading(heading: Vec3, hostDir: Vec3, bandDeg: number, maxDownDeg: number): Vec3 {
  if (!(maxDownDeg > 0)) return heading;
  const maxRad = (maxDownDeg * Math.PI) / 180;
  const down = (d: Vec3): number => (d[1] < 0 ? Math.atan2(-d[1], Math.hypot(d[0], d[2])) : 0);
  if (down(heading) <= maxRad) return heading;
  const h = dirFrom(hostDir);
  const band = (bandDeg * Math.PI) / 180;
  // Cone basis around h, u taken from the heading so phi 0 starts near it.
  const hDot = h[0] * heading[0] + h[1] * heading[1] + h[2] * heading[2];
  const u = dirFrom([heading[0] - h[0] * hDot, heading[1] - h[1] * hDot, heading[2] - h[2] * hDot]);
  const w: Vec3 = [
    h[1] * u[2] - h[2] * u[1],
    h[2] * u[0] - h[0] * u[2],
    h[0] * u[1] - h[1] * u[0],
  ]; // h x u, unit (h,u orthonormal)
  const phi0 = Math.atan2(
    heading[0] * w[0] + heading[1] * w[1] + heading[2] * w[2],
    heading[0] * u[0] + heading[1] * u[1] + heading[2] * u[2],
  );
  const cb = Math.cos(band);
  const sb = Math.sin(band);
  let best: Vec3 = heading;
  let bestErr = Infinity;
  for (let k = 0; k < 24; k++) {
    const phi = (k / 24) * Math.PI * 2;
    const c = cb * h[0] + sb * (Math.cos(phi) * u[0] + Math.sin(phi) * w[0]);
    const y = cb * h[1] + sb * (Math.cos(phi) * u[1] + Math.sin(phi) * w[1]);
    const z = cb * h[2] + sb * (Math.cos(phi) * u[2] + Math.sin(phi) * w[2]);
    const d: Vec3 = [c, y, z];
    if (down(d) > maxRad) continue;
    let err = Math.abs(phi - phi0) % (Math.PI * 2);
    err = Math.min(err, Math.PI * 2 - err);
    if (err < bestErr) { bestErr = err; best = d; }
  }
  return best;
}
