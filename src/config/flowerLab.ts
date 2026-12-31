/* flowerLab.ts - the fixed flower formation for `?flowerLab=1` (docs/G10_FLOWERS.md
 * "The flower lab").
 * Purpose: stand ONE named formation of the three species at ONE named world spot,
 * so a model change can be judged from the same three crops every time, with no
 * coordinate hunting and no dependence on where the procedural rule happens to
 * place a clump. In lab mode the placement rule's answer is discarded and only
 * the lab cell draws (render/veg/forbSystem.ts): the meadow carries no other
 * flowers, the grass stays, because the sward decides how a flower reads.
 * Inputs: this file (plain data) + FORBS_V1.species (the size tables) + rngStream
 * (the only randomness). Outputs: `flowerLabPlants(seed)` - a ForbPlant list in
 * metres RELATIVE to the lab cell centre, which render/veg/forbSystem.ts stamps
 * into that cell.
 * Invariants:
 * - the formation fits inside one 2 m clump cell (|x|,|z| <= maxOffsetM), so the
 *   cell seat plane is the only ground it needs - pick a spot flatter than
 *   maxSlopeDeg or the far plants sink into their own seat error;
 * - every head clears its neighbours: pairwise plan distance >= (headA+headB)/2 +
 *   headClearanceM (a head inside another head cannot be judged);
 * - deterministic: sizes come from the species tables at the row's own `sizeT`,
 *   colour jitter from rngStream(seed, 'flowerLab', index, 0) - never Math.random;
 * - with `?flowerLab` absent nothing here runs, so the shipped world is untouched.
 * The three crops (app/poses.ts lab_top/lab_eye/lab_single) read this layout:
 * lab_top frames all the plants from 1.5 m at 35 deg down, lab_eye is 0.28 m up in
 * the sward 1.2 m from the mixed block, lab_single 0.2 m from that block's biggest
 * yarrow umbel - keep those three anchors where they are.
 * How to change safely: rows are the layout; the species tables stay the single
 * source of real sizes - scale a row with headScale/stemScale/leafScale rather
 * than editing FORBS_V1 (that would move the whole meadow and every golden). Add
 * a row at the end of a group so the rng stream of the rows before it is stable. */
import { FORBS_V1 } from './forbs';
import { rngStream } from '../core/rng';
import type { ForbPlant, ForbSpecies } from '../world/scatter/forbs';

/** One plant of the formation: where it stands and how big its species form is
 * drawn. Metres and radians, relative to the lab cell centre. */
export interface FlowerLabRow {
  /** 0 dandelion, 1 oxeye daisy, 2 yarrow - the order forb.frag branches on */
  species: ForbSpecies;
  /** metres from the lab cell centre, +x east, +z south (the world axes) */
  xM: number;
  zM: number;
  /** where inside the species' size range this plant sits: 0 = min, 1 = max.
   * Up = a bigger specimen of the same species. Unit: fraction. Safe 0-1.
   * Read by flowerLabPlants. */
  sizeT: number;
  /** head diameter multiplier: up = a bigger disc/umbel for the crop. Unit:
   * ratio. Safe 0.5-2. Read by flowerLabPlants (uSize.z through the instance). */
  headScale: number;
  /** stem height multiplier: up = the head stands higher above the sward.
   * Unit: ratio. Safe 0.5-2. Read by flowerLabPlants. */
  stemScale: number;
  /** rosette leaf length multiplier: up = a wider leaf fan. Unit: ratio.
   * Safe 0.5-2. Read by flowerLabPlants. */
  leafScale: number;
  /** rosette yaw, radians: the direction the leaf fan opens and the plane the
   * stems lean in. Unit: radians. Safe 0-2pi. Read by forbSystem (iBase.y). */
  yawRad: number;
}

/** The lab: one spot, one still day, one formation. */
export const FLOWER_LAB_V1 = {
  /** Lab spot: world XZ, metres - the clump-cell CENTRE (-1837, -4069), 235 m
   * north of the ref01 camera. Measured on the seed-7 field with
   * tools/lab_spot.mjs: mesh ground y = 26.65 m, slope 1.97 deg, grass_ground
   * 0.81, the forb rule's own density 0.57, canopy 0 - the flattest grassy ground
   * near ref01, which itself stands on a 19 deg flank where the rule answers 0.006
   * (no flowers at all). Up = further east. Unit: metres.
   * Read by render/veg/forbSystem.ts. */
  spotX: -1837,
  /** Lab spot world Z, metres (see spotX). Up = further south. Unit: metres.
   * Read by render/veg/forbSystem.ts. */
  spotZ: -4069,
  /** Time of day the lab pins (0-1 of the day): 0.35 is the flat mid-morning
   * light most POSES use, so the heads read without a golden-hour cast.
   * Unit: day fraction. Safe 0-1. Read by app/poses (the lab cameras). */
  timeOfDay: 0.35,
  /** Wind the lab pins, m/s: 0 holds the stems still, so two shots of one build
   * are pixel-identical (the sway term is perMps x |wind| x stemHeight).
   * Unit: metres/second. Safe 0-1. Read by app/poses (the lab cameras). */
  windMps: 0,
  /** Half-extent the formation must stay inside, metres: FORBS_V1.window.cellM is
   * 2, so 0.9 leaves 0.1 m of margin at every cell edge. Up = a wider layout, but
   * past cellM/2 the plants leave the cell that seats them. Unit: metres.
   * Read by the unit test. */
  maxOffsetM: 0.9,
  /** Max ground slope the spot may carry, degrees: the cell seats every plant on
   * ONE plane, so slope x maxOffsetM is the worst seat error. At 2 deg that is
   * 3.1 cm - a third of a dandelion head, the price of finding no flatter grass
   * within 250 m of ref01. The measured spot sits at 1.97. Unit: degrees. Safe 0-3.
   * Checked by tools/lab_spot.mjs. */
  maxSlopeDeg: 2,
  /** Required clearance between two heads, metres: keeps a head from being drawn
   * inside another in the singles row. Unit: metres. Safe 0-0.05. Read by the test. */
  headClearanceM: 0.01,
  /** The formation. Three blocks, front to back in +z:
   * 1. singles - one plant per species, spaced so each head is unambiguous;
   * 2. groups - five of each species in a quincunx (a clump the rule could make);
   * 3. mixed - eight plants of all three species, the patchy middle of ref 06. */
  rows: [
    /* --- singles: 0.84 m apart, heads 4-10 cm, so nothing overlaps. The
     * stemScale lifts are GONE (planner 02:07): the species stemHeightM now
     * spans the height that clears the sward on its own, so the lab draws the
     * plant at the height the field draws it - a crop that reads here reads
     * there. --- */
    { species: 0, xM: -0.42, zM: -0.62, sizeT: 0.5, headScale: 1, stemScale: 1, leafScale: 1, yawRad: 0.4 },
    { species: 1, xM: 0, zM: -0.62, sizeT: 0.5, headScale: 1, stemScale: 1, leafScale: 1, yawRad: 1.9 },
    { species: 2, xM: 0.42, zM: -0.62, sizeT: 0.5, headScale: 1, stemScale: 1, leafScale: 1, yawRad: 3.6 },
    /* --- dandelion group (5): quincunx around (-0.55, -0.06), r = 0.16 m --- */
    { species: 0, xM: -0.55, zM: -0.06, sizeT: 0.5, headScale: 1, stemScale: 1, leafScale: 1, yawRad: 0.2 },
    { species: 0, xM: -0.71, zM: -0.22, sizeT: 0.8, headScale: 0.9, stemScale: 0.85, leafScale: 0.9, yawRad: 1.1 },
    { species: 0, xM: -0.39, zM: -0.22, sizeT: 0.2, headScale: 1.05, stemScale: 1.15, leafScale: 1, yawRad: 2.4 },
    { species: 0, xM: -0.71, zM: 0.1, sizeT: 0.65, headScale: 0.95, stemScale: 1.05, leafScale: 1.1, yawRad: 4.5 },
    { species: 0, xM: -0.39, zM: 0.1, sizeT: 0.35, headScale: 1, stemScale: 0.9, leafScale: 0.85, yawRad: 5.6 },
    /* --- daisy group (5): quincunx around (0, -0.06) --- */
    { species: 1, xM: 0, zM: -0.06, sizeT: 0.5, headScale: 1, stemScale: 1, leafScale: 1, yawRad: 0.7 },
    { species: 1, xM: -0.16, zM: -0.22, sizeT: 0.85, headScale: 0.95, stemScale: 0.8, leafScale: 0.9, yawRad: 1.6 },
    { species: 1, xM: 0.16, zM: -0.22, sizeT: 0.15, headScale: 1.1, stemScale: 1.2, leafScale: 1.05, yawRad: 2.9 },
    { species: 1, xM: -0.16, zM: 0.1, sizeT: 0.6, headScale: 1, stemScale: 1.1, leafScale: 1.15, yawRad: 3.9 },
    { species: 1, xM: 0.16, zM: 0.1, sizeT: 0.3, headScale: 0.9, stemScale: 0.95, leafScale: 0.8, yawRad: 5.1 },
    /* --- yarrow group (5): quincunx around (0.55, -0.06); the umbel is 8-10 cm,
       so this group is spaced wider than the other two --- */
    { species: 2, xM: 0.55, zM: -0.06, sizeT: 0.5, headScale: 1, stemScale: 1, leafScale: 1, yawRad: 0.9 },
    { species: 2, xM: 0.39, zM: -0.22, sizeT: 0.75, headScale: 0.9, stemScale: 0.85, leafScale: 0.95, yawRad: 2.1 },
    { species: 2, xM: 0.71, zM: -0.22, sizeT: 0.25, headScale: 1.05, stemScale: 1.1, leafScale: 1, yawRad: 3.2 },
    { species: 2, xM: 0.39, zM: 0.1, sizeT: 0.9, headScale: 0.95, stemScale: 0.9, leafScale: 1.05, yawRad: 4.2 },
    { species: 2, xM: 0.71, zM: 0.1, sizeT: 0.4, headScale: 1, stemScale: 1.05, leafScale: 0.9, yawRad: 5.4 },
    /* --- mixed (8): the middle of ref 06 - species touching, patchy, one big
       yarrow umbel over smaller daisies and a dandelion in front --- */
    { species: 0, xM: -0.2, zM: 0.55, sizeT: 0.7, headScale: 1, stemScale: 1.2, leafScale: 1, yawRad: 0.5 },
    { species: 0, xM: 0.24, zM: 0.62, sizeT: 0.3, headScale: 0.95, stemScale: 0.95, leafScale: 0.9, yawRad: 2.2 },
    { species: 1, xM: 0.02, zM: 0.48, sizeT: 0.6, headScale: 1.05, stemScale: 1.05, leafScale: 1, yawRad: 1.3 },
    { species: 1, xM: -0.34, zM: 0.68, sizeT: 0.2, headScale: 1, stemScale: 1.25, leafScale: 1.1, yawRad: 3.4 },
    { species: 1, xM: 0.4, zM: 0.5, sizeT: 0.8, headScale: 0.9, stemScale: 0.85, leafScale: 0.95, yawRad: 4.6 },
    { species: 2, xM: 0.14, zM: 0.74, sizeT: 0.95, headScale: 1.1, stemScale: 1.15, leafScale: 1.05, yawRad: 0.8 },
    { species: 2, xM: -0.14, zM: 0.8, sizeT: 0.45, headScale: 1, stemScale: 1, leafScale: 1, yawRad: 2.7 },
    { species: 2, xM: 0.34, zM: 0.78, sizeT: 0.65, headScale: 0.95, stemScale: 0.9, leafScale: 0.9, yawRad: 5.2 }
  ] as FlowerLabRow[]
};

/** The clump cell that seats the formation, from the spot and the cell size. */
export function flowerLabCell(spotX = FLOWER_LAB_V1.spotX, spotZ = FLOWER_LAB_V1.spotZ): {
  cx: number;
  cz: number;
} {
  const cellM = FORBS_V1.window.cellM;
  return { cx: Math.floor(spotX / cellM), cz: Math.floor(spotZ / cellM) };
}

/** The formation as plants, in metres relative to the lab cell centre.
 * `seed` only drives the colour jitter, so the layout is exactly the rows above. */
export function flowerLabPlants(seed: number): ForbPlant[] {
  const sp = FORBS_V1.species;
  const lerp = (r: readonly [number, number], t: number): number => r[0] + (r[1] - r[0]) * t;
  return FLOWER_LAB_V1.rows.map((row, i) => {
    const tbl = row.species === 0 ? sp.dandelion : row.species === 1 ? sp.daisy : sp.yarrow;
    const rng = rngStream(seed, 'flowerLab', i, 0);
    const size = row.sizeT;
    return {
      x: row.xM,
      z: row.zM,
      yaw: row.yawRad,
      leafN: Math.round(lerp(tbl.leaves, size)),
      leafLen: lerp(tbl.leafLenM, size) * row.leafScale,
      stemN: Math.round(lerp(tbl.stems, size)),
      stemH: lerp(tbl.stemHeightM, size) * row.stemScale,
      headD: lerp(tbl.headDiamM, size) * row.headScale,
      species: row.species,
      jit: rng() * 2 - 1
    };
  });
}
