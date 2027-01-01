/* grassPatch.ts - what the ground looks like under one 8 m grass patch.
 *
 * Purpose: fill a patch's two atlas blocks (the wire format the vertex shader
 * reads): A = three LOD cut heights minus the patch base + grass density,
 * B = the ground's own linear colour + moss density. Density follows the SAME
 * splat weights the ground shader blends, evaluated at the four patch CORNERS
 * and bilinear-filled (81 evaluations cost 1.4 ms; four cost 0.07 ms and stay
 * continuous because neighbours share corners). Heights are patch-relative so
 * RGBA16F keeps millimetres (11 mantissa bits).
 * How to change safely: the A_/B_ channel layout is shared with
 * shaders/grass/bladeGround.glsl and render/grass/* - change all together;
 * a density rule change needs grass.test.ts and the veg_walk / shore cams. */
import { soilGrassShare } from '../groundSoil';
import { clamp, lerp, smoothstep } from '../../core/math';
import { habitatPlotWeight, habitatSplatConfigAt, habitatTrailGrassMul } from '../../config/habitatLab';
import { GRASS_V1, type GrassKindTuning } from '../../config/grass';
import { MATERIAL_COUNT } from '../../config/materials';
import { WATER_V1 } from '../../config/water';
import { roleOf } from '../materials/realRows';
import type { HeightField } from '../height/height';
import { queryAt, type FieldProbe, type SplatQuery } from '../materials/splat';
import { placementWeights, plantWeights, vegetationView } from '../materials/placementSplat';
import { mossBias, mossPatch } from './grassField';
import { GROUND_RELIEF_V1 } from '../../config/terrain';

const RELIEF_REACH_M = GROUND_RELIEF_V1.octaves.reduce((s, o) => s + o.ampM, 0);

/** What grass may ask about a place: the same probe `world/scatter` uses. */
export interface GrassProbe {
  height: Pick<HeightField, 'heightAt' | 'cutsAt'>;
  fields: FieldProbe;
  /** World Y of the sea surface (WATER_V1.seaLevelM). Density ramps to zero across
   * WATER_V1.shore.vegFootM..vegTopM above it, so the beach stays sand. */
  seaLevelM: number;
}

/** Atlas channel layout: one RGBA block (gridN x gridN texels) per patch. */
export const GRID_CHANNELS = 4;
/** A: rgb = the three cut channels minus the patch base, a = grass density. */
export const A_CUT_FULL = 0;
export const A_CUT_MID = 1;
export const A_CUT_LOW = 2;
export const A_GRASS = 3;
/** B: rgb = the ground's own linear colour, a = moss-tuft density. */
export const B_COLOUR = 0;
export const B_MOSS = 3;

/** One patch's atlas rows, built once per patch and cached by the system. */
export interface GrassPatch {
  /** Patch grid coords (the hash input; the patch's world corner is
   * `ix * patchM, iz * patchM`). */
  ix: number;
  iz: number;
  /** The full-cut height at the patch centre, metres: what the grid is relative
   * to and what the vertex shader adds back. */
  baseY: number;
  /** Min/max of the full cut over the grid: the frustum box's Y span. */
  minY: number;
  maxY: number;
  /** gridN*gridN*4, row-major from the patch's west/north corner. */
  a: Float32Array;
  b: Float32Array;
}

/** The mean albedo of every ground layer, 3 floats a layer: `uMatAvgCol[l].rgb`,
 * i.e. what the ground itself draws where it stops sampling textures
 * (lib/ground.glsl's far average). The GUI tint lives in the terrain material's
 * own uniform bag and is deliberately not folded in: see grassSystem.refreshMeans. */
export type LayerMeans = Float32Array;

/* ------------------------------------------------------------------- the rules */

/** This kind's density from one place's splat weights, 0..1 (item 4): the
 * weighted grassiness of the layers the ground actually blends there. The sea
 * rejection is the caller's / the shader's, so one rule reads one input.
 *
 * The sand gate is the ONE exception to "one input", because
 * grassiness alone cannot express it: on the beach the splat is a BLEND (probe_shore
 * measures sand 0.55 with grass_ground 0.44 right through it), so the grass term keeps
 * a sward standing in the middle of the painted sand - at the 1.6 deg sunset those
 * blades throw 10 m shadows and read as black slivers on the beach (shore_fly.png).
 * So the density is multiplied by the same `1 - smoothstep(sandGateFoot, sandGateTop,
 * sandWeight)` terrain.frag gates the painted band with: one rule, one edge, and the
 * beach, the wet line and the grass stop together. */
export function densityAtQuery(
  q: Pick<SplatQuery, 'slopeDeg' | 'sand'> & { readonly moisture?: number },
  weights: readonly { layer: number; weight: number }[],
  cfg: GrassKindTuning
): number {
  let d = 0;
  let sand = 0;
  for (const w of weights) {
    const id = roleOf(w.layer); // RL3.1b: role, not id (see mossHomes)
    if (id === 'sand') sand += w.weight;
    d += w.weight * ((cfg.densityByLayer[id] ?? 0) + (cfg.ledgeByLayer?.[id] ?? 0));
  }
  d *= (1 - smoothstep(WATER_V1.shore.sandGateFoot, WATER_V1.shore.sandGateTop, sand)) * (1 - (q.sand ?? 0));
  // Continuous on purpose: a hard cut at `slopeMaxDeg` is an iso-slope contour,
  // i.e. a line drawn along every bank edge.
  return clamp(d * (1 - smoothstep(cfg.slopeRampDeg, cfg.slopeMaxDeg, q.slopeDeg)) * (q.moisture === undefined ? 1 : dryThinAt(q.moisture)), 0, 1);
}

/** GRASS_V1.dryThin at one moisture: the share of the sward dry ground keeps. The
 * terrain shader's cover term multiplies the same factor (grassCoverTsl). */
export function dryThinAt(moisture: number): number {
  const t = GRASS_V1.dryThin;
  return t.floor + (1 - t.floor) * smoothstep(t.lo, t.hi, moisture);
}

/** The ground's own colour at one place: the splat-weighted mean of the tinted
 * layer means - the same sum lib/ground.glsl's far pass makes, on the CPU. */
export function groundColourAt(
  weights: readonly { layer: number; weight: number }[],
  means: LayerMeans,
  out: number[]
): void {
  out[0] = 0;
  out[1] = 0;
  out[2] = 0;
  for (const w of weights) {
    out[0]! += means[w.layer * 3]! * w.weight;
    out[1]! += means[w.layer * 3 + 1]! * w.weight;
    out[2]! += means[w.layer * 3 + 2]! * w.weight;
  }
}

/* ----------------------------------------------------------------- the patch */

/** Moss-home splat weights at one place (the CPU twin of the shader's bias inputs).
 * The homes are named by LIVE id, so the read is the layer's ROLE (RL3.1b): where
 * `meadow_thatch` wins the splat the sward still grows on grass, and where
 * `forest_litter` wins moss still counts the forest floor. */
function mossHomes(w: readonly { layer: number; weight: number }[]): {
  rockW: number; grassW: number; sandW: number; forestW: number;
} {
  const r = { rockW: 0, grassW: 0, sandW: 0, forestW: 0 };
  for (const s of w) {
    const id = roleOf(s.layer); // RL3.1b: role, not id
    if (id === 'rock' || id === 'cliff_rock' || id === 'gravel') r.rockW += s.weight;
    else if (id === 'grass_ground') r.grassW += s.weight;
    else if (id === 'sand') r.sandW += s.weight;
    else if (id === 'forest_floor') r.forestW += s.weight;
  }
  return r;
}

/** One patch corner: grass density, moss density and ground colour.
 * Shore gate: density ramps out over shore.vegFootM..vegTopM above the sea (a
 * hard cut left a wall of grass at the waterline); the rocks use the same ramp.
 * Moss: where the moss patch field wins, the carpet thins to 25 %, over a WIDER
 * band (0.55..0.88) than the paint so it fades into the cushion over ~0.5 m.
 * The shader's 40-80 m view fade is not mirrored (per-patch thinning). */
function patchCorner(
  probe: GrassProbe, cx: number, cz: number, means: LayerMeans, cfg: typeof GRASS_V1,
  colour: number[]
): { grass: number; moss: number; hummock: number; wet: number; slopeDeg: number } {
  const q = queryAt(probe.height, probe.fields, cx, cz);
  // The worn path (docs/G13_HABITAT.md 4 H2) reads the rule table HERE too, so a
  // patch standing on the strip is built from the dirt the ground paints, not
  // from the sward that used to own the spot. `habitatSplatConfigAt` answers
  // SPLAT_V1 itself when no path is armed, so the shipped bake is bit-identical.
  const w = placementWeights(q, habitatSplatConfigAt(cx, cz));
  const shore = smoothstep(
    WATER_V1.shore.vegFootM,
    WATER_V1.shore.vegTopM,
    probe.height.heightAt(cx, cz) - probe.seaLevelM
  );
  // moss is a plant: it reads the plant splat (placementSplat.plantWeights), so
  // the 12-30 dry patches thin the sward but never move the moss mats
  const qv = vegetationView(q);
  const homes = mossHomes(plantWeights(q, habitatSplatConfigAt(cx, cz)));
  const bias = mossBias(qv, homes.rockW, homes.grassW, homes.forestW);
  const thinMask = clamp(mossPatch(cx, cz, bias, q.slopeDeg, 1, 0.55, 0.88) * (1 - homes.sandW), 0, 1);
  groundColourAt(w, means, colour);
  return {
    /* the habitat lab fades the FAR sward too: neighbours share a corner, so this
     * one multiply per corner bilinear-fades whole patches (no cut line). 1 off. */
    grass:
      shore *
      habitatPlotWeight(cx, cz) *
      habitatTrailGrassMul(cx, cz) *
      densityAtQuery(q, w, cfg.grass) *
      (1 - 0.75 * smoothstep(0.15, 0.95, thinMask)),
    moss: shore * habitatPlotWeight(cx, cz) * densityAtQuery(q, w, cfg.moss),
    wet: q.moisture,
    slopeDeg: q.slopeDeg,
    hummock: 0 // user 12-28: the relief is added per blade on the GPU
  };
}

/** PT.11: the grass density at ONE point - patchCorner's grass channel with
 * the colour out-param discarded (zero means: colour is never read here, and
 * the shore/slope/trail/splat rules are the blade field's own, so level 1 tufts
 * and level 2 patches grow exactly where the blades grow). Scratch buffers are
 * module-level: callers (the pt worker's site scoreMods) are sequential. */
const DENSITY_MEANS = new Float32Array(MATERIAL_COUNT * 3);
const DENSITY_COLOUR = [0, 0, 0];
export function grassDensityAt(probe: GrassProbe, x: number, z: number): number {
  const c = patchCorner(probe, x, z, DENSITY_MEANS, GRASS_V1, DENSITY_COLOUR);
  return c.grass * soilGrassShare(x, z, c.wet, c.slopeDeg);
}

/** Fill this patch's two atlas blocks: the three cut channels at gridN x gridN
 * points, and the bilinear of the four corners' density and colour (neighbours
 * share corners, so both are continuous across patch lines). */
export function buildPatch(
  probe: GrassProbe,
  ix: number,
  iz: number,
  means: LayerMeans,
  cfg: typeof GRASS_V1
): GrassPatch {
  const pm = cfg.patchM;
  const px = ix * pm;
  const pz = iz * pm;
  const cuts = new Float32Array(3);
  probe.height.cutsAt(px + pm / 2, pz + pm / 2, cuts, 0);
  const grass = new Float32Array(4);
  const moss = new Float32Array(4);
  const hummock = new Float32Array(4);
  const wet = [0, 0, 0, 0];
  const slope = [0, 0, 0, 0];
  const col = new Float32Array(12);
  const c = [0, 0, 0];
  for (let k = 0; k < 4; k++) {
    const corner = patchCorner(probe, px + (k & 1 ? pm : 0), pz + (k & 2 ? pm : 0), means, cfg, c);
    grass[k] = corner.grass;
    moss[k] = corner.moss;
    hummock[k] = corner.hummock;
    wet[k] = corner.wet;
    slope[k] = corner.slopeDeg;
    col[k * 3] = c[0]!;
    col[k * 3 + 1] = c[1]!;
    col[k * 3 + 2] = c[2]!;
  }
  const centreQ = queryAt(probe.height, probe.fields, px + pm / 2, pz + pm / 2);
  // User 12-28: the blades add the GPU relief themselves (groundReliefTsl), so the
  // atlas holds the bare cuts; the bounds widen by the relief's reach instead.
  void centreQ;
  const baseY = cuts[0]!;
  return fillPatchGrid(probe, ix, iz, baseY, cfg, grass, moss, wet, slope, col);
}

/** The gridN x gridN blocks: cut heights (minus baseY) and the bilinear fill. */
function fillPatchGrid(
  probe: GrassProbe, ix: number, iz: number, baseY: number, cfg: typeof GRASS_V1,
  grass: Float32Array, moss: Float32Array, wet: readonly number[], slope: readonly number[], col: Float32Array
): GrassPatch {
  const n = cfg.gridN;
  const pm = cfg.patchM;
  const step = pm / (n - 1);
  const a = new Float32Array(n * n * GRID_CHANNELS);
  const b = new Float32Array(n * n * GRID_CHANNELS);
  const cuts = new Float32Array(3);
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const o = (j * n + i) * GRID_CHANNELS;
      probe.height.cutsAt(ix * pm + i * step, iz * pm + j * step, cuts, 0);
      const fx = i / (n - 1);
      const fz = j / (n - 1);
      const hAdd = 0; // relief is added per blade on the GPU (see buildPatch)
      a[o + A_CUT_FULL] = cuts[0]! + hAdd - baseY;
      a[o + A_CUT_MID] = cuts[1]! + hAdd - baseY;
      a[o + A_CUT_LOW] = cuts[2]! + hAdd - baseY;
      // the open soil is finer than the 8 m corners: evaluated per texel (1 m)
      a[o + A_GRASS] = bilinear4(grass, fx, fz, 1, 0) *
        soilGrassShare(ix * pm + i * step, iz * pm + j * step, bilinear4(wet, fx, fz, 1, 0), bilinear4(slope, fx, fz, 1, 0));
      b[o + B_COLOUR] = bilinear4(col, fx, fz, 3, 0);
      b[o + B_COLOUR + 1] = bilinear4(col, fx, fz, 3, 1);
      b[o + B_COLOUR + 2] = bilinear4(col, fx, fz, 3, 2);
      b[o + B_MOSS] = bilinear4(moss, fx, fz, 1, 0);
      const y = cuts[0]! + hAdd;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return { ix, iz, baseY, minY: minY - RELIEF_REACH_M, maxY: maxY + RELIEF_REACH_M, a, b };
}

/** Bilinear over four corner samples (order 00, 10, 01, 11) with `stride`
 * values a corner: the CPU twin of the texture's LINEAR filter. */
function bilinear4(c: ArrayLike<number>, fx: number, fz: number, stride: number, ch: number): number {
  return (
    c[ch]! * (1 - fx) * (1 - fz) +
    c[stride + ch]! * fx * (1 - fz) +
    c[2 * stride + ch]! * (1 - fx) * fz +
    c[3 * stride + ch]! * fx * fz
  );
}

/** Bilinear inside one atlas block, in float64 (the GPU reads the float16
 * copy). `u`, `v` run 0..1 across the patch. Used by the bilinear-error gate in
 * grass.test.ts and by `censusAt`. */
export function sampleBlock(
  block: Float32Array,
  n: number,
  u: number,
  v: number,
  ch: number
): number {
  const gx = clamp(u * (n - 1), 0, n - 1.0001);
  const gz = clamp(v * (n - 1), 0, n - 1.0001);
  const i0 = Math.floor(gx);
  const j0 = Math.floor(gz);
  const fx = gx - i0;
  const fz = gz - j0;
  const r = (i: number, j: number): number => block[(j * n + i) * GRID_CHANNELS + ch]!;
  return lerp(lerp(r(i0, j0), r(i0 + 1, j0), fx), lerp(r(i0, j0 + 1), r(i0 + 1, j0 + 1), fx), fz);
}
