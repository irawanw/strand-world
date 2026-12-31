/* materialVariants.ts - extra scans per ground material.
 * Purpose: one photo per material, however well it is hex-tiled, still shows its own
 * motif every few metres. Each material here gets one or two
 * MORE CC0 scans of the same kind of ground; lib/ground.glsl lets every hex cell pick one
 * of the material's scans by a hash of the cell, so neighbouring cells show different
 * photos as well as different rotations and offsets.
 * Layout: the texture arrays hold the MATERIALS_V1 layers first (index == rule layer),
 * then these rows in this order. `slice` below is that array index.
 * Colour: every variant is pivoted onto its base layer's measured mean AND per-channel
 * spread (uMatVarGain/uMatVarBias, computed here from the means materialArrays measures
 * off the packed bytes), so a cell swap changes the GRAIN, never the hue.
 * Curation: `node tools/check_variant_hue.mjs` lists each scan's mean-hue distance from
 * its base and names the ones over 20 deg; a scan that far away is another ground and no
 * pivot can hide it (it would need a bias that crushes the scan's darks). Two rows went
 * that way on 10-31 (`rock`/rock_ground 25.4 deg, `forest_floor`/lichen_rock 25.2 deg,
 * the lilac in the `golf1` shot).
 * Parsed by tools/pack_materials.mjs and tools/fetch_assets.mjs with a regex: keep one
 * `{ base: '...', asset: '...' }` object per line.
 * How to change safely: add/remove a line, then `node tools/fetch_assets.mjs --repin`
 * (it prints the new sha256 pins to paste) and `node tools/pack_materials.mjs`. */
import { MATERIALS_V1, type MatId } from './materials';

export interface MaterialVariant {
  readonly base: MatId;
  /** Poly Haven asset id (CC0) */
  readonly asset: string;
}

export const MATERIAL_VARIANTS_V1: readonly MaterialVariant[] = [
  { base: 'grass_ground', asset: 'aerial_grass_rock' },
  { base: 'grass_ground', asset: 'grass_ground' },
  { base: 'forest_floor', asset: 'aerial_rocks_02' },
  { base: 'dirt', asset: 'brown_mud_rocks_01' },
  { base: 'dirt', asset: 'forest_ground_04' },
  { base: 'gravel', asset: 'gravel_stones' },
  { base: 'gravel', asset: 'rocks_ground_02' },
  { base: 'rock', asset: 'rocky_terrain_03' },
  { base: 'cliff_rock', asset: 'dark_rock_02' },
  { base: 'sand', asset: 'coast_sand_05' },
  { base: 'sand', asset: 'coast_sand_02' },
  { base: 'dirt', asset: 'trail_dirt' },
  { base: 'gravel', asset: 'trail_grit' }
];

/** The walked strip's own ground (P2a-R, docs/P2_REAL_GROUND.md). These two scans are in
 * the array and in NO layer's live variant count: `uMatVar` stays what it was, so the open
 * world's pixels do not move, and the lab composition hands them to the strip's dirt and
 * pebble rows through `uMatTrailScan`. Keep them LAST in the list - a layer's live scans
 * must stay one contiguous run, because `uMatVar` is (first, count). */
export const TRAIL_SCAN_ASSETS: readonly string[] = ['trail_dirt', 'trail_grit'];

export const isTrailScan = (v: MaterialVariant): boolean => TRAIL_SCAN_ASSETS.includes(v.asset);

/** Array slice of one trail scan, or -1 when the row is not packed. */
export function trailScanSlice(asset: string): number {
  const j = MATERIAL_VARIANTS_V1.findIndex((v) => v.asset === asset && isTrailScan(v));
  return j < 0 ? -1 : MATERIALS_V1.length + j;
}

/** No override anywhere: what the live page and an unarmed lab carry. */
export function zeroTrailScans(): Float32Array {
  return new Float32Array(MATERIALS_V1.length * 2);
}

/** Per rule layer (slice, min strip cover): inside the walked strip this layer shows the
 * scanned trail surface instead of its own variant pick. `rows` name the layers the strip
 * wins by rule - the same dirt and pebble rows the CPU splat gives the path. */
export function trailScanTable(
  picks: readonly { readonly row: number; readonly asset: string }[],
  coverMin: number
): Float32Array {
  const out = zeroTrailScans();
  for (const p of picks) {
    const slice = trailScanSlice(p.asset);
    if (slice < 0 || p.row < 0 || p.row >= MATERIALS_V1.length) continue;
    out[p.row * 2] = slice + 1; // +1 so a zero keeps meaning "no override"
    out[p.row * 2 + 1] = coverMin;
  }
  return out;
}

/** Array-slice id of a variant (also its assets/raw directory). */
export const variantId = (v: MaterialVariant): string => `v_${v.asset}`;

/** Every array slice in pack order: the eight rule layers, then the variants. */
export const MATERIAL_SLICE_IDS: readonly string[] = [
  ...MATERIALS_V1.map((d) => d.id),
  ...MATERIAL_VARIANTS_V1.map(variantId)
];

/** Per rule layer: (first variant slice, number of scans incl. the base), the trail-strip
 * scans excluded - see TRAIL_SCAN_ASSETS. The shader
 * picks slice `k == 0 ? layer : first + k - 1` for k in [0, count). */
export function variantTable(): Float32Array {
  const out = new Float32Array(MATERIALS_V1.length * 2);
  MATERIALS_V1.forEach((d, i) => {
    let first = -1;
    let count = 1;
    MATERIAL_VARIANTS_V1.forEach((v, j) => {
      if (v.base !== d.id || isTrailScan(v)) return; // the strip's scans are not the world's
      if (first < 0) first = MATERIALS_V1.length + j;
      count++;
    });
    out[i * 2] = first < 0 ? i : first;
    out[i * 2 + 1] = count;
  });
  return out;
}

/** Rule layer each slice belongs to (identity for the first eight). */
export function sliceBase(): number[] {
  return [
    ...MATERIALS_V1.map((_, i) => i),
    ...MATERIAL_VARIANTS_V1.map((v) => MATERIALS_V1.findIndex((d) => d.id === v.base))
  ];
}

/** Array slices the shader's uMatVarGain can address (GLSL needs a fixed size). */
export const MAT_SLICE_MAX = 27;

/** One scan per layer: (layer, 1) for every rule layer - the fallback pack's table. */
export function identityVariants(): Float32Array {
  const out = new Float32Array(MATERIALS_V1.length * 2);
  MATERIALS_V1.forEach((_, i) => {
    out[i * 2] = i;
    out[i * 2 + 1] = 1;
  });
  return out;
}

/** The band a pivot gain may move within. The MEAN match stays exact at any gain (the bias
 * absorbs whatever the gain left), so this band only limits how far the SATURATION may
 * move. `node tools/check_variant_hue.mjs` measures the shipped scans at 0.47 (`rock` /
 * rocky_terrain_03, a scan with twice its base's per-channel spread) up to 2.4 (`gravel` /
 * gravel_stones, a flat grey); letting those through whole would flatten the first into a
 * wash and crunch the second into noise. So saturation is matched part of the way, and the
 * hue gate plus the DROP list above are what keep the colour difference invisible. */
export const VARIANT_GAIN_LO = 0.6;
export const VARIANT_GAIN_HI = 1.7;

/** One array slice's linear-light albedo transform: `albedo * gain + bias`. */
export interface SliceColour {
  readonly gain: { x: number; y: number; z: number };
  readonly bias: { x: number; y: number; z: number };
}

/** The pivot that pulls a variant scan onto its base layer's colour, per channel, from
 * the MEASURED mean (`col`) and spread (`dev`) of both slices in LINEAR light.
 * A gain alone moves a scan's mean but cannot change its saturation - scaling leaves
 * std/mean alone - and a mean-only match is exactly what left neighbouring hex cells a
 * slightly different colour: from 40 m up that is the "golf land" print the review
 * reported 10-31 19:05. Pivoting at the variant's own mean matches both at once:
 *   gain = base spread / variant spread   (the spread)
 *   bias = base mean - gain * variant mean (the mean, back on the base's)
 * Rule slices are identity. Clamping the gain does NOT break the mean match: the bias is
 * computed from the clamped gain, so the variant's mean still lands on the base's.
 * A negative bias flattens a scan's darkest texels to black where
 * `gain * texel < variant mean - base mean`; the tool above measures that at 0-12 per cent
 * of the texels of the ten scans we ship (sRGB), the price of two scans being one colour. */
export function variantColour(
  col: readonly { x: number; y: number; z: number }[],
  dev: readonly { x: number; y: number; z: number }[],
  variants: boolean
): SliceColour[] {
  const base = sliceBase();
  const gainOf = (baseSpread: number, variantSpread: number): number =>
    Math.min(VARIANT_GAIN_HI, Math.max(VARIANT_GAIN_LO, baseSpread / Math.max(variantSpread, 1e-4)));
  const out: SliceColour[] = [];
  for (let s = 0; s < MAT_SLICE_MAX; s++) {
    const c = col[s];
    const cd = dev[s];
    const bi = base[s] ?? s;
    const b = col[bi];
    const bd = dev[bi];
    if (!variants || !c || !b || !cd || !bd || s < MATERIALS_V1.length) {
      out.push({ gain: { x: 1, y: 1, z: 1 }, bias: { x: 0, y: 0, z: 0 } });
      continue;
    }
    const gain = {
      x: gainOf(bd.x, cd.x),
      y: gainOf(bd.y, cd.y),
      z: gainOf(bd.z, cd.z)
    };
    out.push({
      gain,
      bias: { x: b.x - gain.x * c.x, y: b.y - gain.y * c.y, z: b.z - gain.z * c.z }
    });
  }
  return out;
}
