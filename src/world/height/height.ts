/* height.ts - Height v1: the single source of truth for terrain height H(x,z).
 * Purpose: continental fbm + ridged mountains (masked by continentality,
 * domain-warped) + walkable small detail, with no macro map yet (P2.5 replaces
 * the base field with macro + erosion). Everything is a pure
 * function of (seed, x, z), so any two callers agree bit-for-bit — that is
 * what makes adjacent chunk grids seam-free.
 * The field is band-limited on purpose (P2.0b2b: the review photographed a
 * lattice sawtooth on the ridges). Three mechanisms do it, and all three are
 * plain per-octave amplitudes or shape parameters that every caller evaluates
 * identically from (seed, x, z):
 *  1. `HEIGHT_V1.ridgeOctaveWeights` / `detailOctaveWeights` keep the octaves the
 *     coarsest CDLOD lattice (32 m) cannot represent out of the FIELD,
 *  2. `HEIGHT_V1.ridgeCrease` rounds the `1 - |noise|` crest inside each octave
 *     (soft-abs) - the only thing that removes a crease, because the crease's
 *     second difference at the lattice is proportional to the sampling step at
 *     every scale, so weights alone cannot hide it. Its radius is widened to at
 *     least `lodCreaseMinSteps x stepEff` of the octave's own wavelength
 *     (ridged2's `creaseMinWorldM`), because the radius in noise units shrinks
 *     with the octave and a 1-cell-wide rounding is exactly the sawtooth it
 *     prevents.
 *  3. T0b / TERRAIN_GUIDE the field is baked as three fixed CUTS per vertex
 *     (world/height/cuts.ts): `h_full` keeps every octave, `h_mid` drops the
 *     octaves whose wavelength is under `HEIGHT_V1.midCutM`, `h_low` those under
 *     `lowCutM`. A cut depends on world position ONLY, never on the camera, so a
 *     shared border vertex gets the same three numbers from every tile and a tile
 *     is baked once and never re-baked. The VERTEX SHADER (shaders/lib/cuts.glsl)
 *     blends the three by the live camera distance every frame, with the same
 *     weights as cuts.ts `blendWeights`, so the CPU probe agrees with the GPU.
 *  4. the MACRO term is shaped by world/height/strata.ts - the terrace
 *     modifier ported from ProceduralTerrains (MIT, sha pinned there and in
 *     THIRD_PARTY_NOTICES.md): `count` benches across `reliefRefM`, multiplied by
 *     smoothstep(slopeLow, slopeHigh, |grad mountain|) x an area noise, so ground
 *     under 19 deg, valley floors and the walk routes are untouched bit-for-bit.
 *     It runs in the FULL cut only: a 43 m bench is not representable on the mid
 *     low lattice, and R1/R2 forbid making its amplitude depend on the LOD.
 * HARD RULE (TERRAIN_GUIDE R1/R2) - one field, three fixed cuts: `h` is one
 * function of world position per cut, and LOD changes only how DENSELY it is
 * sampled. Before T0b the band-limit was evaluated from the point's distance to a
 * QUANTISED camera, so every 64 m cell change re-baked every tile and the terrain
 * FLASHED while walking; before T0 it was a function of the ring's `step`, so two
 * rings sharing a border vertex evaluated two different terrains and drew a line
 * on every tile border. The cut set is fixed, the blend is per-frame in the
 * vertex shader, and world/height/cuts.ts derives the blend bands from the
 * lattice a point is drawn by (step = distance / `LOD_STEP_DIVISOR`).
 * Anything else that varies per ring - a clamp, a relaxation of the summed
 * result, a different octave set, a filter over the SUMMED grid (that was PT1a's
 * binomial: 1.9x the samples, and it could not be expressed as a field
 * parameter) - is still forbidden.
 * the DEM (TERRAIN_GUIDE 7): when a real elevation window is loaded
 * (world/dem/demMap.ts), the MACRO term of this file is replaced by that
 * elevation inside the window and blended back to the procedural macro outside
 * it. One mix, still a pure function of (x, z, cut), so R1/R2 hold over real
 * ground: the detail term, the cuts and the geomorph all work unchanged on top.
 * Inputs: world seed, metres (x,z on the ground plane), a HeightCut (CUT_FULL is
 * the raw field: what the player walks on and what the harness compares the mesh
 * against). Outputs: metres above sea level, within
 * [seaFloorM, plainsMaxM + mountainMaxM + detailAmpM + STRATA_RANGE_M].
 * Invariants: heightAt(), cutsAt(), sampleGrid() and sampleCuts() are
 * deterministic and camera-free; sampleGrid() computes coordinates as x0 + i*step
 * so a neighbour grid starting at x0 + (n-1)*step shares its edge bit-for-bit
 * (seam test); two grids of DIFFERENT step that share a world point get identical
 * values in all three cuts (the T0b gate, render/terrain/seamCheck.test.ts).
 * How to change safely: never re-implement this in GLSL (shaders only sample
 * CPU-produced textures); changing the composition re-sculpts every seed —
 * bump the world version once caches exist, and re-pick the tools/scan_*.mjs
 * poses (terrain_edge, ridge) if the relief moves. */
import { hashString } from '../../core/rng';
import { smoothstep } from '../../core/math';
import { Simplex2 } from '../noise/simplex';
import { fbm2, ridged2, warp2 } from '../noise/fields';
import {
  HEIGHT_V1,
  STRATA_V1,
  type HeightV1Tuning,
  type StrataTuning
} from '../../config/terrain';
import { StrataV1 } from './strata';
import { CUT_FULL, CUT_LOW, CUT_MID, cutMask, LOD_STEP_DIVISOR, type HeightCut } from './cuts';
import { sampleCutsInto, sampleGridInto } from './heightGrid';
import { type DemMap } from '../dem/demMap';
import { bandHeight } from '../earth/climate';
import { DEM_V1 } from '../../config/dem';

/** The three R2 cut channels, in texture order (r = full, g = mid, b = low). */
const CUTS: readonly HeightCut[] = [CUT_FULL, CUT_MID, CUT_LOW];

/** 's `fitAmp` needs a lattice width to judge a bench against. The cut blend
 * (not a ring) decides what is drawn now, and the terraces live only in the FULL
 * cut, so the judgement uses the finest lattice the full cut is ever drawn by:
 * its far edge, `fullToMidFarM / LOD_STEP_DIVISOR`. A constant - camera- and
 * ring-independent, so R1 holds. */
const STRATA_STEP_M = HEIGHT_V1.fullToMidFarM / LOD_STEP_DIVISOR;

export class HeightV1 {
  private readonly t: HeightV1Tuning;
  private readonly cont: Simplex2;
  private readonly ridge: Simplex2;
  private readonly warpN: Simplex2;
  private readonly detail: Simplex2;
  private readonly w: Float32Array = new Float32Array(2);
  /** Continentalness from the last `macroTerm` call (see `macroTerm`). */
  private lastC = 0;
  /** Mountain term (metres) from the last `macroTerm`, for the PT2 slope mask. */
  private lastMountain = 0;
  /** Warped coordinates from the last `macroTerm`, same reason. */
  private lastWarpX = 0;
  private lastWarpZ = 0;
  /** terraces (the ported terrace modifier). */
  private readonly strata: StrataV1;
  /** the DEM: the real elevation window, or null for the pure procedural field.
   * Mixed into the macro term only (`macroUnshaped`), so the walkable detail and
   * the R2 cuts behave exactly as they do over procedural ground. */
  private readonly dem: DemMap | null;
  /** Window weight (0..1) of the last `macroUnshaped` centre, for the detail
   * scale in `rawAt`; saved and restored with `lastC` around the slope samples. */
  private lastDemW = 0;
  /** The field's static band-limit (HEIGHT_V1 octave weights), held once so the
   * hot path passes one reference per term. */
  private readonly staticRidgeW: readonly number[];
  private readonly staticDetailW: readonly number[];
  /** fixed cuts: `maskCont[cut]`, `maskRidge[cut]` and `maskDetail[cut]` are
   * that cut's per-octave 1/0 weights (cuts.ts `cutMask`), precomputed once per
   * term because a cut is a wavelength test, not a per-point question.
   * `undefined` = the term survives that cut whole (the fast path: no multiply).
   * `creaseMinM[cut]` is that lattice's crease floor, from the tuning. */
  private readonly maskCont: (readonly number[] | undefined)[] = [];
  private readonly maskRidge: (readonly number[] | undefined)[] = [];
  private readonly maskDetail: (readonly number[] | undefined)[] = [];
  private readonly creaseMinM: readonly number[];

  constructor(
    seed: number,
    tuning: HeightV1Tuning = HEIGHT_V1,
    strata: StrataTuning = STRATA_V1,
    dem: DemMap | null = null
  ) {
    this.t = tuning;
    // Domain-separated noise instances: one seed derives all four fields.
    this.cont = new Simplex2(seed ^ hashString('height.continental'));
    this.ridge = new Simplex2(seed ^ hashString('height.ridge'));
    this.warpN = new Simplex2(seed ^ hashString('height.warp'));
    this.detail = new Simplex2(seed ^ hashString('height.detail'));
    this.staticRidgeW = tuning.ridgeOctaveWeights;
    this.staticDetailW = tuning.detailOctaveWeights;
    this.strata = new StrataV1(seed, strata);
    this.dem = dem;
    this.creaseMinM = tuning.creaseMinM;
    for (const cut of CUTS) {
      this.maskCont[cut] = cutMask(tuning.continentalWavelengthM, tuning.continentalOctaves, cut, tuning);
      this.maskRidge[cut] = cutMask(tuning.ridgeWavelengthM, tuning.ridgeOctaves, cut, tuning);
      this.maskDetail[cut] = cutMask(tuning.detailWavelengthM, tuning.detailOctaves, cut, tuning);
    }
  }

  /** Macro term only, metres: continentalness + mountains + PT2 shaping, no
   * walkable detail. This is exactly what P2.1 pre-bakes into the 1024² macro
   * map, so height v2 can interpolate it instead of re-running the
   * low-frequency noise. Same arithmetic as `heightAt`, minus the detail. */
  macroAt(x: number, z: number, cut: HeightCut = CUT_FULL): number {
    return this.macroCutAt(x, z, cut);
  }

  /** Terrain height in metres at world (x, z) in one cut. CUT_FULL (the default)
   * is the raw field - the ground the player walks on and the reference the
   * harness compares the drawn mesh against. The other cuts are what the shader
   * draws when the camera is far; like CUT_FULL they depend on this point alone,
   * never on the camera (hard rule at the top of this file). */
  heightAt(x: number, z: number, cut: HeightCut = CUT_FULL): number {
    return this.rawAt(x, z, cut);
  }

  /** The three cut channels of one point as [full, mid, low] into `out[o..o+2]`
   * - the layout the height texture and `sampleCuts` store. */
  cutsAt(x: number, z: number, out: Float32Array, o = 0): void {
    for (const cut of CUTS) out[o + cut] = this.rawAt(x, z, cut);
  }

  /** Macro (no walkable detail) in one cut, then the PT2 terraces - which run in
   * the full cut only, so the mid/low channels are the landform without beds. */
  private macroCutAt(x: number, z: number, cut: HeightCut): number {
    return this.shapeMacro(this.macroUnshaped(x, z, cut), x, z, cut);
  }

  /** Warp + continentalness + base profile + mountain, one cut, no terraces,
   * then - if a real elevation window covers this point - that mix. Leaves
   * `lastC` / `lastMountain` / the warped coordinates / `lastDemW` for the caller.
   *
   * the DEM: inside the window the macro IS the surveyed ground; outside it the
   * procedural macro stands, and `weight` ramps one into the other across
   * DEM_V1.outerBlendM metres of the border. Both sides are functions of
   * (x, z, cut) only, so a vertex two tiles share still gets one float from
   * both, which is the whole R1/R2 requirement. */
  private macroUnshaped(x: number, z: number, cut: HeightCut): number {
    const dem = this.dem, w = dem ? dem.weight(x, z) : 0;
    this.lastDemW = w;
    // Survey alone (all the ground you walk on): the procedural land would be mixed in at 0.
    // Its ~20 noise calls were a third of the CPU cost of growing grass on a walk (12-31).
    // No terraces there either (shapeMacro), so the mountain term it would read is 0.
    if (dem && w >= 1) { this.lastMountain = 0; return dem.sampleM(x, z, cut) - this.gullyCarveM(dem, x, z); }
    const base = this.macroBase(x, z, cut);
    const proc = base + this.mountainAt(this.lastWarpX, this.lastWarpZ, cut, this.lastC);
    if (!dem || w <= 0) return proc;
    const real = dem.sampleM(x, z, cut) - this.gullyCarveM(dem, x, z);
    return proc + w * (real - proc);
  }

  /** Metres the survey surface is lowered along a drainage line (ground request
   * 12-30: the far hills were smooth "Teletubby land" - the 15.6 m survey resolves
   * valleys but not the gullies that cut a real hillside). DemMap.gullyAt is the
   * drainage strip (world/dem/drainage.ts) already gated by the survey slope (only
   * hillside gullies are cut; a flat valley floor keeps its measured ground) and by
   * the shore (`carveFootM`, so a stream mouth does not cut below the waterline),
   * all baked per texel: one bilinear tap per call, a pure function of (x, z), and
   * the same for every cut, so the cut morph never sees it change. */
  private gullyCarveM(dem: DemMap, x: number, z: number): number {
    const c = DEM_V1.drainage;
    if (c.carveM <= 0) return 0;
    const d = dem.gullyAt(x, z);
    return d <= 0 ? 0 : c.carveM * smoothstep(0.05, 0.8, d);
  }

  /** Drainage-line strength 0..1 (world/dem/drainage.ts) where the survey window
   * drives the ground, faded with the window's own weight; 0 in procedural
   * country (no survey, no derived channels). */
  drainageAt(x: number, z: number): number {
    const dem = this.dem;
    if (!dem) return 0;
    const w = dem.weight(x, z);
    return w <= 0 ? 0 : w * dem.drainageAt(x, z);
  }

  clearAt(x: number, z: number): number { return this.dem?.land?.clearAt(x, z) ?? 0; }
  fieldsAt(x: number, z: number): number { return this.dem?.land?.fieldsAt(x, z) ?? 0; }
  paintAt(x: number, z: number): number { return this.dem?.land?.paintAt(x, z) ?? 0; }
  treesAt(x: number, z: number): number { return this.dem?.land?.treesAt(x, z) ?? -1; }
  bandM(h: number): number { return bandHeight(h, this.dem?.land?.bandScale ?? 1); }

  /** Full field (macro + terraces + walkable detail) in one cut. Reads `lastC`
   * immediately after `macroCutAt`, so a caller that evaluates neighbours cannot
   * mix in their continentality. */
  private rawAt(x: number, z: number, cut: HeightCut): number {
    const t = this.t;
    const base = this.macroCutAt(x, z, cut);
    // Small walkable detail; faded out at or below sea level so the sea floor
    // stays exactly at base (the range bounds are then exact). The mask reads the
    // SURFACE in metres, not the continentality, because over a real DEM the
    // shoreline is data (config detailSeaLowM/HighM). It is the finest thing in
    // the field (160/80/40 m), so `cutMask` empties it in the low channel.
    const d = fbm2(this.detail, x / t.detailWavelengthM, z / t.detailWavelengthM, {
      octaves: t.detailOctaves,
      octaveWeights: this.staticDetailW,
      octaveFade: this.maskDetail[cut]
    });
    // Surveyed ground already carries its own 30-150 m relief, so the detail is
    // scaled down where the window drives the surface (DEM_V1.detailScaleOnDem).
    const scale = this.dem ? 1 - this.lastDemW * (1 - DEM_V1.detailScaleOnDem) : 1;
    return (
      base +
      d * t.detailAmpM * scale * smoothstep(t.detailSeaLowM, t.detailSeaHighM, base)
    );
  }

  /** the terrace modifier ported from ProceduralTerrains (see
   * world/height/strata.ts) on the macro height.
   *
   * The slope that gates it is |grad| of the UNSHAPED MACRO over an `e`-metre
   * WORLD baseline, because that is the surface the terrace acts on and the
   * width `fitAmp` has to judge (one bench repeats every bench/slope metres of
   * ground). The first version measured the mountain term in WARPED space over
   * the same baseline; on a crested flank that under-read by up to 3.4x
   * (seed 7 at (3076,-688): proxy 1.15 against a true macro
   * slope of 3.88), so it terraced 75 deg cliffs the lattice cannot hold and put
   * a 19 m tooth on the 4 m ring. Two extra `macroUnshaped` calls, which is why both
   * cheap gates (enabled, "are there mountains", "is this area in on the noise")
   * are tested FIRST: where they fail - the sea, the plains, most of the world -
   * the slope cannot matter and the samples are skipped.
   *
   * Terracing the MACRO term (not the detail) is the hard rule in this file: the
   * walkable 2 m detail stays continuous. */
  private shapeMacro(macro: number, x: number, z: number, cut: HeightCut): number {
    const s = this.strata;
    const m0 = this.lastMountain;
    // the beds are the finest thing in the field (2-15 m), so only the full
    // cut carries them; the mid/low channels are the landform without beds and
    // the shader fades the terraces out with the rest of the detail.
    if (cut !== CUT_FULL || !s.tuning.enabled || m0 <= 0) return macro;
    // the DEM: terraces are a procedural-landform device. PT2 has no business on
    // surveyed cliffs (T3 decides whether real cliff faces get beds at all), so
    // the modifier stops where the window takes over.
    if (this.dem && this.dem.weight(x, z) > 0) return macro;
    const area = s.areaMask(x, z);
    if (area <= 0) return macro;
    // The lattice the full cut is drawn by (a constant, see STRATA_STEP_M): its
    // cell is what `fitAmp` has to judge and how wide a slope baseline is
    // meaningful.
    const stepEff = STRATA_STEP_M;
    const e = Math.max(s.tuning.slopeSampleM, stepEff);
    // macroUnshaped overwrites the cached centre state the caller still needs
    // (rawAt reads lastC for the detail mask), so save and restore it.
    const c0 = this.lastC;
    const mountain0 = this.lastMountain;
    const wx0 = this.lastWarpX;
    const wz0 = this.lastWarpZ;
    const demW0 = this.lastDemW;
    const dx = this.macroUnshaped(x + e, z, cut) - macro;
    const dz = this.macroUnshaped(x, z + e, cut) - macro;
    const flankSlope = Math.hypot(dx, dz) / e;
    // The lattice's own cell, forward: it draws points `stepEff` apart, so the
    // height the NEXT vertex has to reach is exactly what the band-limit has to
    // judge. A flank average cannot see a crease that crosses inside one cell
    // (flank 0.67 measured against 6.5 across one 2 m cell), and a backward
    // difference is unnecessary - every drawn cell is also sampled forward, so
    // the worst riser anywhere is caught by the cell before it.
    const cx = this.macroUnshaped(x + stepEff, z, cut) - macro;
    const cz = this.macroUnshaped(x, z + stepEff, cut) - macro;
    const lodSlope = Math.max(flankSlope, Math.hypot(cx, cz) / stepEff);
    this.lastC = c0;
    this.lastMountain = mountain0;
    this.lastWarpX = wx0;
    this.lastWarpZ = wz0;
    this.lastDemW = demW0;
    return s.apply(macro, x, z, flankSlope, stepEff, area, lodSlope);
  }

  /** Domain-warped continentalness + the base profile, one cut, in metres.
   * Leaves `lastC` and the warped coordinates for the caller (the mountain term
   * and the PT2 slope mask need them). This is the macro field the P2.1 macro map
   * pre-bakes, so two callers at the same coordinates still agree bit-for-bit. */
  private macroBase(x: number, z: number, cut: HeightCut): number {
    const t = this.t;
    // Domain warp (metres in, metres out): bends the mountain grain so ridges
    // never read as axis-aligned noise rows. Never cut: it moves the grain, and
    // a cut-dependent warp would slide ridges between the channels.
    warp2(this.warpN, x, z, 1 / t.warpWavelengthM, t.warpAmpM, this.w);
    const wx = this.w[0]!;
    const wz = this.w[1]!;

    // Continentalness: broad land/sea mask, [-1,1]. Its shortest octave is
    // 300 m, so with the shipped tuning `cutMask` returns undefined for every
    // cut - the three channels share one continentalness.
    const c = fbm2(this.cont, wx / t.continentalWavelengthM, wz / t.continentalWavelengthM, {
      octaves: t.continentalOctaves,
      octaveFade: this.maskCont[cut]
    });
    this.lastC = c;
    this.lastWarpX = wx;
    this.lastWarpZ = wz;
    // Base profile: linear down to the sea floor below 0, up to the plains above.
    return c >= 0 ? c * t.plainsMaxM : c * -t.seaFloorM;
  }

  /** The mountain term in metres at WARPED coordinates, for continentality `c`,
   * in one cut: ridged multifractal (crests rounded by ridgeCrease), sharpened
   * and gated by continentality so it only rises inland. Shared with the PT2
   * slope estimate so both evaluate the identical expression. Leaves the value in
   * `lastMountain`.
   *
   * `creaseMinM[cut]` is the R2 crease floor: the crease is scale-free, so each
   * cut rounds it over at least that many metres of the octave's own wavelength
   * (world/noise/fields.ts ridged2). A coarse channel that kept a 1-cell rounding
   * drew the lattice sawtooth the review called a jigsaw. */
  private mountainAt(wx: number, wz: number, cut: HeightCut, c: number): number {
    const t = this.t;
    const r = ridged2(this.ridge, wx / t.ridgeWavelengthM, wz / t.ridgeWavelengthM, {
      octaves: t.ridgeOctaves,
      octaveWeights: this.staticRidgeW,
      octaveFade: this.maskRidge[cut],
      crease: t.ridgeCrease,
      creaseMinWorldM: this.creaseMinM[cut]!,
      creaseUnitM: t.ridgeWavelengthM
    });
    this.lastMountain =
      Math.pow(r, t.ridgePower) * smoothstep(t.maskLow, t.maskHigh, c) * t.mountainMaxM;
    return this.lastMountain;
  }

  /** out[j*n + i] = heightAt(x0 + i*step, z0 + j*step, cut) - the fixed-
   * coordinate lattice (see heightGrid.ts for the R1 seam rules). */
  sampleGrid(x0: number, z0: number, step: number, n: number, out: Float32Array, cut: HeightCut = CUT_FULL): void { sampleGridInto(this, x0, z0, step, n, out, cut); }

  /** The same lattice for ALL THREE cuts, interleaved out[(j*n + i)*3 + cut] -
   * the bake's primitive (workers/terrainJob.ts). */
  sampleCuts(x0: number, z0: number, step: number, n: number, out: Float32Array): void { sampleCutsInto(this, x0, z0, step, n, out); }
}

/** The slice of a height field the chunk job needs. HeightV1 is the production
 * implementation; the shape exists so a test can hand computeChunk a synthetic
 * field (a step, a ramp) whose filtered result is computable by hand. */
export interface HeightField {
  /** Metres above sea level at one world point, in one R2 cut (cuts.ts). Omitted
   * = CUT_FULL, the raw field: what the player walks on. The cut is a property of
   * the point, never of the camera or the lattice. */
  heightAt(x: number, z: number, cut?: HeightCut): number;
  /** The three cut channels of one point as [full, mid, low] into out[o..o+2]. */
  cutsAt(x: number, z: number, out: Float32Array, o?: number): void;
  /** The same surface WITHOUT the walkable-detail term: the landform the macro map
   * bakes and the moisture relief reads (world/materials/relief.ts). Same shape as
   * `heightAt`, minus one term, so a value here is always reachable from the
   * drawn surface by adding detail back. */
  macroAt(x: number, z: number, cut?: HeightCut): number;
  /** out[j*n + i] = heightAt(x0 + i*step, z0 + j*step, cut). */
  sampleGrid(
    x0: number,
    z0: number,
    step: number,
    n: number,
    out: Float32Array,
    cut?: HeightCut
  ): void;
  /** out[(j*n + i)*3 + cut] - the whole lattice, all three cuts, one pass. */
  sampleCuts(x0: number, z0: number, step: number, n: number, out: Float32Array): void;
  /** Drainage-line strength 0..1 (world/dem/drainage.ts); optional - a field with
   * no survey has no derived channels and reads 0. */
  drainageAt?(x: number, z: number): number;
  /** What the place's land says (world/earth/cover.ts): open sand 0..1; trees 0..1 or -1 = unknown; a height
   * as the home country's height bands count it (climate.ts). Absent = no sand, unknown, the height itself. */
  clearAt?(x: number, z: number): number;
  fieldsAt?(x: number, z: number): number;
  paintAt?(x: number, z: number): number;
  treesAt?(x: number, z: number): number;
  bandM?(h: number): number;
}

/** Shortest octave wavelength of a term with base wavelength `w` and `n`
 * octaves (octave o carries w / 2^o). Exported for cuts.test.ts, which checks
 * every term's octave range against the cut wavelengths. */
export function shortestOctaveM(w: number, n: number): number {
  return w / 2 ** (n - 1);
}
