# src/config

Typed tunable objects, one file per system. No logic — pure data + interfaces,
importable from `src/world` (must stay three.js-free for the workers/tests).

| File | Role |
|---|---|
| `terrain.ts` | `HEIGHT_V1` height v1 amplitudes (m)/wavelengths (m), `LOD_V1` quadtree, `TERRAIN_RENDER` upload budget, `WORLD_EDGE_MARGIN_M` |
| `player.ts` | `PLAYER_V1`: eye height, walk/run/fly speeds (m/s), slope + slide limits (deg), gravity, head-bob |
| `lighting.ts` | `LIGHT_V1`: sun/moon/hemisphere intensities, fog density + height ramp (m), dawn ramp, day/night exposure, key colours |
| `sky.ts` | `SKY_V1`: latitude/declination (deg), turbidity, Rayleigh/Mie, sun radiance, sky exposure, night/star/moon amounts |
| `water.ts` | `WATER_V1`: sea level + quad size (m), chop/swell amplitude and wavelength (m), wave speed factor, Fresnel F0, glint, bed tint/light |
| `wind.ts` | `WIND_V1`: heading (deg from north, clockwise), mean speed (m/s), gust amplitude (0..1), gust cell size (1/m) |
| `clouds.ts` | `CLOUD_V1`: field size (texels), tile/sheet geometry (m), cover, density, edge softness, Henyey-Greenstein g, lit/ambient scales, ground-shadow strength, haze distance (m) |
| `rain.ts` | `RAIN_V1`: streak-box half-extents (m), instance count, terminal fall speed (m/s), streak persistence (s) and width (px), opacity, ripple-ring lattice (cell/life/radius/sigma m, height m), wet albedo multiplier and the wet/dry lag (s). The rain *amount* is deliberately absent: it is weather state on `params.rainAmount`, not a design constant |
| `materials.ts` | `MATERIALS_V1`: the ground material table - one row per CC0 set with its texture-array layer index, tile size (m), far/macro scale, linear tint, roughness, height-blend contrast and the PM2 rule bands (slope deg, height m, moisture, forest density); `MATERIAL_PACK_V1`: where the packed arrays live and the pack format tag |
| `dem.ts` | `DEM_V1` (T1-DEM): which real elevation window ships (`url`, `window`) and whether it is on at all, the metres past its edge over which the procedural macro takes the surface back (`outerBlendM`), how many mips `world/dem/demMap.ts` derives and which level each R2 cut reads (`cutLevels`), the walkable-detail scale on real ground, and the rebuilt sea floor (full depth m, coast ramp m) |
| `forbs.ts` | `FORBS_V1`: the three forb species (head diameter, stem height/lean/curve, rosette and leaf form, plant counts), the clump RULE numbers (habitat weights, density, dry thinning), the far grow window (m), the linear-sRGB look colours, the geometry budget, and the field switch the `?dan=0` arm mirrors |
| `forbHeads.ts` | `FORB_HEADS_V1`: the head card's shape and paint - the daisy's two petal rings and its floret eye (fake dome, gold-orange ring, petal-root shade), the dandelion's parasol and ray crown, the yarrow corymb, and the head light (diffuse floor, edge-on shade). Spread into `FORBS_V1.head`; read by `render/veg/forbUniforms.ts` |
| `flowerComposition.ts` | `FLOWER_COMPOSITION_V1`: the meadow mix per species - habitat bands (moisture, curvature, slope deg), contour-drift lengths and bands (m), drift/patch cover |
| `flowerLab.ts` | `FLOWER_LAB_V1`: the `?flowerLab=1` specimen table - one plant of each species at a fixed pose for the head review plates |
| `realism.ts` | `REAL_V1` + `realOn()`/`armReal()`: the realism mode (docs/realism/README.md 5) - every realism number grouped per feature, armed once at boot from `?real=1`, false until R10; workers get the flag in their init message |

URL/runtime config (`seed`, `quality`, `pose`, …) lives in `core/config.ts`;
this folder holds design numbers that the lil-gui panel exposes - except a
build-time input like `DEM_V1`, which the panel only reports, because the worker
pools take the window when they are built. Changing a number re-sculpts every seed
- bump the world version once caches exist.
