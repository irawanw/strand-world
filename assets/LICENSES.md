# Asset licences

Every file the build ships or the packer consumes is recorded here. Raw
downloads live in `assets/raw/` (gitignored, several hundred MB, re-fetchable
with `node tools/fetch_assets.mjs`, which verifies every file against the
sha256 pinned in that tool). The packed arrays in `public/materials/` are
DERIVED and gitignored too: `npm run assets` (or `prebuild`) regenerates them
from this table, and they ship inside `dist/`.

## Ground materials, scanned (PM4) - Poly Haven (polyhaven.com)

Licence: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/) - no attribution required,
but recorded here per AGENTS. Source: [Poly Haven](https://polyhaven.com/textures),
2k JPG sets: `Diffuse`, `nor_gl` (OpenGL +Y up), `arm`
(AO/roughness/metallic in R/G/B) and `Displacement`. `tools/fetch_assets.mjs`
normalises them into the five PNG names the packer reads.

| material id | Poly Haven asset | source page | maps kept | sha256 (Diffuse / nor_gl / arm / Displacement) |
|---|---|---|---|---|
| `grass_ground` | sparse_grass | <https://polyhaven.com/a/sparse_grass> | color, normal, roughness, displacement, ao | Diffuse 3b655de96161…<br>nor_gl 5539a5913653…<br>arm f498dcdbfd1c…<br>Displacement 84301f04bb98… |
| `forest_floor` | mossy_rock | <https://polyhaven.com/a/mossy_rock> | color, normal, roughness, displacement, ao | Diffuse 98ecbd1d1995…<br>nor_gl 78c05b52eb78…<br>arm fa508677559b…<br>Displacement cc9a0ef96a09… |
| `dirt` | stony_dirt_path | <https://polyhaven.com/a/stony_dirt_path> | color, normal, roughness, displacement, ao | Diffuse 9c35b98628c1…<br>nor_gl 6e0ee32808d6…<br>arm 6b8dcf5c0162…<br>Displacement 27cc3a009eee… |
| `gravel` | gravel_ground_01 | <https://polyhaven.com/a/gravel_ground_01> | color, normal, roughness, displacement, ao | Diffuse b626c1630120…<br>nor_gl 571eb16b158e…<br>arm cb339e77a48f…<br>Displacement f8d2b099b921… |
| `rock` | rocky_terrain_02 | <https://polyhaven.com/a/rocky_terrain_02> | color, normal, roughness, displacement, ao | Diffuse 9b042fe0618f…<br>nor_gl 556ed903180a…<br>arm 8d658c2836ca…<br>Displacement 84a544dad4d1… |
| `cliff_rock` | dark_rock | <https://polyhaven.com/a/dark_rock> | color, normal, roughness, displacement, ao | Diffuse 0f01bfec36ec…<br>nor_gl abb3c5f1f932…<br>arm d3a26098ea53…<br>Displacement b72e529899ee… |
| `sand` | coast_sand_01 | <https://polyhaven.com/a/coast_sand_01> | color, normal, roughness, displacement, ao | Diffuse e1c37ea8b428…<br>nor_gl e5b1430c7517…<br>arm 0e1cc154bc61…<br>Displacement 063a569b436f… |
| `v_trail_dirt` | dry_ground_rocks | <https://polyhaven.com/a/dry_ground_rocks> | color, normal, roughness, displacement, ao | Diffuse ebfb8b98b48a…<br>nor_gl 6e4d9e19c8fb…<br>arm b50476ee9254…<br>Displacement a0fea34701a0… |
| `v_trail_grit` | rocky_trail_02 | <https://polyhaven.com/a/rocky_trail_02> | color, normal, roughness, displacement, ao | Diffuse d755ac6c7072…<br>nor_gl d85fc706716b…<br>arm 2f8d71fb073c…<br>Displacement 9c97808021d2… |
| `trail_gravel` | gravelly_sand | <https://polyhaven.com/a/gravelly_sand> | color, normal, roughness, displacement, ao | Diffuse cdab7130a67b…<br>nor_gl 191985454de9…<br>arm ebbb750c2112…<br>Displacement 1708db581f6a… |
| `trail_edge` | leafy_grass | <https://polyhaven.com/a/leafy_grass> | color, normal, roughness, displacement, ao | Diffuse 8e1c6d21365d…<br>nor_gl df0cf0ce96e6…<br>arm 70d61c669fe9…<br>Displacement de34be0f135a… |
| `meadow_thatch` | brown_mud_leaves_01 | <https://polyhaven.com/a/brown_mud_leaves_01> | color, normal, roughness, displacement, ao | Diffuse 29c997d77f56…<br>nor_gl b6ec386e00d9…<br>arm a80135a30b7e…<br>Displacement 3688c1acc705… |
| `forest_litter` | forest_ground_05 | <https://polyhaven.com/a/forest_ground_05> | color, normal, roughness, displacement, ao | Diffuse 5a626d651220…<br>nor_gl 55f8c6675c20…<br>arm 698bab58ef77…<br>Displacement 6dae63182d5b… |
| `scree` | river_small_rocks | <https://polyhaven.com/a/river_small_rocks> | color, normal, roughness, displacement, ao | Diffuse 656a20860f59…<br>nor_gl 4468fc635476…<br>arm 073109b53a7b…<br>Displacement 1291b6956b5c… |
| `v_aerial_grass_rock` | aerial_grass_rock | <https://polyhaven.com/a/aerial_grass_rock> | color, normal, roughness, displacement, ao | Diffuse 1a2ddfa4652a…<br>nor_gl c6aa14b042ce…<br>arm a7daabd9aa87…<br>Displacement 402db9334208… |
| `v_grass_ground` | grass_ground | <https://polyhaven.com/a/grass_ground> | color, normal, roughness, displacement, ao | Diffuse 4272bddc71a7…<br>nor_gl effa95c06af2…<br>arm 79554d3cb2c1…<br>Displacement 7871dd774df7… |
| `v_aerial_rocks_02` | aerial_rocks_02 | <https://polyhaven.com/a/aerial_rocks_02> | color, normal, roughness, displacement, ao | Diffuse f759d2471cb6…<br>nor_gl e7ad2a65b446…<br>arm 14f3b479a298…<br>Displacement d67a273e73ca… |
| `v_brown_mud_rocks_01` | brown_mud_rocks_01 | <https://polyhaven.com/a/brown_mud_rocks_01> | color, normal, roughness, displacement, ao | Diffuse aa4b314c8e48…<br>nor_gl 23bdf3ea51a3…<br>arm 602c47068ca1…<br>Displacement d0fa5d1baeeb… |
| `v_forest_ground_04` | forest_ground_04 | <https://polyhaven.com/a/forest_ground_04> | color, normal, roughness, displacement, ao | Diffuse 24b8aaf4c854…<br>nor_gl b37ac799ed41…<br>arm a6086cb5611f…<br>Displacement 2ab943aedc87… |
| `v_gravel_stones` | gravel_stones | <https://polyhaven.com/a/gravel_stones> | color, normal, roughness, displacement, ao | Diffuse cacad132d399…<br>nor_gl 13a0218f6953…<br>arm 58c21dcfbfcb…<br>Displacement 05e5ced91f3f… |
| `v_rocks_ground_02` | rocks_ground_02 | <https://polyhaven.com/a/rocks_ground_02> | color, normal, roughness, displacement, ao | Diffuse a2a4fc4e10a3…<br>nor_gl bde35636a0c5…<br>arm dc327dd84c95…<br>Displacement c0051e07e1a0… |
| `v_rocky_terrain_03` | rocky_terrain_03 | <https://polyhaven.com/a/rocky_terrain_03> | color, normal, roughness, displacement, ao | Diffuse b8668e8b2691…<br>nor_gl 6a832fe02b28…<br>arm c12fa543ab9f…<br>Displacement 5f07b0254273… |
| `v_dark_rock_02` | dark_rock_02 | <https://polyhaven.com/a/dark_rock_02> | color, normal, roughness, displacement, ao | Diffuse da78fb6dd904…<br>nor_gl 37710c782598…<br>arm e34aa572f0c5…<br>Displacement 65cf6d7072bf… |
| `v_coast_sand_05` | coast_sand_05 | <https://polyhaven.com/a/coast_sand_05> | color, normal, roughness, displacement, ao | Diffuse 3801d3734d52…<br>nor_gl caa5814cdf31…<br>arm 51a19bb266d2…<br>Displacement 632c94959798… |
| `v_coast_sand_02` | coast_sand_02 | <https://polyhaven.com/a/coast_sand_02> | color, normal, roughness, displacement, ao | Diffuse 3dba77f23cec…<br>nor_gl abe4db0d3dd5…<br>arm 60c3f0eacf01…<br>Displacement a234465bba34… |
| `v_trail_dirt` | trail_dirt | <https://polyhaven.com/a/trail_dirt> | color, normal, roughness, displacement, ao | Diffuse ebfb8b98b48a…<br>nor_gl 6e4d9e19c8fb…<br>arm b50476ee9254…<br>Displacement a0fea34701a0… |
| `v_trail_grit` | trail_grit | <https://polyhaven.com/a/trail_grit> | color, normal, roughness, displacement, ao | Diffuse d755ac6c7072…<br>nor_gl d85fc706716b…<br>arm 2f8d71fb073c…<br>Displacement 9c97808021d2… |

## Ground materials, procedural-era (PM1) - ambientCG (Markus Jakob / "struffel")

Licence: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/). Source:
[ambientCG](https://ambientcg.com), 1K PNG sets, `NormalGL` variants.
PM4 kept only the set Poly Haven has no equivalent for.

| material id | ambientCG asset | source page | maps kept (of color/normal/roughness/displacement/ao) | archive sha256 |
|---|---|---|---|---|
| `snow` | Snow001 | <https://ambientcg.com/a/Snow001> | color, normal, roughness, displacement | 41e2c9f4930b… |

No other third-party imagery is used. Nothing from Death Stranding itself:
we copy the mood, never the content.

## src/assets/hero/ (TB1, vendored 2026-07-28)

| file | source | author | license |
|---|---|---|---|
| oak_color_1k.jpg, oak_normal_1k.jpg, oak_roughness_1k.jpg, oak_ao_1k.jpg | `@dgreenheck/ez-tree@1.1.0` npm package, `src/lib/assets/bark/` | Daniel Greenheck | MIT (package license) |
| oak_medium.json, bush_3.json | `@dgreenheck/ez-tree@1.1.0` npm package, `src/lib/presets/` | Daniel Greenheck | MIT (package license) |

Vendored because the package `exports` map exposes only the build entry, so a
bundler cannot import these paths from node_modules. Same MIT terms as the
dependency already pinned in package.json.

## ez-tree v2.0.0 textures (TE1) - ambientCG bark + ez-tree leaf sprites

Bark: 11 sets `BarkNNN_1K-JPG` (Color / NormalGL / Roughness), CC0 1.0 Universal
(<https://creativecommons.org/publicdomain/zero/1.0/>), authored by ambientCG
(<https://ambientcg.com>) and shipped inside
[ez-tree](https://github.com/dgreenheck/ez-tree) (`src/app/public/textures/bark/`,
MIT (c) Daniel Greenheck). Fetched from the Git LFS media endpoint at the pinned
commit `9eac30e99696b53a85e425d22e51aa0a7501705a` by `tools/fetch_eztree.mjs`,
which verifies every file's sha256 (pinned in that tool) AND its JPEG magic -
the LFS-pointer trap that cost a whole review round is documented there.

Leaves: `ash.png aspen.png oak.png pine.png` from the same commit
(`src/app/public/textures/leaves/`), MIT (c) Daniel Greenheck (the repo carries
no separate claim of a third-party source for the four sprites).

Store: `assets/raw/eztree/` (gitignored, re-fetchable); the pack the build ships
is `public/eztree/` (gitignored): the three bark sets the shipped presets name
(Bark001/002/003) + the four leaves. The other eight sets are vendored in the
store, one row from shipping. The library itself is vendored at
`vendor/ez-tree/` (MIT, see its VENDOR.md).

## ProcThreeTree / threejs-tree-gen (PT.1, pinned npm dependency)

ProcThreeTree (package `threejs-tree-gen` v2.6.1), MIT licence, (c) Sam G. and
contributors. Source: <https://github.com/SamG-Coder/ProcThreeTree>, pinned at
commit `e460832d74cbdedc6fceb0bc0d0bb25e31c115d1` (`package.json`:
`github:SamG-Coder/ProcThreeTree#e460832...`, `--save-exact`, installed with
`--legacy-peer-deps` because its peer `three ^0.187.0` sits above our 0.186.1 -
the Node and browser runs verify it works). Installed into
`node_modules/threejs-tree-gen` (not committed); the pt worker bundles it into
its own chunk. Full MIT text ships in the package (`LICENSE`). Local scratch
clone used for the planner's Node harness: `~/voxel_3js/ProcThreeTree`
(reference only, never edited).

## Rock models - Poly Haven

Licence: CC0 1.0 Universal. `rock_moss_set_01`, `rock_moss_set_02`, `boulder_01`, `rock_07` and
`stone_01` from [Poly Haven models](https://polyhaven.com/models), processed by
`tools/fetch_models.mjs` into `public/models/rocks/`.

## Height data (`dem/leven.bin`, `dem/isafjordur.bin`) - Mapterhorn

Baked by `tools/bake_dem.mjs` from [Mapterhorn](https://mapterhorn.com) terrain tiles
([sources](https://mapterhorn.com/attribution/)):

- Copernicus DEM GLO-30: (c) DLR e.V. 2010-2014 and (c) Airbus Defence and Space GmbH 2014-2018,
  provided under COPERNICUS by the European Union and ESA; all rights reserved
- LiDAR for Scotland Phase 1 DTM: Scottish Government, Open Government Licence (Loch Leven)
- IslandsDEM 1.0: Natural Science Institute of Iceland, CC BY 4.0 (Isafjordur)

We resampled the tiles to a 1024 x 1024 grid, set the sea level and cut the valley gullies deeper.

## Wood map (assets/wood/leven.bin)

Native Woodland Survey of Scotland, Scottish Forestry, Open Government Licence v3.0
(https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/). Reproduced by Permission of
Ordnance Survey on behalf of HMSO. © Crown copyright and database right. All rights reserved.
Changed: wood type and canopy cover drawn on a 1024 x 1024 grid by `tools/bake_wood_map.mjs`.

## Rock skin (assets/rocks/)

- stone.webp: "Mossy Rock", Poly Haven, CC0 (https://polyhaven.com/a/mossy_rock)
- moss.webp: "Moss002", ambientCG, CC0 (https://ambientcg.com/a/Moss002)

Changed: brightness and surface direction packed into one image each by `tools/bake_rock_skin.py`.
The Poly Haven rock `boulder_01` (CC0) gets a new texture layout from `tools/bake_rock_atlas.sh`.

## Ground tiles (assets/ground/)

- g_earth: "Brown Mud Rocks 01", g_stones: "Rocks Ground 02", with stones from the rock models above, Poly Haven, CC0
- g_moss: "Moss002", ambientCG, CC0 (https://ambientcg.com/a/Moss002)

Changed: scanned rocks laid into the earth scans and baked from above by `tools/bake_ground_stones.py`.

## Land cover (`assets/cover/*.bin`) - ESA WorldCover

Cut out and reduced by `tools/bake_cover.mjs` from [ESA WorldCover 10 m 2021 v200](https://esa-worldcover.org), CC BY 4.0.
© ESA WorldCover project / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium.

Fields, woods, old sand and fresh ash were then told apart by `tools/bake_cover_seasons.py` from sixteen clear days of
Sentinel-2 L2A pictures ([Earth Search on AWS](https://registry.opendata.aws/sentinel-2-l2a-cogs/)).
Contains modified Copernicus Sentinel data (2022-2026).

## Sounds (`assets/sound/*.ogg`) - Freesound

Licence: CC0 1.0 Universal, each checked on its own page (https://freesound.org/s/<id>/). Cut, cleaned and levelled by `tools/bake_sounds.py`.
The wind is made in code (`src/audio/windVoice.ts`).

- sand steps: 705743 by felix.blume
- grass steps: 764531 by ChloePieterse
- gravel steps: 556002 by Nox_Sound
- rock steps: 677069 by xkeril
- soil steps: 389454 by lzmraul
- water steps: 861369 by ChristopherJngs
- blackbird: 811988 by richwise
- robin: 671058 by Andrew.soundscape
- wren: 734533 by Sacha.Julien
- chaffinch: 725195 by Sacha.Julien
- great tit: 849566 by GirlWithSoundRecorder
- gull: 738675 by mycompasstv
- buzzard: 828438 by farandjoun
- whistling bird, morning in a village: 608772 by Jan_Cipta
- surf: 583836 by rucisko
- crickets: 477863 by Dashman71
- night insects and frogs: 868742 by felix.blume
