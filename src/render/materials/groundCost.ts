/* groundCost.ts - the analytic texture-fetch budget of the ground pass.
 * Purpose: count, from SPLAT_V1.render and config/materials alone, how many texture
 * fetches shaders/lib/ground.glsl issues for one ground pixel at a given view
 * distance, so the agreed budget (TERRAIN_GUIDE section 11) is a number in
 * shots/latest/report.json and a unit test instead of a claim in a comment.
 * Inputs: SPLAT_V1 (the same object the uniforms are built from) and the layer count.
 * Outputs: `fetchesPerPixel(viewZ, { steep })` for one pixel, `groundFetchBands()`
 * for the worst case per distance band, `worstGroundFetches()` for the single worst
 * pixel in the frame.
 * Invariants: this counts FETCH INSTRUCTIONS as the GLSL is written, on the worst
 * pixel (every layer at full weight):
 *   - a plain layer sample is 3 fetches (albedo, detail, sRAO); the shader's second
 *     read of `texture2D(uMatDetail, at)` is the identical expression and any driver
 *     common-subexpression-eliminates it, so it is not counted twice;
 *   - a hex layer sample is 7 (3 rotated albedo + 3 detail + 1 sRAO at the plain uv);
 *   - where two forms CROSS-FADE (hex -> per-cell, triplanar -> ground plane) both
 *     are sampled, which is the price of a contour-free handover;
 *   - a triplanar face samples the TWO dominant planes only;
 *   - past `avgToM` the ground is each layer's stored mean colour: zero fetches.
 * It deliberately excludes the per-pixel fetches that are not the ground material
 * (the curvature/field textures, cloud shadow), which do not change with the budget.
 * How to change safely: any change here must match a change in ground.glsl, and
 * splat.test.ts / groundCost.test.ts fail when the two disagree about the shape of
 * the budget; the real number to trust is `npm run bench:3060`'s ground pass ms.
 * See also: docs/ARCHITECTURE.md "Ground material library". */
import { SPLAT_V1 } from '../../config/splat';
import type { SplatConfig } from '../../config/splatTypes';

/** One layer sampled through the cheap per-cell frame: albedo + detail + sRAO. */
const FETCH_PLAIN_LAYER = 3;
/** One layer through the hex frame: three rotated albedo, three detail and three sRAO
 * (each cell may show a different variant scan, so roughness/AO follow the same uvs). */
const FETCH_HEX_LAYER = 9;
/** The micro grain is PROCEDURAL value noise on a metre
 * lattice, so it costs ALU and no texture fetch - it stays 0 here on purpose. */
export const FETCH_MICRO = 0;
/** Hex-tiling runs on the two dominant slots only. */
export const HEX_SLOTS = 2;
/** A triplanar face samples the two dominant axis planes. */
const TRIPLANAR_PLANES = 2;

export interface FetchBand {
  /** the band's near edge, metres of view distance */
  readonly fromM: number;
  /** the far edge, or Infinity for the last band */
  readonly toM: number;
  /** fetches of the WORST pixel inside the band (all layers weighted, steep if that
   * is worse), i.e. the value at the band's near edge */
  readonly fetches: number;
  /** what the ground is made of there, for the shots report */
  readonly why: string;
}

/** How many of the `topK` layer slots still fetch at this distance. The shader fades
 * a slot with a smoothstep, but a slot keeps paying while its weight is above zero,
 * so the count steps at `layersMidM` (slots 3-4 stop) and stops falling there: the
 * runner-up holds `GROUND_TWO_FLOOR` of its rule weight to `avgToM` (
 * - one textured layer is winner-takes-all, which paints every far hillside in one
 * stored colour behind a hard line), and everything stops at `avgToM`. */
export function activeLayerSlots(viewZ: number, cfg: SplatConfig = SPLAT_V1): number {
  const r = cfg.render;
  if (viewZ >= r.avgToM) return 0;
  if (viewZ < r.layersMidM) return cfg.topK;
  return 2;
}

/** True while the hex form is sampled at all (alone or mid-cross-fade). */
function hexTaps(viewZ: number, cfg: SplatConfig): boolean {
  return viewZ < cfg.render.hexNearM + cfg.render.hexRampM;
}

/** True while the hex form is still the FULL result (no per-cell blend alongside). */
function hexPure(viewZ: number, cfg: SplatConfig): boolean {
  return viewZ < cfg.render.hexNearM;
}

/** Fetches for one LAYER SLOT at this distance: the ground-plane frame or the two
 * dominant triplanar planes, and both frames while they cross-fade. `hexAllowed` is
 * false for the minority slots, which the shader keeps on the cheap per-cell frame. */
function layerFetches(
  viewZ: number,
  steep: boolean,
  cfg: SplatConfig,
  hexAllowed: boolean
): number {
  const r = cfg.render;
  // On a face, hex dies out by triHexMaxM (three samples a plane is already the
  // budget); on the ground plane it runs to hexNearM.
  const hexOn = hexAllowed && (steep ? viewZ < r.triHexMaxM : hexTaps(viewZ, cfg));
  const hexBlend = hexAllowed &&
    (steep
      ? viewZ >= r.triHexMaxM - r.triHexRampM && viewZ < r.triHexMaxM
      : !hexPure(viewZ, cfg) && hexTaps(viewZ, cfg));
  const perPlane = (hexOn ? FETCH_HEX_LAYER : 0) + (hexBlend || !hexOn ? FETCH_PLAIN_LAYER : 0);
  return perPlane * (steep ? TRIPLANAR_PLANES : 1);
}

/** Past macroBakeM the macro field is ONE texture fetch
 * (macro.glsl's groundMacroView + macroTexture.ts bake); inside it, it is ALU
 * (groundMacroCalc), so the count stays 0 there. */
export const FETCH_MACRO_BAKE = 1;

/** The worst ground pixel at `viewZ` metres: every layer slot at full weight, the two
 * dominant ones through the hex frame and the rest through the per-cell frame. */
export function fetchesPerPixel(
  viewZ: number,
  opts: { steep: boolean },
  cfg: SplatConfig = SPLAT_V1
): number {
  const macro = viewZ > cfg.render.macroBakeM ? FETCH_MACRO_BAKE : 0;
  const slots = activeLayerSlots(viewZ, cfg);
  if (slots === 0) return macro;
  let sum = 0;
  for (let i = 0; i < slots; i++) {
    sum += layerFetches(viewZ, opts.steep, cfg, i < HEX_SLOTS);
  }
  return sum + FETCH_MICRO + macro;
}

/** The distance bands the config defines, with the worst pixel in each. The edges are
 * the config's own distances, so a number here names a knob in config/splat.ts. */
export function groundFetchBands(cfg: SplatConfig = SPLAT_V1): FetchBand[] {
  const r = cfg.render;
  const edges = [
    0,
    r.macroBakeM, // the bake fetch starts here
    r.triHexMaxM - r.triHexRampM,
    r.triHexMaxM,
    r.hexNearM,
    r.hexNearM + r.hexRampM,
    r.layersMidM,
    r.layersOutM,
    r.avgFromM,
    r.avgToM,
  ].filter((e, i, a) => i === 0 || (e > 0 && e > a[i - 1]!));
  const out: FetchBand[] = [];
  for (let i = 0; i < edges.length; i++) {
    const from = edges[i]!;
    const to = i + 1 < edges.length ? edges[i + 1]! : Infinity;
    // The near edge is the worst: every fade only ever removes work.
    const flat = fetchesPerPixel(from + 0.001, { steep: false }, cfg);
    const steep = fetchesPerPixel(from + 0.001, { steep: true }, cfg);
    out.push({
      fromM: from,
      toM: to,
      fetches: Math.max(flat, steep),
      why: describe(from + 0.001, flat >= steep, cfg),
    });
  }
  return out;
}

/** What the worst pixel in the band actually is, for the shots report. */
function describe(viewZ: number, flatWorst: boolean, cfg: SplatConfig): string {
  const r = cfg.render;
  const slots = activeLayerSlots(viewZ, cfg);
  if (slots === 0) return 'zero fetches: stored mean colour';
  let frame: string;
  if (!flatWorst) {
    frame = viewZ < r.triHexMaxM ? 'hex on 2 of the layers, 2 triplanar planes' : '2 triplanar planes';
  } else if (hexPure(viewZ, cfg)) {
    frame = `hex frame on ${Math.min(HEX_SLOTS, slots)} layers, per-cell on the rest`;
  } else if (hexTaps(viewZ, cfg)) {
    frame = 'hex + per-cell cross-fade on the top 2 layers';
  } else {
    frame = 'per-cell frame, ground plane';
  }
  return `${slots} layers, ${frame}`;
}

/** The single worst pixel anywhere in the frame, for the report's headline number. */
export function worstGroundFetches(cfg: SplatConfig = SPLAT_V1): number {
  return groundFetchBands(cfg).reduce((m, b) => Math.max(m, b.fetches), 0);
}

/** One line for a report: `48 worst | 0-9 hex x2 | ... | 400+ zero`. */
export function formatFetchBands(cfg: SplatConfig = SPLAT_V1): string {
  const bands = groundFetchBands(cfg)
    .map((b) => `${Math.round(b.fromM)}-${Number.isFinite(b.toM) ? Math.round(b.toM) : 'inf'}m:${b.fetches}`)
    .join(' ');
  return `worst ${worstGroundFetches(cfg)} fetches/px | ${bands}`;
}
