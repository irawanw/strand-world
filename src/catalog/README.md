# src/catalog — the world's kinds as data

One thing lives here: **what a kind is**. No three.js, no systems, no behaviour — rows a
system reads. It exists because of the scale problem in `docs/arch/SC1_BRIEF.md`: the
world is meant to carry ~1000 kinds, and that is only possible if adding a kind is a row,
not a pull request across four render systems.

## `props/` — one row per prop kind

| file | what it declares |
|---|---|
| `rows.ts` | the row types (`PropRow`, `EzPropRow`, `SlotRow`) and the two lookups |
| `trees.ts` | the 12 shipped ez-tree tree presets |
| `shrubs.ts` | the 3 shipped ez-tree shrub presets, each with its own scale |
| `slots.ts` | what placement asks for by name: `birch`, `pine`, `broadleaf`, `bush`, `shore`, `scree` |
| `shore.ts` | the two palms — declared here, still built by `render/scatter/palm.ts` |
| `scree.ts` | the stone kind — one row for the kind; its variants are seeds of one generator |
| `index.ts` | `PROPS`, `SLOTS`, `EZ_KIND_ROWS`, `propById`, `propsInSlot`, `isGroveSlot` |
| `catalog.test.ts` | the derived grove tables are pinned to the values that shipped before the move |

`config/ezTreeKinds.ts` derives `EZ_PRESETS`, `EZ_SLOTS` and `EZ_BUSH_SCALE` from these
rows, so the grove's loader, the worker's packer and the model index all read the same
data they always did — the table just moved to where a designer can edit it.

## What keeps it honest

- `tools/catalog_ratchet.mjs` (in `npm run check`): a kind NAME — a row id or a preset
  name — may not appear in any file outside this folder. Baseline `tools/catalog_baseline.json`,
  7 names in 4 files as of SC1-S3, may only shrink. Today's remaining debt is the hero
  system (it imports `oak_medium.json` / `bush_3.json` for the two authored hero props)
  and `palm.ts` (which names its own two shapes).
- `tools/arch_check.mjs`'s `species` rule counts species WORDS (pine, birch, palm…)
  outside this folder — a different rule, same direction.
- `catalog.test.ts` fails in milliseconds if a row reorders the model index, drops a kind
  from a slot, or names a LOD profile that does not exist.

## Adding a kind (the A1 path)

Add one row to `trees.ts` (or `shrubs.ts`), and one entry to that slot's `kinds` list in
`slots.ts` if it should be planted. No code file changes: the loader builds it, the stream
packs it, the LOD owner gives it forms, and `?ezSolo=<id>` shows it alone.
