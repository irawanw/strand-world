/* nearBoost.ts - the `?gNear=1` near-band boost arm (docs/G7_GRASS_DENSE.md near work).
 * The worm camera's <8 m band reads as sparse short straws over olive soil while
 * refs 02-03 show a tall closed sward (g7_near_ref_A_E.png).
 * The arm boosts taller/wider blades NEAR THE CAMERA (a vertex-shader taper,
 * uNearBoost) and runs WITHOUT the ground shell: a tiled POM carpet under the
 * blades reads copy-paste and a 25 m blade cut lamp-lights the far grass; the
 * plain blade dissolve carries the field to full farM.
 * Inputs: none (pure tunables). Output: NEAR_V1 inside GrassConfig.nearBoost.
 * Units: multipliers; taper in metres. Invariant: with the flag
 * off the uniform stays (1,1,0,1) - the vertex-shader identity - and no field
 * here is read, so the flags-off build is byte-identical.
 * Why a VS taper and not a data-side scale: the CPU-side v1 (all near-tier
 * blades x1.35/1.28/1.5) measured +9.2 ms main at the worm cam ref01 (real
 * bench g7dN1/N2) - overdraw on blades 10-16 m away, which cover few pixels
 * but many triangles. The taper boosts only blades inside taperNear..taperFar
 * of the camera, where the look must live; growth across the band is gradual
 * (no tier pop), and hashes/instances are untouched (determinism kept).
 * How to change safely: keep the boosted screen area inside the headroom the
 * real bench shows (ref01 is fill-bound: every extra near pixel is main-ms);
 * never re-add a ground-shell band here - ground paint is the floor's job. */
export interface NearBoost {
  /** multiplier on blade height inside the taper (uNearBoost.x) */
  heightK: number;
  /** multiplier on blade width inside the taper (uNearBoost.y) */
  widthK: number;
  /** taper: full boost up to this distance, gone at taperFarM (z,w) */
  taperNearM: number;
  taperFarM: number;
  /** straw-population kill inside the taper (uNearStraw): 1 = the near band
   * is pure green leaf mass (refs), 0 = the field's own dry mix everywhere. */
  strawKill: number;
  /** edge-on width boost (uEdgeWidthK): how square the blade's width axis sits
   * to the line from the camera to the blade is clamped to this before dividing
   * the width (camera position only, so turning never resizes it): a blade seen
   * at grazing angle thickens up to 1/this x instead of rasterizing as a
   * sub-pixel dotted hairline (the grazing-angle streaks). 0 = OFF (identity); the
   * bladeFrame yaw trick (uFaceYawBlend) only covers grass beyond 6 m, this
   * is its twin for the near band and for the kinds it never yaws. */
  edgeWidthK: number;
}

/** v4: v3 (1.6/1.5/16, kill 1.0) read as a CORNFIELD at the near camera
 * user_g5 - height is the wrong coverage lever (the refs' sward is 0.4-1.0 m
 * and CLOSED, i.e. wide, not tall), and full straw kill flattened the colour
 * (refs keep ~15 % dry heads). v4: width does the filling, height stays within
 * the reference band, straw is pulled to ~30 % inside the taper. */
export const NEAR_V1: NearBoost = {
  heightK: 1.45,
  widthK: 1.55,
  taperNearM: 4,
  taperFarM: 14,
  strawKill: 0.7,
  edgeWidthK: 0.3
};
