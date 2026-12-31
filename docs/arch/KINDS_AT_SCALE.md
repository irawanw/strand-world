# KINDS_AT_SCALE: many families, many sizes, one path (design, 2026-11-28)

**Status: a DESIGN for the user's approval. No code from this doc is written yet.**
It extends `docs/SCALE_ARCHITECTURE.md` (the 1000-kinds plan: catalog rows, one LOD owner, a
fixed set of families). It adds what that plan left open and what the 282k forest made
concrete: **variants** (size, age, seed) and their **baked assets**.

## 0. What the user asked

- 11-28: "no more static value on code ... we have many tree size variant even we will have
  1000 family tree mixed".
- 11-28: "put all mixed oak tree variant on the habitat".
- 11-28: "small and big tree not load simple mesh?"
- 11-28: "design carefully we will have many family tree, bushes, flower, etc so make sure no
  more refactor needed".
- Standing rules:
  - composition is data;
  - no pop;
  - 40 fps on the 3060;
  - an impostor is a screenshot of the real tree (standard bake).

## 1. What went wrong today (so the design does not repeat it)

| today's shortcut | why it cannot scale |
|---|---|
| `config/trees/treeVariants.ts` (new table outside the catalog) | A second home for kinds. `src/catalog/` is the one place a kind lives (catalog ratchet). |
| one `SotmOakSystem` per size (WIP patch, not deployed) | Every size grows its tree at runtime, runs its own 282k placement pass, its own draws, sun caster and pool. Cost and boot time grow with the number of kinds. The 25 m runtime build already crashed the page. |
| one field draw per size (deployed, interim) | Draw calls and sun casters grow with variants: 3 sizes = 3 draws + 3 casters; fps 50 to 44.6 at the fly cam. |
| near mesh only for the primary size | A big oak near the player stays an impostor. |

The rule these break: **cost and code must grow with what is on screen, never with the
number of kinds** (SCALE_ARCHITECTURE A1/A5).

## 2. The data model (all rows; no code names a kind)

```
SPECIES   config/trees/species/*.ts (exists)      how it grows and looks: SotmRow, blade, phenology, bark
   |
KIND      src/catalog/<family>/*.ts (exists)      family, species, slot, LOD profile, shadow, footprint
   |
VARIANT   src/catalog/<family>/variants (NEW)     size m, age, seed -> one buildable instance of the kind
   |
ASSETS    public/assets/<variantId>/ (NEW layout) baked offline per variant (section 3), listed in ONE manifest
   |
ECOTOPE   config/habitat/compositions (exists)    which kinds grow where, density maps, size MIX per kind
   |
PLACEMENT world/scatter (one pipeline)            records: x, y, z, yaw, scale, kindIdx, variantIdx
```

- **A variant is a row of its kind**: `{ id, heightM, ageYears?, seed }`. Its assets are
  addressed by `id`, never by an index typed in code (no more "pack 3").
- **The size mix belongs to the ecotope, not to the kind.** An open meadow plants mostly
  small oaks; an old wood plants big ones. The same kind row serves both.
- **Footprint** (crown radius) comes from the baked asset's measured bounds, so spacing
  follows size: a big oak takes the room of a big oak.

## 3. Assets are baked offline; the game never grows a tree

The game loads files. It does not run growth, merging or LOD building at boot. The lab keeps
the live generator for tuning.

| asset per variant | what it is | made by |
|---|---|---|
| `mesh.L0..L3.bin` | the stand LOD chain the game draws today (wood + leaf buckets) | the existing build, run once in the bake tool |
| `imp.{albedo,normal,aux}` | octahedral impostor, 8x8 frames | `bakeFromStand` (exists), same material as the mesh |
| `meta.json` | bounds, crown radius, height, vertex counts, bytes | bake tool |

- **One bake tool** (`tools/packbake.mjs`, extended): `bake <variantId>` builds the variant
  headless, writes all files, and updates the manifest.
  - Heavy variants (the 25 m oak) build in the tool, so a browser tab never has to hold
    the max build.
  - This also fixes the veryBig crash for players.
- **Memory per variant, computed from today's files:**
  - impostor: 3 atlases x 2560^2 x 4 B = 78.6 MB, about 105 MB with mips.
  - At that size about 20 variants fit in a 2 GB budget. Two levers, both data:
    - **Atlas size per variant** in the row. 1280^2 is 4x smaller.
    - **GPU-compressed atlases** (KTX2 / BC7 on desktop WebGPU): 4x smaller again.
    - Measured choice in step K2.

## 4. Runtime: one renderer per family, any number of kinds

### 4.1 Far: ONE impostor draw for all kinds and sizes

- All resident variants' atlases go into one **texture array** (one layer set per variant).
- The instance record carries `variantIdx`.
- The shader reads that variant's layer, bounds and radius from a small per-variant table, a
  storage buffer indexed by `variantIdx`.
- **Draws: 1 colour + 1 sun-shadow caster, whatever the number of kinds.**

### 4.2 Near: ONE mesh budget across all kinds

- The LOD owner (`src/lod/`) ranks all trees near the eye by significance: screen size,
  then distance.
- The nearest-N rule (today's B1 budget) is **global**: the N most significant trees are
  mesh, whatever their kind.
- Mesh slots are a shared pool. A slot takes the variant of the tree it holds.
- A variant's mesh is resident only while at least one of its trees is in the budget.
  - It loads when one enters the ring (prefetch at 1.5x the ring) and drops later, by LRU.
  - Ring hand-off is the existing signed-keep cross-fade (no pop).
- Draws: one per (resident variant, LOD bucket). Bounded by the budget, not by the
  catalog. A walk typically sees a handful of variants near.

### 4.3 Placement: one pass per layer

- Trees, bushes and plants are layers of the **same** pipeline (HZD: density, generate, place).
- One pass writes records with `kindIdx` and `variantIdx`, chunked into the existing 64 m cells.
  - Spacing comes from the chosen variant's footprint.
  - The pick comes from the ecotope's weights at that site, seeded per site, so the world is
    stable when a kind is added (the SC1 S3d rule).

### 4.4 Light and shadow

- One shading set per family; the numbers live in the family's look row, shared by mesh and
  impostor (as `VEG_LEAF_*` today).
- Sun shadow:
  - far trees cast through the impostor caster (one draw, section 4.1);
  - near mesh trees cast self-shadow only in cascade 0-1 (the /preview look).
  - The cost is to be measured in K5 before it is on by default.

## 5. What changes in code (once; afterwards a kind is rows + a bake)

| area | change |
|---|---|
| `src/catalog/` | variant rows under each kind; delete `config/trees/treeVariants.ts` |
| `public/assets` + manifest | per-variant folders, one manifest the loader reads |
| impostor renderer | texture-array atlases + per-variant table; one draw, one caster |
| mesh renderer | a slot pool that binds a variant per slot; asset streaming + LRU |
| LOD owner | one global significance ranking and budget (replaces per-system pools) |
| placement | records gain kind/variant; footprint spacing; ecotope weights |
| `sotmOakSystem` | becomes the lab's live generator only; the game path stops growing trees |

## 6. Steps (each shippable on /x10far*, measured at the user cams before any URL)

| step | does | done when |
|---|---|---|
| K0 | catalog variant rows + manifest; the loader reads them (no visible change) | 0 kind names outside catalog; same pixels |
| K1 | offline bake of mesh + impostor per variant; veryBig baked by the tool | all 4 oak sizes have files; the game boots without growing a tree |
| K2 | one impostor draw with a texture array + per-variant table | 1 draw + 1 caster for 4 sizes; fps at fly cam >= the single-size build |
| K3 | placement with kind/variant + footprint spacing + ecotope weights | big crowns no longer overlap; world stable when a kind is added |
| K4 | global mesh budget + streamed variant meshes | a big oak near the player is a big-oak mesh; walk fps >= 40 |
| K5 | near self-shadow (cascades 0-1) | measured ms; user decides on/off |
| K6 | the A1 test: add a second species (e.g. a birch row + bake) with 0 code files | `git diff --stat` shows rows + assets only |

Bushes and flowers then follow as kinds of their families (Props / Plants in
SCALE_ARCHITECTURE). They use the same variant rows, bake, manifest, texture-array renderer
and budget. Their family code is written once, in that family's step.

## 7. Decisions for the user

1. **Offline bake for game assets** (no runtime growth in the game; the lab keeps it): yes / no.
2. **Size mix lives in the ecotope** (habitat composition), not in the kind: yes / no.
3. **Impostor memory:** smaller atlases for far-only variants and/or GPU compression. I measure
   both in K2 and you pick from pictures.
4. **Order:** K0 then K1 then K2 (fps win first) then K3 then K4. Or K4 earlier if near big
   meshes matter most.
