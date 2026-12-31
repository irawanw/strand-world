/* vegAa.ts - FLY CP12-A: impostor coverage anti-aliasing by mip size; CP12-C:
 * mesh <-> impostor switch radius from on-screen crown pixels (ptMeshMinPx).
 * The blend impostor's cut is Golus "Anti-aliased Alpha Test" (sharp alpha-to-coverage)
 * at every mip on the A2C path. That is right for the near mips, but at a 3-6 px tree the
 * lod is ~5-7 (a 4x4-texel view) and sharpening turns the averaged crown back into binary
 * pixels that reshuffle on every sub-pixel move. Over this mip band the coverage cut
 * crossfades to the coverage-preserving soft value `clamp(accA / (2 * cut), 0, 1)`
 * (Castano), so the mip's mean alpha paints as coverage instead of 0/1. The Bayer path
 * (no MSAA) is unchanged.
 * Measurements behind the numbers: planner 12.1 baseline, live b8c6a1fd, flyA 1278x700:
 * far moving pop>20 15.8%, mid 17.3%, still speck 17-18%; ?impLodBias=2 no change -> the
 * coverage decision is the owner, not the mip. */
export interface VegAaTuning {
  /** Mip-level band [start, full] over which the A2C cut goes from sharp (Golus) to
   *  the coverage-preserving soft value (Castano); 0..7 mip levels. */
  impSoftLod: [number, number];
  /** FLY CP12-C: crown height (m) used to convert on-screen crown px to metres. */
  ptCrownHM: number;
  /** Crown height on screen (px) where a tree hands over mesh -> impostor.
   *  meshR = crownHM * focalPx / ptMeshMinPx, focalPx = bufferH / (2 tan(fov/2)). */
  ptMeshMinPx: number;
  /** Clamp [min, max] for the computed mesh/impostor radius, metres. */
  ptMeshRadiusClampM: [number, number];
  /** Maximum mesh claims around the eye; above this meshR shrinks in steps. */
  ptClaimCap: number;
  /** Shrink/grow hysteresis step for the claim cap, metres. */
  ptClaimHystM: number;
}

export const VEG_AA_V1: VegAaTuning = {
  impSoftLod: [2.5, 4.5],
  ptCrownHM: 12,
  ptMeshMinPx: 70,
  ptMeshRadiusClampM: [40, 120],
  ptClaimCap: 220,
  ptClaimHystM: 3
};
