/**
 * lod/owner.ts - the one place that answers "which representation of this instance
 * is drawing, and is it in the middle of a hand-over" (SC1 step 2,
 * docs/arch/SC1_BRIEF.md S2; replaces the per-system deciders of docs/LOD_AUDIT.md 1
 * #4, #5, #7 - lodBuckets.ts, treeSystem's mesh/impostor hand-off, palmSystem's,
 * bushSystem's `crossfadeM`, scatterSystem's).
 *
 * Everything here is PURE: the caller owns the memory (the previous rep of an
 * instance lives in the stream record, the way `stampBirth` leaves the arrival second
 * in it), the camera and the clock. That is what makes the rule testable at all - a
 * scripted camera path through the edges, no renderer - and it is the same shape the
 * four deciders had to give up to be reviewable.
 *
 * Two questions, deliberately separate, because today's code answers both with one
 * distance test and that is the bug the step is about:
 *
 * 1. DRAWN (`drawnReps`): which representations does this record submit THIS frame?
 *    Inside a hand-over band, BOTH - the pair crossfades by ordered dither
 *    (lib/dither.glsl), and a card alone at a 0.3 keep against the sky is a dot grid,
 *    not a fade (lodBuckets.ts). This answer is a pure function of distance, exactly
 *    as today, so a static camera draws the same pixels it drew before step 2 - which
 *    is what lets the step pass a golden gate at all.
 * 2. PRIMARY (`primaryRep`, and `decide` with it): what does this instance IS, with
 *    hysteresis? Crossing a band from either side must not flip the answer back and
 *    forth, so inside the band the previous answer holds - `cellEdge.cellIn`, the
 *    same rule that stopped cells flickering in and out of the drawn set
 *    (LOD_AUDIT 1 #3). This is the answer lod_probe counts (gate A4: at most one form
 *    change per instance on a fly route), and the one stamped as `from,to,start`.
 *
 * The GPU plays the stamp; it does not decide. A shader that compares its own eye
 * depth against its own constants is a second decider with a different history, and
 * the two disagree exactly inside the band - which is the pop the user reported
 * walking back and forth.
 *
 * Invariants:
 * - The boundary between reps i and i+1 is read from rep i's own numbers: the farther
 *   form first appears at `reps[i].farM - reps[i].marginM` and rep i stops at
 *   `reps[i].farM`. That is the profile's backward-band convention (see profiles.ts),
 *   and it is what the systems compute today as `lodM` and `lodM + fadeM`/`+ overlapM`.
 * - `decide` never invents a transition: when the rep does not change it returns
 *   `from === to === rep` and `startS = 0`, which the shader reads as "nothing is
 *   playing here" (the same convention as `stampBirth` writing a birth second only on
 *   arrival).
 * - Past the last rep's `farM` the owner still answers with the last rep and sets
 *   `beyond`; culling is the stream's budget (lod/budgetScale.ts), not a form choice.
 * - `distM` is measured by the caller from the CAMERA to the instance, the same
 *   distance the systems pass today. Nothing here reads a camera, a clock or a
 *   renderer.
 *
 * How to change safely: add a rule as a pure function over the profile, then the
 * scripted-camera test in owner.test.ts. If a change would make the drawn set depend
 * on history, stop - that is a visual change and it needs the planner and a golden
 * run, not a commit here.
 */
import { cellIn } from './cellEdge';
import { lodProfile, type LodProfile, type LodRepName } from './profiles';

/** The rep vocabulary lives in profiles.ts; callers of the owner get it from here. */
export type { LodProfile, LodRepName } from './profiles';

/** What the owner says about one instance, one frame. */
export interface LodDecision {
  /** The representation this instance IS (with hysteresis). */
  rep: LodRepName;
  /** What it was before this frame's change (`rep` when nothing changed). */
  from: LodRepName;
  /** What it will be when the change settles (`rep` when nothing changed). */
  to: LodRepName;
  /** The clock second the change started; 0 = nothing is playing. */
  startS: number;
  /** What to submit this frame - both reps inside a band (see the header). */
  drawn: readonly LodRepName[];
  /** True past the last rep's outer limit; the stream decides what that means. */
  beyond: boolean;
}

/** One boundary: where the farther form first appears, and where the nearer one
 * stops. Between the two, history decides. */
export interface LodBoundary {
  /** The nearer rep (index `i`) and the farther one (`i + 1`). */
  nearer: LodRepName;
  farther: LodRepName;
  joinAtM: number;
  leaveAtM: number;
}

// The hot path asks for the same profile's boundaries tens of thousands of times per
// frame (once per instance, twice per pass). The WeakMap is the correct store and the
// identity check in front of it is the whole reason a walk still runs: a WeakMap.get
// costs more than the arithmetic it protects.
let boundsFor: LodProfile | null = null;
let boundsHit: LodBoundary[] = [];

/** The boundaries of a profile, in order, from its own numbers. Exported because
 * the systems need the metres for their fade uniforms and must not recompute them -
 * that recomputation, four times over, is what this step removes.
 * Memoised per profile object: a selector runs this once per instance per frame, and
 * a profile is rebuilt only when the detail ring moves, so the boundaries are built
 * once per ring change, not once per tree. */
const boundaryCache = new WeakMap<LodProfile, LodBoundary[]>();

export function lodBoundaries(p: LodProfile): LodBoundary[] {
  if (p === boundsFor) return boundsHit;
  const hit = boundaryCache.get(p);
  if (hit !== undefined) {
    boundsFor = p;
    boundsHit = hit;
    return hit;
  }
  const out: LodBoundary[] = [];
  for (let i = 0; i < p.reps.length - 1; i++) {
    const r = p.reps[i]!;
    out.push({
      nearer: r.rep,
      farther: p.reps[i + 1]!.rep,
      joinAtM: r.farM - r.marginM,
      leaveAtM: r.farM
    });
  }
  boundaryCache.set(p, out);
  boundsFor = p;
  boundsHit = out;
  return out;
}

/** The index a distance answers with, ignoring history: the first rep whose outer
 * limit has not been passed. Used for the drawn set and as the fallback when the
 * caller has no previous rep (a record arriving). The comparison is strict because
 * today's rule is (`dSq < meshOffSq`), and a record sitting exactly on an edge must
 * land in the same bucket it lands in now. */
export function repIndexAt(p: LodProfile, distM: number): number {
  const i = lodBoundaries(p).findIndex((b) => distM < b.leaveAtM);
  return i < 0 ? p.reps.length - 1 : i;
}

/** The hysteresis answer, as an index. `prev` is the index this instance was last
 * frame, or -1 for no history (an arriving record takes the plain distance answer).
 * The index form exists because the hot caller keeps its memory as a byte and runs
 * once per instance per frame: no strings, no allocations (see `drawnInto`). */
export function primaryIndex(p: LodProfile, distM: number, prev: number): number {
  const bs = lodBoundaries(p);
  const from = prev < 0 || prev >= p.reps.length ? repIndexAt(p, distM) : prev;
  let idx = 0;
  for (let i = 0; i < bs.length; i++) {
    const b = bs[i]!;
    // `cellIn` answers "belongs to the nearer side", so the boundary is crossed when
    // it answers no. The negation is the whole translation; the rule is cellEdge's,
    // including the one that already stopped cells flickering at the draw edge.
    const wasPast = from > i;
    if (cellIn(!wasPast, distM, b.joinAtM, b.leaveAtM - b.joinAtM)) break;
    idx = i + 1;
  }
  return Math.min(idx, p.reps.length - 1);
}

/** The same question in rep names, for callers that read better with names (tests,
 * the probe, anything off the frame path). */
export function primaryRep(p: LodProfile, distM: number, prevRep: LodRepName | null): number {
  return primaryIndex(p, distM, prevRep === null ? -1 : p.reps.findIndex((r) => r.rep === prevRep));
}

/** What to submit this frame. Rep `i` is submitted while the distance is past the
 * boundary below it (`bs[i-1].joinAtM`, where this form first appears) and before the
 * boundary above it (`bs[i].leaveAtM`, where it stops) - so inside a band both forms
 * are in, and outside exactly one. Nothing past the last rep's outer limit: `beyond`
 * is the stream's cue, and today the same record is culled by `drawM`.
 * Distance-only, on purpose - see the header's question 1. */
export function drawnReps(p: LodProfile, distM: number): LodRepName[] {
  const out: number[] = [];
  drawnInto(p, distM, out);
  return out.map((i) => p.reps[i]!.rep);
}

/** `drawnReps` as the systems want it: rep INDICES appended to `out`, which is
 * cleared first (the `lodBuckets` convention - the caller's array is shared scratch). */
export function drawnInto(p: LodProfile, distM: number, out: number[]): void {
  const bs = lodBoundaries(p);
  const last = p.reps.length - 1;
  out.length = 0;
  if (distM >= p.reps[last]!.farM) return;
  for (let i = 0; i <= last; i++) {
    if ((i === 0 || distM > bs[i - 1]!.joinAtM) && (i === last || distM < bs[i]!.leaveAtM)) out.push(i);
  }
}

/** The step's function: one instance, one frame. `prevRep` is the instance's own
 * memory (the stream record), `nowS` the same clock `stampBirth` writes. */
export function decide(
  p: LodProfile,
  distM: number,
  prevRep: LodRepName | null,
  nowS: number
): LodDecision {
  const idx = primaryIndex(p, distM, prevRep === null ? -1 : p.reps.findIndex((r) => r.rep === prevRep));
  const rep = p.reps[idx]!.rep;
  const changed = prevRep !== null && prevRep !== rep;
  return {
    rep,
    from: changed ? prevRep! : rep,
    to: rep,
    startS: changed ? nowS : 0,
    drawn: drawnReps(p, distM),
    beyond: distM > p.reps[p.reps.length - 1]!.farM
  };
}

/** The same, for a caller that has the kind key and not the profile object. */
export function decideById(
  profileId: string,
  distM: number,
  prevRep: LodRepName | null,
  nowS: number
): LodDecision | undefined {
  const p = lodProfile(profileId);
  return p ? decide(p, distM, prevRep, nowS) : undefined;
}

// The same boundaries as a flat pair list [join0, leave0, join1, leave1, …, lastFarM].
// The object list is what the systems and the tests read; this is what the frame path
// reads. Per instance the property loads and the `cellIn` call cost more than the
// comparison itself: the owner path measured 150 ns per instance against `lodBuckets`'
// 99 ns, and a walk runs that over ~20k instance-passes twice a frame, which is 3 ms -
// visible as 66.9 fps becoming 57. Flat pairs brought it back (see the S2 report).
let flatFor: LodProfile | null = null;
let flatHit: Float64Array = new Float64Array(0);

function flatBounds(p: LodProfile): Float64Array {
  if (p === flatFor) return flatHit;
  const bs = lodBoundaries(p);
  const f = new Float64Array(bs.length * 2 + 1);
  bs.forEach((b, i) => {
    f[i * 2] = b.joinAtM;
    f[i * 2 + 1] = b.leaveAtM;
  });
  f[bs.length * 2] = p.reps[p.reps.length - 1]!.farM;
  flatFor = p;
  flatHit = f;
  return f;
}

// The bands as squared metres, [join0, leave0, join1, leave1, ...] squared, memoised
// with the same identity trick as `flatBounds`: the frame path has a squared distance
// (the planner's loop never takes a square root), and asking "is this instance anywhere
// near a hand-over?" is the one question worth asking before any real work - see
// `stampedSelector` in render/scatter/lodBuckets.ts, which widens these by
// `HANDOVER_SLACK_M` before comparing.
let sqFor: LodProfile | null = null;
let sqHit: Float64Array = new Float64Array(0);

export function bandSquares(p: LodProfile): Float64Array {
  if (p === sqFor) return sqHit;
  const bs = lodBoundaries(p);
  const f = new Float64Array(bs.length * 2);
  bs.forEach((b, i) => {
    f[i * 2] = b.joinAtM * b.joinAtM;
    f[i * 2 + 1] = b.leaveAtM * b.leaveAtM;
  });
  sqFor = p;
  sqHit = f;
  return f;
}

/** The frame's hot answer, in one pass: the drawn rep INDICES go into `out` (cleared
 * first, the `lodBuckets` convention) and the PRIMARY index is returned, so the caller
 * reads the boundary list once instead of twice. `prev` is the index this instance was
 * last frame, or -1 / `NO_FORM` for no history.
 *
 * This is `primaryIndex` + `drawnInto` fused, and it is the only reason the second one
 * exists: measured on a 20k-instance record, calling them separately cost 251 ns per
 * instance against `lodBuckets`' 99 ns, which over the plan and pack passes of a real
 * walk was 50 ms a frame - six times slower, at 12 fps. Same answers (owner.test.ts
 * asserts both against the separate functions), one scan of two or three boundaries. */
export function decideInto(p: LodProfile, distM: number, prev: number, out: number[]): number {
  const f = flatBounds(p);
  const nb = (f.length - 1) / 2; // boundaries; the reps are one more than the boundaries
  out.length = 0;
  // Two fast paths, because they are where the world actually is: inside the first form
  // (the near majority of every walk) and past the last band but not past the draw edge
  // (the far majority). Both answers are history-free - below the first band's near edge
  // the nearer side holds by `cellIn` whatever it remembered, and above the last band's
  // far edge the farther side has left - so the whole scan is skippable, and on a dense
  // cam that is the difference between the owner costing 60 ns an instance or 15.
  if (distM < f[0]!) { out.push(0); return 0; }
  if (distM >= f[nb * 2]!) return nb; // at or past the draw edge: nothing is drawn
  if (distM > f[nb * 2 - 1]!) { out.push(nb); return nb; }
  const from = prev < 0 || prev > nb ? repIndexFlat(f, distM, nb) : prev;
  let idx = 0;
  for (let i = 0; i < nb; i++) {
    // `cellIn(!wasPast, d, join, leave - join)` inlined, and it reads better this way:
    // the nearer side holds the instance until `leave` and only takes it back below
    // `join`. A swap has join === leave, which makes it the plain threshold.
    if (from <= i ? distM <= f[i * 2 + 1]! : distM < f[i * 2]!) { idx = i; break; }
    idx = i + 1;
  }
  for (let i = 0; i <= nb; i++) {
    if ((i === 0 || distM > f[i * 2 - 2]!) && (i === nb || distM < f[i * 2 + 1]!)) out.push(i);
  }
  return idx;
}

/** `repIndexAt` over the flat list - the no-history answer, without the objects. */
function repIndexFlat(f: Float64Array, distM: number, nb: number): number {
  for (let i = 0; i < nb; i++) if (distM < f[i * 2 + 1]!) return i;
  return nb;
}
