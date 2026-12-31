/* forbCells.ts - one baked forb cell: the deterministic plant draw for a
 * square cell and its ground seat.
 * Purpose: the plant positions come from world/scatter/forbs.ts (pure, unit
 * tested); a cell bakes them ONCE together with the height-field taps the
 * draw needs, so the per-frame rebuild never touches the CPU height field.
 * Inputs: (worldSeed, cx, cz) plus the height/material fields and FORBS_V1.
 * Outputs: `Cell` - plant list + seat plane (h0 + gx*dx + gz*dz), and the
 * `cellKey` the streaming Map is keyed by.
 * Invariants: the draw is a pure function of (seed, cell coords): two runs of
 * the same walk bake identical cells. Cells below the veg foot (sand/water)
 * carry an empty plant list but are still cached, so a rising sea level or a
 * config change is the only way their answer changes.
 * How to change safely: the gradient step matches the near tile's 1 m taps;
 * changing it changes every seat height, i.e. the whole field's pixels. */
import { queryAt } from '../../world/materials/splat';
import { plantWeights, vegetationView } from '../../world/materials/placementSplat';
import { forbDensityAt, forbPlants, type ForbPlant } from '../../world/scatter/forbs';
import { habitatForbHeads } from '../../config/habitat/labLayerScore';
import { swardTopM, stemForHead } from '../../config/habitat/forbHeads';
import { flowerWeightsAt } from '../../world/scatter/flowerField';
import { FLOWER_COMPOSITION_V1, type FlowerComposition } from '../../config/flowerComposition';
import type { HeightField } from '../../world/height/height';
import type { MaterialFields } from '../../world/materials/fields';
import type { FORBS_V1 } from '../../config/forbs';
import type { ForbHeadTarget } from '../../config/habitat/forbHeads';
import {
  habitatGrass,
  habitatKeepsPlant,
  habitatLabFlower,
  habitatSkirtForbMul,
  habitatTrailForbMul
} from '../../config/habitatLab';
import { SPLAT_V1 } from '../../config/splat';
import { pocExcludesArmed, understoryRestored } from '../../config/worldPoc';
import { NO_COLOCATION } from '../../world/habitat/record';
import { habitatRockDistanceM } from '../../config/habitat/labColocation';
import { realGroupArmed } from '../shared/realDefines';

type ForbConfig = typeof FORBS_V1;

/** A baked cell: the clump it hosts (possibly none) and its ground seat. */
export interface Cell {
  cx: number;
  cz: number;
  /** cell centre world XZ */
  x0: number;
  z0: number;
  h0: number;
  /** height gradient dh/dx, dh/dz (the seat plane; the plant sits h0+g.d) */
  gx: number;
  gz: number;
  plants: ForbPlant[];
  /** cell centre -> camera distance squared, refreshed by rebuild */
  d2: number;
}

export const cellKey = (cx: number, cz: number): number => (cx + 32768) * 65536 + (cz + 32768);

/** Bake one cell: seat plane from the height field, plants from the draw.
 *
 * RULE (P3h, planner order): the worn path may not decide how many plants a cell
 * holds, nor in what share. A different count moves every later draw in the cell, so
 * trampling the strip reshuffled the meadow world-wide - white head pixels fell to
 * 0.55 of live in EVERY `?trail=` arm, `?tk=TRAIL` and `?gk=TRAIL` both compiled out,
 * in the half of the frame with no path in it (bench/remote/plant_dump.mjs: the plants
 * MOVED, and none of them was inside kill+graze). So the density here reads the
 * SHIPPED ground table (`SPLAT_V1`) and the composition weights see NO path distance
 * (`NO_COLOCATION`, exactly 1 in `colocateGain`); the path acts on the flora only
 * through `plantsAtOwnSpot` - a per-plant keep/drop answered AFTER the draw from the
 * plant's own jitter, which consumes no random number and moves nothing. */
/** Which plants survive at their OWN spot (docs/G13_HABITAT.md 4 H2, planner 01:08):
 * the plot's fade weight, then the worn path's trample - the path answer thins by
 * probability from the plant's own jitter, so no new random number is consumed and the
 * field stays bit-deterministic. Both answers are 1 with the lab closed and no path
 * armed, which is every shipped session. */
function plantsAtOwnSpot(plants: ForbPlant[], x0: number, z0: number): ForbPlant[] {
  return plants.filter((p) => {
    // WORLD-POC: old flowers inside the proof square are removed (P2+ replaces them).
    if (!understoryRestored('forb') && pocExcludesArmed(x0 + p.x, z0 + p.z)) return false;
    if (!habitatKeepsPlant(p.jit, x0 + p.x, z0 + p.z)) return false;
    const m = habitatTrailForbMul(x0 + p.x, z0 + p.z);
    return m >= 1 || (p.jit + 1) * 0.5 <= m;
  });
}

export function bakeForbCell(
  seed: number,
  height: HeightField,
  fields: MaterialFields,
  cfg: ForbConfig,
  cx: number,
  cz: number,
  cellM: number,
  minSeatY: number,
  comp: FlowerComposition = FLOWER_COMPOSITION_V1
): Cell {
  const x0 = (cx + 0.5) * cellM;
  const z0 = (cz + 0.5) * cellM;
  const h0 = height.heightAt(x0, z0);
  const s = 1; // gradient step, metres: matches the near tile's 1 m taps
  const gx = (height.heightAt(x0 + s, z0) - height.heightAt(x0 - s, z0)) / (2 * s);
  const gz = (height.heightAt(x0, z0 + s) - height.heightAt(x0, z0 - s)) / (2 * s);
  let plants: ForbPlant[] = [];
  if (h0 >= minSeatY) {
    const q = queryAt(height, fields, x0, z0);
    // flowers read the plant splat (placementSplat.plantWeights, vegetationView)
    const qv = vegetationView(q);
    /* The worn path (docs/G13_HABITAT.md 4 H2): bare on the walked strip, and
     * `forbEdgeGain` times the open-ground weight in the worn margin, where the
     * sward is thin enough for a seed head to root. Exactly 1 while the lab is
     * closed, so the shipped field is untouched. */
    /* P3h: the path is not in the density - see the rule above `bakeForbCell`. */
    const dens =
      forbDensityAt(qv, plantWeights(q, SPLAT_V1), cfg) *
      /* the rock's ring (docs/G13_HABITAT.md 4 H4): `flowerGain` times the
       * open-ground density against a stone, feathered out across the ring.
       * Exactly 1 with the lab closed or no rock in range. */
      habitatSkirtForbMul(x0, z0);
    /* The composition weights (config/flowerComposition.ts). With
     * `enabled: false` this is [0,0,0] and forbPlants keeps the old fixed-share
     * draw, so the shipped world and the golden shots do not move.
     * `near` is what this cell stands beside (docs/G13_HABITAT.md 5): metres to
     * the worn path and to a stone, or Infinity with the lab closed - and an
     * unmeasured distance is exactly 1 in `colocateGain`, so the shipped weights
     * multiply nothing new. */
    const weights = comp.enabled
      ? flowerWeightsAt(
          seed,
          x0,
          z0,
          { h: h0, slopeDeg: q.slopeDeg, moisture: qv.moisture, curvature: q.curvature, gx, gz },
          comp,
          /* P3h: the path distance is NOT measured here; the rule is above. */
          { trailDistM: NO_COLOCATION, rockDistM: habitatRockDistanceM(x0, z0) }
        )
      : ([0, 0, 0, 0, 0] as const);
    plants = forbPlants(seed, cx, cz, cellM, dens, cfg, comp.enabled ? { weights, cfg: comp } : undefined);
    /* The habitat lab (`?habitatLab=1`, docs/G13_HABITAT.md): a plant survives with
     * probability = the plot weight at its own spot, so the density THINS toward the
     * fade ring and the ring edge is a gradient of plants, never a line. */
    plants = plantsAtOwnSpot(plants, x0, z0);
    /* R1 (planner 23:57): the composition says where the HEAD sits over the
     * sward, and the stem that puts it there is solved here, per plant, against
     * THIS cell's blade top. Applied at the BAKE, so the CPU twin, the worker and
     * the GPU read one height - and every species keeps the species table's own
     * stem while the lab is closed, which is what keeps the live field's flowers
     * exactly where they are. */
    plants = stemsInSward(plants, q.moisture, cfg);
  }
  return { cx, cz, x0, z0, h0, gx, gz, plants, d2: 0 };
}

/* The three forb species in the order the plant record stores them, which is the
 * order the composition names its layers with the same slots. */
const FORB_SLOTS = ['dandelion', 'daisy', 'yarrow'] as const;

function stemsInSward(plants: ForbPlant[], moisture: number, cfg: ForbConfig): ForbPlant[] {
  const targets: readonly (ForbHeadTarget | null)[] = FORB_SLOTS.map((slot) => habitatForbHeads(slot));
  if (targets.every((t) => t === null)) return plants;
  /* the tier the judge cam draws: inside 8 m the sward is GRASS_V1.near, and a
   * flower is judged from there, so that is the grass its height is solved over */
  const g = habitatGrass();
  const bladeTop = swardTopM(g.near, g.moistHeight, g.tuftHeights, moisture);
  /* the species table's mean stems, indexed the way the plant record indexes the
   * species; the tallest of them sets the top of the band, so a shorter species
   * solves to a lower place in it and the species' ordering survives */
  const meanStems: readonly number[] = FORB_SLOTS.map((slot) => meanStemM(cfg, slot));
  const tallest = Math.max(...meanStems);
  return plants.map((p) => {
    const t = targets[p.species];
    if (!t) return p;
    /* the plant's own uniform draw, already in the record for its colour jitter */
    const u = (p.jit + 1) * 0.5;
    return { ...p, stemH: stemForHead(t, bladeTop, (meanStems[p.species] ?? tallest) / tallest, p.headD, u) };
  });
}

/** the species table's own mean stem, the number the stature ratio is taken over */
function meanStemM(cfg: ForbConfig, slot: (typeof FORB_SLOTS)[number]): number {
  const r = cfg.species[slot].stemHeightM;
  return (r[0] + r[1]) * 0.5;
}

/** The map the bake draws: the shipped composition, the URL arms on top, and the
 * habitat composition's layers on top of that while the lab is open. core/config.ts
 * parses `?flDensity`, `?flHead`, `?flDrift` and leaves them null when unset, so a
 * null means "use the config number"; `habitatLabFlower` is the identity with the
 * lab closed (docs/G13_HABITAT.md 5). With neither arm nor lab open this returns
 * `cfg` - the SAME object - which is what the golden shots lean on. The bridge
 * itself is config/habitat/flowerBridge.ts, which is what its unit test pins. */
export function flowerCompositionForBake(
  cfg: FlowerComposition,
  arms: { flDensity: number | null; flHead: number | null; flDrift: number | null }
): FlowerComposition {
  const armed =
    arms.flDensity === null && arms.flHead === null && arms.flDrift === null
      ? cfg
      : {
          ...cfg,
          density: arms.flDensity ?? cfg.density,
          headScale: arms.flHead ?? cfg.headScale,
          driftScale: arms.flDrift ?? cfg.driftScale
        };
  const map = habitatLabFlower(armed);
  /* `?rk=PLUME` (R2 CP2.7 cost arm): the fifth forb disarms even when a layer
   * planted it - the on/off plate pair. A no-op while the row is parked (the
   * shipped field, live), so the golden cannot move. */
  return map.species.grassPlume.planted && !realGroupArmed('PLUME')
    ? {
        ...map,
        species: { ...map.species, grassPlume: { ...map.species.grassPlume, planted: false } }
      }
    : map;
}
