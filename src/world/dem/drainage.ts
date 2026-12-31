/* drainage.ts - where water runs on the DEM window: a flow-accumulation field.
 * Purpose: the far hills read as smooth "Teletubby land" because nothing in the
 * ground knows where water goes. Real hillsides are cut by drainage lines - a
 * wet green strip along every gully, drier ground on the spurs between them.
 * The survey grid already holds those landforms, so this derives them instead of
 * painting noise: every texel drains to one neighbour, the catchment area is
 * summed down the tree, and the log of that area is the channel strength.
 * Inputs: level-0 metres (Float32, row-major from the north-west texel), side n,
 * the sea level, and config/dem DEM_V1.drainage.
 * Outputs: `buildDrainage` - Float32 [0,1] per texel, 0 on ridges and sea, 1 on
 * a channel draining `fullCells` texels or more.
 * Method: priority flood (Barnes et al. 2014, "Priority-flood: an optimal
 * depression-filling and watershed-labeling algorithm") with an INTEGER bucket
 * queue on decimetre heights, so the whole pass is O(n) and pits / flats are
 * routed out over their spill point instead of swallowing the channel. Seeds are
 * the window edge and every sea texel. A texel's receiver is the neighbour,
 * popped BEFORE it, shared by multiple-flow-direction weights (Holmgren 1994):
 * every donor is popped after its receivers, so the graph is acyclic by
 * construction and one reverse sweep of the pop order sums the catchments.
 * Invariants: pure, fixed-order integer + exact-float work on identical bytes,
 * so the browser, every worker and vitest derive the same field; 4 MB Float32
 * per decoder, built lazily on the first query.
 * How to change safely: `minCells`/`fullCells` set where a channel starts and
 * where it is at full strength (in texels of catchment, 244 m2 each at 15.6 m);
 * `blurPasses` sets how wide the wet strip is. A change moves the moisture
 * field everywhere - bump WORLD_VERSION and re-shoot the hill + meadow cams. */

/** Drainage tuning (config/dem.ts DEM_V1.drainage). */
export interface DrainageTuning {
  /** Catchment (texels) at which a line starts to count. */
  minCells: number;
  /** Catchment (texels) at which the line is full strength. */
  fullCells: number;
  /** 3x3 box passes on the result: each widens the strip by about one texel. */
  blurPasses: number;
  /** Metres a full-strength line is carved into the survey surface (world/height/
   * height.ts gullyCarveM); 0 = colour/moisture only. */
  carveM: number;
  /** Surface heights (m ASL) over which the carve fades in from the shore. */
  carveFootM: readonly [number, number];
  /** Survey slope (deg) over which the carve fades in: a gully is cut into a
   * HILLSIDE; a valley floor is already the survey's own valley and stays as
   * measured (and so does every tree and path on it). */
  carveSlopeDeg: readonly [number, number];
  /** Terrain-shader albedo multiplier on a full-strength line (the lusher, shaded
   * gully green a far hillside reads its waterways by), its share inside
   * `tintFadeM[0]` metres of the eye, full past `tintFadeM[1]`. */
  wetTint: readonly [number, number, number];
  tintNearK: number;
  tintFadeM: readonly [number, number];
}

const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DZ = [0, 0, 1, -1, 1, -1, 1, -1];
const INV_DIST = [1, 1, 1, 1, Math.SQRT1_2, Math.SQRT1_2, Math.SQRT1_2, Math.SQRT1_2];

export function buildDrainage(
  level0M: Float32Array,
  n: number,
  seaLevelM: number,
  t: DrainageTuning
): Float32Array {
  const N = n * n;
  // decimetre buckets: the file's own unit, so the quantisation adds nothing
  const q = new Int32Array(N);
  let qMax = 0;
  for (let i = 0; i < N; i++) {
    const v = Math.max(0, Math.round((level0M[i]! - seaLevelM) * 10));
    q[i] = v;
    if (v > qMax) qMax = v;
  }
  const head = new Int32Array(qMax + 1).fill(-1);
  const next = new Int32Array(N);
  const filled = new Int32Array(N);
  const popIx = new Int32Array(N).fill(-1);
  const order = new Int32Array(N);
  const queued = new Uint8Array(N);
  const push = (c: number, level: number): void => {
    filled[c] = level;
    next[c] = head[level]!;
    head[level] = c;
    queued[c] = 1;
  };
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const c = j * n + i;
      if (i === 0 || j === 0 || i === n - 1 || j === n - 1 || q[c] === 0) push(c, q[c]!);
    }
  }
  let popped = 0;
  for (let level = 0; level <= qMax; level++) {
    while (head[level]! !== -1) {
      const c = head[level]!;
      head[level] = next[c]!;
      popIx[c] = popped;
      order[popped++] = c;
      const ci = c % n;
      const cj = (c - ci) / n;
      for (let k = 0; k < 8; k++) {
        const i = ci + DX[k]!;
        const j = cj + DZ[k]!;
        if (i < 0 || j < 0 || i >= n || j >= n) continue;
        const nb = j * n + i;
        if (queued[nb]) continue;
        push(nb, Math.max(q[nb]!, level));
      }
    }
  }
  // Routing: MULTIPLE flow directions (Holmgren 1994) over the neighbours popped
  // BEFORE this texel - share_k ~ (drop_k / dist_k)^4. Single-direction D8 drew a
  // hatch of parallel 1-texel lines down every planar slope (each texel picks the
  // same grid direction); MFD spreads flow on a plane and concentrates it where
  // the ground converges, which is what a gully is. On a filled flat (every drop 0)
  // the texel falls back to its earliest-popped neighbour, so pits still drain.
  // Donors are always popped after their receivers, so one reverse sweep of the
  // pop order sums every catchment.
  const acc = new Float32Array(N).fill(1);
  const w = new Float64Array(8);
  for (let k = N - 1; k >= 0; k--) {
    const c = order[k]!;
    const ci = c % n;
    const cj = (c - ci) / n;
    const me = popIx[c]!;
    let sum = 0;
    let first = -1;
    let firstPop = N;
    for (let d = 0; d < 8; d++) {
      w[d] = 0;
      const i = ci + DX[d]!;
      const j = cj + DZ[d]!;
      if (i < 0 || j < 0 || i >= n || j >= n) continue;
      const nb = j * n + i;
      const p = popIx[nb]!;
      if (p >= me) continue;
      if (p < firstPop) {
        firstPop = p;
        first = nb;
      }
      const drop = (filled[c]! - filled[nb]!) * INV_DIST[d]!;
      if (drop > 0) {
        // p = 4 (Holmgren's mid range): p 1.5 smeared the gully heads into fans,
        // single-direction D8 drew the hatch. Two multiplies, no pow, on 8 M taps.
        const d2 = drop * drop;
        w[d] = d2 * d2;
        sum += w[d]!;
      }
    }
    const a = acc[c]!;
    if (sum > 0) {
      for (let d = 0; d < 8; d++) {
        if (w[d]! > 0) acc[(cj + DZ[d]!) * n + ci + DX[d]!]! += (a * w[d]!) / sum;
      }
    } else if (first >= 0) acc[first]! += a;
  }
  const lo = Math.log2(t.minCells);
  const span = Math.max(1e-6, Math.log2(t.fullCells) - lo);
  let out: Float32Array = new Float32Array(N);
  for (let c = 0; c < N; c++) {
    if (q[c] === 0) continue; // the sea is not a channel
    const s = (Math.log2(acc[c]!) - lo) / span;
    out[c] = s <= 0 ? 0 : s >= 1 ? 1 : s;
  }
  for (let p = 0; p < t.blurPasses; p++) out = blur3(out, n, q);
  return out;
}

/** One 3x3 MAX-then-mean widen: a 1-texel D8 line becomes a soft strip about a
 * texel wider each pass, and the sea stays 0. Max keeps a thin channel from being
 * averaged away; the mean softens the strip's edge. */
function blur3(src: Float32Array, n: number, q: Int32Array): Float32Array {
  const out = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const c = j * n + i;
      if (q[c] === 0) continue;
      let sum = 0;
      let mx = 0;
      let cnt = 0;
      for (let dj = -1; dj <= 1; dj++) {
        const jj = j + dj;
        if (jj < 0 || jj >= n) continue;
        for (let di = -1; di <= 1; di++) {
          const ii = i + di;
          if (ii < 0 || ii >= n) continue;
          const v = src[jj * n + ii]!;
          sum += v;
          cnt++;
          if (v > mx) mx = v;
        }
      }
      out[c] = 0.5 * mx + (0.5 * sum) / cnt;
    }
  }
  return out;
}

/** The carve weight per texel: drainage x the slope gate (the survey's own slope,
 * central differences of level 0, clamped at the edge) x the shore gate (`carveFootM`
 * on the texel's surveyed height above `seaLevelM`). Same texel layout as
 * `buildDrainage`, so one bilinear reader serves both. */
export function buildGullyWeight(
  drain: Float32Array,
  level0M: Float32Array,
  n: number,
  cellM: number,
  seaLevelM: number,
  t: Pick<DrainageTuning, 'carveSlopeDeg' | 'carveFootM'>
): Float32Array {
  const out = new Float32Array(n * n);
  const [s0, s1] = t.carveSlopeDeg;
  const [f0, f1] = t.carveFootM;
  const ramp = (v: number, a: number, b: number): number => {
    const u = Math.min(1, Math.max(0, (v - a) / Math.max(1e-6, b - a)));
    return u * u * (3 - 2 * u);
  };
  const inv = 1 / (2 * cellM);
  for (let j = 0; j < n; j++) {
    const jm = Math.max(0, j - 1) * n;
    const jp = Math.min(n - 1, j + 1) * n;
    for (let i = 0; i < n; i++) {
      const c = j * n + i;
      const d = drain[c]!;
      if (d <= 0) continue;
      const gx = (level0M[j * n + Math.min(n - 1, i + 1)]! - level0M[j * n + Math.max(0, i - 1)]!) * inv;
      const gz = (level0M[jp + i]! - level0M[jm + i]!) * inv;
      const deg = (Math.atan(Math.hypot(gx, gz)) * 180) / Math.PI;
      out[c] = d * ramp(deg, s0, s1) * ramp(level0M[c]! - seaLevelM, f0, f1);
    }
  }
  return out;
}
