/* rows.ts (SC1-S3) - what one prop KIND is, as data.
 *
 * The brief's A1 test: a new kind must be ONE ROW IN THIS FOLDER, with zero code
 * files changed. That only holds if a row carries everything a builder needs to know
 * that is specific to the kind - which shape it is, which slot asks for it, which LOD
 * profile decides its forms, how big it grows, what it wears, whether it casts - and
 * nothing outside this folder names a species or a preset. `arch_check` counts species
 * words outside `src/catalog/` and `catalogRatchet.test.ts` counts the preset names;
 * both may only shrink.
 *
 * A row is DATA: no function, no import of three.js, no import of a system. The
 * families that already build themselves (`config/ezTreeKinds.ts` derives its tables
 * from these rows) read them; the rows that only DECLARE a kind - the shore palms and
 * the scree stones, whose geometry is still built by their own module - are here so a
 * slot asks for one thing by name, and they say so in their own file. Nothing reads
 * `shadow` yet: it records what every kind does today (all four cast), so SC2 can turn
 * it into the material's decision instead of a fourth copy of the answer.
 *
 * How to change safely: add a row, run `npm run check` (the derivation tests fail if a
 * row breaks the order the model index is built from), then the golden. Never add a
 * behaviour field to a row - that is a code file, and it belongs to a step. */

/** The three bark sets the shipped ez-tree presets reference (CC0). Owned here, so a
 * species word does not live in `src/config/`. */
export type EzBarkSet = 'Bark001' | 'Bark002' | 'Bark003';

/** The four leaf sprites ez-tree ships (MIT); each preset names exactly one. */
export type EzLeaf = 'ash' | 'aspen' | 'oak' | 'pine';

/** Where the shape comes from. `preset` is that library's own key - for ez-tree it is
 * the shipped preset's display name, and `seed` is only ever a SECOND seed of a preset
 * that already exists (A1's `oak_medium_b`), never a shape edit. */
export interface EzSource {
  lib: 'eztree';
  preset: string;
  seed?: number;
}

/** A kind whose geometry a module of its own builds today (the palms, the stones). The
 * row is the declaration; the module stays the builder until SC2 folds them together. */
export interface BuiltSource {
  lib: 'palm' | 'rockgen';
  /** the builder's own key, for the day a slot resolves through this row. */
  preset: string;
}

export type PropSource = EzSource | BuiltSource;

/** What an ez-tree kind wears and how tall its level-0 branch is, copied from
 * `vendor/ez-tree/presets/<file>.json` - never re-derived, never edited. */
export interface EzLook {
  bark: EzBarkSet;
  leaf: EzLeaf;
  /** level-0 branch length in metres, straight from the JSON (the presets are giants). */
  trunkM: number;
  /** the kind's OWN scale, when the slot's uniform one cannot carry it: the three
   * shrub presets are 19-31 m tall giants, so their scale is per kind (measured off the
   * built box), while every tree shares its slot's. */
  scale?: number;
}

/** The base every kind's row carries, whatever its library. */
export interface PropRowBase {
  /** the catalog id: lower-case, underscored, unique across the folder. This is what
   * `?ezSolo=` matches and what a slot or an ecotope asks for. */
  id: string;
  /** the placement slot (`world/scatter` habitat gates) or 'shore'/'scree' for the two
   * kinds that are not habitat-planted. This is the word ECO1's ecotopes will use. */
  slot: string;
  /** the `lod/profiles.ts` id that decides this kind's forms (SC1-S2). A row without a
   * real profile id fails `checkProfile`'s caller, not a shot. */
  profile: string;
  /** planted height band in metres, at slot scale: the measured number where one exists,
   * the slot's measured band where only that exists. Instance scale varies within it. */
  size: readonly [number, number];
  /** what the kind does today about casting a shadow (all four do). Declarative until
   * SC2's single material set reads it. */
  shadow: boolean;
  /** one line: why this kind is in this slot (the brief's requirement, and the reason a
   * reviewer can read a row without opening a system). */
  reason: string;
}

/** A kind ez-tree generates from a shipped preset. */
export interface EzPropRow extends PropRowBase {
  source: EzSource;
  look: EzLook;
}

/** A kind another module builds. */
export interface BuiltPropRow extends PropRowBase {
  source: BuiltSource;
  look: Readonly<Record<string, never>>;
}

export type PropRow = EzPropRow | BuiltPropRow;

/** A placement slot: the rows that fill it, in the order the picker assigns variants
 * (that order IS the model index, so it is data and it is tested). */
export interface SlotRow {
  slot: string;
  /** the catalog ids this slot plants, in variant order. */
  kinds: readonly string[];
  /** uniform scale on a giant preset, to reach a real height (metres per level-0). */
  scale: number;
  reason: string;
}

/** Every row, whatever its family, in declaration order. `propsInSlot` is what a slot
 * asks for; `propById` is what `?ezSolo=` and the tests use. */
export function allProps(rows: readonly (readonly PropRow[])[]): PropRow[] {
  return rows.flat();
}

/** The rows a slot plants, in the slot's variant order (throws on a dangling id - a
 * slot pointing at a kind that does not exist is a whole-forest bug, not a skip). */
export function slotKinds(slot: SlotRow, rows: readonly PropRow[]): PropRow[] {
  return slot.kinds.map((id) => {
    const r = rows.find((x) => x.id === id);
    if (!r) throw new Error(`catalog: slot "${slot.slot}" asks for "${id}", no row has that id`);
    return r;
  });
}
