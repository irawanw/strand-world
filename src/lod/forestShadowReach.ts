/* forestShadowReach.ts - the distances of the SI forest's own sun shadow (SCALE_ARCHITECTURE 4.4:
 * distances live in src/lod/). Map sizes and bias: config/forestShadow.ts.
 * Readers: rtlab/si/forestSunPass.ts (near map placement, far map fit). Query overrides read once
 * at boot. See docs/TUNING.md "Forest shadow". */
import { urlParam } from '../core/urlQuery';

const posNum = (key: string, fallback: number): number => {
  const raw = urlParam(key);
  const v = Number(raw);
  return raw !== null && Number.isFinite(v) && v > 0 ? v : fallback;
};

export const FOREST_SHADOW_REACH_V1 = {
  /** Near map half-width, m. Higher = sharp shadows reach further from the camera but each texel
   * grows (texel = 2 * nearHalfM / nearMapPx). Range 60-250. Query ?fsunNearM=. */
  nearHalfM: posNum('fsunNearM', 120),
  /** Margin around the forest box in the far map, m, across and along the sun. Lower = edge trees
   * may fall into the far map's faded rim. Range 5-50. */
  farFitMarginM: 20,
} as const;
