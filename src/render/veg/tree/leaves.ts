/* leaves.ts - OAK3-5b: place geometry leaves on the SOTM oak's final twigs.
 *
 * Purpose: the SC tubes mesh has no leaf cards, so the OAK1 leaf stamp has nothing to read.
 * This pure stage grows the anchors instead: one cluster at each shoot tip and a few along the
 * outer part of each shoot, on the last years' fine wood only. The anchors carry the twig's
 * frame and the shade the growth grid measured at that point (the dark crown comes from the
 * model, not from a luma knob).
 * Inputs: the grown Skeleton + Radii, the ShadowField from grow (GrowResult.sf), a LeafRow
 * (all counts/sizes live in config/trees/heroRow.ts) and an int seed.
 * Outputs: LeafInstances - a flat list of deterministic, world-space leaf anchors.
 * Invariants: pure (no three.js, no clock, no Math.random); same seed -> same list; no anchor
 * is placed on wood thicker than row.maxWoodR or below row.minOrder; every random choice is
 * rand(seed, purpose-hash, metamer-index, leaf-slot) (core/rng.ts), so a year/shoot added
 * earlier does not reshuffle the leaves on the others.
 * How to change safely: tune counts in heroRow.ts, never here. The frame handed out is
 * (axis = petiole -> blade tip, face = blade normal toward the bud's light, u = axis x face);
 * oakLeaf.ts consumes exactly that, so changing the frame convention changes the leaf stamp. */
import { hashString, rand } from '../../../core/rng';
import { OAK_PHENOLOGY } from '../../../config/trees/phenology';
import { lightDirAt, lightQ } from './shadow';
import { axisURefs } from './budEnv';
import type { ShadowField } from './shadow';
import type { Radii, Skeleton, Vec3 } from './types';

/** Placement row: see config/trees/heroRow.ts. Units: metres, years, branch order. */
export interface LeafRow {
  readonly perShootTip: readonly [number, number];
  readonly perNode: readonly [number, number];
  /** outer share of each main-chain shoot that carries node leaves (0.5 = outer half). */
  readonly outerFrac: number;
  /** blade length in metres (the leaf shape row scales this with its own size). */
  readonly sizeM: number;
  /** no leaf on wood thicker than this, metres (the twigs only). */
  readonly maxWoodR: number;
  /** the last N growth years carry leaves. */
  readonly lastYears: number;
  /** minimum branch order that carries leaves (0 trunk, 1 limb, 2+ twig). */
  readonly minOrder: number;
  /** OAK3-5e E2: chance a DEEP-SHADE tip is bare (a bud died). 0 = the old every-tip rule.
   *  The chance is row.tipSkip * (1 - light), so sunlit tips always keep their spray. */
  readonly tipSkip?: number | undefined;
  /** 0..1: how strongly a shaded shoot's cluster count is pulled toward its minimum. */
  readonly shadeCount?: number | undefined;
  /** per-leaf size jitter, +/- share (0.18 reproduces the old 0.82+0.36*r draw). */
  readonly leafSizeJitter?: number | undefined;
  /** per-shoot size multiplier jitter, +/- share: a weak shoot carries smaller leaves. */
  readonly shootSizeJitter?: number | undefined;
  /** E2: total roll range in full turns, centred on the light-facing frame. 1 = 360 deg,
   * 0 = the old fixed plane. A/B on the 3060 found no measurable GPU difference; same-commit
   * numbers drifted 2x with box contention, so the row keeps the full range the brief asks for. */
  readonly rollTurns?: number | undefined;
  /** OAK3-5f2 H2: 0..1 blend of each leaf's own normal toward the outward normal of its H1
   * clump. 0 = the old independent-fleck shading; 0.7 makes each mass read as a 3-D ball of
   * foliage, bright on top and dark underneath (SpeedTree/UE foliar normal bending). */
  readonly normalBend?: number | undefined;
  /** OAK3-N3: alternate-spiral divergence angle in the twig's transported uRef frame (deg).
   * English oak is 2/5 phyllotaxis ~= 144. */
  readonly phyllotaxisDeg?: number | undefined;
  /** OAK3-N3: share of a shoot's leaf slots that crowd into its terminal bud. */
  readonly tipCrowd?: number | undefined;
  /** OAK3-N3: chance an inner node still carries a leaf (the rest of the crop is at the tip). */
  readonly nodeP?: number | undefined;
  /** OAK3-N3: petiole length in metres (5-10 mm for an oak). */
  readonly petioleM?: number | undefined;
  /** OAK3-N3: petiole angle off the twig, degrees (40-70). */
  readonly petioleDeg?: number | undefined;
  /** OAK3-N3: 0..1 weight turning the blade normal toward the local light gradient. */
  readonly phototropism?: number | undefined;
  /** OAK3-N3: 0..1 weight pulling a leaf toward horizontal (oak leaves sit flat). */
  readonly horizontalBias?: number | undefined;
  /** OAK3-N3: gravity droop of the blade in degrees at full leaf size. */
  readonly droopDeg?: number | undefined;
  /** OAK3-N10: deterministic heading jitter about the petiole base, degrees (+/- half range). */
  readonly headingJitterDeg?: number | undefined;
  /** OAK3-N10: deterministic roll jitter about the blade axis, degrees (+/- half range). */
  readonly rollJitterDeg?: number | undefined;
  /** OAK3-N9: centre of the winter keep-weight fade, as a fraction of crown height. */
  readonly marcescentMaxH?: number | undefined;
  /** OAK3-N10 item 5: juvenile wood keeps leaves; mature crowns drop almost all.
   *  [ageYears, keep share] knots, linearly interpolated on the tree's age. */
  readonly marcescenceByAge?: readonly (readonly [number, number])[] | undefined;
  /** OAK3-N10b USER REFS: one rosette = a short shoot with a star of leaves crowded at its
   *  tip; rosettes sit ~10-20 cm apart along the bare parent twig. */
  readonly rosette?: {
    readonly leaves: readonly [number, number];
    readonly tipInternodeM: readonly [number, number];
    readonly shootLenM: readonly [number, number];
  } | undefined;
  /** OAK3-N11: spacing between rosettes along a twig, metres; divided by profile density. */
  readonly rosetteSpacingM?: number | undefined;
  /** OAK3-N13b H1: 0..1. How strongly a sunlit outer-shell leaf is preferred when the density
   *  rank culls. 0 = the old uniform rank; 0.8 puts nearly the whole budget in the outer shell. */
  readonly shellBias?: number | undefined;
  /** OAK3-N13b H3: upper bound on leaves per rosette at max density (was hard-coded 12). */
  readonly rosetteLeafCap?: number | undefined;
}

/** One leaf anchor. position is the petiole base; the blade grows along `axis`. */
export interface LeafInstance {
  readonly p: Vec3;
  /** OAK3-5f2 H2: the centre of the nearest H1 marker cluster (for clump-scale shading). */
  readonly clump: Vec3;
  /** OAK3-N4 SEASONS: per-build ranks. rank = when the leaf falls (low first to stay),
   * turnRank = when it turns colour (low first). Biased by light and height so sunny outer
   * leaves turn and fall before the shaded interior. */
  readonly rank: number;
  readonly turnRank: number;
  /** OAK3-N14 LIVE: stable density rank in [0,1); the shader keeps rank < density/maxDensity. */
  readonly densityRank: number;
  /** OAK3-N14b: this leaf's shoot birth year / the build's max year. Fill-year shoots are the
   *  newest, so a uBirth threshold reveals them as the live size slider grows the tree. */
  readonly birth: number;
  readonly axis: Vec3;
  readonly face: Vec3;
  readonly u: Vec3;
  /** OAK3-N10: the metamer this leaf grew from (the parent twig), for attachment probes. */
  readonly metamer: number;
  /** OAK3-LOD L2: the shoot head this leaf belongs to; one LOD2 cluster mesh per shoot. */
  readonly shoot: number;
  readonly size: number;
  /** 1 = full light, 0 = deep crown shade (from the growth shadow grid). */
  readonly light: number;
}

export interface LeafInstances {
  readonly items: LeafInstance[];
  readonly tips: number;
  readonly nodes: number;
  /** OAK3-N10b probe: last-year fine-wood shoots eligible to carry leaves, how many did,
   *  and the busiest shoot's leaf count. */
  readonly eligibleShoots: number;
  readonly leafShoots: number;
  readonly maxPerShoot: number;
  readonly minLight: number;
  readonly meanLight: number;
}

/* E2: SEPARATE streams per draw. One shared purpose made the count, the position jitter and
 * the size read adjacent cells of one hash - a leaf's size was correlated with where it sat,
 * which prints as rings/stripes on the crown. extend/budEnv never use these purposes. */
const P_ANGLE = hashString('leaf.angle');
const P_SIZE = hashString('leaf.size');
const P_COUNT = hashString('leaf.count');
const P_NODE = hashString('leaf.node');
const P_SEASON = hashString('leaf.season');
const P_DENSITY = hashString('leaf.density'); // OAK3-N14: stable live-density rank

function norm3(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
function cross3(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function dot3(a: Vec3, b: Vec3): number { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

/** The last `want` metamer indices of the main chain ending at `tip` (base-of-tail last). */
function shootTail(sk: Skeleton, tip: number, want: number): number[] {
  const out: number[] = [];
  let j = tip;
  while (j >= 0 && out.length < want) {
    out.push(j);
    const p = sk.m[j]!.parent;
    j = p >= 0 && sk.m[p]!.main === j ? p : -1;
  }
  return out;
}

/** OAK3-N7 polish / N10 item 5: crown extents used to fade marcescent leaves with height and
 *  to read the tree's age (its newest metamer year) for the by-age keep share. */
function treeExtents(sk: Skeleton): { maxYear: number; maxY: number; maxR: number } {
  let maxYear = 0, maxY = 0, maxR = 0;
  for (const mm of sk.m) {
    if (mm.year > maxYear) maxYear = mm.year;
    if (mm.p1[1] > maxY) maxY = mm.p1[1];
    const r = Math.hypot(mm.p1[0], mm.p1[2]); if (r > maxR) maxR = r;
  }
  return { maxYear, maxY, maxR };
}

/** OAK3-N10 item 5: linearly interpolate the [ageYears, share] row knots. */
function ageKeepShare(knots: LeafRow['marcescenceByAge'], age: number): number {
  if (!knots || knots.length === 0) return 1;
  if (age <= knots[0]![0]) return knots[0]![1];
  for (let i = 1; i < knots.length; i++) {
    const a = knots[i - 1]!, b = knots[i]!;
    if (age <= b[0]) return a[1] + (b[1] - a[1]) * (age - a[0]) / (b[0] - a[0]);
  }
  return knots[knots.length - 1]![1];
}

/** OAK3-N10 item 5: soft winter keep weight. A descending smoothstep fades the share out with
 *  height instead of ending on a line; juvenile inner wood keeps more. Dividing the fall rank by
 *  this weight makes `step(rank, leafFrac)` keep `leafFrac * w` leaves, and w = 1 leaves the
 *  summer rank untouched (the golden image stays byte-identical). */
function winterKeep(h: number, inner: number, maxH: number, ageShare: number): number {
  const hi = maxH + 0.15, lo = maxH - 0.15;
  const t = clamp01((hi - clamp01(h)) / Math.max(1e-4, hi - lo));
  const soft = t * t * (3 - 2 * t);
  return Math.max(1e-4, soft * (0.25 + 0.75 * clamp01(inner)) * ageShare);
}

/** OAK3-N10 item 5: one leaf's soft winter keep weight from its height, inner-ness and the
 *  tree's age. All magic numbers live in the row. */
function leafKeep(p: Vec3, row: LeafRow, maxY: number, maxR: number, maxYear: number): number {
  const h = maxY > 0 ? p[1] / maxY : 0;
  const inner = maxR > 0 ? 1 - Math.hypot(p[0], p[2]) / maxR : 1;
  const share = winterKeep(h, inner, row.marcescentMaxH ?? 1, ageKeepShare(row.marcescenceByAge, maxYear));
  /* The phenology key already thins to `marcescence` (0.16) in winter. Undo that factor in the
   * rank so the age row's number IS the kept share: a 40-year oak keeps ~4 %, not 0.6 %. */
  return row.marcescenceByAge ? share / Math.max(1e-3, OAK_PHENOLOGY.marcescence) : share;
}

/** OAK3-N4: a leaf's fall rank and turn rank, biased by its light and height. Sunny outer
 * leaves turn and fall first; shade/inner ones stay green and hang on the longest. */
function seasonRanks(seed: number, slot: number, light: number, heightFrac: number, keepW: number): { rank: number; turnRank: number } {
  const h = clamp01(heightFrac);
  return {
    // OAK3-N10: w=1 in summer (rank unchanged); in winter the kept share is leafFrac*w.
    rank: rand(seed, P_SEASON, slot, 1) / keepW,
    // Keep the shipped turn bias unchanged: summer must stay byte-identical to N4.
    turnRank: clamp01(rand(seed, P_SEASON, slot, 2) - 0.2 * light - 0.1 * h),
  };
}

function tooClose(pts: Vec3[], p: Vec3, minD: number): boolean {
  const d2 = minD * minD;
  for (const q of pts) {
    const dx = p[0] - q[0], dy = p[1] - q[1], dz = p[2] - q[2];
    if (dx * dx + dy * dy + dz * dz < d2) return true;
  }
  return false;
}

/** OAK3-N3: attach ONE leaf to a real bud. The petiole starts ON the bark (twig radius off
 * the metamer tip), leaves follow the oak's alternate 2/5 spiral in the twig's transported
 * uRef frame, and the blade turns toward the local light gradient with a gravity droop. */
function attachLeaf(
  m: { dir: Vec3; p0: Vec3; p1: Vec3 }, radius: number, uRef: Vec3, slot: number, seed: number,
  sf: ShadowField, row: LeafRow, size: number, leafNo: number,
): Pick<LeafInstance, 'p' | 'axis' | 'face' | 'u'> {
  const d = m.dir;
  const v = norm3(cross3(d, uRef));
  const phi = (row.phyllotaxisDeg ?? 144) * Math.PI / 180;
  const az = leafNo * phi + (rand(seed, P_ANGLE, slot, 1) - 0.5) * 0.22;
  const out = norm3([
    Math.cos(az) * uRef[0] + Math.sin(az) * v[0],
    Math.cos(az) * uRef[1] + Math.sin(az) * v[1],
    Math.cos(az) * uRef[2] + Math.sin(az) * v[2],
  ]); // radial direction off the twig
  // OAK3-N4 fix: the bud sits ALONG the metamer, not all at its tip. OAK3-N10b: row.tipCrowd
  // pulls that position toward the terminal bud (a real oak's leaves crowd at the shoot tip).
  const crowd = row.tipCrowd ?? 0;
  const t = crowd + (1 - crowd) * (0.25 + 0.7 * rand(seed, P_NODE, slot, 1));
  const node: Vec3 = [m.p0[0] + (m.p1[0] - m.p0[0]) * t, m.p0[1] + (m.p1[1] - m.p0[1]) * t, m.p0[2] + (m.p1[2] - m.p0[2]) * t];
  const p: Vec3 = [node[0] + out[0] * radius, node[1] + out[1] * radius, node[2] + out[2] * radius];
  const petT = ((row.petioleDeg ?? 55) + (rand(seed, P_ANGLE, slot, 2) - 0.5) * 30) / 90;
  const pet = norm3(mix3(d, out, petT));
  const petM = row.petioleM ?? 0.008;
  p[0] += pet[0] * petM; p[1] += pet[1] * petM; p[2] += pet[2] * petM;
  const LIGHT_DIR: Vec3 = [0, 0, 0];
  lightDirAt(sf, p, LIGHT_DIR);
  /* OAK3-N10b: the blade LEAVES ALONG `out`, the alternate-spiral direction off the twig.
   * The old code projected the petiole onto the plane perpendicular to a light-biased face;
   * with phototropism 0.7 that face pointed at one cue for every leaf, so every axis collapsed
   * onto the twig and the spray read as a flat fishbone. Out is already perpendicular to d, so
   * a mild petiole blend keeps the 40-70 deg insertion while the blades fan AROUND the shoot. */
  let axis = norm3(mix3(out, pet, 0.35));
  // USER REFS: blades hang 20-60 deg below horizontal, more on the UNDER side of the twig;
  // upper-side leaves stand out nearer horizontal. out[1] is the radial side's vertical sign.
  const hang = (row.droopDeg ?? 42) * (out[1] < 0 ? 1.25 : 1 - 0.5 * out[1]);
  const droop = -Math.max(20, Math.min(60, hang)) * Math.PI / 180;
  axis = rotAbout(axis, cross3(axis, [0, 1, 0]), droop);
  // Keep the light cue off the shoot axis: a blade normal within 25 deg of the twig is an
  // edge-on rod at any camera, not a leaf. Project the cue off d before the phototropism mix.
  const ld = dot3(LIGHT_DIR, d);
  const proj: Vec3 = [LIGHT_DIR[0] - ld * d[0], LIGHT_DIR[1] - ld * d[1], LIGHT_DIR[2] - ld * d[2]];
  const cue: Vec3 = Math.hypot(...proj) > 1e-5 ? norm3(proj) : LIGHT_DIR;
  // The face starts TANGENT to the shoot's cylinder (cross(d,axis)), so neighbouring blades
  // twist around the twig instead of sharing one plane; the row's small light/horizontal
  // weights only tilt it. Projected off axis before the final re-orthogonalisation below.
  let face = norm3(mix3(norm3(cross3(d, axis)), cue, row.phototropism ?? 0.35));
  face = norm3(mix3(face, [0, 1, 0], row.horizontalBias ?? 0.12));
  const fa = dot3(face, axis);
  face = norm3([face[0] - fa * axis[0], face[1] - fa * axis[1], face[2] - fa * axis[2]]);
  /* OAK3-N10: the ONLY natural variation left. Heading swings the blade in its own plane,
   * roll tilts it about the midrib; both are direction-only rotations about the petiole
   * base, so p never moves off the petiole and a twig cannot be swung through the blade.
   * Small (12/15 deg) and deterministic, keyed by the same leaf slot as the spiral. */
  const hj = ((row.headingJitterDeg ?? 0) * Math.PI / 180) * (2 * rand(seed, P_ANGLE, slot, 3) - 1);
  const rj = ((row.rollJitterDeg ?? 0) * Math.PI / 180) * (2 * rand(seed, P_ANGLE, slot, 4) - 1);
  axis = rotAbout(axis, face, hj);
  face = rotAbout(face, axis, rj);
  /* The droop rotation is about the horizontal cross, not about `face`, so axis and face are
   * no longer exactly perpendicular here. Re-orthogonalise before handing the frame to
   * makeBasis - a sheared basis makes setFromRotationMatrix return a skewed quaternion. */
  const u = norm3(cross3(axis, face));
  face = norm3(cross3(u, axis));
  return { p, axis, face, u };
}

function clamp01(x: number): number { return Math.max(0, Math.min(1, x)); }

function mix3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** Rodrigues rotation of v about a unit axis by ang radians (petiole droop). */
function rotAbout(v: Vec3, axis: Vec3, ang: number): Vec3 {
  const k = norm3(axis), c = Math.cos(ang), s = Math.sin(ang), kd = dot3(k, v);
  const kv = cross3(k, v);
  return norm3([
    v[0] * c + kv[0] * s + k[0] * kd * (1 - c),
    v[1] * c + kv[1] * s + k[1] * kd * (1 - c),
    v[2] * c + kv[2] * s + k[2] * kd * (1 - c),
  ]);
}

/** OAK3-5f2 H2: the H1 cluster centre nearest a point (one pass per leaf, O(nClumps)). */
function nearestClump(c: Float32Array | undefined, p: Vec3): Vec3 {
  if (!c || c.length < 3) return p;
  let best = 0, bd = Infinity;
  for (let k = 0; k < c.length / 3; k++) {
    const dx = p[0] - c[3 * k]!, dy = p[1] - c[3 * k + 1]!, dz = p[2] - c[3 * k + 2]!;
    const d = dx * dx + dy * dy + dz * dz;
    if (d < bd) { bd = d; best = k; }
  }
  return [c[3 * best]!, c[3 * best + 1]!, c[3 * best + 2]!];
}

function countOf(lo: number, hi: number, r: number): number {
  return lo + Math.min(hi - lo, Math.floor(r * (hi - lo + 1)));
}

/** One backward + one forward walk: tipDist[i] is the length to this shoot's tip, head[i]
 *  its lateral base, so frac = 1 - tipDist[i]/tipDist[head] runs 0 at the base to 1 at the tip. */
function shootChains(sk: Skeleton): { tipDist: Float32Array; head: Int32Array } {
  const n = sk.m.length;
  const tipDist = new Float32Array(n), head = new Int32Array(n);
  for (let i = n - 1; i >= 0; i--) {
    const mm = sk.m[i]!, c = sk.m[mm.main]!;
    tipDist[i] = mm.main >= 0
      ? Math.hypot(c.p1[0] - mm.p1[0], c.p1[1] - mm.p1[1], c.p1[2] - mm.p1[2]) + (tipDist[mm.main] ?? 0) : 0;
  }
  for (let i = 0; i < n; i++) {
    const mm = sk.m[i]!;
    head[i] = i === 0 || sk.m[mm.parent]!.main !== i ? i : head[mm.parent]!;
  }
  return { tipDist, head };
}

/** OAK3-N10b USER REFS: claim one rosette site per ~11 cm cell on the bare twig; return 0
 *  if a nearer rosette already owns that stretch, else its 5-8 deterministic leaf count. */
function claimRosette(p: Vec3, re: LeafRow['rosette'], gap: number, cells: Set<string>, seed: number, i: number): number {
  if (!re) return 0;
  const key = `${Math.floor(p[0] / gap)}|${Math.floor(p[1] / gap)}|${Math.floor(p[2] / gap)}`;
  if (cells.has(key)) return 0;
  cells.add(key);
  return countOf(re.leaves[0], re.leaves[1], rand(seed, P_COUNT, i, 3));
}

/** Place leaves. Node leaves use a DP over main chains (one backward + one forward walk). */
export function placeLeaves(sk: Skeleton, radii: Radii, sf: ShadowField, row: LeafRow, seed: number, clusters?: Float32Array): LeafInstances {
  const n = sk.m.length;
  const { tipDist, head } = shootChains(sk);
  const { maxYear, maxY, maxR } = treeExtents(sk);
  const y0 = maxYear - Math.max(1, Math.round(row.lastYears)) + 1;
  const items: LeafInstance[] = [];
  const shootCounts = new Map<number, number>();
  // USER REFS: rosettes are spaced along a twig with bare wood between; one per 15 cm cell.
  const rosette = row.rosette;
  const rosetteCells = rosette ? new Set<string>() : null;
  let tips = 0, nodes = 0, lightSum = 0, lightMin = 1, eligibleShoots = 0;
  const shootJ = row.shootSizeJitter ?? 0, leafJ = row.leafSizeJitter ?? 0.18;
  const uRefs = axisURefs(sk); // transported phyllotaxis frame per metamer
  const leafNo = new Int32Array(n); // per-shoot spiral counter, keyed by head[i]
  const shootPoints = new Map<number, Vec3[]>(); // per-shoot blade centres, for min spacing
  const add = (i: number, slot: number, scale: number, shootScale: number): void => {
    const h = head[i]!;
    // OAK3-N10c: the cap is per ROSETTE (one per metamer), not per shoot - a shoot carries
    // several rosettes along it, each with 5-10 leaves.
    if ((shootCounts.get(i) ?? 0) >= (row.rosette?.leaves[1] ?? 10)) return;
    const mm = sk.m[i]!;
    const size = row.sizeM * scale * shootScale * (1 + (2 * rand(seed, P_SIZE, slot, 1) - 1) * leafJ);
    shootCounts.set(i, (shootCounts.get(i) ?? 0) + 1);
    const fr = attachLeaf(mm, radii.r[i] ?? 0.002,
      [uRefs[3 * i]!, uRefs[3 * i + 1]!, uRefs[3 * i + 2]!], slot, seed, sf, row, size, leafNo[h]!++);
    // N4 fix: reject a blade whose centre is too close to one already on this shoot, so a tip
    // never becomes a stack of coincident leaves. Deterministic: the shoot is walked in order.
    const pts = shootPoints.get(h) ?? [];
    if (tooClose(pts, fr.p, 0.02 * row.sizeM)) return;
    pts.push(fr.p); shootPoints.set(h, pts);
    const light = lightQ(sf, fr.p);
    lightSum += light; lightMin = Math.min(lightMin, light);
    const hFrac = maxY > 0 ? fr.p[1] / maxY : 0;
    const ranks = seasonRanks(seed, slot, light, hFrac, leafKeep(fr.p, row, maxY, maxR, maxYear));
    // OAK3-N13b H1: compress the ranks of sunlit shell leaves toward 0, so every density level
    // spends its budget on the outer 2 m where the eye actually sees it. The interior is still
    // present at max density, it just yields its leaves first as density drops.
    const shell = clamp01((light - 0.2) / 0.8);
    const densityRank = clamp01(rand(seed, P_DENSITY, slot, 0) * (1 - (row.shellBias ?? 0) * shell) - 0.08 * hFrac);
    items.push({ p: fr.p, axis: fr.axis, face: fr.face, u: fr.u, metamer: i, shoot: head[i] ?? i, clump: nearestClump(clusters, fr.p), size, light, densityRank, birth: maxYear > 0 ? mm.year / maxYear : 1, ...ranks });
  };
  for (let i = 0; i < n; i++) {
    const mm = sk.m[i]!;
    if (mm.order < row.minOrder || mm.year < y0 || (radii.r[i] ?? Infinity) > row.maxWoodR) continue;
    eligibleShoots++;
    const tip = mm.main < 0;
    const chainLen = tipDist[head[i]!] ?? 0, frac = chainLen > 0 ? 1 - (tipDist[i] ?? 0) / chainLen : 1;
    if (!tip && frac < 1 - row.outerFrac) continue;
    /* E2: per-SHOOT size (±15 %) and vigour. A shaded bud is a weak shoot: fewer leaves,
     * sometimes none at all, instead of the old identical spray at every tip. The draws
     * key on head[i] (the shoot's base), so every leaf on one shoot shares its vigour. */
    const shootLight = lightQ(sf, mm.p1), shootScale = 1 + (2 * rand(seed, P_SIZE, head[i]!, 0) - 1) * shootJ;
    // OAK3-5f2: shade THINS a living shoot, it never deletes it - the gaps must come from
    // growth (shedding + competition), not from a leaf-side mask on living wood.
    const vig = 1 - (row.shadeCount ?? 0) * (1 - shootLight);
    if (tip) {
      let k = countOf(row.perShootTip[0], row.perShootTip[1], rand(seed, P_COUNT, i, 0) * vig);
      let tailLen = 8;
      if (rosette) {
        k = claimRosette(mm.p1, rosette, row.rosetteSpacingM ?? 0.02, rosetteCells!, seed, i);
        if (!k) continue; // a nearer rosette owns this stretch of twig
        tailLen = 2; // 5-8 leaves crowd the last two internodes
      }
      tips++;
      if (rand(seed, P_COUNT, i, 1) < (row.tipSkip ?? 0) * (1 - shootLight)) continue; // the bud died
      const tail = shootTail(sk, i, tailLen);
      for (let j = 0; j < k; j++) add(tail[j % tail.length]!, i * 32 + j, 1, shootScale);
    } else {
      if (rosette) {
        const k = claimRosette(mm.p1, rosette, row.rosetteSpacingM ?? 0.02, rosetteCells!, seed, i);
        if (k) { nodes++; for (let j = 0; j < k; j++) add(i, i * 32 + j, 0.9, shootScale); }
        continue; // the twig BETWEEN rosettes is bare
      }
      if (rand(seed, P_NODE, i, 0) > (row.nodeP ?? 1)) continue;
      const k = countOf(row.perNode[0], row.perNode[1], rand(seed, P_COUNT, i, 0) * vig);
      nodes++;
      for (let j = 0; j < k; j++) add(i, i * 32 + j, 0.92, shootScale);
    }
  }
  let maxPerShoot = 0; for (const n of shootCounts.values()) maxPerShoot = Math.max(maxPerShoot, n);
  return { items, tips, nodes, eligibleShoots, leafShoots: shootCounts.size, maxPerShoot,
    minLight: lightMin, meanLight: items.length ? lightSum / items.length : 0 };
}
