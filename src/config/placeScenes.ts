/* placeScenes.ts - DATA: the air over a famous place, as the photos that made it famous show it.
 * Purpose: high clouds, morning fog, crater smoke, light and stairs of one spot on Earth; everywhere else the game's own sky holds.
 * Inputs: none. Outputs: PLACE_SCENES (by the name in globePlaces.ts), sceneNear.
 * Units: metres east (x) and south (z) of the place's point, metres above the sea, hours of the day.
 * How to change safely: a row needs no code; fog is only ever drawn between `hours[0]` and `hours[3]`. */
import type { CloudLabFamily } from '../render/clouds/lab/cloudLabCatalog';

export interface ValleyFog {
  /** mean height of its top and half the relief of it; extinction where it is thickest, 1/m */
  readonly topY: number; readonly reliefM: number; readonly sigma: number;
  /** outline of the basin it fills, points [x, z] in order: on the walls, where land is higher than the fog */
  readonly shore: readonly (readonly [number, number])[];
  /** comes, full, starts to lift, gone */
  readonly hours: readonly [number, number, number, number];
}
export interface PlaceScene {
  readonly clouds?: { readonly family: CloudLabFamily; readonly x: number; readonly y: number; readonly z: number;
    readonly density: number; readonly shade: number; readonly glow?: number };
  readonly fog?: ValleyFog;
  /** steam over a vent: where, how high, how far its top leans, radius at the vent, extinction 1/m */
  readonly smoke?: { readonly x: number; readonly y: number; readonly z: number; readonly heightM: number;
    readonly lean: readonly [number, number]; readonly radiusM: number; readonly sigma: number };
  /** the air itself: factor on the haze, on the sun's three colours and on the fill light, the sky's own numbers, the sun's path */
  readonly air?: { readonly haze: number; readonly sun: readonly [number, number, number]; readonly fill: number;
    readonly turbidity: number; readonly rayleigh: number; readonly mie: number; readonly skyK: number; readonly latitudeDeg: number };
  /** a staircase up a slope: foot and about where the crest is, and how far a railing runs along the crest each way */
  readonly stairs?: { readonly foot: readonly [number, number]; readonly top: readonly [number, number]; readonly railM: number };
  /** trees that frame the view from the terrace: species, degrees right of its look, metres away, metres tall; no other tree and no rock within clearM */
  readonly grove?: { readonly clearM: number; readonly trees: readonly (readonly [string, number, number, number])[] };
  /** soft high cloud: share of the sky, the unit direction (x, z) it thins out towards, height of its base */
  readonly high?: { readonly share: number; readonly clearTo: readonly [number, number]; readonly y: number };
  /** a terrace to stand on where the slope is too steep: its middle, the way it looks, and how high it stands over the ground behind it */
  readonly deck?: { readonly x: number; readonly z: number; readonly yaw: number; readonly liftM: number };
}
export const PLACE_SCENES: Readonly<Record<string, PlaceScene>> = {
  'Mount Bromo, Indonesia': {
    clouds: { family: 'bank', x: -4800, y: 1700, z: 33000, density: 1, shade: 0, glow: 1.7 },
    // the whole floor of the old crater, wall to wall; in the north-east it ends on the dam over Cemoro Lawang
    fog: { topY: 2195, reliefM: 46, sigma: 0.012, hours: [3, 5, 8.3, 10.5],
      shore: [[-800, -3600], [550, -3600], [900, -3250], [4000, 500], [4650, 1150], [4450, 2550], [2450, 4200], [-450, 4950], [-2750, 3450],
        [-3850, 2100], [-3600, 900], [-5350, 800], [-5000, -350], [-3350, -700], [-2650, -2450]] },
    smoke: { x: 20, y: 2140, z: -20, heightM: 330, lean: [-210, 70], radiusM: 145, sigma: 0.035 },
    air: { haze: 0.14, sun: [1.76, 1.4, 1], fill: 1.05, turbidity: 1.2, rayleigh: 0.44, mie: 0.0005, skyK: 0.0245, latitudeDeg: -8 },
    stairs: { foot: [75, -392], top: [45, -262], railM: 55 },
    high: { share: 0.75, clearTo: [0.93, 0.36], y: 7600 },
    deck: { x: -204, z: -4226, yaw: 3.017, liftM: 3.9 },
    grove: { clearM: 24, trees: [
      ['cantigi', -33, 12, 10], ['cantigi', -39, 15, 12], ['youngSheOak', -25, 20, 11.5],
      ['cantigi', -3, 13, 6.5], ['cantigi', 4, 16, 8.5], ['redCrown', 9, 14, 7.5], ['cantigi', 15, 16, 9],
      ['redCrown', 21, 15, 8.5], ['cantigi', 27, 13, 8], ['redCrown', 35, 15, 9], ['cantigi', 41, 12, 7],
      // the dark carpet of bushes at the photographer's feet
      ['mango', 29, 7, 2.1], ['mango', 37, 8, 2.8], ['mango', 44, 7, 2.7], ['mango', -33, 8, 3.2]] }
  }
};

/** Share of the fog at an hour, 0..1. */
export function fogShare(f: ValleyFog, hour: number): number {
  const [a, b, c, d] = f.hours, s = (t: number): number => { const u = Math.min(1, Math.max(0, t)); return u * u * (3 - 2 * u); };
  return s((hour - a) / (b - a)) * (1 - s((hour - c) / (d - c)));
}
