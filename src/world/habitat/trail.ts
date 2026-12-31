/* world/habitat/trail.ts - the worn path: a polyline in, three numbers out
 * (docs/G13_HABITAT.md 4 H2, and 3b: the trail is a POLYLINE input so H6 can
 * feed it a network).
 * Purpose: answer, for any ground position, "how far into the path are you" as
 * two 0..1 influences - `core` (the packed, walked strip: no grass, dirt
 * showing) and `edge` (the worn margin: short sward, forbs thicker than the
 * open ground). Every reader multiplies; nothing here knows what dirt or grass
 * is.
 * Inputs: a `TrailShape` (world [x,z] points plus the width rule) and a ground
 * position.
 * Outputs: `trailInfluence` -> { core, edge }, both 0 when the shape is null or
 * the point is outside the path's reach.
 * Invariants: pure and deterministic - the width wobble comes from
 * `rngStream(seed, 'trail', x, z)`, never Math.random, so the path is the same
 * path in the bake worker, in tools/trail_path.mjs and in the shot. A null
 * shape returns { core: 0, edge: 0 }, and every consumer is written so that 0
 * is its identity (multiply by 1), which is what keeps the shipped world
 * byte-identical while no composition is loaded. NO numeric literal except 0,
 * 1, 0.5 (docs/G13_HABITAT.md 3b).
 * How to change safely: the reach must be the LARGEST thing a reader could ask
 * about (edge feather included) or a cell that should have been influenced is
 * rejected early and the path gets a hard border. `trailReachM` is that number;
 * grow it together with the edge width. */
import { rngStream } from '../../core/rng';
import { fieldNoise } from '../scatter/grassField';
import { trailBayRadiusAtM, type TrailBayConfig } from './trailBay';

export interface TrailShape {
  /** flat pairs, world metres: [x0, z0, x1, z1, ...] along the centreline */
  readonly points: readonly number[];
  /** the path narrows and widens between these two, along its length */
  readonly widthMinM: number;
  readonly widthMaxM: number;
  /** metres of extra half-width the noise may add or take at either end */
  readonly wobbleM: number;
  /** the worn margin outside the walked strip: grass short, forbs thicker */
  readonly edgeM: number;
  /** which rngStream the wobble reads (the world seed) */
  readonly seed: number;
  /** the worn half width of EACH segment in `points`, metres (one entry fewer than the point count). Absent = every segment is the mean of the two
   * widths. This table is also handed to the ground shader, so the drawn strip and the scattered sward narrow and taper by the same numbers. */
  readonly segmentHalfM?: readonly number[];
  /** F0: the half width AT EACH POINT of `points` - the mean of the halves of the segments touching it (a free end keeps its
   * own). The influence is the MAX over the capsules each segment sweeps with it, so a vertex has ONE radius whichever side
   * you ask from. The per-SEGMENT table cannot: segment i at t=1 answers half(i+1), segment i+1 at t=0 answers half(i). */
  readonly vertexHalfM?: readonly number[];
  /** F0: the wobble noise's cell, metres (0 = the old per-sample read). */
  /** F3f: the border's non-periodic wander; the sward kill follows the drawn border (absent = off) */
  readonly bay?: TrailBayConfig;
  readonly wobbleCellM?: number;
}

/** F3i: the grazed band outside the border, in the composition's own numbers. */
export interface TrailGraze {
  readonly minFrac: number;
  readonly widthM: number;
  readonly noisePeriodM: number;
}

export interface TrailInfluence {
  /** 1 on the walked centre, 0 outside the strip */
  readonly core: number;
  /** 1 anywhere on or beside the path, 0 beyond the margin */
  readonly edge: number;
  /** F3h: metres off the axis of the capsule that owns this influence */
  readonly dM: number;
  /** F3h: the bay-armed half-width the ground shader paints at this point */
  readonly halfM: number;
}

/** The most segments the ground shader can hold (shaders/lib/trail.glsl `TRAIL_MAX`, asserted equal in
 * habitat/trail.test.ts). A longer network in H6 becomes a mask texture, not a longer loop. */
export const TRAIL_MAX = 28;

// F3i FIX (planner 15:19): out of range means d = +inf, not d = 0. A zero here said
// `on the axis`, so the graze put minFrac of the height on every blade in the field.
const NO_INFLUENCE: TrailInfluence = { core: 0, edge: 0, dM: Infinity, halfM: 0 };

/** One polyline of the network: a centreline and `fadeOutM`, the last metres of THIS polyline over which
 * the track runs out to nothing - how a side track ends in long grass instead of stopping on a line. */
export interface TrailPolyline {
  readonly path: readonly number[];
  readonly fadeOutM?: number;
  /** the FIRST metres of this polyline over which the track runs IN from nothing. A polyline's far end is tapered by `fadeOutM`; a trunk laid
   * downhill-first needs the other end too, because the rule the review set is that a track never ENDS in a turn or a cut - it ends by fading. */
  readonly fadeInM?: number;
}

/** The width law a network is built with (the composition's trail block). */
export interface TrailWidthRules {
  readonly widthMinM: number;
  readonly widthMaxM: number;
  /** F3f: the same bay the ground shader adds to each border radius */
  readonly bay?: TrailBayConfig;
  readonly wobbleM: number;
  readonly edgeWidthM: number;
  /** metres of arc length between a pinch and the next widening; 0 = the mean width all the way. The pinch spans exactly `widthMinM` to `widthMaxM`. */
  readonly widthWaveM?: number;
  /** F0 (planner 06:10): the cell of the width wobble's noise, metres. Read once per SAMPLE it is white noise - the edge stepped by the full wobble
   * between two points a centimetre apart and no continuity test could pass. Absent = the old per-sample `rngStream(seed,'trail',x,z)` read. */
  readonly wobbleCellM?: number;
}

/** The composition's polylines -> the ONE shape the ground shader and the scatter both read. Polylines are concatenated in order, and
 * a fork's first point is the trunk's last, so it is pushed once and the join is a real segment (see the chain walk below). Every
 * segment's half width is the mean times `base + amp sin(arc / widthWaveM 2pi)` (`base` the mean of the two widths, `amp` a quarter
 * of their range) - `arc` measured along the centreline, so the pinch is a property of the ground and not of where the network
 * happens to be split into polylines - then tapered by that polyline's own `fadeOutM`. Anything past `TRAIL_MAX` segments is dropped
 * here rather than silently in the uniform fill, and the table is truncated with the points so they cannot disagree. */
export function trailShapeOf(
  polylines: readonly TrailPolyline[],
  rules: TrailWidthRules,
  seed: number
): TrailShape | null {
  const pts: number[] = [];
  const halves: number[] = [];
  const base = (rules.widthMinM + rules.widthMaxM) * 0.25;
  const wave = rules.widthWaveM ?? 0;
  /** the swing that makes the pinch: half its total width range, so the worn half width runs from widthMinM/2 to widthMaxM/2 and NO
   * FURTHER - which is what keeps `trailReachM` (built from widthMaxM) a true bound for the scatter and for the shader's own feather. */
  const amp = (rules.widthMaxM - rules.widthMinM) * 0.25;
  let arc = 0;
  for (const poly of polylines) {
    const p = poly.path;
    const fade = poly.fadeOutM ?? 0;
    for (let i = 0; i + 1 < p.length; i += 2) pts.push(p[i]!, p[i + 1]!);
    const lens: number[] = [];
    for (let i = 0; i + 3 < p.length; i += 2) {
      lens.push(Math.hypot(p[i + 2]! - p[i]!, p[i + 3]! - p[i + 1]!));
    }
    const total = lens.reduce((a, b) => a + b, 0);
    let at = 0;
    if (halves.length > 0 && lens.length > 0) halves.push(halves[halves.length - 1] ?? base);
    for (let s = 0; s < lens.length; s++) {
      const mid = at + lens[s]! * 0.5;
      at += lens[s]!;
      const pinch = wave > 0 ? amp * Math.sin(((arc + mid) / wave) * Math.PI * 2) : 0;
      const toEnd = total - mid;
      const inF = poly.fadeInM ?? 0;
      const taper =
        fade > 0 && toEnd < fade
          ? toEnd / fade
          : inF > 0 && mid < inF
            ? mid / inF
            : 1;
      halves.push((base + pinch) * taper);
    }
    arc += total;
  }
  const maxPts = (TRAIL_MAX + 1) * 2;
  if (pts.length > maxPts) pts.length = maxPts;
  halves.length = pts.length / 2 - 1;
  if (pts.length < 4) return null;
  /** F0: the vertex table. halves[k] is the segment from point k to point k+1, so vertex k is touched by halves[k-1] and
   * halves[k]; a free end has one and keeps it, a fork's shared vertex gets the mean of the trunk's and the branch's. */
  const vertexHalf: number[] = [];
  for (let k = 0; k < pts.length / 2; k++) {
    const inSeg = k > 0 ? (halves[k - 1] ?? base) : undefined;
    const outSeg = k < halves.length ? (halves[k] ?? base) : undefined;
    vertexHalf.push(
      inSeg === undefined ? (outSeg ?? base) : outSeg === undefined ? inSeg : (inSeg + outSeg) * 0.5
    );
  }
  return {
    points: pts,
    vertexHalfM: vertexHalf,
    wobbleCellM: rules.wobbleCellM ?? 0,
    ...(rules.bay ? { bay: rules.bay } : {}),
    widthMinM: rules.widthMinM,
    widthMaxM: rules.widthMaxM,
    wobbleM: rules.wobbleM,
    edgeM: rules.edgeWidthM,
    seed,
    segmentHalfM: halves
  };
}

/** The half width at one point: the shape's own width for its segment, wobbled by +-wobbleM in WORLD space (so two tiles covering
 * this cell agree), plus the bay of the bank this point stands on - the same trailBay1 the shader adds to that border radius. */
export function trailHalfWidthM(s: TrailShape, x: number, z: number): number {
  const near = trailNearestM(s, x, z);
  const half = trailHalfAtM(s, near.seg, near.t);
  const wob = 1 + (trailWobble(s, x, z) - 0.5) * s.wobbleM;
  return half * wob + trailBayRadiusAtM(s, x, z, near.seg, near.t);
}

/** The half width one segment was given: its own when the shape carries a table, the mean of the two widths otherwise. */
/** R3c (planner 05:10, "the trail is invisible at 8 m"): turn the core influence into "how walked is this ground" with a PLATEAU - everything at or
 * past `frac` of the influence is fully walked, and only the last band to the border falls off. `core` is `1 - smoothstep(d/half)`, which reaches 1
 * only ON the axis, so a dirt row driven by it paints a thread down a path the composition says is 0.6-1.8 m wide; the top-down plate
 * (tools/trail_plan.py) measured 39.9 % of the corridor reading as soil. `frac` = 1 is the old ramp, so a composition that says nothing is unchanged.
 * The sward kill has its own knob for the same reason (`trailGrassMul`'s `coreKillFrac`) and they are set together. */
export function trailCorePlateau(core: number, frac: number): number {
  if (frac >= 1) return core;
  if (frac <= 0) return 1;
  return Math.min(1, core / frac);
}

/** F0: segment `seg`'s capsule radius at `t`, metres, interpolated from the VERTEX
 * table - the same number from either side of a vertex, which the union needs. */
export function trailCapsuleHalfM(s: TrailShape, seg: number, t: number): number {
  const hv = s.vertexHalfM;
  if (!hv || hv.length < 2) return trailSegmentHalfM(s, seg);
  const a = hv[seg] ?? trailSegmentHalfM(s, seg);
  const b = hv[seg + 1] ?? a;
  const k = t < 0 ? 0 : t > 1 ? 1 : t;
  return a + (b - a) * k;
}

/** F0: the half width at a point on a segment. This used to BLEND the two nearest segments' widths by how far apart they were - a patch on a jump that
 * still left straight cuts where three segments meet at a fork. The vertex table is continuous by construction, so the blend is gone. */
export function trailHalfAtM(s: TrailShape, seg: number, t: number): number {
  return trailCapsuleHalfM(s, seg, t);
}

export function trailSegmentHalfM(s: TrailShape, seg: number): number {
  return s.segmentHalfM?.[seg] ?? (s.widthMinM + s.widthMaxM) * 0.25;
}

/** R3b (planner 04:38, the p1 wedge): the width ONE SEGMENT was given is a table lookup, and a lookup is constant over its segment - so the dirt's
 * boundary, which is the contour `d = half`, is a POLYGON: near a vertex where several segments are equally near, each one's own width claims a wedge
 * and the contour runs ruler-straight out of the corner. On the plate that was a fan of dark wedges with its apex exactly on the chain vertex the
 * standing cam looks at (-1813.75, -4040.44), and a strip wider than `widthMaxM` where a wide segment owns the corner. The GPU side of the same rule
 * blends between the two CANDIDATES a point competes between; this is the same continuity from the other direction - walk the width along the line, so
 * a segment's width is fully its own only mid-segment and hands over to its neighbour's at the shared vertex. Neighbours are by INDEX, and a chain
 * starts on the last point of the path it leaves, so a sub-path hand-over is a real shared vertex and blends too. */

/** Distance from (x,z) to the polyline AND the segment that owns it (segment i is points[2i],points[2i+1] -> points[2i+2],points[2i+3]). One
 * scan, because `trailInfluence` needs both: the distance for the feather, the segment for its width. Linear scan: a plot path is a dozen
 * points, and a field network will be bucketed in H6 if it ever shows up. `t` is where on that segment the nearest point sits; readers that
 * need a quantity PER SEGMENT (the width, the along-distance the bays phase on) need it to blend across the joins: see `trailHalfAtM`. */
export function trailNearestM(
  s: TrailShape,
  x: number,
  z: number
): { d: number; seg: number; t: number } {
  const p = s.points;
  let best = Number.POSITIVE_INFINITY;
  let bestSeg = 0;
  let bestT = 0;
  for (let i = 0; i + 3 < p.length; i += 2) {
    const ax = p[i]!;
    const az = p[i + 1]!;
    const ex = p[i + 2]! - ax;
    const ez = p[i + 3]! - az;
    const len2 = ex * ex + ez * ez;
    const t = len2 > 0 ? ((x - ax) * ex + (z - az) * ez) / len2 : 0;
    const u = t < 0 ? 0 : t > 1 ? 1 : t;
    const d = Math.hypot(ax + ex * u - x, az + ez * u - z);
    if (d < best) {
      best = d;
      bestSeg = i / 2;
      bestT = u;
    }
  }
  return { d: best, seg: bestSeg, t: bestT };
}

/** Distance from (x,z) to the polyline (the nearest-segment answer). */
export function trailDistanceM(s: TrailShape, x: number, z: number): number {
  return trailNearestM(s, x, z).d;
}

/** Everything a reader needs at one point. Outside the reach (half width plus the edge feather) this is the identity for every consumer. */
/** The strip's width noise at one point, 0..1, smooth on a cell of `wobbleCellM` m; a border that steps between
 * neighbours is a discontinuity, and the union is only as smooth as its radius. No cell = the old per-sample read. */
export function trailWobble(s: TrailShape, x: number, z: number): number {
  const cell = s.wobbleCellM ?? 0;
  if (cell <= 0) return rngStream(s.seed, 'trail', x, z)();
  return fieldNoise(x / cell, z / cell);
}

export function trailInfluence(s: TrailShape | null, x: number, z: number): TrailInfluence {
  if (!s || s.points.length < 4) return NO_INFLUENCE;
  /** F0 (planner 06:10): the influence is the MAX over every capsule the network sweeps, not the answer of the single
   * nearest segment. That answer jumps where its Voronoi border crosses the strip, and at the post - trunk, branch
   * and return meeting - the jump is the star of straight cuts the review saw. A max of continuous functions is
   * continuous, and the CPU must answer it the way the shader does or the sward kill and the dirt edge stop agreeing. */
  const p = s.points;
  const wob = 1 + (trailWobble(s, x, z) - 0.5) * s.wobbleM;
  let core = 0;
  let edge = 0;
  let dBest = 0;
  let halfBest = 0;
  /** F3m (planner 16:10): the frame belongs to the capsule that wins the EDGE, as in
   * `trailFrameAt`'s `if (ei > bestE)`. The old `c > core` left `halfM = 0` outside the core,
   * so `trailKillMul(d, 0, ramp)` = 0 and the scatter kept grass the border had claimed. */
  let bestE = 0;
  for (let i = 0; i + 3 < p.length; i += 2) {
    const ax = p[i]!;
    const az = p[i + 1]!;
    const ex = p[i + 2]! - ax;
    const ez = p[i + 3]! - az;
    const l2 = ex * ex + ez * ez;
    const t = l2 > 0 ? Math.min(1, Math.max(0, ((x - ax) * ex + (z - az) * ez) / l2)) : 0;
    const dx = ax + ex * t - x;
    const dz = az + ez * t - z;
    const d = Math.hypot(dx, dz);
    const half = Math.max(1e-3, trailCapsuleHalfM(s, i / 2, t) * wob + trailBayRadiusAtM(s, x, z, i / 2, t));
    const ei = 1 - smooth01(d / (half + s.edgeM));
    core = Math.max(core, 1 - smooth01(d / half));
    edge = Math.max(edge, ei);
    if (ei > bestE) { bestE = ei; dBest = d; halfBest = half; }
  }
  if (core <= 0 && edge <= 0) return NO_INFLUENCE;
  return { core, edge, dM: dBest, halfM: halfBest };
}

/** F3h (planner 14:25): the sward kill, a HARD edge at the drawn border - the CPU twin of `shaders/lib/trail.glsl trailKillMul`,
 * which is the same three lines in GLSL. The old kill ramped over the outer half of the strip, so a wider border grew a wider band of
 * part-killed sward INSIDE the dirt; this keeps full height to halfB - rampM and nothing past halfB. */
export function trailKillMul(dM: number, halfB: number, rampM: number): number {
  return 1 - smooth01((dM - (halfB - rampM)) / Math.max(rampM, 1e-3));
}

/** F3i (planner 14:53): the CPU twin of `trail.glsl trailGrazeMul`. Outside the border the sward is GRAZED, not cut:
 * `minFrac` of its height at the border, full height one graze width out. The GPU wanders that width along the path;
 * the CPU scatter takes the base width, because it is a cost saver and the blade shader owns the look. */
export function trailGrazeMul(dM: number, halfB: number, widthM: number, minFrac: number): number {
  const t = Math.min(1, Math.max(0, (dM - halfB) / Math.max(widthM, 1e-3)));
  return minFrac + (1 - minFrac) * smooth01(t);
}

/** What the sward does where the path is: zero inside the walked strip (the ground is packed, nothing
 * roots) and `edgeShortFrac` of its height in the worn margin, grazed by footfall rather than cut. With no
 * influence this is exactly 1, so a world with no path multiplies by 1 and cannot notice. */
/** R3b (planner 04:38, "the sward still covers the core"): `core` is `1 - smoothstep(d / half)`, so it saturates ONLY on the
 * axis, and the old `1 - core` killed grass there and nowhere else. Measured across the line at the standing cam
 * (`tools/hab_width.mjs`): the fully bare row was 0.25 m wide, one blade sample, while the dirt is painted across the whole
 * width. A walked path is a STRIP of bare ground. `coreKillFrac` is the share of the influence that is bare: grass is zero
 * wherever `core >= coreKillFrac` and ramps back over the rest. At 0.5 that is `d <= half/2` - the path's nominal width, what
 * the review asked dirt and sward to agree on. Default 1 keeps the old axis-only kill for a rule that says nothing. */
export function trailGrassMul(
  inf: TrailInfluence,
  zeroCore: boolean,
  edgeShortFrac: number,
  coreKillFrac = 1,
  killRampM = 0,
  graze?: TrailGraze
): number {
  // The sward multiplier is the KEEP (1 - kill) times the F3i graze: nothing inside the
  // border, short grass in the band outside it, full height one graze width out.
  if (killRampM > 0) {
    const keep = 1 - trailKillMul(inf.dM, inf.halfM, killRampM);
    const grazed = graze ? trailGrazeMul(inf.dM, inf.halfM, graze.widthM, graze.minFrac) : 1;
    return keep * grazed * (1 - (1 - edgeShortFrac) * inf.edge);
  }
  if (!zeroCore) return 1 - (1 - edgeShortFrac) * inf.edge;
  const coreMul =
    coreKillFrac <= 0 ? 1 - inf.core : Math.max(0, Math.min(1, (coreKillFrac - inf.core) / coreKillFrac));
  return coreMul * (1 - (1 - edgeShortFrac) * inf.edge);
}

/** What the forb field does: nothing on the strip, and `edgeGain` times the open-ground weight in the margin, where seed
 * heads get trampled and the ground is open (the H2 gate: the trail edge carries white forbs). Exactly 1 with no influence. */
/** A seed head roots in the worn MARGIN, never on the strip: at `coreKillFrac` of the core and beyond the forb is
 * gone, not thinned - a flower in the middle of the path the player walks reads as a bug. Absent keeps the old thin. */
export function trailForbMul(inf: TrailInfluence, edgeGain: number, coreKillFrac = 1, killRampM = 0, graze?: TrailGraze): number {
  const kill = killRampM > 0 ? trailKillMul(inf.dM, inf.halfM, killRampM) : inf.core;
  if (kill >= coreKillFrac) return 0;
  // F3i: a seed head inside the grazed band stands at the grazed top, not above it.
  return (1 - kill) * (1 + (edgeGain - 1) * inf.edge) * (graze ? trailGrazeMul(inf.dM, inf.halfM, graze.widthM, graze.minFrac) : 1);
}

/** The distance within which ANY reader can still notice the path. */
export function trailReachM(s: TrailShape): number {
  return (s.widthMaxM * 0.5 + s.wobbleM * 0.5) + s.edgeM;
}

function smooth01(t: number): number {
  const u = t < 0 ? 0 : t > 1 ? 1 : t;
  return u * u * (3 - 2 * u);
}

/** The path's bounding box, grown by the reach: [minX, minZ, maxX, maxZ]. Computed ONCE per bake (tools and the terrain job hold onto it). */
export function trailBBox(s: TrailShape, reachM: number): readonly [number, number, number, number] {
  const p = s.points;
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (let i = 0; i + 1 < p.length; i += 2) {
    if (p[i]! < minX) minX = p[i]!;
    if (p[i]! > maxX) maxX = p[i]!;
    if (p[i + 1]! < minZ) minZ = p[i + 1]!;
    if (p[i + 1]! > maxZ) maxZ = p[i + 1]!;
  }
  return [minX - reachM, minZ - reachM, maxX + reachM, maxZ + reachM];
}

/** Does this cell fall inside a box from `trailBBox`? The bake uses it to skip
 * the distance scan over the 99 % of the world with no path in it. */
export function bboxHit(
  box: readonly [number, number, number, number],
  x: number,
  z: number
): boolean {
  return x >= box[0] && x <= box[2] && z >= box[1] && z <= box[3];
}
