/* Unit tests for the P2a bucket selector pair: the shipped mesh/card rule and
 * the `?tree3d=1` near/mid/far rule. Pure maths, no three.js. */
import { describe, expect, it } from 'vitest';
import { I_STAMP, INSTANCE_STRIDE } from '../../world/scatter/scatter';
import { HANDOVER_SLACK_M, lodProfile } from '../../lod/profiles';
import { drawnInto, lodBoundaries } from '../../lod/owner';
import { ringsFor, DETAIL_RINGS } from '../../config/detailRings';
import { TREE3D_V1 } from '../../lod/tree3d';
import { lodBuckets, NO_FORM, stampedSelector, tree3dBuckets, type BucketContext } from './lodBuckets';

const sq = (m: number): number => m * m;

describe('lodBuckets (shipped)', () => {
  const out: number[] = [];
  it('mesh only inside, card only past lodM, both in the crossfade', () => {
    lodBuckets(2, sq(50), sq(80), sq(100), out);
    expect(out).toEqual([4]);
    lodBuckets(2, sq(90), sq(80), sq(100), out);
    expect(out).toEqual([4, 5]);
    lodBuckets(2, sq(500), sq(80), sq(100), out);
    expect(out).toEqual([5]);
  });
});

describe('tree3dBuckets (?tree3d=1)', () => {
  const out: number[] = [];
  // edges: near exits at 100 (meshOffSq), mid 60..320, far enters at 280
  const nearOff = sq(100);
  const midOn = sq(60);
  const midOff = sq(320);
  const farOn = sq(280);
  it('near only close in', () => {
    tree3dBuckets(2, sq(50), nearOff, midOn, midOff, farOn, out);
    expect(out).toEqual([6]); // model 2 x 3 lods + lod 0
  });
  it('near + mid across the first edge, mid alone past it', () => {
    tree3dBuckets(0, sq(85), nearOff, midOn, midOff, farOn, out);
    expect(out).toEqual([0, 1]);
    tree3dBuckets(0, sq(150), nearOff, midOn, midOff, farOn, out);
    expect(out).toEqual([1]);
  });
  it('mid + far across the second edge, far alone beyond', () => {
    tree3dBuckets(1, sq(300), nearOff, midOn, midOff, farOn, out);
    expect(out).toEqual([4, 5]);
    tree3dBuckets(1, sq(500), nearOff, midOn, midOff, farOn, out);
    expect(out).toEqual([5]);
  });
  it('never draws nothing inside the draw edge', () => {
    // the gaps between buckets are exactly the overlaps: every d < edge hits one
    for (const d of [10, 59, 61, 99, 101, 279, 281, 319, 321, 799]) {
      tree3dBuckets(0, sq(d), nearOff, midOn, midOff, farOn, out);
      expect(out.length, `d=${d}`).toBeGreaterThan(0);
    }
  });
});

describe('the (variant, lod) id with lodsPerVariant = 3 (P2f)', () => {
  // cellPlanner indexes buckets `variant * lods + lod` and decodes a packed index
  // back with `Math.floor(at / lods), at % lods`. The tree3d stream widened the
  // multiplier from 2 to 3; a decode still written for 2 misroutes records into
  // another variant's draw, which is exactly the class of bug that puts a tree
  // where no tree was planned. Pinned here so the widening is one rule, not two.
  const MODELS = 18;
  const decode = (at: number, lods: number): [number, number] =>
    [Math.floor(at / lods), at % lods];
  it('every (model, lod) round-trips through the *3 id', () => {
    for (let model = 0; model < MODELS; model++) {
      for (let lod = 0; lod < 3; lod++) {
        const at = model * 3 + lod;
        expect(decode(at, 3), `id ${at}`).toEqual([model, lod]);
      }
    }
  });
  it('tree3dBuckets never leaves [0, models*3) and never repeats a bucket', () => {
    const out: number[] = [];
    const edges = [sq(100), sq(60), sq(320), sq(280)] as const;
    for (let model = 0; model < MODELS; model++) {
      for (const d of [0, 30, 60, 99, 100, 200, 279, 280, 320, 400, 1200]) {
        tree3dBuckets(model, sq(d), ...edges, out);
        for (const at of out) {
          expect(at, `model ${model} at ${d} m`).toBeGreaterThanOrEqual(model * 3);
          expect(at, `model ${model} at ${d} m`).toBeLessThan(model * 3 + 3);
          expect(new Set(out).size, `model ${model} at ${d} m`).toBe(out.length);
        }
      }
    }
  });
  it('a stale *2 decode DOES misroute - so the multiplier must be one value', () => {
    // model 1 / lod 0 is id 3 under *3; a *2 decode reads that as model 1 / lod 1,
    // i.e. the MID draw of the same variant, and id 4 as model 2 / lod 0 - a
    // different tree entirely. The shipped rule (`lodBuckets`) still uses *2, so
    // the two selectors must never share a stream.
    expect(decode(3, 2)).not.toEqual(decode(3, 3));
    expect(decode(4, 2)).not.toEqual(decode(4, 3));
    expect(decode(4, 2)).toEqual([2, 0]);
    const out: number[] = [];
    lodBuckets(2, sq(50), sq(80), sq(100), out);
    expect(out).toEqual([4]); // the shipped mesh id for model 2 - never a tree3d id
  });
});

/** SC1-S2g: the record grew a 14th float and the selector is the only thing that writes
 * it. The buckets must stay the kind's own answer (that is the pixel guarantee), and the
 * stamp must be the change - second, and direction - or the shader plays a lie. */
describe('stampedSelector stamps the change and nothing else (SC1-S2g)', () => {
  const p = lodProfile('bush')!;
  const b = lodBoundaries(p)[0]!;
  const sq = (m: number) => m * m;

  const fresh = (nowS: number, was: number = NO_FORM): { rec: Float32Array; ctx: BucketContext } => {
    const rec = new Float32Array(INSTANCE_STRIDE);
    return { rec, ctx: { i: 0, mem: new Uint8Array([was]), nowS, rec, o: 0 } };
  };
  const sel = stampedSelector('bush', lodBuckets);
  const out: number[] = [];

  it('the 14th float is the stamp, and it is the last slot', () => {
    expect(I_STAMP).toBe(INSTANCE_STRIDE - 1);
  });
  it('an arrival is not a change: the buckets are lodBuckets\' and the stamp stays 0', () => {
    const { rec, ctx } = fresh(3.5);
    sel(2, sq(45), sq(60), sq(80), out, ctx);
    expect(out).toEqual([4]); // model 2, mesh bucket - the kind's own answer
    expect(rec[I_STAMP]).toBe(0);
    expect(ctx.mem[0]).toBe(0); // and it now remembers the near form
  });
  it('inside the band the near form holds, so nothing is stamped', () => {
    const mid = (b.joinAtM + b.leaveAtM) / 2;
    const { rec, ctx } = fresh(7.25, 0);
    sel(0, sq(mid), sq(60), sq(80), out, ctx);
    expect(out).toEqual([0, 1]); // inside the band BOTH buckets draw - the crossfade
    expect(rec[I_STAMP]).toBe(0);
  });
  it('the change is stamped with the second and the direction: + outward, - inward', () => {
    // Past the band's far edge (inside the slack window) the owner moves the instance out.
    const past = b.leaveAtM + HANDOVER_SLACK_M / 2;
    const { rec, ctx } = fresh(11.5, 0);
    sel(0, sq(past), sq(60), sq(80), out, ctx);
    expect(ctx.mem[0]).toBe(1);
    expect(rec[I_STAMP]).toBe(11.5); // +: the nearer form is the one being left
    // And back inside, the same instance moves in: the sign flips.
    ctx.nowS = 14.0;
    sel(0, sq(b.joinAtM - HANDOVER_SLACK_M / 2), sq(60), sq(80), out, ctx);
    expect(ctx.mem[0]).toBe(0);
    expect(rec[I_STAMP]).toBe(-14);
  });
  it('far away, past every window, the record is not touched at all', () => {
    const { rec, ctx } = fresh(20, 1);
    sel(0, sq(p.reps[p.reps.length - 1]!.farM * 3), sq(60), sq(80), out, ctx);
    expect(rec[I_STAMP]).toBe(0);
    expect(ctx.mem[0]).toBe(1); // the history is left exactly as it was
  });
});

/** The guarantee S2f rests on: `stampedSelector` keeps a kind's OWN bucket arithmetic,
 * so the drawn set is not a re-derivation. For the grove that arithmetic is
 * `tree3dBuckets`, whose four edges arrive in the order the FUNCTION reads them -
 * near-leave, mid-enter, mid-leave, far-enter - which is NOT the order the caller's
 * names suggest (mid leaves at `midM + ov`, far enters at `midM - ov`, so the two far
 * edges arrive with the larger first). This test is the proof the wiring matches the
 * profile at every metre; it is the bug that the golden's worm cam cannot see. */
describe("the grove keeps the profile's drawn set through stampedSelector", () => {
  it('every metre from 0 to past the draw edge', () => {
    const p = lodProfile('tree3d')!;
    const r = ringsFor(DETAIL_RINGS.ringM);
    const ov = TREE3D_V1.overlapM;
    const meshOff = sq(r.treeLodM + ov); // near leaves here
    const lodOn = sq(r.treeLodM - ov); // mid enters here
    const midOn = sq(TREE3D_V1.midM + ov); // mid leaves here
    const midOff = sq(TREE3D_V1.midM - ov); // far enters here
    const owner = stampedSelector('tree3d', (model, dSq, cardOnSq, meshOffSq, out) =>
      tree3dBuckets(model, dSq, meshOffSq, lodOn, midOn, midOff, out));
    const ctx: BucketContext = { i: 0, mem: new Uint8Array([NO_FORM]), nowS: 0, rec: new Float32Array(INSTANCE_STRIDE), o: 0 };
    const out: number[] = [];
    const drawn: number[] = [];
    const drawM = p.reps[p.reps.length - 1]!.farM;
    for (let d = 0; d < drawM; d++) {
      owner(1, sq(d), sq(d), meshOff, out, ctx);
      drawnInto(p, d, drawn);
      expect(out, `${d} m`).toEqual(drawn.map((i) => 3 + i)); // model 1, lod = rep
    }
    // The one place they part is AT the draw edge: `tree3dBuckets` has no far-edge clamp
    // (the stream's draw radius does that job), the profile answers "nothing" at its own
    // `farM`. Recorded so nobody "fixes" one to match the other.
    owner(1, sq(drawM), sq(drawM), meshOff, out, ctx);
    drawnInto(p, drawM, drawn);
    expect(out).toEqual([5]);
    expect(drawn).toEqual([]);
  });
});
