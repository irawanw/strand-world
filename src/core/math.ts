/* math.ts - scalar helpers shared by every system. Pure, no imports. */

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Hermite smoothstep, clamped outside [edge0, edge1]. */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Linear map from [in0,in1] to [out0,out1]; no clamping of the result. */
export function remap(x: number, in0: number, in1: number, out0: number, out1: number): number {
  return lerp(out0, out1, (x - in0) / (in1 - in0));
}

/** Wrap any radian value to (-PI, PI]. */
export function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

/** Keep a world coordinate inside the playfield (P1.5b): the world edge is a
 * floating cliff, so cameras/players clamp `marginM` short of it. */
export function clampToWorld(v: number, halfM: number, marginM: number): number {
  return clamp(v, -halfM + marginM, halfM - marginM);
}
