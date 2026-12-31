# ASSETS: where every asset comes from, what quality it must have, how it enters the repo

Rule: CC0 only (Poly Haven, ambientCG) or BAKED at boot from our own geometry. Nothing from
Fab, Quixel, Sketchfab non-CC0, or screenshots of the references. Every download is pinned
by sha256 in a fetch tool and recorded in `assets/LICENSES.md` by that tool. The reference
pictures are never an asset.

## 1. Poly Haven, how to look and how to fetch

- List textures of a category: `curl -s 'https://api.polyhaven.com/assets?t=textures&c=<cat>' | python3 -c 'import json,sys; print("\n".join(sorted(json.load(sys.stdin))))'`
  categories used here: `terrain`, `ground`, `bark`, `rock`, `forest`, `grass`, `moss`.
- Models: `curl -s 'https://api.polyhaven.com/assets?t=models&c=rocks'` (also `c=nature`,
  `c=outdoor`); search by name: pipe through `grep -i 'stump\|log\|trunk\|rock\|stone\|boulder'`.
- Files of one asset: `curl -s 'https://api.polyhaven.com/files/<id>'` prints every map at
  every resolution with its URL and md5. Our fetch tools pin sha256 of what they download.
- Textures used by the ground pipeline (Recipe G): `Diffuse` (jpg), `nor_gl` (jpg, OpenGL
  green-up normal), `arm` (jpg: AO, roughness, metallic in R, G, B), `Displacement` (png or
  jpg) at 2K. The packer writes albedo 2048, detail (normal.xy + height) 2048, srao 1024.
- Models: `<id>_1k.gltf` + `.bin` + `_diff_1k.jpg`, `_nor_gl_1k.jpg`, `_arm_1k.jpg`
  (`tools/fetch_models.mjs` rows; meshoptimizer decimation to LOD0 <= 6k tris, LOD1 <= 1.5k).

Quality checks before accepting a scan (do them, write the numbers in the report):
1. Tileable: the packer's `--flatten` handles low-frequency unevenness; still, open the albedo
   and check the four edges meet (`tools/crop.mjs` 2x2 tiling preview or PIL `Image.paste`).
2. No baked lighting: the albedo's luminance std over 64x64 blocks < 12 % of its mean (a scan
   shot under a sky has soft shadows baked in; it tiles as blotches).
3. Albedo MEAN near the target the brief gives (sRGB, ±12 per channel) BEFORE any tint. A
   tint fixes hue a little, never value.
4. Height present (needed for §8/§9/§10 of SHADING).
5. 2K source minimum (4K downsampled is fine).

## 2. ambientCG (fallback, CC0)

`tools/fetch_assets.mjs` `SOURCE` table (1K-PNG zips; `2K-PNG` exists for most). Used today
for snow only. Use it when Poly Haven has no fit (decal alphas: ambientCG has some
`Leaf`/`Twig` alpha sets; verify on ambientcg.com and pin).

## 3. The ground scan slots (R3)

| our id | role | candidates (verify with the API; pick by the quality checks) | target albedo mean sRGB | tileM |
|---|---|---|---|---|
| `meadow_thatch` | dead grass + brown soil in the sward gaps | `leafy_grass`, `forrest_ground_01`, `brown_mud_leaves_01`, `grass_path_2` | 95, 80, 50 | 1.6 |
| `forest_litter` | needles, cones, small twigs under conifers | `forest_leaves_02`, `forest_floor_02`, `forrest_ground_01`, `pine_forest_ground` | 80, 62, 40 | 2.0 |
| `scree` | loose stones on dry crests and at outcrop feet | `rocky_trail_02`, `aerial_rocks_02`, `rock_boulder_dry`, `gravel_floor` | 120, 110, 95 | 2.5 |
| (exists) `dirt` = `stony_dirt_path` | the tread | - | - | - |
| (exists) `gravel`, `grass_ground` = `sparse_grass`, `forest_floor` = `mossy_rock`, `rock`, `cliff_rock`, `sand`, `snow` | | | | |

## 4. Rock and stone models (R5)

Exist: `boulder_01`, `rock_07`, `rock_moss_set_01`, `rock_moss_set_02`, `stone_01`. Add 2
rounded boulders, 2 angular slabs or blocks (formations), 1 small-stone set (split into
single stones with `@gltf-transform` as the moss sets are). Candidates to check in the
`rocks` category listing: anything named `boulder_*`, `rock_0*`, `rock_face*`, `cliff_*`,
`coast_rocks_*`, `stone_*`, `pebble*`. Quality: a visible normal map at 1k, AO in `arm.r`, no
baked directional light in the diffuse (same std check), manifold mesh (meshoptimizer must
not fail).

## 5. Bark (R6)

Category `bark`: pick one rough brown bark for spruce/pine (candidates `bark_brown_02`,
`bark_willow_02`, `pine_bark`), one white bark for birch (`bark_white_01` or any `*birch*`).
1K is enough (a trunk is 30-60 cm wide). Packed as ordinary textures (not the ground array):
`public/textures/bark/<id>_{diff,nor_gl,arm}.jpg` through a small addition to
`fetch_assets.mjs` (`BARK` table) that copies the three jpgs and pins them.

## 6. Deadwood models (R6)

Models listing filtered by `stump|log|trunk|dead|wood`. Need: 1 stump (0.4-0.9 m), 1 log
(2-4 m). Fallback (no download): generate with ez-tree (a trunk with 0 branches), break the
top ring with hashed vertex noise, apply the bark scan.

## 7. Assets BAKED at boot (no download, deterministic, Recipe H)

| asset | size | content | used by |
|---|---|---|---|
| blade albedo strip | 256 x 32 RGBA8 | R luminance pattern (midrib, veins, speckle), G tip-brown mix, B root-yellow mix | R2 CP2.3 |
| grass plume card | 128 x 256 RGBA8 | alpha spike of ~60 ellipses, colour in rgb | R2 CP2.6, R8 goldenrod (recoloured) |
| clump card atlas | 2048² RGBA16F | 4 clump variants x 2 views of OUR blade material, albedo + coverage; a per-cell mean colour | R2 CP2.8 |
| litter atlas | 1024² RGBA8 | 16 cells of 256: 6 twigs, 6 leaves, 4 pebbles, albedo + coverage | R3 CP3.3 |
| fern frond | 256 x 128 RGBA8 | one pinnate frond, coverage from pinna quads | R3 CP3.6 |
| branch cards | 2048² RGBA8 x 2 | per species x 2 views, 512 cells: albedo + coverage; normal (tangent space) + depth | R6 CP6.2 |
| tree impostor normal atlas | same layout as the albedo atlas | tangent normal + depth per view | R6 CP6.7 |
| horizon map | 1024² RGBA8 x 2 | 8 azimuths of tan(skyline elevation) / 4 | R1 CP1.8 |

Bake rules: `core/rng.ts` seeded by the asset id; unlit linear albedo; mean colour read back
once; mipmaps + anisotropy 8 on atlases sampled at grazing angles; dilate or mean-clear to
avoid dark fringes; total boot cost of all bakes under 400 ms on the 3060 (measure with
`performance.now()` around each bake and print it once in the console).

## 8. Resolution and memory budget

GPU memory today: 3 ground arrays (8 layers + variants) + rock maps + atlases. Adding 3
layers (~17 MB each array set) + 2 atlases 2048² (16 MB each at RGBA8, 32 at RGBA16F) + bark
3 x 1k fits the 3060's 12 GB without thought; the laptop user's integrated GPU is the
concern: keep every atlas <= 2048² and RGBA8 where the content allows (the clump atlas is
the one HalfFloat exception, for the albedo range).

## 9. Licence record

`assets/LICENSES.md` is rewritten by `tools/fetch_assets.mjs` and `tools/fetch_models.mjs`.
After every new asset: `git diff assets/LICENSES.md` shows the row; commit it with the row in
the fetch table. `THIRD_PARTY_NOTICES.md` gets a line for three's ACES fit (MIT) when the
post pass copies it.
