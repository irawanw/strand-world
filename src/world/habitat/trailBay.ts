/** The path border's wander, on the CPU, as the exact twin of `shaders/lib/trailBay.glsl`.
 *
 * Why this exists (planner 13:32, F3f step 2): the bay that decides where the dirt bays
 * out into the sward used to be GPU-only. The sward kill and the forb gate answer from the
 * smooth half width in `world/habitat/trail.ts`, so every stretch where the drawn border
 * left the smooth corridor was grass the paint could not reach - a green wedge inside the
 * path, which the user has rejected three times. The fix is one formula in two languages.
 *
 * `hash12` here mirrors `shaders/lib/hash.glsl` EXACTLY: that hash is integer arithmetic
 * (`Math.imul` and `>>>` reproduce GLSL ES uint32 wrap for wrap), not a `sin` hash, so the
 * two sides agree bit for bit and the agreement test in `trailBay.test.ts` is a real one.
 *
 * Invariants: pure function of (along-distance, side, config); output in -1..1; the same
 * config numbers drive both sides, so changing one changes the border and the kill together.
 * How to change safely: edit this file, `shaders/lib/trailBay.glsl` and the test in one
 * commit; the test compares this function against a literal transcription of the GLSL.
 */

/** the config the bay needs, all metres/ratios from `config/habitat/compositions/*Trail.ts` */
export interface TrailBayConfig {
  /** the along-path wavelength of the longest octave, metres (`pathWavelengthM`) */
  readonly wavelengthM: number;
  /** how far the border may move at full strength, metres (`bayM`) */
  readonly bayM: number;
  /** the lattice shift between the two banks, metres (`baySeedM`) */
  readonly seedM: number;
  /** the second octave's lattice is this many times finer (`bayOct2Ratio`) */
  readonly oct2Ratio: number;
  /** the slow noise's cell that scales the amplitude, metres (`bayAmpScaleM`) */
  readonly ampScaleM: number;
  /** the share of `bayM` the straightest stretch keeps (`bayAmpMinFrac`) */
  readonly ampMinFrac: number;
  /** F3g: the share of the INWARD wander this border keeps (`bayNarrowK`) */
  readonly narrowK: number;
}

const UINT_MASK = 0xffff;
const UINT_MAX = 4294967295; // 2^32 - 1, the divisor that turns a uint into [0,1]

/** mirror of `hashMix(uvec2).x` in lib/hash.glsl - uint32 arithmetic, wrap for wrap */
function hashMixX(cx: number, cy: number): number {
  // Only the x component is needed: hash12 is hash22(p).x, and the y branch of the GLSL
  // hash feeds hash22's second output, which the trail never reads.
  let x = (Math.imul(cx, 1664525) + 1013904223 + Math.imul(cy, 31)) >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b) >>> 0;
  x ^= x >>> 16;
  return x >>> 0;
}

/** mirror of `hash12(vec2)` in lib/hash.glsl: [0,1] for one lattice cell */
export function hash12(x: number, y: number): number {
  return hashMixX(Math.floor(x) & UINT_MASK, Math.floor(y) & UINT_MASK) / UINT_MAX;
}

/** mirror of `trailWave1(float)`: smooth value noise ALONG the path, -1..1 */
export function trailWave1(u: number): number {
  const a = Math.floor(u);
  const f = u - a;
  const t = f * f * (3 - 2 * f); // smoothstep(0, 1, f)
  const v = hash12(a, 0) + (hash12(a + 1, 0) - hash12(a, 0)) * t;
  return v + v - 1;
}

/** mirror of `trailBay1(alongM, side)`: the border's wander at one along-distance.
 * Two octaves whose lattice scales are incommensurate (they share no period), and a
 * slower noise that decides how far THIS stretch may wander, so some stretches run
 * straight and others bay out. `side` (+1 / -1) shifts the lattice, which is what makes
 * the two banks separate noise instead of the same scallop copied to both sides. */
export function trailBayAt(alongM: number, side: number, cfg: TrailBayConfig): number {
  const a = (alongM + side * cfg.seedM) / Math.max(cfg.wavelengthM, 1e-3);
  const n = trailWave1(a) + 0.5 * trailWave1(a * cfg.oct2Ratio);
  const amp = cfg.ampMinFrac + (1 - cfg.ampMinFrac) * (0.5 + 0.5 * trailWave1(alongM / Math.max(cfg.ampScaleM, 1e-3)));
  return n * amp * 0.5;
}

/** how much to add to ONE border radius at this along-distance, metres. The bay moves
 * the two radii, never the axis, so the centre line of the path stays where the shape
 * put it (planner 13:32: "independent per bank but WITHOUT moving the centre line"). */
export function trailBayRadiusM(alongM: number, side: number, cfg: TrailBayConfig): number {
  const b = cfg.bayM * trailBayAt(alongM, side, cfg);
  // F3g (planner 13:51): the inward half keeps only `narrowK` of itself - a symmetric bay
  // pinches as much as it widens and the strip read ~40 % narrower at the c1 3x crop.
  // GLSL writes this as `b * mix(k, 1.0, step(0.0, b))`; both branches meet at 0.
  return b >= 0 ? b : b * cfg.narrowK;
}

/** the six numbers, taken from the composition's trail STYLE so the GPU uniform fill and
 * the CPU shape read ONE source (planner 13:32: "one formula, config numbers"). */
export function trailBayFromStyle(s: {
  readonly pathWavelengthM: number;
  readonly bayM: number;
  readonly baySeedM: number;
  readonly bayOct2Ratio: number;
  readonly bayAmpScaleM: number;
  readonly bayAmpMinFrac: number;
  readonly bayNarrowK: number;
}): TrailBayConfig {
  return {
    wavelengthM: s.pathWavelengthM,
    bayM: s.bayM,
    seedM: s.baySeedM,
    oct2Ratio: s.bayOct2Ratio,
    ampScaleM: s.bayAmpScaleM,
    ampMinFrac: s.bayAmpMinFrac,
    narrowK: s.bayNarrowK,
  };
}

/** metres along the polyline to the point `t` on segment `seg` - the same `along` the
 * shader phases its bays and ruts on. Recomputed per call: a plot path is a dozen points
 * and the caller already scans the whole polyline. */
export function trailBayAlongM(points: readonly number[], seg: number, t: number): number {
  let run = 0;
  for (let i = 0; i + 3 < points.length; i += 2) {
    const ax = points[i]!;
    const az = points[i + 1]!;
    const len = Math.hypot(points[i + 2]! - ax, points[i + 3]! - az);
    if (i === seg * 2) return run + len * t;
    run += len;
  }
  return run;
}

/** The bay for the bank (x,z) stands on, on a shape that may carry no bay at all (0 then,
 * so a composition that says nothing is unchanged). Structural param: this file must not
 * import trail.ts, which imports it. */
export function trailBayRadiusAtM(
  shape: { readonly points: readonly number[]; readonly bay?: TrailBayConfig },
  x: number,
  z: number,
  seg: number,
  t: number
): number {
  const bay = shape.bay;
  if (!bay || bay.bayM <= 0) return 0;
  const i = seg * 2;
  const ax = shape.points[i] ?? 0;
  const az = shape.points[i + 1] ?? 0;
  const ex = (shape.points[i + 2] ?? ax) - ax;
  const ez = (shape.points[i + 3] ?? az) - az;
  const side = ex * (z - az) - ez * (x - ax) >= 0 ? 1 : -1;
  // F3m (planner 16:10): THIS is the answer to the probe. The old `Math.max(0, ...)` let the
  // CPU corridor widen with an OUTWARD bay but never narrow with an inward one, while GLSL
  // (`trailBay.glsl`, mirrored by `trailBayRadiusM` line 87) keeps `narrowK` of the inward
  // half. So on every inward bay the CPU scatter kept grass the GPU border had already
  // claimed - the dark-green bare patches and the olive streaks just outside the dirt at c1.
  // F3l made the PAINT answer the same border as the kill, so CPU and GPU must now be ONE
  // number; `trailBayRadiusM` is that mirror, returned untouched. Width is safe: the paint
  // narrows exactly where the kill narrows. The 65 % measurement behind the old clamp was
  // taken while the paint still rode `core`, which F3l replaced.
  return trailBayRadiusM(trailBayAlongM(shape.points, seg, t), side, bay);
}
