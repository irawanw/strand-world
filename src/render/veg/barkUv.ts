/* OAK1-L9b: the bark uv WRAP, as a value.
 *
 * WHY THIS EXISTS. The lab draws ez-tree's scanned oak bark, and those JPEGs were cut for the
 * trunk the grower used to build: a cylinder of median radius 0.544 m, whose uv wraps a fixed
 * number of times around it. L5's root flare (and the 24-segment trunk) put the radius at the
 * ground line at 1.086 m - DOUBLE the circumference - while the uv still wraps the same number
 * of times. So every texel around the base is twice as wide in the world and the furrows, which
 * are long vertical features in the map, arrive on screen as short horizontal ticks: the bark
 * reads as fish-scale, worst exactly where `bark` looks (1.3 m, the lower trunk).
 *
 * WHAT THIS DOES. It multiplies ONE uv component of the bark vertices of the lab's own copy of
 * the tree, so the pattern wraps `factor` times as often and a furrow is again a few centimetres
 * wide rather than a third of the trunk. The component is a config value, not a guess baked into
 * code: which of uv.x / uv.y runs around the trunk is the grower's business, and the wrong one
 * makes the furrows short instead of thin, so the row is picked from a shot.
 *
 * HOW TO CHANGE SAFELY. Values live in config/oakLab.ts:OAK_LAB_BARK_UV. This touches only the
 * geometry the lab grew for itself - the shipped hero, the grove and the golden plates load a
 * different row and never call this. The leaf cards keep their own uv (they are aPart 1), so the
 * leaf sprite is untouched, and moss, which is keyed on position and the normal rather than uv,
 * does not move.
 */
import * as THREE from 'three';

/** `uv.axis` is the component that runs AROUND the trunk (the one to wrap tighter),
 * `uv.factor` how many times as often, `uv.swap` exchanges the two components first. */
export function wrapBarkUv(
  geo: THREE.BufferGeometry, part: number, row: { axis: 'x' | 'y'; factor: number; swap: boolean }
): number {
  const uvA = geo.getAttribute('uv') as THREE.BufferAttribute | undefined;
  const ap = geo.getAttribute('aPart') as THREE.BufferAttribute | undefined;
  if (!uvA || !ap) return 0;
  let moved = 0;
  for (let i = 0; i < ap.count; i++) {
    if (Math.round(ap.getX(i)!) !== part) continue;
    // The swap first: the scanned map's furrows run along one axis of the image, and the
    // trunk's uv must put THAT axis along the trunk, or every furrow lies down and the bark
    // reads as stacked scales (what l9/l9b showed after the flare re-laid the trunk).
    const a = row.swap ? uvA.getY(i)! : uvA.getX(i)!;
    const b = row.swap ? uvA.getX(i)! : uvA.getY(i)!;
    uvA.setXY(i, row.axis === 'x' ? a * row.factor : a, row.axis === 'y' ? b * row.factor : b);
    moved++;
  }
  uvA.needsUpdate = true;
  return moved;
}
