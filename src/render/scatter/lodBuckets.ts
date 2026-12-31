/* lodBuckets.ts - which (variant, LOD) buckets one stream record draws in (cellPlanner's
 * CPU form choice; docs/LOD_AUDIT.md 1 #4). Pure.
 *
 * SC1-S2 moved the CONTRACT here, next to the two selectors: what a selector is told
 * (the context), the memory a hysteresis rule needs (one byte per instance, per cell),
 * and where the frame's two edges come from (the LOD profile, lod/profiles.ts, via
 * lod/owner.ts). The four kinds used to each remember their own edges and answer the
 * form question from the distance alone; one module answering it is the step.
 * Invariants:
 * - `lodBuckets` and `tree3dBuckets` are UNCHANGED and still the default: a kind with
 *   no profile is decided exactly as it was, which is what keeps the live arm's golden
 *   at 0.000 % while the profiled kinds move over one at a time.
 * - The memory is CPU-only and lives BESIDE the record, never inside it. The record
 *   layout (`INSTANCE_STRIDE`, 13 floats) is shared with the worker, the GPU buffers and
 *   the vertex attributes; a 14th float would move all three to carry one byte of
 *   history. A WeakMap keyed by the record frees it with the cell, and a REGENERATED
 *   cell starts with no history - which is exactly what "an arriving record" means to
 *   the owner (lod/owner.ts), the same thing `stampBirth` writes an arrival second for.
 * - One context object is reused for a whole frame's calls: this runs once per instance
 *   per frame, so an allocation here is a GC pause in the walk.
 * - `nowS` is `U.uTime.value`, the identical clock `stampBirth` writes, so a stamped
 *   `from,to,start` and an arrival reveal share one timeline.
 * - `profileOf` caches by the detail ring, because a profile is a function of the ring
 *   (config/detailRings.ts): move the slider and the next call rebuilds; every other
 *   frame pays a Map lookup.
 * How to change safely: a kind that wants the owner sets `profileId` on its spec and
 * reads `ctxFor`'s context in its selector; a kind that does not, keeps its selector
 * and never touches the context. Do not put the memory in the record layout without
 * the planner - it is a worker and shader change wearing a LOD costume. */
import { INSTANCE_STRIDE, I_STAMP } from '../../world/scatter/scatter';
import { DETAIL_RINGS } from '../../config/detailRings';
import { U } from '../shared/uniforms';
import type { ScatterTuning } from '../../config/scatter';
import { lodProfile, type LodProfile } from '../../lod/profiles';
import { bandSquares, lodBoundaries, primaryIndex } from '../../lod/owner';
import { HANDOVER_SLACK_M } from '../../lod/profiles';

/** Which buckets one record draws in: the generated mesh below `meshOffSq`, the
 * baked card above `cardOnSq`, and BOTH inside the band. The band exists because
 * the two tree programs crossfade by ordered dither (`lib/dither.glsl`): while a
 * record lived in only one bucket, it faded alone, and a 0.3-keep card against
 * the sky is a dot grid, not a fade. Outside the band exactly one bucket. */
export function lodBuckets(
  model: number,
  dSq: number,
  cardOnSq: number,
  meshOffSq: number,
  out: number[]
): void {
  out.length = 0;
  const base = model * 2;
  if (dSq < meshOffSq) out.push(base);
  if (dSq > cardOnSq) out.push(base + 1);
}

/** `?tree3d=1` (P2a): three MESH buckets, no card. lod 0 near / 1 mid / 2 far,
 * index `model * 3 + lod`. The edges overlap by `overlapM` at BOTH boundaries
 * and both buckets draw there - the geometry is the same and each farther
 * bucket submits only a leaf PREFIX of the nearer one, so the overlap is two
 * draws of the same pixels, and the shader's ramped cap (treeMaterial.setFades)
 * makes the handover itself invisible. `nearOffSq` arrives as `meshOffSq` (the
 * stream computes it as lodM + crossfadeM, and the tree3d spec sets crossfadeM
 * to the overlap); `midOn/midOff/farOn` are the mid bucket's edges with the same
 * overlap applied to `midM`. */
export function tree3dBuckets(
  model: number,
  dSq: number,
  nearOffSq: number,
  midOnSq: number,
  midOffSq: number,
  farOnSq: number,
  out: number[]
): void {
  out.length = 0;
  const base = model * 3;
  if (dSq < nearOffSq) out.push(base);
  if (dSq > midOnSq && dSq < midOffSq) out.push(base + 1);
  if (dSq > farOnSq) out.push(base + 2);
}

/** A memory slot that has never been decided: a record that just arrived, or a cell
 * regenerated. The owner answers those with the plain distance rule, which is what an
 * arrival means to it (lod/owner.ts). */
export const NO_FORM = 255;

/** What a selector is told besides the distance. The default `lodBuckets` ignores it. */
export interface BucketContext {
  /** This instance's index inside the cell record, i.e. its memory slot. */
  i: number;
  /** One byte per instance: the representation index it was last frame, `NO_FORM`
   * if it has no history. The selector that uses it writes the new one back. */
  mem: Uint8Array;
  /** The clock a stamped transition starts from (`U.uTime.value`, seconds). */
  nowS: number;
  /** The record this instance lives in and its offset, so a selector can stamp the
   * record the GPU reads (`I_STAMP`). The default selector ignores both. */
  rec: Float32Array;
  o: number;
}

/** The selector signature. `lodBuckets` fits it by ignoring the context. */
export type BucketSelector = (
  model: number, dSq: number, cardOnSq: number, meshOffSq: number, out: number[], ctx: BucketContext
) => void;

const memory = new WeakMap<Float32Array, Uint8Array>();
const NO_MEMORY = new Uint8Array(0);
const NO_RECORD = new Float32Array(0);

/** One memory per cell record, dropped with it. See the header. */
// One record is walked twice a frame (plan, then pack) and it is a stable object while
// it is cached, so the lookup is a pointer compare with the WeakMap behind it. A
// WeakMap.get per instance measured more expensive than everything else in the selector.
let memRec: Float32Array | null = null;
let memHit: Uint8Array = NO_MEMORY;

function formMemory(rec: Float32Array): Uint8Array {
  if (rec === memRec) return memHit;
  let m = memory.get(rec);
  if (m === undefined) {
    m = new Uint8Array(Math.ceil(rec.length / INSTANCE_STRIDE)).fill(NO_FORM);
    memory.set(rec, m);
  }
  memRec = rec;
  memHit = m;
  return m;
}

const shared: BucketContext = { i: 0, mem: NO_MEMORY, nowS: 0, rec: NO_RECORD, o: 0 };

/** The context for one selector call: filled only for a kind that has a selector of
 * its own, so the default path does no memory lookup and no clock read. The object is
 * reused - see the header. */
export function ctxFor(select: BucketSelector, rec: Float32Array, o: number): BucketContext {
  shared.i = (o / INSTANCE_STRIDE) | 0; // an integer index: a double index makes the byte access slow
  if (select !== lodBuckets) {
    shared.mem = formMemory(rec);
    shared.nowS = U.uTime.value;
    shared.rec = rec;
    shared.o = o;
  }
  return shared;
}

/** The frame's two LOD edges, squared, the way cellStream used to write them inline:
 * the card arrives at `lodM` and the mesh stops at `lodM + crossfadeM()`, clamped to
 * the draw radius (the mesh must not outlive it; the radius is the budget's business,
 * lod/budgetScale.ts). With a `profileId` the two come from the profile's first
 * boundary instead - the same metres (owner.test.ts asserts `drawnReps` equals
 * `lodBuckets` for both pairs), from one place instead of four. */
export function frameEdges(
  cfg: ScatterTuning['tree'],
  crossfadeM: () => number,
  profileId?: () => string
): { cardOnSq: number; meshOffSq: number } {
  const p = profileId ? profileOf(profileId()) : null;
  const b = p ? lodBoundaries(p)[0] ?? null : null;
  const cardOnM = b ? b.joinAtM : cfg.lodM;
  const meshOffM = Math.min(b ? b.leaveAtM : cfg.lodM + crossfadeM(), cfg.drawM);
  return { cardOnSq: cardOnM * cardOnM, meshOffSq: meshOffM * meshOffM };
}

/** A kind's profile, cached until the detail ring moves (a profile is a function of
 * the ring, so a slider move must not be able to leave a stale edge drawing). */
let cachedRing = -1;
const cache = new Map<string, LodProfile | null>();
let lastId = '';
let lastProf: LodProfile | null = null;

export function profileOf(id: string): LodProfile | null {
  if (cachedRing !== DETAIL_RINGS.ringM) {
    cachedRing = DETAIL_RINGS.ringM;
    cache.clear();
    lastId = '';
  }
  // Same reason as `formMemory` above: this runs per instance, and a kind asks for the
  // same id tens of thousands of times in a row.
  if (id === lastId) return lastProf;
  const hit = cache.get(id);
  if (hit !== undefined) {
    lastId = id;
    lastProf = hit;
    return hit;
  }
  const p = lodProfile(id) ?? null;
  cache.set(id, p);
  lastId = id;
  lastProf = p;
  return p;
}

/** The pre-owner answer for a kind: the same five arguments, no context. `lodBuckets`
 * and `tree3dBuckets` both have this shape, so a kind can hand its own answer to
 * `stampedSelector` and keep it. */
export type BaseSelector = (model: number, dSq: number, cardOnSq: number, meshOffSq: number, out: number[]) => void;

/** Is `dSq` anywhere near a hand-over for this profile - inside a band, or within
 * `HANDOVER_SLACK_M` of one? Memoised per profile like the lists behind it. */
let handFor: LodProfile | null = null;
let handHit: Float64Array = new Float64Array(0);

function nearHandover(p: LodProfile, dSq: number): boolean {
  if (p !== handFor) {
    const b = bandSquares(p);
    const out = new Float64Array(b.length);
    for (let i = 0; i < b.length; i += 2) {
      out[i] = Math.max(0, Math.sqrt(b[i]!) - HANDOVER_SLACK_M) ** 2;
      out[i + 1] = (Math.sqrt(b[i + 1]!) + HANDOVER_SLACK_M) ** 2;
    }
    handFor = p;
    handHit = out;
  }
  for (let i = 0; i < handHit.length; i += 2)
    if (dSq > handHit[i]! && dSq < handHit[i + 1]!) return true;
  return false;
}

/** Wrap a kind's existing bucket answer with the owner's memory (SC1-S2).
 *
 * The buckets come from `base` - the identical arithmetic that produced them before the
 * owner existed, so the drawn set is not a re-derivation the golden has to forgive, it
 * is the same code. The owner is consulted only where it can matter: inside a hand-over
 * band. Outside every band the primary form cannot change this frame, so the byte of
 * history is left alone and the instance costs two squared comparisons over today -
 * which is what the fps gate demanded: with the owner asked for every instance, a walk
 * at pose c1 fell from 118 fps to 39, because ~50k instance-passes a frame times a few
 * calls each is milliseconds, and the answer for an instance at 1 km is never in doubt.
 *
 * A change of primary form is therefore detected exactly where a transition can be
 * PLAYED (a band), which is also where the GPU's two forms overlap - the substrate
 * S2g's stamp needs. */
export function stampedSelector(profileId: string, base: BaseSelector): BucketSelector {
  return (model, dSq, cardOnSq, meshOffSq, out, ctx) => {
    base(model, dSq, cardOnSq, meshOffSq, out);
    const p = profileOf(profileId);
    if (!p || !nearHandover(p, dSq)) return;
    const i = ctx.i;
    const was = ctx.mem[i]!;
    const now = primaryIndex(p, Math.sqrt(dSq), was);
    if (now === was) return;
    ctx.mem[i] = now;
    // The stamp (world/scatter/scatter.ts I_STAMP): the second of the change, signed by
    // the direction. An instance with no history is an ARRIVAL, not a change - nothing
    // is being left behind - so it is not stamped, and the shader keeps playing the
    // distance's own weight for it.
    if (was !== NO_FORM) ctx.rec[ctx.o + I_STAMP] = now > was ? ctx.nowS : -ctx.nowS;
  };
}
