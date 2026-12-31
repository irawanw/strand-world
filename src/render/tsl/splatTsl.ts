/* splatTsl.ts — the ground-material rule answer as TSL nodes (WG2a).
 * Purpose: the WebGPU twin of `shaders/lib/splat.glsl`'s `splatTop`, with the SAME
 * rule tables (terrainSharedTsl), all GROUND_LAYERS=11 candidates (the 8 live rows
 * plus the 3 real rows), the same 4 kept layers, the same strict-`>` tie break and
 * the same normalisation. Deterministic: no randomness, no time input.
 * Inputs: the four rule scalars (slope deg, height m, curvature, moisture) + forest
 * coverage, all already warped/ragged by the caller (terrainMaterialTsl), exactly as
 * the GLSL path warps them.
 * Output: the whole selection inside ONE declared WGSL `Fn` returning a packed mat4
 * (col0 = weights 0-3, col1 = weights 4-7, col2 = the RANKED layer ids (slot 0 first),
 * col3 = the ranked normalised weights in the same slot order); the caller reads the
 * columns back with basis multiplies. WG2b: the texture blend needs the rank order -
 * its distance budget fades slot 1 by `fade2` and slots 2-3 by `fade34` (ground.glsl
 * 568-577), which the by-id weight vectors cannot express.
 * PERFORMANCE CONTRACT (measured on the 3060, WG2a perf 11-02):
 * 1. NEVER `select()` in this file. TSL's select lowers to an if/else with a
 *    `var<private>` write per branch in the generated WGSL - 285 of them cost the
 *    fragment its register allocation. Use the float masks below (`step`,
 *    `1 - step`, `b + (a-b)*m`), which lower to intrinsics.
 * 2. Evaluate FOUR LAYERS PER `vec4` (fallback (a), 11-02). The walk_path fragment
 *    bisected to a COMBINATORIAL cliff: rules+splat alone 3.6 ms, splat+mean alone
 *    3.7 ms, all three blocks together 32 ms - the NVIDIA driver's allocator falls
 *    off a pressure cliff once the whole ground fragment is in one program, and the
 *    scalar 8-layer scan (32 unrolled bands + 4 passes x 8 candidates, ~150 live
 *    floats) is the biggest contributor. The vec4 groups cut the band work 4x and
 *    keep the pass state in 4 vec4 vars (scores, taken, weight accumulators).
 * 3. The scan lives in a DECLARED Fn (its `toVar`s become function-local `var`s;
 *    an inline `Fn(() => ...)()` closure would hoist them to module-scope
 *    `var<private>`).
 * Invariants: same tables => same winner as splat.glsl for any (slope, height,
 * curv, moist, forest); weights sum to 1 (or layer 0 = 1 when nothing scores).
 * How to change safely: change splat.glsl + splat.ts + this file in one commit;
 * `splatTable.test.ts` pins the CPU half and the vista/walk_path pair the GPU half. */
import { Fn, add, clamp, dot, float, mat4, max, mul, step, vec4 } from 'three/tsl';
import type { Node } from 'three/webgpu';
import { TERRAIN_TSL, type TerrainSharedTsl } from './terrainSharedTsl';

const TOP = 4;
const GROUP = 4;

export interface SplatTslResult {
  /** the normalised weights, 4 lanes per vec4 (index = MATERIALS_V1 id). Passed to
   * `storedMeanGroundTsl` as these TWO vec4s (: one function boundary,
   * not 8 scalars). */
  wLo: Node<'vec4'>;
  wHi: Node<'vec4'>;
  /** the top-4 selection in RANK order (slot 0 = the winner): layer ids and their
   * normalised weights, one lane per slot (WG2b's texture blend). */
  ids: Node<'vec4'>;
  ws: Node<'vec4'>;
}

const one4 = (): Node<'vec4'> => vec4(1, 1, 1, 1);

/** `vec4(1e-9)` for every lane: the width clamp that keeps a zero-softness band
 * from dividing 0/0 (NaN would poison the masked-out term). */
const eps4 = (): Node<'vec4'> => vec4(1e-9, 1e-9, 1e-9, 1e-9);

/** broadcast a scalar to all four lanes (WGSL `vec4(x,x,x,x)`; inside the splat Fn
 * every scalar is a function parameter or a `var`, so re-referencing is free). */
const bcast = (x: Node<'float'>): Node<'vec4'> => vec4(x, x, x, x);

/** smoothstep(e0, e1, x) with node edges (polynomial form, same as GLSL), component
 * wise over a vec4 group. The width is clamped: a band evaluated for EVERY lane
 * (no branch skips it) must not divide by zero when a softness is 0 - 0/0 is NaN and
 * `NaN * 0` is still NaN, which would poison the masked-out term. */
const smoothspan4 = (
  e0: Node<'vec4'>,
  e1: Node<'vec4'>,
  x: Node<'vec4'>
): Node<'vec4'> => {
  const t = clamp(x.sub(e0).div(max(e1.sub(e0), eps4())), 0, 1);
  return t.mul(t).mul(float(3).sub(t.mul(2))); // t^2 (3 - 2t): GLSL smoothstep (was 1 - 2t: -1 inside a soft band)
};

/** vec4 mask: 1 where v >= edge (the WGSL `step` intrinsic - branchless). */
const ge4 = (v: Node<'vec4'>, edge: Node<'vec4'>): Node<'vec4'> => step(edge, v);

/** vec4 mask: 1 where v < edge. */
const lt4 = (v: Node<'vec4'>, edge: Node<'vec4'>): Node<'vec4'> => one4().sub(step(edge, v));

/** branchless blend of two vec4s by a {0,1} mask (m ? a : b). */
const pick4 = (
  m: Node<'vec4'>,
  a: Node<'vec4'>,
  b: Node<'vec4'>
): Node<'vec4'> => b.add(a.sub(b).mul(m));

/** Band membership in [0,1] for 4 layers at once; softness 0 leaves that side open
 * (splat.glsl): a 0 softness is a HARD edge, chosen by mask, not by branch. */
function band4(
  v: Node<'vec4'>,
  lo: Node<'vec4'>,
  softLo: Node<'vec4'>,
  hi: Node<'vec4'>,
  softHi: Node<'vec4'>
): Node<'vec4'> {
  const hardLo = lt4(softLo, eps4());
  const low = pick4(hardLo, ge4(v, lo), smoothspan4(lo.sub(softLo), lo.add(softLo), v));
  // splat.glsl splatBand: softHi <= 0 means the band is OPEN at the top (high = 1), not a
  // hard cut at hi. The hard cut here dropped every open-topped row (rock past its slope
  // cap, ...) and handed whole WebGPU hillsides to scree/litter (pale sand vs WebGL's green).
  const openHi = lt4(softHi, eps4());
  const high = pick4(openHi, one4(), one4().sub(smoothspan4(hi.sub(softHi), hi.add(softHi), v)));
  return mul(low, high);
}

/** the four layers [base, base+3] of one table, transposed: element p of the result
 * is the vec4 of property p (x slope, y height, z moisture, w curvature) across the
 * group. Gathers from the existing column-major uniformArray - no layout change. */
const groupRows = (
  tables: TerrainSharedTsl,
  at: (i: number) => Node<'vec4'>,
  base: number
): Node<'vec4'>[] => {
  const r = [at(base)!, at(base + 1)!, at(base + 2)!, at(base + 3)!];
  return [
    vec4(r[0]!.x, r[1]!.x, r[2]!.x, r[3]!.x),
    vec4(r[0]!.y, r[1]!.y, r[2]!.y, r[3]!.y),
    vec4(r[0]!.z, r[1]!.z, r[2]!.z, r[3]!.z),
    vec4(r[0]!.w, r[1]!.w, r[2]!.w, r[3]!.w)
  ];
};

/** One group of 4 layers' scores: the product of its band memberships (slope,
 * height, moisture, curvature) times the forest rule times the preference, one vec4. */
function scoreGroup4(
  base: number,
  tables: TerrainSharedTsl,
  slope4: Node<'vec4'>,
  height4: Node<'vec4'>,
  moisture4: Node<'vec4'>,
  curvature4: Node<'vec4'>,
  forest4: Node<'vec4'>
): Node<'vec4'> {
  const lo = groupRows(tables, tables.matLo, base);
  const hi = groupRows(tables, tables.matHi, base);
  const sLo = groupRows(tables, tables.matSoftLo, base);
  const sHi = groupRows(tables, tables.matSoftHi, base);
  const vs = [slope4, height4, moisture4, curvature4];
  let score: Node<'vec4'> = one4();
  for (let p = 0; p < 4; p++) {
    score = mul(score, band4(vs[p]!, lo[p]!, sLo[p]!, hi[p]!, sHi[p]!));
  }
  const row = (fn: (i: number) => Node<'vec2'> | Node<'vec4'>): Node<'vec4'> =>
    vec4(
      (fn(base) as Node<'vec4'>).x,
      (fn(base + 1) as Node<'vec4'>).x,
      (fn(base + 2) as Node<'vec4'>).x,
      (fn(base + 3) as Node<'vec4'>).x
    );
  // no forest minimum (fMin 0) means the rule is open: 1, not a band membership
  const fMin = row(tables.forestMin);
  const fSoft = row(tables.forestSoft);
  const sForest = pick4(
    lt4(fMin, eps4()),
    one4(),
    smoothspan4(fMin.sub(fSoft), fMin.add(fSoft), forest4)
  );
  const prefer = row(tables.prefer);
  // the free `mul` (not `.mul`): @types/three's float/vec method overloads resolve
  // wrongly for some lanes (the note in the original scoreOf); emitted WGSL matches.
  return mul(mul(score, sForest), prefer);
}

const reduceMax4 = (v: Node<'vec4'>): Node<'float'> => max(max(v.x, v.y), max(v.z, v.w));

/** scalar mask: 1 where v >= edge. */
const ge = (v: Node<'float'>, edge: Node<'float'>): Node<'float'> => step(edge, v);

/** Both 4-layer groups' scores and the pass floor, shared by the scan below. */
function initScores(
  tables: TerrainSharedTsl,
  slopeDeg: Node<'float'>,
  heightM: Node<'float'>,
  curvature: Node<'float'>,
  moisture: Node<'float'>,
  forest: Node<'float'>,
  splatFloor: Node<'float'>
): { s0: Node<'vec4'>; s1: Node<'vec4'>; s2: Node<'vec4'>; floorS: Node<'float'> } {
  const args = [
    bcast(slopeDeg),
    bcast(heightM),
    bcast(moisture),
    bcast(curvature),
    bcast(forest)
  ] as const;
  const s0 = scoreGroup4(0, tables, ...args).toVar();
  const s1 = scoreGroup4(GROUP, tables, ...args).toVar();
  /* The three REAL rows (meadow_thatch=8, forest_litter=9, scree=10) live past the
   * 8 live rows. splat.glsl scans all GROUND_LAYERS=11; WG2a's 8-candidate scan
   * dropped them, so a slope won by meadow_thatch (grass density 2) fell back to
   * bare rock in TSL and the ground rendered brown while WebGL's was green. The
   * 4th lane (layer 11) does not exist - mask it so it can never win. */
  const r2 = scoreGroup4(GROUP * 2, tables, ...args);
  const s2 = mul(r2, vec4(1, 1, 1, 0)).toVar();
  const winner = max(max(reduceMax4(s0), reduceMax4(s1)), reduceMax4(s2));
  return { s0, s1, s2, floorS: winner.mul(splatFloor).toVar() };
}

interface SplatPasses {
  wAcc0: Node<'vec4'>;
  wAcc1: Node<'vec4'>;
  wAcc2: Node<'vec4'>;
  rankIds: Node<'float'>[];
  rankW: Node<'float'>[];
  bsSum: Node<'float'>;
  firstBs: Node<'float'>;
}

/** The 4 passes, branchless, 4 lanes at a time. splat.glsl walks a `taken[]` array
 * and a `bi/bs` pair per pass; here each pass is: mask the candidates (above the
 * floor, not yet taken) in both groups, take the max, mark the LOWEST lane that
 * reached it (the sequential carry clears later ties, the strict-`>` tie-break), and
 * ACCUMULATE the unnormalised weight - so no per-pass `kept[]` arrays stay live. */
function runPasses(
  s0: Node<'vec4'>,
  s1: Node<'vec4'>,
  s2: Node<'vec4'>,
  floorS: Node<'float'>
): SplatPasses {
  const taken0 = vec4(0, 0, 0, 0).toVar();
  const taken1 = vec4(0, 0, 0, 0).toVar();
  const taken2 = vec4(0, 0, 0, 0).toVar();
  const wAcc0 = vec4(0, 0, 0, 0).toVar();
  const wAcc1 = vec4(0, 0, 0, 0).toVar();
  const wAcc2 = vec4(0, 0, 0, 0).toVar();
  let bsSum: Node<'float'> = float(0);
  let firstBs: Node<'float'> = float(0);
  /* b: the ranked selection, one lane per slot. `firstK` is a one-hot over the
   * 8 candidates, so `dot(firstK, laneIndex)` IS the layer id; the JS array keeps
   * the per-slot values out of the WGSL (they are packed into col2/col3 below). */
  const rankIds: Node<'float'>[] = [];
  const rankW: Node<'float'>[] = [];
  const ID_LO = vec4(0, 1, 2, 3);
  const ID_HI = vec4(4, 5, 6, 7);
  const ID_REAL = vec4(8, 9, 10, 11);
  for (let k = 0; k < TOP; k++) {
    const cand0 = mul(mul(s0, ge4(s0, bcast(floorS))), one4().sub(taken0));
    const cand1 = mul(mul(s1, ge4(s1, bcast(floorS))), one4().sub(taken1));
    const cand2 = mul(mul(s2, ge4(s2, bcast(floorS))), one4().sub(taken2));
    const bs = max(max(reduceMax4(cand0), reduceMax4(cand1)), reduceMax4(cand2)).toVar();
    // `live` keeps an empty pass (bs 0, every candidate 0 -> every lane "equals"
    // bs) from marking the whole table
    const live = bcast(ge(bs, float(1e-20)));
    const hit0 = mul(ge4(cand0, bcast(bs)), live).toVar();
    const hit1 = mul(ge4(cand1, bcast(bs)), live).toVar();
    const hit2 = mul(ge4(cand2, bcast(bs)), live).toVar();
    let carry: Node<'float'> = float(1);
    const firstVec = (hit: Node<'vec4'>): Node<'vec4'> => {
      const lanes: Node<'float'>[] = [];
      for (const c of ['x', 'y', 'z', 'w'] as const) {
        const f = mul(hit[c], carry);
        carry = mul(carry, float(1).sub(f));
        lanes.push(f);
      }
      return vec4(lanes[0]!, lanes[1]!, lanes[2]!, lanes[3]!);
    };
    const first0 = firstVec(hit0);
    const first1 = firstVec(hit1);
    const first2 = firstVec(hit2);
    taken0.assign(max(taken0, first0));
    taken1.assign(max(taken1, first1));
    taken2.assign(max(taken2, first2));
    wAcc0.assign(wAcc0.add(mul(first0, bcast(bs))));
    wAcc1.assign(wAcc1.add(mul(first1, bcast(bs))));
    wAcc2.assign(wAcc2.add(mul(first2, bcast(bs))));
    rankIds.push(add(dot(first0, ID_LO), add(dot(first1, ID_HI), dot(first2, ID_REAL))));
    rankW.push(bs);
    bsSum = bsSum.add(bs);
    if (k === 0) firstBs = bs;
  }
  return { wAcc0, wAcc1, wAcc2, rankIds, rankW, bsSum, firstBs };
}

/** Normalise the accumulated weights and pack the four columns. */
function packResult(p: SplatPasses) {
  const inv = float(1).div(max(p.bsSum, float(1e-8)));
  // nothing scored: layer 0 carries the whole weight (splat.glsl's fallback)
  const noWinner = float(1).sub(ge(p.firstBs, float(1e-20)));
  const w0 = p.wAcc0.mul(inv);
  const w1 = p.wAcc1.mul(inv);
  return mat4(
    vec4(w0.x.add(noWinner), w0.y, w0.z, w0.w),
    vec4(w1.x, w1.y, w1.z, w1.w),
    vec4(p.rankIds[0]!, p.rankIds[1]!, p.rankIds[2]!, p.rankIds[3]!),
    vec4(
      // the fallback (nothing scored) hands slot 0 the whole weight on layer 0
      mul(p.rankW[0]!, inv).add(mul(noWinner, float(1).sub(mul(p.rankW[0]!, inv)))),
      mul(p.rankW[1]!, inv),
      mul(p.rankW[2]!, inv),
      mul(p.rankW[3]!, inv)
    )
  );
}

export function splatTopTsl(
  slopeDeg: Node<'float'>,
  heightM: Node<'float'>,
  curvature: Node<'float'>,
  moisture: Node<'float'>,
  forest: Node<'float'>,
  tables: TerrainSharedTsl = TERRAIN_TSL
): SplatTslResult {
  const splatFn = Fn(
    ([slopeDeg, heightM, curvature, moisture, forest, splatFloor]: [
      Node<'float'>,
      Node<'float'>,
      Node<'float'>,
      Node<'float'>,
      Node<'float'>,
      Node<'float'>
    ]) => {
      const { s0, s1, s2, floorS } = initScores(
        tables,
        slopeDeg,
        heightM,
        curvature,
        moisture,
        forest,
        splatFloor
      );
      return packResult(runPasses(s0, s1, s2, floorS));
    },
    {
      slopeDeg: 'float',
      heightM: 'float',
      curvature: 'float',
      moisture: 'float',
      forest: 'float',
      splatFloor: 'float',
      return: 'mat4'
    }
  ).setLayout({
    /* a plain Fn() may be inlined into the caller by the TSL/WGSL
     * path; setLayout forces a real WGSL `fn splatTop(...)` with its own scope.
     * Check the dump for `fn splatTop (` and that `main` calls it. */
    name: 'splatTop',
    type: 'mat4',
    inputs: [
      { name: 'slopeDeg', type: 'float' },
      { name: 'heightM', type: 'float' },
      { name: 'curvature', type: 'float' },
      { name: 'moisture', type: 'float' },
      { name: 'forest', type: 'float' },
      /* 12-17 (user "rectangular brown", came back after the WebGPU port): the pass
       * floor is a uniform, and a three r186 `uniform()` captured by a setLayout Fn's
       * closure is emitted against the wrong struct field (the same bug the note at
       * terrainShadeTsl makeMeanFn works around). Read in here it came out far above
       * 0.03, so wherever the winner led clearly (dry scree belts, 0.89 vs rock 0.64)
       * every other row fell under the floor: grass cover 0, a bald pink stone field
       * cut along the 16 m moisture texels. A function INPUT is emitted correctly. */
      { name: 'splatFloor', type: 'float' }
    ]
  });
  // basis multiplies read the packed columns back: m * e0 = col0, m * e1 = col1
  const packed = splatFn(slopeDeg, heightM, curvature, moisture, forest, tables.splatFloor);
  const wLo = mul(packed, vec4(1, 0, 0, 0)) as unknown as Node<'vec4'>;
  const wHi = mul(packed, vec4(0, 1, 0, 0)) as unknown as Node<'vec4'>;
  const ids = mul(packed, vec4(0, 0, 1, 0)) as unknown as Node<'vec4'>;
  const ws = mul(packed, vec4(0, 0, 0, 1)) as unknown as Node<'vec4'>;
  return { wLo, wHi, ids, ws };
}
