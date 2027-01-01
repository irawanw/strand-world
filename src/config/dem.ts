/* dem.ts - the DEM (TERRAIN_GUIDE section 7): the real elevation window (Loch Leven,
 * Scotland since 12-31: oak country; Iceland `isafjordur` before)
 * that replaces the procedural macro landform inside its square.
 * Purpose: the one tunable table for that window - which file ships, how far
 * outside its edge the procedural field takes over again, and which level of the
 * baked grid each R2 cut reads. For REAL data the cut filter is a WIDER KERNEL
 * (a coarser mip of the same elevation), not "fewer octaves": there are no
 * octaves in a DEM, and R1/R2 only ask that each cut be a fixed function of world
 * position that the vertex shader can blend.
 * Inputs: none (data table). Outputs: DEM_V1.
 * Invariants: `url` is same-origin (strand.example.com sends COOP/COEP, so a CDN
 * is not an option); `cutLevels` is indexed by HeightCut (0 = CUT_FULL, the
 * surface the player walks on) and is ascending, so a farther cut is never
 * finer than a nearer one; the sea is the grid's own 0 m, which is exactly
 * WATER_V1.seaLevelM - if a future window is not sea-level-referenced, that pair
 * must change together. `enabled: false` puts the whole field back on procedural
 * macro (the pre-T1 world), which is what the height tests pin.
 * How to change safely: re-bake with tools/bake_dem.mjs --window=<id> --force
 * (it writes the .bin, the sidecar sha256/attribution, and copies to public/dem/),
 * then bump WORLD_VERSION in world/version.ts: the landforms move, so every
 * cached chunk texture, the macro map and the moisture bake are stale, and the
 * scan_*.mjs poses must be re-picked. */

import type { DrainageTuning } from '../world/dem/drainage';

export interface DemTuning {
  /** False = ignore the baked window entirely (procedural macro everywhere). */
  enabled: boolean;
  /** Same-origin path of the SDEM grid (public/dem/<window>.bin). */
  url: string;
  /** Human-readable window id, kept in the loader line and the debug panel. */
  window: string;
  /** Metres past the window edge over which the procedural macro takes the
   * surface back. Inside the playable world (half 8192 m) the blend weight is 1
   * for a 16000 m window, so this ramp lives outside the world edge, where the
   * fog already owns the frame. 2600 m over a 450 m edge step is a 17 % ramp. */
  outerBlendM: number;
  /** How many grid levels `demMap` derives at load (level 0 is the file; each
   * next is a 2x2 box average, so its cell doubles). Must cover `cutLevels`. */
  levels: number;
  /** Per R2 cut, which level to sample. Level k has cell 2^k x 15.625 m, and a
   * box mip of cell c carries wavelengths >= ~2c, so [0, 1, 2] cuts at about
   * 31 / 62 / 125 m against HEIGHT_V1.midCutM 64 and lowCutM 160 - the same
   * order of low-pass the noise cuts apply, from real data. */
  cutLevels: readonly number[];
  /** Scale of HEIGHT_V1's walkable detail term where the window drives the
   * ground. Real elevation already carries its own 30-150 m relief, so the full
   * procedural 14 m bump on top reads as noise; 0.55 keeps the L3 undulation the
   * guide asks for without double-dosing it. 1 = same detail as procedural country. */
  detailScaleOnDem: number;
  /** Full depth of the rebuilt sea floor, metres below `seaLevelM`. The file
   * clamps its offshore texels to the coast, so depth is not in the data (see
   * world/dem/demMap.ts): it is distance-to-coast shaped. HEIGHT_V1.seaFloorM
   * (-50) is the pre-T1 procedural basin, so 55 keeps the same look under water. */
  seaFloorDepthM: number;
  /** Metres from the coast at which the rebuilt floor reaches 63 % of
   * `seaFloorDepthM` (a 1 - exp() shelf): small enough that a 2 km wide fjord
   * reads deep in the middle, large enough that the beach slope stays real. */
  seaRampM: number;
  /** shore band (: the sea is a flat transparent sheet and the
   * shore must not poke through it as white plates). The source quantises the coast to
   * one texel (15.6 m here) and writes the ocean as EXACTLY `seaLevelM`, so the waterline
   * arrives as a staircase of dead-flat facets, and the full field's Catmull-Rom
   * overshoots that step (a texel stored at sea level read +0.17 m in the shipped window).
   * Inside this band - `d = |shoreHeight - seaLevelM| < shoreTopM`, METRES - the sampler
   * answers from `shallowFloor` (world/dem/demMap.ts) instead of the bicubic: a monotone
   * bilinear, so the waterline lands where the stored texels put it and never above them.
   * `shoreFootM` is where the pull toward that field starts to fade (full inside it, gone
   * at `shoreTopM`), so the raw survey returns without a crease above the beach. */
  shoreFootM: number;
  shoreTopM: number;
  /** every texel the data calls ocean becomes at least this many metres BELOW
   * `seaLevelM` (review: "the shallows need a floor, not just a cap" - the source
   * stores the sea as exactly 0, so without this the seabed is a dead-flat plane AT the
   * waterline). It is a FLOOR on the depth, never a cap: the rebuilt bathymetry
   * (`seaFloorDepthM` on the `seaRampM` shelf) may be deeper and then wins. */
  shoreOceanFloorM: number;
  /** beach ramp (review: "the sea is flat and transparent; the shore must
   * not poke through it as plates"). On the DRY side of the band the sea floor is
   * blended up to the surveyed height over this height window, so the shore is a beach
   * instead of a riser between flat facets, and `world/materials/splat.ts`, which reads
   * the same height, paints the band wet sand. `wet` is 1 at or below
   * `shoreWetBelowM`, 0 at or above `shoreWetAboveM` (metres ASL); keep the window
   * inside the R1e band (`shoreTopM`) or the splat mask changes outside the band. */
  shoreWetAboveM: number;
  shoreWetBelowM: number;
  /** Where water runs (world/dem/drainage.ts): catchment thresholds in texels
   * (244 m2 each) and the strip widening. 40 texels (~1 ha) is where a hillside
   * gully head starts on this survey; 4096 (~1 km2) is a valley stream. */
  drainage: DrainageTuning;
}

export const DEM_V1: DemTuning = {
  enabled: true,
  url: 'dem/leven_ground.bin',
  window: 'leven',
  outerBlendM: 2600,
  levels: 3,
  // [0,0,1] since 12-30: level 2 (62 m) past 500 m blurred the real gullies off every
  // far hill; level 1 (31 m) still low-passes under the far rings' vertex step
  cutLevels: [0, 0, 1],
  detailScaleOnDem: 0.55,
  seaFloorDepthM: 55,
  seaRampM: 1500,
  shoreFootM: 1,
  shoreTopM: 4,
  shoreOceanFloorM: 1.5,
  shoreWetAboveM: 1.5,
  shoreWetBelowM: 0.75,
  // carve 3.5 m: on the 1-2 texel strip that is a 10-15 deg gully bank, which a
  // raking sun shades from across a valley; deeper starts to read as a ditch at
  // walking distance. Faded in from 4 m to 20 m above the sea.
  // wetTint: a gully strip at full strength is ~30 % darker and a touch greener than
  // the spur beside it (lusher sward + its own shade); a third of that within 40 m,
  // where the strip is blades the player walks through, all of it past 200 m.
  drainage: {
    // carveSlopeDeg: gullies on 8+ deg hillsides (full from 16); a valley floor or a
    // gentle meadow keeps the surveyed ground, its trees and its paths.
    minCells: 40, fullCells: 4096, blurPasses: 1, carveM: 3.5, carveFootM: [4, 20], carveSlopeDeg: [8, 16],
    wetTint: [0.66, 0.8, 0.62], tintNearK: 0.35, tintFadeM: [40, 200]
  }
};
