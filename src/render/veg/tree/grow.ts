/* grow.ts - the year loop (OAK3 step 2): the pipeline run from the whip to the row's age.
 *
 * One year, in the contract's order (docs/arch/TREE_ARCH.md §3): sample this year's marker
 * cloud inside the envelope SCALED by min(1, year / years) (O5 - the target silhouette grows,
 * nothing is ever clamped to it), prune it against the whole tree, perceive, allocate, extend,
 * shed, compact - then year++. The envelope scaling is what makes buds climb: interior buds
 * lose markers to the occupancy prune and the shell-only cloud, so the crown fills from
 * outside and the shaded interior starves (shed.ts finishes the job).
 *
 * ONE place advances the RNG stream: yearSeed(seed, year) = a hash of both, so a run to year
 * 12 reproduces years 1..10 of the same run to year 10 EXACTLY - adding years never rewrites
 * history, which is what makes a saved partial tree meaningful. Every consumer takes the
 * year's seed: sampleMarkers and extend's jitter; perceive/allocate/shed are deterministic.
 *
 * Invariants: sk.m[0] is the root whip (year 0) and never moves; after every year the skeleton
 * passes checkSkeleton; the result carries Radii from the final pipe pass and GrowStats with
 * the numbers the step-2 gates ask (metamers, max internode length, limb count at 0.35 trunk
 * radius, widest-row height and W/H). Build TIME is deliberately NOT measured here: tree/ code
 * reads no clock (determinism rule) - the lab times the call.
 *
 * How to change safely: keep the year order fixed (prune -> perceive -> allocate -> extend ->
 * shed -> compact); extend must see the pre-year index space because it walks only the
 * metamers that existed when the year started, and compaction must stay at the END (a remap
 * mid-year would move indices under extend's feet). */
import { rand } from '../../../core/rng';
import { allocate } from './allocate';
import type { AllocateRow } from './allocate';
import { perceive, pruneOccupied, sampleMarkers } from './budEnv';
import type { BudEnvRow, MarkerField } from './budEnv';
import { extend } from './extend';
import type { ExtendRow } from './extend';
import { pipeRadii } from './radii';
import type { RadiiRow } from './radii';
import { apicalAbort, compactSkeleton, newShedState, shed } from './shed';
import type { ShedRow } from './shed';
import { addShade, applyLight, newShadowField } from './shadow';
import type { ShadowField, ShadowRow } from './shadow';
import { bendGravity } from './bend';
import type { BendRow } from './bend';
import { straightenBole } from './straighten';
import type { LeafRow } from './leaves'; // OAK3-5b: placement numbers belong to the row, not the stamp
import { growCached } from './cache';
import { checkSkeleton } from './types';
import type { Metamer, Radii as RadiiOut, Skeleton } from './types';

/** The target silhouette (the O5 shape): a crown from splitFrac*H up, widest a third of the
 * way into the crown, topSpanFrac*H wide at the very top. Widths are fractions of height, so
 * one row scales from sapling to veteran; halfWidthAt(y) = 0 outside the crown. */
export interface Envelope {
  heightM: number;
  /** trunk-free height below the crown, as a fraction of heightM. */
  splitFrac: number;
  /** full crown width at the widest row, as a fraction of heightM. */
  widestFrac: number;
  /** where the widest row sits, as a fraction of the CROWN height (0.15: an oak crown is
   * widest just above the bole; the gate wants it at 0.30-0.40 H, which needs splitFrac up). */
  widestAtFrac: number;
  /** full width at the very top, as a fraction of heightM. ref10's top is a broad flat arc:
   * keep this ~0.6 of widestFrac, not a spire's taper to nothing. */
  topSpanFrac: number;
  /** height where the crown starts closing in, as a fraction of heightM. Above it the side
   * runs from widestFrac down to topSpanFrac; holding it high (0.85+) flattens the top. */
  topFlatFrac: number;
  /** full width AT the crown base, as a fraction of heightM. An open-grown crown is already
   * wide at its base (the lowest limbs are the biggest); a narrow base (0.02) makes a conifer
   * cone and every low limb grows UP the lit cone surface and never starves - the bole gate
   * needs this wide, so the low wood grows INSIDE the shaded crown and sheds. */
  baseSpanFrac: number;
  /** OAK3-5e E1: azimuth lobe amplitudes for the marker cloud, k = 1..3. A solid of
   * revolution has no azimuth term and grows the same on every side; ref10 does not.
   * The phases are drawn from the seed in growTo, so one seed is one asymmetric tree. */
  lobeAmp?: readonly number[] | undefined;
}

export function envelopeHalfWidth(env: Envelope): (y: number) => number {
  const H = env.heightM;
  const base = env.splitFrac * H;
  const wide = base + (H - base) * env.widestAtFrac;
  const wWide = (env.widestFrac * H) / 2;
  const wTop = (env.topSpanFrac * H) / 2;
  const wBase = (env.baseSpanFrac * H) / 2;
  /* OAK3-5f item 4: the target used PIECEWISE LINEAR lerps plus a constant `wWide`
   * plateau above `flat`. A linear radius-vs-height ramp IS a straight silhouette edge,
   * and the plateau is a vertical cliff - exactly the cuts in the s2/full plates. Smooth
   * both joins with a cubic smoothstep and drop the plateau: the crown outline is a dome. */
  const smooth = (t: number, a: number, b: number) => {
    const u = Math.min(1, Math.max(0, t));
    return a + (b - a) * u * u * (3 - 2 * u);
  };
  return (y: number) => {
    if (y < base || y > H) return 0;
    if (y <= wide) return smooth((y - base) / (wide - base), wBase, wWide);
    // one smooth dome from the widest row to the top, no flat plateau
    return smooth((y - wide) / (H - wide), wWide, wTop);
  };
}

/** OAK3-5f2 H1: draw the cluster centres ONCE per tree from the tree seed, uniform in the
 * envelope's outer 0.4-1.0 radius band. The year loop scales them with `scale`, so a limb keeps
 * feeding the same clump as the crown grows (the masses keep their compass positions). */
export function clusterCentres(seed: number, env: Envelope, count: number): Float32Array {
  const hw = envelopeHalfWidth(env);
  const base = env.splitFrac * env.heightM;
  const out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const y = base + rand(seed, 1171 + i, 1) * (env.heightM - base);
    // OAK3-N3 (N1 review): 25 % of sites sit in the INNER half of the envelope radius, so the
    // crown's core is clumps too rather than a shell ring around a sky-coloured donut.
    const u = rand(seed, 1171 + i, 2);
    const band = i % 4 === 0 ? 0.12 + 0.38 * Math.sqrt(u) : 0.4 + 0.6 * Math.sqrt(u);
    const ang = rand(seed, 1171 + i, 3) * Math.PI * 2;
    const r = hw(y) * band;
    out[3 * i] = Math.cos(ang) * r;
    out[3 * i + 1] = y;
    out[3 * i + 2] = Math.sin(ang) * r;
  }
  return out;
}

/** The whole species row: every stage's slice plus the envelope and the marker cloud's size.
 * src/config/trees/ holds values; this file holds the loop. */
export type SotmRow = BudEnvRow & AllocateRow & ExtendRow & ShedRow & RadiiRow & ShadowRow & BendRow & {
  years: number;
  /** OAK3-N11: a size -> age table so a big tree is OLDER (more shoots), not a stretched sapling. */
  ageBySize?: Readonly<Record<string, number>> | undefined;
  /** OAK3-N11c: grow the accepted reference architecture once, then scale its wood by this
   *  factor; radius follows the pipe model (exponent 1.5). Keeps bole/angles/W-H unchanged. */
  scaleSkeleton?: number | undefined;
  pipeExponent?: number | undefined;
  /** OAK3-N11c: after scaling, run this many extra SOTM years from the outer-shell tips with a
   *  normal (unscaled) internode so twig density stays level on a s^2-larger crown. */
  fillYears?: number | undefined;
  fillShellFrac?: number | undefined;
  /** OAK3-N11c: rigidly rotate the tree about its base so the bole stands vertical. */
  straightenBole?: boolean | undefined;
  /** the planted whip's length, metres (the root metamer, year 0). */
  rootM: number;
  /** invariant 2's insertion floor per child order; with branchAngleDeg + jitterDeg it forms
   * the SkeletonRules the yearly check runs against. */
  minInsertionDeg: number[];
  /** markers sampled at FULL envelope size; a year takes count * scale^2 (area-uniform). */
  markersFull: number;
  shellShare: number;
  shellFrac: number;
  maxTries: number;
  envelope: Envelope;
  /** OAK3-5b: geometry-leaf placement on the final twigs (the shape row lives in oakLab.ts). */
  leaf: LeafRow;
  /** OAK3-5f2 H1: the marker cloud is a cluster process around this many seed-drawn sites. */
  clumps?: { count: number; sigmaM: number; overshoot: number } | undefined;
};

/** THE one RNG-stream advance: everything year `year` randomises flows from this int. */
export function yearSeed(seed: number, year: number): number {
  return Math.floor(rand(seed, 0x9e37_79b9, year) * 4294967296);
}

export interface GrowStats {
  years: number;
  metamers: number;
  /** longest single internode grown in any year, metres (the rod gate). */
  maxInternodeM: number;
  heightM: number;
  trunkR: number;
  /** order-1 lateral bases at least 0.35 * trunkR: the limbs a viewer counts. */
  limbCount: number;
  /** height of the silhouette's widest row, as a fraction of heightM. */
  widestRowFrac: number;
  wOverH: number;
  /** bole height: the lowest SURVIVING order-1 lateral base, as a fraction of heightM (0 = no bole). */
  boleFrac: number;
  /** how high the trunk axis stays THICK (r >= 0.35 * trunkR) along its main chain, as a
   * fraction of heightM. ref10 wants a single trunk reaching >= 0.55 H (the anti-vase gate). */
  trunkReachFrac: number;
  /** median length of the main-chain RUNS between branch points, metres. ref10's crown is short
   * crooked twigs (0.2-0.4 m); long smooth "noodles" (1-3 m) score high here (the anti-noodle gate). */
  twigRunMedianM: number;
  /** median angle-from-vertical (degrees) of the BASE THIRD of every surviving order-1 axis.
   * ref10's low limbs leave the trunk near horizontal: the gate band is 70-85 deg. */
  lowLimbAngleDeg: number;
  /** 2f weeping gate: the most any order>=1 internode points BELOW horizontal, degrees
   * (gate <= 45: oaks do not weep; the 2e plate had willow strands at ~90). */
  maxDownDeg: number;
  /** 2f: the lowest order-1 AXIS TIP (its last p1) as a fraction of heightM (gate >= 0.12;
   * ref10's lowest limb tips droop to ~0.15 H). */
  minTipFrac: number;
  /** OAK3-3 gate: the trunk's lean from the base to 0.5 H, degrees from vertical (gate <= 4;
   * the OAK3-4 plate leaned 12 - reaction wood (bend.ts posture) is the fix). */
  trunkLeanDeg: number;
  /** OAK3-N11c: lean of the ACTUAL bole (base to the lowest surviving order-1 limb), degrees.
   * The 0.5 H measure above sits past the sympodial fork and reads a leader, not the bole. */
  boleLeanDeg: number;
  axesCut: number;
  /** every year's checkSkeleton came back clean (a false here is a broken row, not a test). */
  clean: boolean;
}

export interface GrowResult {
  sk: Skeleton;
  radii: RadiiOut;
  stats: GrowStats;
  /** OAK3-5b: the incremental shade grid left by the run; leaf placement samples it. Not
   * cached to bytes (cache.ts owns only the Skeleton) - growCached keeps it in memory. */
  sf: ShadowField;
  /** OAK3-5f2 H1: the final-year cluster centres (xyz triples), used for per-clump leaf shading. */
  clusters?: Float32Array | undefined;
}

/** OAK3-N11c: scale the ACCEPTED reference architecture instead of growing 100 wiggly years.
 *  Positions scale with height; radii follow the pipe model (r ~ s^1.5) so a 25 m oak gets a
 *  massive bole. Angles, bole fraction, limb count and W/H stay exactly the reference's.
 *  Radii are scaled in a SECOND pass after the outer-shell fill adds its fine twigs. */
function scaleWood(sk: Skeleton, clusters: Float32Array | undefined, row: SotmRow): void {
  const s = row.scaleSkeleton ?? 1;
  if (s !== 1) {
    for (const mm of sk.m) for (const k of [0, 1, 2] as const) { mm.p0[k] *= s; mm.p1[k] *= s; }
    if (clusters) for (let i = 0; i < clusters.length; i++) clusters[i]! *= s;
  }
  if (row.straightenBole === true) straightenBole(sk, clusters);
}

function scaleRadii(radii: RadiiOut, row: SotmRow): void {
  const s = row.scaleSkeleton ?? 1;
  if (s === 1) return;
  const rp = Math.pow(s, row.pipeExponent ?? 1.5);
  for (let i = 0; i < radii.r.length; i++) radii.r[i]! *= rp;
}

/** OAK3-N11c step 3: a few extra SOTM years from the SCALED tips. The marker cloud is confined
 *  to the outer shell (shellShare 1, shellFrac ~0.15), so interior buds starve and only tips on
 *  the silhouette extend; the internode is the row's normal unscaled one, so the fill twigs are
 *  the same size as a medium tree's. Each year roughly doubles the tips, so k ~ log2(s^2) years
 *  restores twigs-per-crown-area. No gravity bend here (that is what contorted the 100-year try). */
function fillShell(sk: Skeleton, clusters: Float32Array | undefined, row: SotmRow,
  seed: number, baseYears: number, startMax: number): number {
  const s = row.scaleSkeleton ?? 1;
  const k = row.fillYears ?? 0;
  if (k <= 0 || s <= 1) return startMax;
  const envH = row.envelope.heightM * s;
  const hwRef = envelopeHalfWidth(row.envelope);
  const hw = (y: number): number => s * hwRef(y / s);
  const lobe = row.envelope.lobeAmp;
  const azPhase = lobe?.map((_, j) => rand(seed, 911 + j, 7) * Math.PI * 2);
  const sf = newShadowField({ halfXZ: (row.envelope.widestFrac * envH) / 2 + 2 * row.voxelM * s,
    maxY: envH + 2 * row.voxelM * s }, row);
  let longest = startMax;
  for (let fy = 1; fy <= k; fy++) {
    const ys = yearSeed(seed, baseYears + fy);
    const field: MarkerField = {
      count: Math.max(24, Math.round(row.markersFull * 0.75)), y0: 0, y1: envH,
      halfWidthAt: hw, shellShare: 1, shellFrac: row.fillShellFrac ?? 0.15,
      maxTries: row.maxTries, azAmp: lobe, azPhase,
    };
    if (clusters && row.clumps) field.clusters = { centres: clusters, sigmaM: row.clumps.sigmaM * s };
    const cloud = pruneOccupied(sampleMarkers(field, ys), sk, row.occupancyR);
    const env = perceive(sk, cloud, row);
    applyLight(sk, env, sf);
    const vig = allocate(sk, env, row, baseYears + fy);
    const before = sk.m.length;
    extend(sk, env, vig, cloud, row, ys, baseYears + fy);
    for (let i = before; i < sk.m.length; i++) {
      const mm = sk.m[i]!;
      const len = Math.hypot(mm.p1[0] - mm.p0[0], mm.p1[1] - mm.p0[1], mm.p1[2] - mm.p0[2]);
      if (len > longest) longest = len;
    }
  }
  return longest;
}

/** Grow from the whip to `years` (default: the row's age). onYear sees the skeleton after the
 * year's compaction - the year-loop determinism test snapshots through it. */
export function growTo(row: SotmRow, seed: number, years = row.years, onYear?: (year: number, sk: Skeleton) => void): GrowResult {
  const root: Metamer = {
    parent: -1, main: -1, lat: -1, p0: [0, 0, 0], p1: [0, row.rootM, 0], dir: [0, 1, 0],
    order: 0, year: 0, q: 0, v: 0, apicalAlive: true, latAlive: true,
  };
  const sk: Skeleton = { m: [root] };
  const state = newShedState(1);
  const cluster0 = row.clumps ? clusterCentres(seed, row.envelope, row.clumps.count) : undefined;
  const hw = envelopeHalfWidth(row.envelope);
  const H = row.envelope.heightM;
  // the shade grid spans the full envelope plus a margin; incremental for the whole run.
  const sf = newShadowField({ halfXZ: (row.envelope.widestFrac * H) / 2 + 2 * row.voxelM, maxY: H + 2 * row.voxelM }, row);
  addShade(sf, root.p1);
  let maxInternodeM = 0;
  let axesCut = 0;
  let clean = true;
  for (let y = 1; y <= years; y++) {
    const ys = yearSeed(seed, y);
    // Sympodial zigzag FIRST (OAK3-3): the abort renumbers a promoted subtree, and THIS
    // year's laterals must be born under the updated orders, or the band check reads a
    // host order that changed after their insertion. Stubs are cut here and go in the
    // same year's compaction.
    apicalAbort(sk, row, ys);
    const scale = Math.min(1, y / row.years);
    /* E1: the azimuth phases are drawn from the TREE seed (not the year seed), so the lobes
     * a bud grows toward keep their compass direction for all 40 years. One seed = one tree. */
    const lobeAmp = row.envelope.lobeAmp;
    const azPhase = lobeAmp?.map((_, k) => rand(seed, 911 + k, 7) * Math.PI * 2);
    const field: MarkerField = {
      count: Math.max(24, Math.round(row.markersFull * scale * scale)),
      y0: 0,
      y1: H * scale,
      halfWidthAt: (yy: number) => scale * hw(yy / scale),
      shellShare: row.shellShare,
      shellFrac: row.shellFrac,
      maxTries: row.maxTries,
      azAmp: lobeAmp,
      azPhase,
    };
    if (cluster0 && row.clumps) {
      const scaled = new Float32Array(cluster0.length);
      for (let i = 0; i < cluster0.length; i++) scaled[i] = cluster0[i]! * scale;
      field.clusters = { centres: scaled, sigmaM: row.clumps.sigmaM * scale };
      field.overshoot = row.clumps.overshoot;
    }
    const cloud = pruneOccupied(sampleMarkers(field, ys), sk, row.occupancyR);
    const env = perceive(sk, cloud, row);
    applyLight(sk, env, sf); // Q comes from the shade grid (markers keep space + direction)
    const vig = allocate(sk, env, row, y); // y picks the per-order lambda (young-leader switch)
    const before = sk.m.length;
    extend(sk, env, vig, cloud, row, ys, y);
    for (let i = before; i < sk.m.length; i++) {
      const mm = sk.m[i]!;
      const len = Math.hypot(mm.p1[0] - mm.p0[0], mm.p1[1] - mm.p0[1], mm.p1[2] - mm.p0[2]);
      if (len > maxInternodeM) maxInternodeM = len;
      addShade(sf, mm.p1); // the year's new wood shades from tonight (next year's perceive)
    }
    axesCut += shed(sk, row, state);
    compactSkeleton(sk, state, (mm) => addShade(sf, mm.p1, -1)); // dead wood stops shading
    // The yearly rule check verifies THIS YEAR'S GROWTH (insertion bands) before physics
    // touches the angles: gravity bending deliberately changes insertion angles over time
    // (that is what drooping is - the 70-85 deg low-limb gate expects it), so the band holds
    // at growth time, proven here, not on the decades-bent final skeleton.
    const rules = { branchAngleDeg: row.branchAngleDeg, minInsertionDeg: row.minInsertionDeg, jitterDeg: row.jitterDeg };
    const viol = checkSkeleton(sk, { rules, bandYear: y });
    if (viol.length > 0) { if (clean) console.log('VIOL y' + y + ': ' + viol.slice(0, 2).join(' | ')); clean = false; }
    // Gravity bending (Stava 2014): radii of the CURRENT skeleton are the stiffness; this is
    // THE stage that moves nodes (bend.ts header). Next year's perceive sees the bent tree.
    bendGravity(sk, pipeRadii(sk, row), row, y);
    onYear?.(y, sk);
  }
  scaleWood(sk, cluster0, row);
  maxInternodeM = fillShell(sk, cluster0, row, seed, years, maxInternodeM * (row.scaleSkeleton ?? 1));
  const radii = pipeRadii(sk, row);
  scaleRadii(radii, row);
  return { sk, radii, stats: statsOf(sk, radii, row, years, maxInternodeM, axesCut, clean), sf, clusters: cluster0 };
}

/** growTo memoised per (row object, seed, years) - the 40-year build runs ONCE per kind per
 * session (cache.ts); the returned skeleton is shared and must be read-only downstream. */
export function growToCached(row: SotmRow, seed: number, years = row.years): GrowResult {
  return growCached(row, `${seed}|${years}`, () => growTo(row, seed, years));
}

/** Silhouette + limb numbers for the step-2 gates, from p1 points binned by height. */
function statsOf(sk: Skeleton, radii: RadiiOut, row: SotmRow, years: number, maxInternodeM: number, axesCut: number, clean: boolean): GrowStats {
  let heightM = 0;
  for (const mm of sk.m) heightM = Math.max(heightM, mm.p1[1]);
  const bins = 24;
  const wide = new Float32Array(bins);
  for (const mm of sk.m) {
    const b = Math.min(bins - 1, Math.max(0, Math.floor((mm.p1[1] / (heightM || 1)) * bins)));
    const rad = Math.hypot(mm.p1[0], mm.p1[2]);
    if (rad > wide[b]!) wide[b] = rad;
  }
  let widest = 0;
  let widestB = 0;
  for (let b = 0; b < bins; b++) if (wide[b]! > widest) { widest = wide[b]!; widestB = b; }
  const trunkR = radii.r[0] ?? 0;
  let limbCount = 0;
  let boleY = Infinity;
  let boleX = 0, boleZ = 0;
  for (let i = 0; i < sk.m.length; i++) {
    const mm = sk.m[i]!;
    if (mm.order === 1 && mm.parent >= 0 && sk.m[mm.parent]!.lat === i) {
      if ((radii.r[i] ?? 0) >= 0.35 * trunkR) limbCount++;
      const baseY = mm.p0[1];
      if (baseY < boleY) { boleY = baseY; boleX = mm.p0[0]; boleZ = mm.p0[2]; }
    }
  }
  const boleLeanDeg = Number.isFinite(boleY) && boleY > 1e-6
    ? (Math.atan2(Math.hypot(boleX, boleZ), boleY) * 180) / Math.PI : 0;
  return {
    years,
    metamers: sk.m.length,
    maxInternodeM,
    heightM,
    trunkR,
    limbCount,
    widestRowFrac: ((widestB + 0.5) / bins) * (heightM / (row.envelope.heightM || 1)),
    wOverH: heightM > 0 ? (2 * widest) / heightM : 0,
    boleFrac: Number.isFinite(boleY) && heightM > 0 ? boleY / heightM : 0,
    boleLeanDeg,
    trunkReachFrac: heightM > 0 ? trunkReachM(sk, radii, trunkR) / heightM : 0,
    twigRunMedianM: twigRunMedianM(sk),
    lowLimbAngleDeg: lowLimbAngleDeg(sk),
    ...weepStats(sk, heightM),
    axesCut,
    clean,
  };
}

/** How high the order-0 main chain stays THICK (r >= 0.35 * trunkR), metres. A vase thins
 * fast and forks into uprights; ref10 keeps ONE thick stem most of the way up (>= 0.55 H). */
function trunkReachM(sk: Skeleton, radii: RadiiOut, trunkR: number): number {
  let top = 0;
  for (let i = 0; i < sk.m.length; i++) {
    const mm = sk.m[i]!;
    if (mm.order !== 0) continue;
    if (mm.parent >= 0 && sk.m[mm.parent]!.main !== i) continue; // off the trunk's main chain
    if ((radii.r[i] ?? 0) >= 0.35 * trunkR) top = Math.max(top, mm.p1[1]);
  }
  return top;
}

/** Median angle-from-vertical (deg) over the BASE THIRD of every surviving order-1 axis.
 * For each limb's first 1/3 of length, the mean travel direction (summed displacement) gives
 * one angle to the vertical; the median across limbs is the low-limb posture gate (70-85). */
function lowLimbAngleDeg(sk: Skeleton): number {
  const angs: number[] = [];
  for (let i = 0; i < sk.m.length; i++) {
    const base = sk.m[i]!;
    if (base.order !== 1 || base.parent < 0 || sk.m[base.parent]!.lat !== i) continue;
    // total length of the axis main-chain
    let total = 0;
    for (let c = i; c >= 0; c = sk.m[c]!.main) {
      const cm = sk.m[c]!;
      total += Math.hypot(cm.p1[0] - cm.p0[0], cm.p1[1] - cm.p0[1], cm.p1[2] - cm.p0[2]);
    }
    // displacement over the first third
    let dx = 0;
    let dy = 0;
    let dz = 0;
    let acc = 0;
    for (let c = i; c >= 0 && acc < total / 3; c = sk.m[c]!.main) {
      const cm = sk.m[c]!;
      const sx = cm.p1[0] - cm.p0[0];
      const sy = cm.p1[1] - cm.p0[1];
      const sz = cm.p1[2] - cm.p0[2];
      const seg = Math.hypot(sx, sy, sz);
      const take = Math.min(seg, total / 3 - acc); // clip the last segment to the third
      const f = seg > 0 ? take / seg : 0;
      dx += sx * f;
      dy += sy * f;
      dz += sz * f;
      acc += take;
    }
    const ang = (Math.atan2(Math.hypot(dx, dz), dy) * 180) / Math.PI; // 0 straight up, 90 horizontal
    if (Number.isFinite(ang)) angs.push(ang);
  }
  if (angs.length === 0) return 0;
  angs.sort((a, b) => a - b);
  const mid = angs.length >> 1;
  return angs.length % 2 ? angs[mid]! : (angs[mid - 1]! + angs[mid]!) / 2;
}

/** 2f gates: max angle below horizontal over order>=1 internodes, and the lowest order-1 axis
 * tip as a fraction of heightM. A drooping strand fails both; a willow fails both hard. */
function weepStats(sk: Skeleton, heightM: number): { maxDownDeg: number; minTipFrac: number; trunkLeanDeg: number } {
  let maxDownDeg = 0;
  let minTipY = Infinity;
  for (let i = 0; i < sk.m.length; i++) {
    const mm = sk.m[i]!;
    if (mm.order >= 1 && mm.dir[1] < 0) {
      const horiz = Math.hypot(mm.dir[0], mm.dir[2]); // dir is unit (invariant checked)
      maxDownDeg = Math.max(maxDownDeg, (Math.atan2(-mm.dir[1], horiz) * 180) / Math.PI);
    }
    if (mm.order === 1 && mm.main < 0) minTipY = Math.min(minTipY, mm.p1[1]); // order-1 axis tip
  }
  return { maxDownDeg, minTipFrac: Number.isFinite(minTipY) && heightM > 0 ? minTipY / heightM : 1, ...trunkLean(sk, heightM) };
}

/** OAK3-3: lean of the trunk axis from the ground to 0.5 H - the vector from the root base to
 * the first trunk p1 at or above 0.5 H, angle from vertical. Posture control must keep it <= 4. */
function trunkLean(sk: Skeleton, heightM: number): { trunkLeanDeg: number } {
  const target = 0.5 * heightM;
  let i = 0;
  let last: [number, number, number] = sk.m[0] ? sk.m[0].p0 : [0, 0, 0];
  while (i >= 0 && sk.m[i]!.order === 0) {
    last = sk.m[i]!.p1;
    if (last[1] >= target) break;
    i = sk.m[i]!.main;
  }
  const base: [number, number, number] = sk.m[0] ? sk.m[0].p0 : [0, 0, 0];
  const dx = last[0] - base[0];
  const dy = Math.max(1e-6, last[1] - base[1]);
  return { trunkLeanDeg: (Math.atan2(Math.hypot(dx, last[2] - base[2]), dy) * 180) / Math.PI };
}

/** Median length of the main-chain RUNS between branch points (a node with a lat child ends
 * a run), metres. Long smooth runs are "noodles"; ref10's crown is short crooked twigs. */
function twigRunMedianM(sk: Skeleton): number {
  const runs: number[] = [];
  for (let i = 0; i < sk.m.length; i++) {
    const par = sk.m[i]!.parent;
    const p = par >= 0 ? sk.m[par] : undefined;
    if (p !== undefined && p.main === i && p.lat < 0) continue; // mid-run: not root, lat base, or post-branch
    let run = 0;
    let cur = i;
    while (cur >= 0) {
      const cm = sk.m[cur]!;
      run += Math.hypot(cm.p1[0] - cm.p0[0], cm.p1[1] - cm.p0[1], cm.p1[2] - cm.p0[2]);
      if (cm.lat >= 0) break; // branched: this node closes the run
      cur = cm.main; // tip (main < 0) closes it
    }
    runs.push(run);
  }
  runs.sort((a, b) => a - b);
  const mid = runs.length >> 1;
  return runs.length === 0 ? 0 : runs.length % 2 ? runs[mid]! : (runs[mid - 1]! + runs[mid]!) / 2;
}

