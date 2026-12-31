/* hashNoise.ts - deterministic hash value noise shared by the RT-lab policy
 * scene and the habitat oak sites (PT.8a).
 * Purpose: ONE copy of the hash3/vnoise/fbm triple both consumers already used,
 * so their jittered grids and forest masks cannot drift apart (the dupBlocks
 * ratchet flagged the copies; the parity is the point - same seeds, same sites).
 * Inputs: integer cell coords + a seed salt. Outputs: hash3 0..1, vnoise smooth
 * 0..1, fbm 3-octave 0..1.
 * Invariants: pure functions, no state, no Math.random; the hash constants are
 * load-bearing (rtlab policyTrees and oakSites read identical jitter from them).
 * How to change safely: never change the constants or octave schedule - every
 * seeded layout in the world moves at once. */
export function hash3(x: number, y: number, s: number): number {
  let h = Math.imul(x | 0, 0x9e3779b1) ^ Math.imul(y | 0, 0x85ebca6b) ^ Math.imul(s | 0, 0xc2b2ae35);
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

export function vnoise(x: number, z: number, s: number): number {
  const xi = Math.floor(x), zi = Math.floor(z), fx = x - xi, fz = z - zi;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash3(xi, zi, s), b = hash3(xi + 1, zi, s);
  const c = hash3(xi, zi + 1, s), d = hash3(xi + 1, zi + 1, s);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

export function fbm(x: number, z: number, s: number): number {
  let sum = 0, amp = 0.5, f = 1;
  for (let o = 0; o < 3; o++) { sum += amp * vnoise(x * f, z * f, s + o * 17); f *= 2; amp *= 0.5; }
  return sum / 0.875;
}
