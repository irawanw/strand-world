/* waterMesh.ts - the sea's geometry and the shallow-water energy model: the
 * camera-centred polar grid ported from third_party/ultra-water/OceanSurface.ts,
 * the CPU-baked depth window the wave damp reads, and the damp itself.
 * Purpose: one number (`angular`) sets the vertices per ring AND the band-limit
 * pitch, because the geometry and the wave resolution are derived from the same
 * value; the half-density grid is `angular / 2`. URL `?angular=` overrides it
 * for a bench A/B (core/config.ts).
 * Units: metres. How to change safely: `cullRangeM`/`edgeKeepM` are the two
 * tests in `render/water/seaPassRunner.ts` + waterSurface - the mesh may only
 * vanish when BOTH say no water is near; `waveOuterM` publishes `uTailStep` to
 * the band-limit, so the far sea is never shaded with waves finer than the
 * grid carrying them. */

export interface SeaGridTuning {
  /** Camera height (m) past which the HALF-density grid is used. Above this the
   * waves are sub-pixel, so the vertex budget belongs near the waterline. */
  coarseFromM: number;
  /** `uGridScale = max(1, cameraHeight / ringScaleM)`: the ring radii grow with the
   * camera height, so a camera 40 m up does not spend its innermost rings on ripples
   * finer than a pixel. Metres of camera height per unit of scale. */
  ringScaleM: number;
  /** Vertices per ring at full density. The triangle count is ~2 * rings * angular:
   * 384 gives ~383 k triangles, 256 ~255 k, 192 ~191 k. We ship 256: the A/B on the
   * 3060 shot `sea_level` at 256 (93.4 fps) and 384 (88.8 fps) and the far sea shows
   * no extra faceting at 256, which was the condition set for shipping the cheaper
   * grid. */
  angular: number;
  /** Hide the sea MESH when no water cell lies within this radius. The grid is a
   * camera-centred plane with a 60 km skirt, so inland it still drew 182 k triangles
   * and the heaviest fragment shader in the project, depth-rejected under the ground.
   * The test is `worldDepth.hasWaterNear`, exact to one 32 m cell - and it is only half
   * the answer, see `edgeKeepM`. */
  cullRangeM: number;
  /** Keep the sea MESH while the camera is within this of the WORLD BORDER. Past
   * the border there is no terrain either, so the plane at `seaLevelM` is the horizon
   * itself - culling it by coast distance alone would open a hole in the
   * `terrain_edge` pose (1 900 m inside the border, water 1.5-3 km away). The number
   * is the fog range: past it the border and the water beyond it are the sky colour
   * anyway, so the rule costs nothing where it does not matter. Not a ring distance:
   * it follows the fog, not the detail ring. */
  edgeKeepM: number;
  /** Radius (m) where the fine ring ladder stops and a coarse geometric tail carries
   * the grid to `OUTER`. The ladder's ratio q = 1 + 2*PI/angular is what keeps cells
   * square, so the rings out to 3 km cost ~40% of the grid's triangles for waves that
   * are sub-pixel there. `uTailStep` publishes the tail's pitch to the band-limit so
   * the far sea can never be shaded with waves finer than the grid carrying them. */
  waveOuterM: number;
}

/** The CPU-baked depth window that feeds `cascadeDamp`
 * (world/depth/depthField.ts, workers/depthJob.ts, render/water/depthMap.ts). */
export interface SeaDepthTuning {
  /** Texel edge of the square window. 256 is one float per texel = 256 kB of float16
   * on the GPU and ~50 ms of noise evaluation off-thread. */
  texelN: number;
  /** Window edge length, metres. It must cover the water the camera can judge for
   * energy loss (a few hundred metres) with room to spare either side. */
  extentM: number;
  /** Camera move (m) past the baked centre that re-bakes. Must stay well under
   * `extentM / 2`, or a fast camera reaches the edge of the stale window and the
   * damp pops. */
  rebakeM: number;
}

/** The shallow-water energy loss (ultra-water's `uWaveDamp`, values kept as the
 * reference ships them). */
export interface WaveDampTuning {
  /** Depth (m) at which the long swell exists at full strength. Below it the swell
   * is being replaced by shore waves, which the shore train draws; until then the
   * shallows are simply calmer, which is the honest half of the physics. */
  swellFullDepthM: number;
  /** Chop strength left in the shallows (at 0 m depth), ramping to 1 by 10 m. */
  chopShallow: number;
}
