/* wrap.ts - world maps that repeat, so one texture can follow the player for ever.
 * Purpose: a map of `size` metres read as `xz / size + 0.5` with a repeating sampler always holds the
 *   square around the player, if each texel stores the copy of its world point nearest to the map's centre.
 * Outputs: wrapAxis (texel -> world coordinate), wrapCentre (centre a map should have for a player).
 * Invariants: moving the centre changes only the texels that left the square; the rest keep their value.
 * How to change safely: the texture must use RepeatWrapping, the shader stays untouched. */

/** World coordinate of every texel along one axis (texel centres), the copy nearest to `centre`. */
export function wrapAxis(n: number, size: number, centre: number): Float64Array {
  return Float64Array.from({ length: n }, (_, i) => {
    const w = -size / 2 + ((i + 0.5) * size) / n;
    return w + size * Math.round((centre - w) / size);
  });
}

/** Map centres sit on this lattice, metres. */
const LATTICE_M = 1024;
/** The present centre while the player is within one lattice step of it, else the nearest lattice point. */
export function wrapCentre(now: readonly [number, number], x: number, z: number): readonly [number, number] {
  if (Math.max(Math.abs(x - now[0]), Math.abs(z - now[1])) <= LATTICE_M) return now;
  return [Math.round(x / LATTICE_M) * LATTICE_M, Math.round(z / LATTICE_M) * LATTICE_M];
}
