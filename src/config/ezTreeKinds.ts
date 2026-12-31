/* ezTreeKinds.ts (TE1) - the grove's KINDS as DATA: every tree, bush and leaf
 * comes from ez-tree v2.0.0's OWN shipped presets, not a preset we invented.
 * (planner TE1 brief 06:00, user 05:50: "use all of kind of tree and brush and
 * leaves from there rather to invent ourself".) The preset JSON is loaded
 * AS-SHIPPED (shape, seed, bark type, leaf type, texture scale); this file adds
 * only WHICH preset fills WHICH habitat slot and the placement scale - never a
 * shape edit. The v1 invented presets stay one URL away (`?ezv1=1`) until the
 * user accepts this set, per the brief.
 *
 * Inputs: none - pure data. Outputs: `EZ_PRESETS` (the 15 shipped presets, each
 * naming its own bark set + leaf sprite + trunk length, read off the JSON in
 * vendor/ez-tree/presets), `EZ_SLOTS` (habitat slot -> preset names + one reason
 * each) and `ezBarkUrls`/`ezLeafUrl` (the pack paths under public/eztree).
 *
 * Invariants:
 * - The bark/leaf/type/trunk numbers here are COPIED from the preset JSONs, not
 *   re-derived; `ezTreeKinds.test.ts` re-reads the JSONs and asserts they still
 *   match, so a re-vendor that renames a bark set fails a test, not a shot.
 * - Presets are authored as ~24-70 m giants (the bush spike "grew a 42 m oak");
 *   `slotScale` brings each to a real size, and it is here (data) because the
 *   size is composition, not shape. The loader multiplies branch LENGTHS only
 *   (heroAssets.ts: the trunk-radius product already carries the scale down).
 * - `EZ_SLOTS` keys are the habitat slots the scatter gates already use (the
 *   TREE_SPECIES birch/pine/broadleaf + the bush kind); a slot lists its presets
 *   in the order the grove picker assigns variants, so the model index stays
 *   deterministic (world/scatter/trees.ts).
 * How to change safely: to swap a slot's tree, change its preset-name list here
 * (one line, found through this file) - never edit a preset JSON, and never add
 * a shape field. To add a bark set, add its id to `EZ_BARK_SETS`, fetch it
 * (tools/fetch_eztree.mjs) and add the row. */
import { EZ_KIND_ROWS, SLOTS, isGroveSlot, propsInSlot } from '../catalog/props';

/** The bark sets and leaf sprites, owned by the catalog (`catalog/props/rows.ts`) so a
 * species word does not live in `src/config/`. Re-exported because every caller of this
 * file has always imported them from here. */
export type { EzBarkSet, EzLeaf } from '../catalog/props/rows';
import type { EzBarkSet, EzLeaf } from '../catalog/props/rows';

/** One shipped preset, as the loader needs it: which textures it wears and how tall it
 * grows, all copied from `vendor/ez-tree/presets/<file>.json`. */
export interface EzPreset {
  /** THE CATALOG ROW ID (SC1-S3d). The grove's variant pick hashes on this, not on a
   * position, so a row may be appended, renamed or reordered without re-dealing the
   * trees of every other kind. `name` is derived from it 1:1; the id is what travels. */
  id: string;
  /** THIS variant's name: a shipped preset's own key, or a second seed's own name (the
   * catalog row's id, spaced and titled). It is what a variant is listed as, what
   * `?ezSolo=` matches, and the key `ezPreset()` takes - so it is unique per row. */
  name: string;
  /** the key to hand `Tree.loadPreset`: ALWAYS a preset the vendored library ships.
   * Equal to `name` for the 15 shipped presets, and to the parent's for a second seed. */
  load: string;
  /** the JSON file under vendor/ez-tree/presets (lower-case, underscored). */
  file: string;
  /** ez-tree's own seed, when the row asks for a SECOND one than the JSON's. The preset
   * is still applied VERBATIM: this is the library's own determinism knob, set on
   * `options.seed` before `generate()`, and nothing else in `options` is touched. It is
   * how the brief's A1 kind (`oak_medium_b`, "a 2nd seed of oak_medium") is a row. */
  seed?: number;
  bark: EzBarkSet;
  leaf: EzLeaf;
  /** level-0 branch length in metres, straight from the JSON (a giant). */
  trunkM: number;
}

/** 'ash_small' -> 'Ash Small', 'bush_3' -> 'Bush 3': the display form of a catalog id,
 * which for the 15 shipped presets IS ez-tree's own preset key. */
export function presetDisplayName(id: string): string {
  return id.split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

/** 'Ash Small' -> 'ash_small': the JSON a preset key reads from. */
export function presetJsonName(preset: string): string {
  return preset.toLowerCase().replace(/\s+/g, '_');
}

/** The shipped presets the catalog declares (SC1-S3): `catalog/props/trees.ts` and
 * `catalog/props/shrubs.ts`, derived in DECLARATION order, because the model index is
 * built from this array's order. A kind is added by adding a ROW there - the brief's A1
 * test - and `catalog.test.ts` pins this list's contents and order against the literal
 * table it replaced, so a row that moves a tree in the world fails a test, not a shot.
 */
export const EZ_PRESETS: readonly EzPreset[] = EZ_KIND_ROWS.map((r) => ({
  id: r.id,
  name: presetDisplayName(r.id),
  load: r.source.preset,
  file: presetJsonName(r.source.preset),
  ...(r.source.seed === undefined ? {} : { seed: r.source.seed }),
  bark: r.look.bark,
  leaf: r.look.leaf,
  trunkM: r.look.trunkM
}));

/** Look up a preset by its ez-tree name (throws on a typo - a grove missing a
 * kind is a whole-forest bug, so it must be loud, not a silent skip). */
export function ezPreset(name: string): EzPreset {
  const p = EZ_PRESETS.find((x) => x.name === name);
  if (!p) throw new Error(`ezTreeKinds: no shipped preset "${name}"`);
  return p;
}

/** One habitat slot -> the ez-tree presets that fill it, in variant order. */
export interface EzSlot {
  /** the scatter habitat slot (a TREE_SPECIES key, or 'bush'). */
  slot: string;
  /** ez-tree preset names, in the order the picker assigns them. */
  presets: readonly string[];
  /** uniform scale on the giant preset, to reach a real height (metres/level-0). */
  scale: number;
  /** why THESE presets for this slot (one line, the brief's requirement). */
  reason: string;
}

/** The habitat table, derived from the catalog's slots (SC1-S3): the slots whose kinds
 * are all ez-tree presets - which is exactly the grove's three tree slots plus the shrub
 * slot, and excludes the shore and the scree, which this loader does not build. ALL 15
 * shipped presets are used (12 trees + 3 bushes - the user 05:50 "use ALL of kind of tree
 * and brush and leaves from there"; planner 07:15 "if a Large is too big for a slot,
 * slotScale it - do not drop it"), and `presets` is the slot's variant order, which IS the
 * model index (`world/scatter/trees.ts`). Slot keys match config/scatterKinds TREE_SPECIES
 * (+ bush); the scatter gates already plant these species on this ground, so only the
 * SHAPE source changes - birch keeps the moist valley, pine the higher dry slope,
 * broadleaf the low sheltered ground. `ezTreeKinds.test.ts` asserts every EZ_PRESETS entry
 * appears here, so a kind can never be quietly dropped again. */
export const EZ_SLOTS: readonly EzSlot[] = SLOTS.filter(isGroveSlot).map((s) => ({
  slot: s.slot,
  presets: propsInSlot(s.slot).map((r) => presetDisplayName(r.id)),
  scale: s.scale,
  reason: s.reason
}));

/** The pack the build ships (public/eztree). `base` is Vite's base ('/' or
 * '/preview/'), so the URL is correct on the live and preview hosts alike. */
export function ezBarkUrls(set: EzBarkSet, base = '/'): Record<'color' | 'normal' | 'roughness', string> {
  const p = `${base}eztree/bark/`;
  return {
    color: `${p}${set}_1K-JPG_Color.jpg`,
    normal: `${p}${set}_1K-JPG_NormalGL.jpg`,
    roughness: `${p}${set}_1K-JPG_Roughness.jpg`
  };
}

export function ezLeafUrl(leaf: EzLeaf, base = '/'): string {
  return `${base}eztree/leaves/${leaf}.png`;
}

/** The `Tree.createGeometry(detail)` levels that fill the tree3d near/mid/far buckets.
 * TE1 brief step 4 asked for them ("one skeleton, no silhouette change"); TE3 (planner
 * 13:26: "fill the tree3d mid/far buckets from ez-tree's OWN createGeometry(detail)
 * levels = config EZ_LOD_DETAIL ... three createGeometry calls, so the silhouette holds
 * and the existing tree3d crossfade (overlapM) carries the hand-over") built them into
 * `ezVariantGeometry`. MEASURED, NOT SHIPPED: the levels are armed by `?ezLod=1` only and
 * the default stays the rank-prefix cut, because on the 3060 the levels cost 7-8 % of the
 * frame at both the c1 walk and `veg_grove_far` even though they cut the triangles per
 * instance roughly in half (mid 0.42x of near against the prefix's 0.80x, far 0.25x
 * against 0.72x): fewer triangles, but `leafScale` enlarges the cards that stay, so a far
 * crown costs more PIXELS, and the extra build work lands as a stall in the streaming
 * window (p95 39.7 -> 44.6 ms). Numbers in docs/arch/P2_REPORT.md `## TE3`.
 * What the shipped prefix cut does, for the record: it drops leaf cards but keeps every
 * branch ring and radial segment, so a far tree keeps the near tree's branch cost and
 * loses its shape instead of its triangles - cheap to draw, and the reason a far grove
 * reads thinner than a near one. These levels thin rings + radial segments + leaves together and enlarge the
 * cards that stay, so the canopy cover holds while the cost falls with distance.
 * `near` is the SHIPPED look: it is the TE2 density value (the note that used to sit on
 * EZ_TREE_DETAIL - the crown's brightness is a function of how many leaf quads stack per
 * m^3, so this line is a light value as well as a shape value), and the ladder steps
 * DOWN from it. `tools/te3_lod_probe.mjs` reads these numbers out of this file and prints
 * the triangles and createGeometry time each level costs per preset. */
export const EZ_LOD_DETAIL = {
  near: { sectionStride: 1, segmentFactor: 1, leafStride: 2, leafScale: 1.15 },
  mid: { sectionStride: 2, segmentFactor: 0.6, leafStride: 4, leafScale: 1.6 },
  far: { sectionStride: 3, segmentFactor: 0.4, leafStride: 8, leafScale: 2.2 }
} as const;

/** Per-preset scale for the three shipped BUSH presets, derived from their catalog rows
 * (`catalog/props/shrubs.ts`, where each shrub carries its own `look.scale`). Data, not
 * code, and measured, not guessed: `tools/ez_bush_probe.mjs` grows each preset headless
 * and prints its raw box - Bush 1 = 28.28 m tall, Bush 2 = 31.10 m, Bush 3 = 19.18 m - and
 * the scale brings each to ~1 m at the instance, which the scatter then scales 0.4-1.8x
 * (config/scatter.ts), so the on-screen shrub stays in the brief's 0.9-2.0 m band instead
 * of becoming a small tree. A shrub slot scale of 1 is why this cannot live on the slot.
 * How to change safely: re-run the probe, change the row, re-shoot `veg_bush_at`. */
export const EZ_BUSH_SCALE: Readonly<Record<string, number>> = Object.fromEntries(
  EZ_KIND_ROWS.filter((r) => r.slot === 'bush').map((r) => [presetDisplayName(r.id), r.look.scale ?? 1])
);

/** The shrub's ONE mesh LOD, as ez-tree's own `createGeometry(detail)` block. The
 * shrub kind has no third LOD - the mesh draws out to `lodM` (60 m) before the
 * two-quad card takes over - so its per-instance triangle count is paid at EVERY
 * distance, and the as-shipped full level costs 13.9k / 4.8k / 16.2k tris per shrub
 * (probe, above), which a 1 m plant cannot pay. This is createGeometry's own
 * thinning of the SAME skeleton (fewer rings, segments and leaf quads - no
 * silhouette change, the brief's LOD rule), NOT a shape edit. `leafScale` stays 1:
 * a shrub leaf is already small, enlarging it would read as blobs.
 * Measured result: 6.3k / 2.0k / 8.3k tris per shrub. */

export const EZ_BUSH_DETAIL: Readonly<Record<string, number>> = {
  sectionStride: 2,
  segmentFactor: 0.6,
  // TE1 (planner 12:08 fix 2): leafStride 2 -> 3 and leafScale 1 -> 1.15. The
  // shrub shader has NO crown-depth AO (its `ao` is the constant 0.9 - there is no
  // aDepth on a shrub), so a DENSE ez shrub has nothing to darken its interior and
  // the stacked cards read brighter than the sunlit sward beside them. Thinning the
  // cards and enlarging the kept ones holds the canopy cover at a lower stack depth
  // - the same createGeometry knob, still the shipped skeleton.
  leafStride: 3,
  leafScale: 1.15
};

