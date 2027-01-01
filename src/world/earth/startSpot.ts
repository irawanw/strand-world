/* startSpot.ts - where a player arrives at a place nobody has scouted.
 * Purpose: a gentle, dry, low spot near the asked point, facing the best skyline.
 * Inputs: heightAt (metres, the sea at 0). Outputs: { x, z, yaw } or null when the window is all water.
 * Invariants: pure and deterministic; searches outward, so the spot stays near the asked point.
 * How to change safely: yaw follows three.js (forward = -sin yaw, -cos yaw). */
export interface StartSpot { readonly x: number; readonly z: number; readonly yaw: number }
type HeightAt = (x: number, z: number) => number;

/** Ground counts as high from `highM` above the lowest land within `lowWithinM`: a plateau is no mountain top. */
const HIGH = { highM: 250, lowWithinM: 3000 };
/** Search: circles `stepOut` apart up to `searchTo`, metres; dry ground starts at `dryM`. */
const S = { stepOut: 150, searchTo: 6900, dryM: 5, slopeTapM: 25, gentle: 0.1 };

function steepness(h: HeightAt, x: number, z: number): number {
  const d = S.slopeTapM;
  return Math.hypot(h(x + d, z) - h(x - d, z), h(x, z + d) - h(x, z - d)) / (2 * d);
}

/** The heading with the highest skyline between 1 and 6 km that nothing close hides. */
function skylineYaw(h: HeightAt, x: number, z: number): number {
  const eye = h(x, z) + 1.7;
  let best = -Infinity, yaw = 0;
  for (let k = 0; k < 32; k++) {
    const a = (k / 32) * 2 * Math.PI, dx = -Math.sin(a), dz = -Math.cos(a);
    const rise = (from: number, to: number, step: number): number => {
      let m = -1;
      for (let d = from; d <= to; d += step) m = Math.max(m, (h(x + dx * d, z + dz * d) - eye) / d);
      return m;
    };
    const score = Math.min(0.35, rise(1000, 6000, 250)) - 2 * Math.max(0, rise(30, 400, 40));
    if (score > best) { best = score; yaw = a; }
  }
  return yaw;
}

export function findStart(h: HeightAt): StartSpot | null {
  let best: { x: number; z: number; cost: number } | null = null, low = Infinity;
  for (let r = 0; r <= HIGH.lowWithinM; r += 500) for (let k = 0; k < 16; k++) {
    const a = (k / 16) * 2 * Math.PI, y = h(r * Math.cos(a), r * Math.sin(a));
    if (y >= S.dryM) low = Math.min(low, y);
  }
  if (low === Infinity) low = 0;
  for (let r = 0; r <= S.searchTo; r += S.stepOut) {
    // a farther spot must be clearly better: once the ring alone costs more, the search is over
    if (best && r / 1500 > best.cost) break;
    const n = Math.max(1, Math.round((2 * Math.PI * r) / S.stepOut));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * 2 * Math.PI, x = r * Math.cos(a), z = r * Math.sin(a), y = h(x, z);
      if (y < S.dryM) continue;
      const cost = r / 1500 + Math.max(0, steepness(h, x, z) - S.gentle) * 12 + Math.max(0, y - low - HIGH.highM) / 150;
      if (!best || cost < best.cost) best = { x, z, cost };
    }
  }
  return best && { x: best.x, z: best.z, yaw: skylineYaw(h, best.x, best.z) };
}
