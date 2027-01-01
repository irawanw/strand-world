/* footing.ts - what the foot comes down on.
 * Purpose: the sound of a step follows the ground the plants and the painter see (world/materials), so sand sounds where sand is.
 * Inputs: the height field, a point, a random number 0..1. Outputs: footingAt -> Footing; openness -> trees and bare share there.
 * Invariants: where two grounds mix, each answers as often as its share (sharpened), so a border has no line.
 * How to change safely: a new material role needs its row in BY_ROLE. */
import type { Footing } from '../config/sound';
import type { MatId } from '../config/materials';
import { WATER_V1 } from '../config/water';
import { clamp } from '../core/math';
import { soilAt } from '../world/groundSoil';
import type { HeightV1 } from '../world/height/height';
import { MaterialFields } from '../world/materials/fields';
import { placementWeights } from '../world/materials/placementSplat';
import { roleOf } from '../world/materials/realRows';
import { queryAt } from '../world/materials/splat';

const BY_ROLE: Readonly<Partial<Record<MatId, Footing>>> = {
  grass_ground: 'grass', forest_floor: 'soil', dirt: 'soil', gravel: 'gravel', rock: 'rock', cliff_rock: 'rock', sand: 'sand', snow: 'sand'
};
/** Under this much water a step splashes, metres. */
const WET_M = 0.04;

export type Shares = Partial<Record<Footing, number>>;
/** One ground out of its shares; a small share is rarer than it is large. */
export function pickFooting(s: Shares, u: number): Footing {
  const rows = (Object.entries(s) as [Footing, number][]).map(([k, v]) => [k, v * v] as const), sum = rows.reduce((a, r) => a + r[1], 0);
  let t = u * sum;
  for (const [k, v] of rows) if ((t -= v) <= 0 && v > 0) return k;
  return 'grass';
}

export class Footings {
  private readonly fields: MaterialFields;
  /** `builtAt` = height of stairs and terraces, -Infinity where there are none */
  constructor(seed: number, private readonly h: HeightV1, private readonly builtAt: (x: number, z: number) => number) {
    this.fields = new MaterialFields(seed, h);
  }

  sharesAt(x: number, z: number): Shares {
    if (this.builtAt(x, z) > -Infinity) return { rock: 1 };
    if (this.h.heightAt(x, z) < WATER_V1.seaLevelM - WET_M) return { water: 1 };
    const q = queryAt(this.h, this.fields, x, z), sand = clamp(q.sand ?? 0, 0, 1), field = clamp(this.h.fieldsAt(x, z), 0, 1);
    const out: Shares = { sand: sand * (1 - field), soil: field }, rest = Math.max(0, 1 - sand - field), soil = soilAt(x, z, q.moisture);
    for (const { layer, weight } of placementWeights(q)) {
      const k = BY_ROLE[roleOf(layer)] ?? 'grass', w = weight * rest;
      if (k !== 'grass') out[k] = (out[k] ?? 0) + w;
      else { out.grass = (out.grass ?? 0) + w * (1 - soil); out.soil = (out.soil ?? 0) + w * soil; }
    }
    return out;
  }

  footingAt(x: number, z: number, u: number): Footing { return pickFooting(this.sharesAt(x, z), u); }

  /** Share of trees and of bare land round a point, 0..1. */
  openness(x: number, z: number): { trees: number; bare: number } {
    const t = this.h.treesAt(x, z), bare = clamp(this.h.clearAt(x, z), 0, 1);
    return { trees: t >= 0 ? t : clamp(this.fields.forestAt(x, z, 0), 0, 1), bare };
  }
}
