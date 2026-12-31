/* nearYarrowPetal.ts - the REAL near-head yarrow floret petal (one pure module,
 * shared by the live shader's SDF and the cheap PT.16 milfoil flower).
 * The shader forbHeadYarrow.frag.glsl carves a 2-tri card with
 *   yarrowPetal(p, n, rot) =
 *     length((length(p) * vec2(cos(a), sin(a)) - vec2(0.60, 0)) * vec2(1, 0.92)) - 0.40
 * where a = mod(atan(p.y,p.x) + rot, 2pi/n) - pi/n: n FAT OVERLAPPING OVAL petals
 * around a cream button (centreFrac, NEAR_HEAD_YARROW_V1). These constants are
 * the same numbers; the cheap branch triangulates those ovals directly instead
 * of inventing a new petal shape. No three import: worker-safe. */
export const YARROW_PETAL = {
  /** oval centre radius, card-p frame (the SDF's (0.60, 0.0)) */
  centreR: 0.60,
  /** oval radial semi-axis (the SDF's 0.40) */
  radialR: 0.40,
  /** oval tangential semi-axis (0.40 / 0.92) */
  tangR: 0.40 / 0.92,
} as const;

/** Exact CPU mirror of the GLSL yarrowPetal SDF (card frame -1..1). */
export function yarrowPetalSdf(px: number, py: number, n: number, rot: number): number {
  const r = Math.hypot(px, py);
  const seg = (Math.PI * 2) / n;
  let a = Math.atan2(py, px) + rot;
  a = (((a % seg) + seg) % seg) - 0.5 * seg;
  const qx = r * Math.cos(a) - YARROW_PETAL.centreR;
  const qy = r * Math.sin(a) * 0.92;
  return Math.hypot(qx, qy) - YARROW_PETAL.radialR;
}

/** One petal's boundary in the floret's own plane, in petal-radius units
 * (petal centre (centreR,0), ellipse radialR x tangR): 5 outline points
 * ordered round the oval (inner base, +tangent side, two rounded outer-tip
 * points, -tangent side) = a 3-triangle fan from the base. */
export function yarrowPetalOutline(): readonly (readonly [number, number])[] {
  const { centreR: c, radialR: a, tangR: b } = YARROW_PETAL;
  const tip = 0.34;
  return [
    [c - a, 0],
    [c, b],
    [c + a * Math.cos(tip) * 0.97, b * Math.sin(tip) * 0.92],
    [c + a * Math.cos(tip) * 0.97, -b * Math.sin(tip) * 0.92],
    [c, -b],
  ];
}

/** The shader's hash (lib/hash.glsl) on one number, so CPU and GPU agree. */
export function hash1(k: number): number {
  const s = Math.sin(k * 12.9898) * 43758.5453;
  return s - Math.floor(s);
}
