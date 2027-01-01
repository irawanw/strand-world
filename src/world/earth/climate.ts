/* climate.ts - how high the height bands of the ground reach at a latitude.
 * Purpose: the splat's rows (snow, turf, scree) name heights of the home country. Elsewhere the same bands
 *   stretch so that snow starts at the place's own snow line: one number per journey, no second rule table.
 * Inputs: latitude, the lowland height the ground was lowered by. Outputs: snowLineM, bandScaleFor, bandHeight.
 * Invariants: pure. Below FROM_M nothing stretches, so beaches keep their height; scale 1 changes no value.
 * How to change safely: HOME_SNOW_M is the snow row's height in config/materials.ts. */
const HOME_SNOW_M = 1200, FROM_M = 60;
/** Height of lasting snow by distance from the equator: degrees, metres. */
const LINE: readonly (readonly [number, number])[] = [
  [0, 4800], [15, 5300], [25, 5500], [35, 4200], [46, 2900], [55, 1200], [60, 1200], [70, 700], [80, 200], [90, 0]
];

export function snowLineM(lat: number): number {
  const a = Math.min(90, Math.abs(lat)), i = LINE.findIndex(([d]) => d >= a);
  if (i <= 0) return LINE[0]![1];
  const [d0, h0] = LINE[i - 1]!, [d1, h1] = LINE[i]!;
  return h0 + ((h1 - h0) * (a - d0)) / (d1 - d0);
}
/** How much a height counts in the home country's bands; `baseM`: what the game's heights were lowered by. */
export const bandScaleFor = (lat: number, baseM: number): number =>
  (HOME_SNOW_M - FROM_M) / (Math.max(300, snowLineM(lat) - baseM) - FROM_M);
export const bandHeight = (h: number, scale: number): number => h <= FROM_M || scale === 1 ? h : FROM_M + (h - FROM_M) * scale;
export const BAND_FROM_M = FROM_M;
