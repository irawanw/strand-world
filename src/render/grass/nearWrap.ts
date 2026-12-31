/**
 * nearWrap.ts - the wrapped near-lattice math.
 *
 * Purpose: the near-grass lattice (render/grass/nearGrassSystem.ts) holds a
 * FIXED number of slots over a square window of edge `w` that follows the
 * camera. Each slot owns a FIXED world coordinate `o` (its lattice point);
 * what the GPU draws is the copy of that point inside the current window:
 *
 *     world = winMin + mod(o - winMin, w),  winMin = cam - w / 2
 *
 * Properties (all pinned by nearWrap.test.ts):
 *  a. every drawn point lies inside the window, i.e. within +-w/2 of the
 *     camera, for every camera position and every lattice offset;
 *  b. while a slot does NOT wrap, its drawn world position is exactly its
 *     fixed coordinate `o` - blades are planted in the world, they do not ride
 *     along with the camera;
 *  c. a slot can only teleport when its fixed coordinate leaves the window,
 *     i.e. at distance >= w/2 from the camera. The shader's vKeep dissolve
 *     ends at `farM`, so the config invariant is  farM <= windowM / 2: a slot
 *     that wraps is always invisible at the wrap. (The brief's "d >= farM +
 *     fadeM" is the same statement in the other convention - grass.vert.glsl
 *     fades over [farM - fadeM, farM] and is invisible AT farM, and a square
 *     window can never wrap at farM + fadeM = 6 m > w/2 = 4.8 m.)
 *
 * Inputs: camera coordinate, window edge, the slot's fixed coordinate.
 * Outputs: the drawn world coordinate.
 *
 * How to change safely: the shader (shaders/grass.vert.glsl, `#ifdef NEAR`
 * placement) must stay the exact same formula; if the window ever becomes
 * non-square or off-centred, update both and re-run the three tests.
 */

/** West/north edge of the window for one camera coordinate. */
export function winMinFor(cam: number, w: number): number {
  return cam - w / 2;
}

/** The drawn world coordinate of the fixed lattice point `o` in the window
 * whose west/north edge is `winMin`, edge `w`. Result is in
 * [winMin, winMin + w). */
export function wrapWorld(o: number, winMin: number, w: number): number {
  return winMin + mod(o - winMin, w);
}

/** Distance from the camera at which a slot at fixed coordinate `o` would
 * teleport: the first axis-edge crossing as the camera walks along one axis
 * from `o`. The MINIMUM over a walk is w/2 (walking straight out along an
 * axis); the test uses the window-corner bound. */
export function wrapDistance(o: number, cam: number, w: number): number {
  const d = Math.abs(o - cam);
  // The slot wraps when |o - cam| exceeds w/2; distance travelled to get
  // there from where it is now:
  return Math.max(0, w / 2 - d);
}

/** Positive modulo (JS % keeps the sign of the dividend). */
export function mod(a: number, m: number): number {
  return ((a % m) + m) % m;
}
