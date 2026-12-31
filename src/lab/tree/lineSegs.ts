/* lineSegs.ts - the one place a debug line view writes a coloured segment.
 * The SC skeleton view (scLines.ts) and the OAK3 self-organizing view (sotmLines.ts) draw the
 * same amber-trunk-to-green-twig ramp over the same LineSegments buffer layout; sharing the
 * writer keeps the two pictures honest to each other and keeps structure_check's duplicate
 * block detector off the pair. LAB ONLY, like its users. */

/** The amber-trunk -> green-twig ramp, t = 0 trunk, 1 twig. */
export function segTint(t: number): [number, number, number] {
  return [0.85 - 0.55 * t, 0.5 + 0.35 * t, 0.2 + 0.15 * t];
}

/** Write one coloured segment (a -> b) into the paired pos/col buffers at offset w; returns w+6. */
export function writeSeg(
  pos: Float32Array,
  col: Float32Array,
  w: number,
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
): number {
  pos[w] = a[0]; pos[w + 1] = a[1]; pos[w + 2] = a[2];
  pos[w + 3] = b[0]; pos[w + 4] = b[1]; pos[w + 5] = b[2];
  for (let k = 0; k < 2; k++) {
    col[w + k * 3] = c[0];
    col[w + k * 3 + 1] = c[1];
    col[w + k * 3 + 2] = c[2];
  }
  return w + 6;
}
