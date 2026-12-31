/* pixelRule.ts - OAK3-LOD L1: compute the level distances from the pixel rule, never by hand.
 *
 * Purpose: a detail of size s is invisible (< 1 px) beyond d = s / pixelSize(d). With a live
 * fov and screen height this moves the bands automatically for 4K or a zoom. The hard rule
 * says a level starts fading when its detail is ~1.5 px and has finished by 1 px,
 * so every edge is a BAND, not a distance. The fade may never be shorter than 1.5 s.
 * Inputs: a row of detail sizes (metres) + fov (deg) + screen height (px).
 * Outputs: the three fade bands LOD0/1, LOD1/2, LOD2/3 as {startM, endM}.
 * Invariants: startM < endM and the bands are ordered; no tuned magic numbers in code.
 * How to change safely: edit a species row's `lod` block, not this file. */
export interface PixelRuleRow {
  /** smallest detail worth drawing: a leaf lobe / vein. */
  readonly lobeM: number;
  /** a single blade. */
  readonly leafM: number;
  /** one shoot's rosette cluster. */
  readonly clusterM: number;
  /** a crown clump (always visible: its band is far beyond any camera). */
  readonly clumpM: number;
  /** minimum slow-fade time, seconds (user rule: never < 1.5). */
  readonly fadeS: number;
  /** hysteresis margin as a fraction of the edge distance (Godot: +/- 10 %). */
  readonly hysteresis: number;
}

export const OAK_PIXEL_RULE: PixelRuleRow = {
  lobeM: 0.01, leafM: 0.10, clusterM: 0.40, clumpM: 2.0,
  fadeS: 2.0, hysteresis: 0.1,
};

/** Metres per pixel at ONE metre of distance (so pixelSize(d) = d * this). */
export function metresPerPixelAt1M(fovDeg: number, screenH: number): number {
  return (2 * Math.tan((fovDeg * Math.PI) / 360)) / Math.max(1, screenH);
}

/** The band over which a detail of `sizeM` shrinks from 1.5 px to 1 px. */
export function detailBand(sizeM: number, fovDeg: number, screenH: number): { startM: number; endM: number } {
  const k = metresPerPixelAt1M(fovDeg, screenH);
  return { startM: sizeM / (1.5 * k), endM: sizeM / k };
}

/** LOD0/1 (lobe), LOD1/2 (blade), LOD2/3 (shoot cluster). */
export function lodBands(row: PixelRuleRow, fovDeg: number, screenH: number): Array<{ startM: number; endM: number }> {
  return [detailBand(row.lobeM, fovDeg, screenH), detailBand(row.leafM, fovDeg, screenH),
    detailBand(row.clusterM, fovDeg, screenH)];
}

/** A level's hysteresis window: switch OUT past hi, back IN before lo. */
export function edgeWindow(band: { startM: number; endM: number }, hysteresis: number): { loM: number; hiM: number } {
  return { loM: band.startM * (1 - hysteresis), hiM: band.endM * (1 + hysteresis) };
}
