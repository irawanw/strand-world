# TERRAIN_GUIDE: how STRAND terrain gets to Death Stranding level

Planner-owned (10-30). It overrides the PT sections of PW_GUIDE.md and PLAN.md where they disagree.
Read it fully before any terrain commit.

## 0. Why 24 h of terrain work did not improve the look

1. **We invented shapes from noise.** Lone spikes stand on a flat green plain. There are no massifs,
   plateaus, valley networks or gullies. Real land is shaped by water. Noise alone never looks real,
   however well it is tuned.
2. **We fixed LOD artifacts by changing the height per LOD ring.** `lodBandLimit` and strata
   `fitAmp(…, step)` both make height depend on the ring's `step`. Two neighbouring rings then
   evaluate two different terrains, so lines along tile and ring borders are guaranteed. That is
   why the lines came back after PT2.
3. **We judged by metrics and by the previous commit**, not against a reference photo, and not at
   walking height. Walk-level shots are flat green velvet.
4. **The strata look like a ziggurat**: horizontal rings stacked on a cone.

## 1. Hard rules (any break = commit rejected)

- **R1 One terrain function.** `h(x, z)` is one function of world position. CPU (walk/collision)
  and GPU use the same function, at every LOD. **LOD may change only how densely `h` is sampled
  (plus geomorph), never `h` itself.** No `step`, ring or level argument in any height term.
- **R2 Detail fades by continuous distance, not by ring, and NEVER by re-baking.** Bake 2-3
  height channels per vertex that depend on world position only: `h_full` (all octaves),
  `h_mid` (octaves under ~40 m removed) and `h_low` (under ~160 m removed). These are fixed cuts,
  the same everywhere. The VERTEX SHADER blends them every frame by the live camera distance:
  `h = mix(h_low, mix(h_mid, h_full, w1(d)), w2(d))`, with normals blended the same way. A shared
  border vertex has the same world position and so the same `d`, which means no seams. The blend
  is continuous as the camera moves, so there are no pops and no re-bakes. CPU walk/collision uses
  `h_full`. (10-30 hotfix: the first T0 quantised the camera to 64 m and dropped/re-baked EVERY
  node on each cell change, so the terrain flashed while moving. The planner's own R2 text
  suggested that design.)
- **R3 Shading detail comes from normals, not geometry.** Far away, small features come from the
  normal and material (normal from the full `h` gradient and the texture normals). They are not
  pushed into vertex height.
- **R4 Reference first.** Every visual task names 3 reference views: Death Stranding / Iceland
  highlands, mossy lava field, river valley, coast cliffs. Shots go next to them. The gate poses
  are `walk_path_0`, `walk_path_2`, `vista`, `wide`, `top`, plus the task's own pose. The planner
  approves only against the reference, never "better than before".
- **R5 Port, do not invent.** Use the sources in section 3. Pinned sha, license header,
  THIRD_PARTY_NOTICES.md.
- **R6 Timebox.** Each step has a timebox (section 4). At 2 h on one bug: stop, list options, the
  planner picks. No new metric or probe files beyond the step's one test file.

## 2. Target terrain stack (each layer is part of `h`, in TS and in GLSL)

| Layer | Scale | What it gives | Source |
|---|---|---|---|
| **L0 Macro landform** | 2-20 km | Massifs 3-8 km wide, highland plateaus at 300-600 m, lowland basins, coast. Mountains rise from plateaus and foothills, never as lone spikes from a flat plain. | Our noise: low-frequency domain-warped fbm into a plateau curve remap; ridged multifractal only inside the massif mask |
| **L1 Drainage (baked)** | 100 m-16 km | Dendritic valley networks, ridges between them, river beds, alluvial plains | **H-Schott/StreamPowerErosion** (MIT, @8a0c017fe2e5) stream-power + uplift, or **LanLou123/Webgl-Erosion** (MIT, @cd7dc4b97900) hydraulic. Bake 1024² over 16 km (16 m/texel) once per seed in a worker. Store height delta + flow + sediment. Bicubic sampling, the same on CPU and GPU. |
| **L2 Erosion filter (per point)** | 5-400 m | Branching gullies and sharp ridges on every slope; this is the "eroded" look | **runevision "Advanced Terrain Erosion Filter"** (MPL-2.0, Shadertoy wXcfWn, blog 2026-03). Reference port: korbindeman/bevy_erosion_filter (WGSL, MPL-2.0). Per point, no bake, no seams, takes any `h` with gradient. Port to `src/world/height/erosionFilter.ts` and `src/shaders/lib/erosionFilter.glsl`, both with an MPL-2.0 header (file-level copyleft: those two files stay MPL, the rest of the project is unaffected). |
| **L3 Rock and close detail** | 0.3-20 m | Rock outcrops on steep slopes (cell or voronoi blocks), talus aprons below cliffs, ground undulation, boulders | Our noise, masked by slope and L2 ridge output; R2 distance fade |
| **Strata (rework)** | 2-15 m | Layers only on cliff faces (slope > 40°), on tilted planes (dip 5-20°), cut by L2 gullies | Keep the PT2 port, remove `fitAmp(step)` (R1), mask by slope, plane-tilted |

Do **not** use clayjohn/Fewes "Eroded Terrain Noise" (the gist): its core `erosion()` is
CC BY-NC-SA (non-commercial).

## 3. Port sources (pinned)

| Repo / source | License | Use |
|---|---|---|
| runevision Advanced Terrain Erosion Filter, shadertoy.com/view/wXcfWn | MPL-2.0 | L2, GLSL is nearly direct |
| github.com/korbindeman/bevy_erosion_filter | MPL-2.0 | L2 parameter defaults and clean structure (scale 0.15, strength 0.22, gully_weight 0.5, detail 1.5, octaves 5, lacunarity 2, gain 0.5) |
| github.com/H-Schott/StreamPowerErosion @8a0c017fe2e5 | MIT | L1 stream-power bake (Cordonnier 2016 method) |
| github.com/LanLou123/Webgl-Erosion @cd7dc4b97900 | MIT | L1 alternative: GPU hydraulic + thermal in WebGL |
| github.com/dandrino/terrain-erosion-3-ways @58cdebf74bf9 | MIT | Reference for river-network and simulation tuning |
| ZyFou/ProceduralTerrains @8349b2c8c863 | MIT | Already used: strata, materials, noise presets |

## 4. Steps, timeboxes and gates (order is binding)

1. **PM3 finish (max 45 min).** Bring the ground-texture work to a working state and commit it with
   before/after shots. No new features.
2. **T0 Seam fix (1.5 h).** Remove every `step`/ring dependence from height: `lodBandLimit`,
   `lodFade*Steps`, `fitAmp(…, step)`. Use the R2 continuous distance fade instead. Geomorph keeps
   working because both rings now see the same `h`.
   Gate: no line visible in `top`, `terrain_edge`, `wide` or `walk_path_0`. `seamCheck.test.ts`
   checks that a border vertex has the same height from both rings. The jigsaw must not come back
   (if it does, raise `far` in R2, do not cut octaves).
3. **T1 Macro landform L0 (2 h).** Plateaus, massifs and foothills; no lone spikes.
   Gate: `wide`/`vista` read as a highland next to the Iceland reference.
4. **T2 Erosion filter L2 (3 h).** Port TS + GLSL. One parity test: the TS value equals the GLSL
   value at 64 points (through the existing harness readback). Normals come from the filter output
   with a finite-difference fallback.
   Gate: gullies visible on every slope in `vista`, `walk_path_0` and `strata`.
5. **T3 Strata rework (1 h).** Slope-masked, tilted, cut by gullies. Or remove it if it still
   reads as rings.
6. **T4 Close detail L3 (2 h).** Rock outcrops, talus, ground undulation.
   Gate: `walk_path_0` shows rock and relief within 50 m.
7. **T5 Terrain lighting (3 h).** Sun shadows on terrain (heightfield shadow map or CSM), ambient
   occlusion (horizon-based or baked from L1), and the normal from the full function (R3). Without
   shadows and AO no texture looks real.
8. **T6 Drainage bake L1 (3 h).** StreamPowerErosion port, worker bake, river beds. These feed
   the PM2 moisture rules and PV placement.
9. Then PV (props), PO (ocean), PW6/PW7 as in PLAN.md.

## 5. What does not work (do not repeat)

- Changing the terrain per LOD ring to hide aliasing or seams (it makes lines).
- Removing octaves or amplitude to hide an artifact (it makes soft, dull terrain).
- Approving a commit from metrics (alias px, hErr, seam numbers) without looking at the shots.
- Lone noise peaks, horizontal strata rings, uniform green.
- Tuning loops longer than 30 min without a commit.

## 6. Ideas from SimonStorlSchulke/threejs-examples @e916548b8653 (user 10-30)

The repo has NO licence, so do not copy its code. Reimplement the ideas below in our own code;
they are standard techniques.
- **I1 River valleys (T1):** `r = |fbm_r(p)|`; a channel mask `1 - smoothstep(w, w + falloff, r)`
  carves valleys along the zero lines of a separate 4-octave fbm. Per point, so there are no
  seams. It gives connected valley lines long before the T6 bake. Add flat valley floors (clamp the
  carve depth).
- **I2 Flat lowlands, steep peaks (T1):** on normalised height `n`, `h = mix(n², n³, k)`. Plains
  and valley floors flatten while peaks sharpen. This is the cheap way to stop the "bumpy green
  velvet everywhere" look.
- **I3 Varying erosion (T1/T2):** a 1-octave low-frequency biome mask changes erosion
  softness/strength across the world, so not every hill looks the same.
- **I4 Ragged material borders (PM3 now):** distort the rule inputs with fbm before thresholding.
  Use slope from the normal with a noisy threshold for rock, a noisy height for the snow line, and
  a 30 m-scale biome colour shift. Material borders must never be straight bands or contours.

**Strata decision (10-30):** the PT2 horizontal rock bands read as "jelly stripes". Set strata
strength to 0 now. T3 may bring strata back only on cliff faces, tilted and cut by gullies, and
only if the planner approves the shot. Otherwise delete it.

## 7. T1 becomes REAL elevation: Iceland DEM macro (user 10-30, whidrubeld/three-map-terrain)

Source: github.com/whidrubeld/three-map-terrain @5a1c57741d9b (MIT). Port only its tile-source and
decoder logic (`src/sources/ElevationSource.class.ts`: URL template, `decodeTerrarium` =
`R*256 + G + B/256 - 32768`, ancestor fallback). Do NOT adopt its Map, terrain mesh, LOD or
materials: our CDLOD, HeightV1 and shaders stay.

**T1-DEM (3 h), replacing the "T1 Macro landform" step:**
1. `tools/bake_dem.mjs` (offline, run once): fetch AWS Terrain Tiles terrarium PNGs
   (`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png`, zoom 12, about
   16 m/px at 65°N). Cover a 16 x 16 km Iceland window that has coast, a fjord or valley, and
   highland. Candidates: Westfjords (Ísafjarðardjúp), East fjords (Seyðisfjörður), Fjallabak /
   Landmannalaugar plus the coast south of it. Render 2 candidates and the planner picks.
   Mosaic, reproject to local metres, 1024² R16F/R32F (one file, < 4 MB) in `assets/dem/`,
   with the sha256 and attribution recorded.
2. HeightV1 L0+L1 = bicubic sample of that map (identical in TS and GLSL, R1). Outside the window,
   blend to the I1-I3 procedural ocean and highland. Sea level comes from the DEM's 0 m.
3. L2 (erosion filter, T2) and L3 (close detail) still go on top: the DEM gives true shapes at
   about 16 m; we add the 0.3-16 m detail.
4. Attribution: "Terrain Tiles: Mapzen / AWS Open Data (ArcticDEM, SRTM, ...)" in
   THIRD_PARTY_NOTICES.md and the credits screen.

Gate: `wide`, `vista` and `top` read as real Iceland next to the reference. No lone spikes.
Walk poses stay on land.

**Planner preview 10-30 06:40** (scratch render of 4 windows at z12): Ísafjörður (66.050, -23.080)
is the cleanest and most Death Stranding-like. It has flat basalt plateaus at 600-900 m, steep
fjord walls, sea and a lake. It is the default pick unless the user chooses otherwise.
Seyðisfjörður (65.262, -13.960) is more dramatic (up to 1811 m) but shows straight data seams.
Landmannalaugar and Vík also show **source seams**: straight lines where AWS merges datasets, and
blocky squares offshore. So: (a) also try Mapterhorn (`https://tiles.mapterhorn.com/{z}/{x}/{y}.webp`,
512 px, terrarium) and keep the cleaner source; (b) detect any remaining straight seam (an outlier
row/column in the gradient) and smooth it in the bake; (c) clamp the sea floor to the DEM's
coast, so there are no blocky offshore squares.

## 8. PM4 texture quality: stop the "Roblox" look (user 10-30, planner zoom check)

Zoomed shots: the ground is one grass picture repeated (a golf-course carpet). Mountains are one
small rock tile copy-pasted over every slope, with no cliffs, scree or structure. AAA terrain
(Death Stranding / Decima) never shows one tile. Each surface is a COMPOSITION of several scales,
and cliffs are mostly rock MESHES, not texture. Do all of this:

1. **Hex-tiling (no visible repeat):** port Mikkelsen "Practical Real-Time Hex-Tiling" (JCGT 2022),
   github.com/mmikk/hextile-demo @43c3ed7e18e1 (MIT), `hextile-demo/hextiling.h`, HLSL to GLSL.
   Apply it to every ground layer (albedo, normal, height consistently). 2 h.
2. **Three scales per layer:** macro variation (50-300 m: noise now, satellite colour later),
   meso texture (tile 3-8 m), micro detail (0.3-1 m detail albedo/normal multiplied in, fading
   out by 30 m). The same material never looks the same at 1 m, 10 m and 100 m.
3. **Resolution:** ship 2K layers (from the ambientCG sources already fetched) with mipmaps and
   anisotropic filtering; 512 px is too low. Budget: KTX2/Basis later (P13); for now 2K JPG/PNG,
   < 40 MB total.
4. **Rock on mountains = large-scale rock:** triplanar rock at 8-16 m tile on cliffs plus a micro
   detail, with colour from slope, height and strata noise. Later (T4) place CC0 scanned
   rock/cliff MESHES (Poly Haven, CC0) on steep slopes and scree at cliff feet. Real cliffs read
   as geometry, not paint.
5. **Ground is not only texture:** pebbles, moss clumps and grass cards (PV) cover the ground.
   Texture alone will never pass the walk-level gate.

Gate: zoomed 2x crops of `walk_path_0` (ground) and `vista` (a mountain flank) show no repeat
pattern and visible structure at three scales. The planner checks the crops, not the full frame.

**Updated order:** T0 seam fix → T1-DEM (Ísafjörður) → **PM4 (this section, 4 h)** →
**PM5 satellite macro colour** (EOX Sentinel-2 cloudless **2016**, CC BY 4.0, baked for the same
window, it drives the far colour and biases the splat rules; 2 h) → T2 erosion filter →
T4 close detail + cliff rock meshes → T5 shadows/AO → PV.

**Planner code audit 10-30 07:55 (`src/shaders/lib/ground.glsl`, `tools/pack_materials.mjs`):**
- Hex-tiling was skipped on a guessed "+1.5 ms budget". The 3060 bench shows the whole GPU scene
  at 1.55 ms of a 16.6 ms frame, so the budget is not the limit. PM4 ports hex-tiling and then
  MEASURES on the 3060 (bench row before/after).
- Triplanar cliffs call `groundUv(..., 0.0)`: anti-repeat is OFF on mountains, which is why one
  rock tile shows everywhere.
- One tile scale per layer (near->far cross-fade), no micro-detail layer, warp amplitude 0.1.
- Atlases are 512 px, box-filtered from **1K** sources (`archive: '1K-PNG'`). For 2K, re-fetch the
  `2K-PNG` archives (raw stays gitignored).

## 9. 24 h schedule from 10-30 08:30 (binding; the planner checks it every hour)

Visual target for near ground: **https://strand.example.com/poc/** (planner POC,
`~/voxel_3js/strand_poc/`). It uses Poly Haven CC0 2K scans and scanned rock, shrub and grass
models, a height-blend shader (`main.js` `groundBlend`), HDRI light and soft sun shadows. On the
3060 at 1080p it measures 100 fps, GPU 9.7 ms for 11 M triangles, unoptimised. Reuse its assets
and blend code. Gate shots are compared against it from matching views.

| # | Step | Window | Done when |
|---|---|---|---|
| 1 | T0 seam fix (in progress) | to 10:00 | No lines in top/terrain_edge/wide/walk_path_0, no jigsaw |
| 2 | T1-DEM Ísafjörður (section 7) | 10:00-13:30 | Real fjord, plateaus and coast in wide/vista/top; walk poses on land |
| 3 | PM4 near ground (section 8 + POC) | 13:30-17:00 | Poly Haven 2K scans (grass, dirt, rock, scree, moss), hex-tiling or the POC two-scale mix, height blend, AO; zoomed crops show no repeat |
| 4 | NF1 near-field mesh | 17:00-20:00 | Finest detail <= 10 cm within ~15 m of the camera (extra CDLOD levels or a camera-following detail patch), displaced from the same scanned height maps; walk_path_0 shows real relief |
| 5 | PV0 ground cover | 20:00-02:00 | Instanced scatter around the camera: grass clumps, pebbles, scanned rocks and shrubs (Poly Haven CC0), by splat rules, distance LOD and fade, <= 4 ms GPU on the 3060 |
| 6 | T5 lighting | 02:00-06:00 | Sun shadows (CSM, 2-3 cascades, soft) + sky light: PMREM of OUR sky as the environment, AO from the material ARM maps |
| 7 | Buffer + 3060 bench + gallery | 06:00-08:30 | Bench row on the 3060 >= 60 fps at 1080p High; side-by-side with the POC |

After the 24 h: PM5 satellite colour, T2 erosion filter, T3 strata (or delete), T6 drainage bake,
PV trees, PO ocean, PW6/PW7.
Rules: a step over its window by more than 50 % pings BLOCKED with options. No step starts before
the planner's verdict on the previous one.

## 10. Terrain3D port map (user 10-30): github.com/TokisanGames/Terrain3D @0b2b01b9b7e2 (MIT, 4.5k stars)

A mature Godot terrain (C++ plus Godot shader language, which is GLSL-like, so it ports easily).
Read `doc/docs/shader_design.md` first. Port these shader pieces into OUR ground.glsl/terrain
shaders (keep the MIT header and add a THIRD_PARTY_NOTICES row). Do not adopt its clipmap, regions
or editor: our CDLOD and HeightV1 stay.

| Terrain3D file (`src/shaders/`) | What it gives | Our step |
|---|---|---|
| `main.glsl` (fragment: grid offsets, weights, derivatives; texture detiling = per-cell UV rotation + shift; height blend) | Proven, cheap anti-repeat + blending with explicit `textureGrad` derivatives (no seams at cell borders) | PM4 |
| `dual_scaling.glsl` | Near/far texture scale blending (`dual_scale_far` ~170 m) | PM4 (one of the 3 scales) |
| `macro_variation.glsl` | Macro colour variation from a noise texture, slope-aware | PM4 |
| `projection.glsl` | Steep-slope projection, cheaper than full triplanar | PM4 (cliffs) |
| `auto_shader.glsl` | Slope/height auto material (cross-check our splat rules) | PM4 reference |
| `displacement.glsl` + `displacement_buffer.glsl` | Vertex displacement from the materials' height maps near the camera | **NF1** |
| `project/addons/terrain_3d/extras/particle_example/grass.gdshader`, `particles.gdshader` | GPU grass around the camera (wind, fade) | **PV0** reference |

Also cited by Terrain3D, for reference: cdxntchou/IndexMapTerrain (Unity index-map blending) and
Zylann/godot_heightmap_plugin.
PM4 order of preference: Terrain3D detiling and blending first (cheaper, proven at scale), then
the POC two-scale mix; Mikkelsen hex-tiling only if repeat still shows.

## 11. Re-plan 10-30 14:20 (user): world stays PROCEDURAL and unlimited; textures first

- The DEM window becomes optional (`?world=dem`) and a REFERENCE: T1b tunes the procedural macro (I1-I3) plus
  the erosion filter (T2) until slope histogram, plateau heights and valley widths match Ísafjörður. Default
  world = procedural.
- **Order:** finish and commit T1-DEM (lines fix + cloud base ~1300 m) → **PM4 textures (below)** → T1b
  procedural Iceland → NF1 → PV0 → T5.

### PM4 plan (4 h, gate = zoomed crops vs /poc/)
1. **Scanned sets (Poly Haven CC0, 2K, Diffuse + nor_gl + arm + Displacement):** moss/grass `sparse_grass`,
   dirt `stony_dirt_path`, gravel/scree `gravel_ground_01`, rock `rocky_terrain_02` + `dark_rock` (basalt), mossy
   rock `mossy_rock`, shore `coast_sand_01`. They replace the ambientCG 512 px atlas. Use texture arrays with full
   mips, anisotropy 8-16, < 50 MB shipped (KTX2 later).
2. **Placement by terrain, not noise blobs:** rock/scree by slope (soft 25-45 deg ramp), dirt/gravel in hollows
   (curvature from the baked .a channel), moss/grass on gentle convex ground, sand only 0-3 m above sea. The
   transitions are WIDE, then sharpened by the texture height maps (the POC `groundBlend` rule:
   `max(w + h*0.6 - (max - 0.25), 0)`). No free-noise patches; noise only perturbs thresholds by +-10%.
3. **No visible repeat (Terrain3D `main.glsl` detiling):** per-cell random rotation + offset with `textureGrad`
   (no seams at cell borders). **Dual scaling** (`dual_scaling.glsl`): near tile 2-3 m blended with a 4-6x larger
   far tile from ~20 m out. **Macro variation** (`macro_variation.glsl`): 100-500 m colour/brightness noise, slope
   aware.
4. **Cliffs:** large-scale rock (8-16 m tile) via Terrain3D `projection.glsl` (cheaper than triplanar), plus the
   near detail tile.
5. **Lighting inputs used properly:** normal maps blended (whiteout), ARM AO on indirect light (and 35% on
   direct, as in the POC), roughness from ARM. Past ~400 m, fade each material to its average colour (no shimmer).
6. **Gate:** 2x zoomed crops of walk_path_0 and vista next to /poc/ shots. No camouflage blobs, no repeat
   pattern, rock reads as rock. 3060 bench: ground pass <= 3 ms GPU at 1080p.

## 12. Close-up gate (user 10-30 14:40): "zoomed out it is rough, zoomed in it is dull soft terrain"

Near ground (camera 1.7 m, 0-15 m) must look CRISP, not smeared. Causes to remove and checks to pass:
- **Texture sharpness (PM4):** 2K scans with full mips, anisotropy 16, no texture LOD bias above 0, no 512 px
  atlas. Normal maps at full strength near (no flattening by the far-distance fade before ~40 m).
  Height-blend edges sharp (POC rule), not wide linear mixes.
- **Mid-scale relief 0.3-10 m (NF1, absorbs T4):** today the surface between 10 cm and 10 m is smooth because
  the height field has no octaves there. NF1 adds procedural ground undulation, ruts, small steps and rock
  outcrop bumps (world-position noise, eroded-looking: ridged/abs fbm, slope-aware), PLUS the material height
  map displacement (gravel/rock 3-8 cm, dirt 1-2 cm), at <= 10 cm vertex spacing within ~15 m.
- **Sub-vertex detail:** parallax occlusion (or relief) on rock/gravel within ~10 m.
- **Lighting that shows it:** low-angle sun + AO from ARM maps (T5); a flat ambient hides relief.
**Gate shots (every PM4/NF1 ping):** `walk_close` (camera 1.7 m looking 30 deg down) and `walk_ground`
(0.8 m, 60 deg down), plus 2x crops, side by side with /poc/ `?view=walk|close`. Fails if the ground reads as a
smooth blurred sheet, if pebbles/clods do not cast or receive light, or if one tile repeat is visible.

## 13. T1b revised (user 10-30 14:35): real-world VARIETY, not only Iceland

"It does not have to be Iceland flat plateaus and wide valleys; we need sloped mountains, craters etc.,
real-world-like terrain." T1b becomes **procedural landform regions** (4 h, absorbs the T2 erosion filter):
- **Region map:** low-frequency domain-warped Voronoi cells (~3-8 km) pick a landform type per cell; types
  blend over 0.5-1.5 km borders by smooth weights (never a hard edge; one height function, R1).
- **Types (each one function of world x,z):** (a) alpine massif - ridged multifractal peaks 1.2-2 km, steep
  sloped flanks, sharp crests; (b) volcanic - cones and calderas/craters (radial profile: rim, inner wall,
  flat floor or lake), lava plateau aprons; (c) table land / fjord - Iceland-style plateaus with steep sides
  (the current DEM look); (d) rolling hills / moor; (e) valley + basin floors connecting them.
- **Erosion filter (runevision, MPL-2.0) on top of all types:** branching gullies and ridges on every slope,
  this is what makes slopes read as real. Parity test TS == GLSL.
- **Reference, not copy:** match per-type slope histograms against real DEM windows baked with
  tools/bake_dem.mjs (Alps for a, a caldera e.g. Crater Lake / Askja for b, Ísafjörður for c). ?world=dem stays.
- **Gate:** top/wide/vista show at least 3 distinct landform types within 10 km of spawn, no lone spikes, no
  noise blobs, crater rims and ridges read clearly; seams/flash gates stay green.
Order unchanged: T1-DEM finish → PM4 → **T1b (4 h)** → NF1 → PV0 → T5 → bench.

## 14. PM4 cost budget (user 10-30 16:30: WIP "army camouflage" and very heavy on a laptop)
Layers by distance with smooth fade (4 < 30 m, 2 < 150 m, 1 beyond, average colour past ~400 m); hex only on
the top 2 layers < 25 m; triplanar = 2 dominant planes, no hex inside it past 15 m; compressed KTX2/Basis arrays
(or a 1K tier); `?q=low|high`, auto-low on integrated GPUs. Gate: fetches/pixel reported, ground pass <= 3 ms on
the 3060, and it must run smoothly on a laptop iGPU at q=low.
**Anti-camouflage (17:40):** height-blend sharpening only within 20 m (smooth weights by 60 m); rule inputs at
landform scale (>= 60 m, no reaction to 5-20 m dimples); no islands < 40 m at 300 m view; one dominant material
per hillside + 100-500 m colour drift; dirt only in drainage lines; sand only at the shore.

## 15. Vegetation plan PV (user 10-30 20:30: terrain to max first, T1b postponed; then rock, moss, grass, bush, trees)

**Procedural and unlimited by construction, drawn only near the camera.** The world is cut into fixed grid
cells; a cell's integer coords + seed hash decide what grows there (same place = same rocks forever, nothing
stored). Density comes from the SAME splat inputs the ground uses (slope, height, curvature, moisture, material
weights), so a rock sits on scree, moss in hollows, grass on gentle ground. Draw rings: grass/moss 0-60 m,
pebbles 0-40 m, rocks/shrubs 0-400 m (LOD), trees 0-2 km (impostors past ~300 m).
**Develop in a small area first:** `?veg=test` freezes a 60x60 m test patch at the walk pose for tuning and the
eye check (like /poc/), then the same code runs everywhere - no separate prototype.

Sources (licences verified before import; CC0/MIT only):
- rocks/boulders/pebbles/moss clumps/shrubs: Poly Haven CC0 scanned models (the POC's set + more);
- trees: ez-tree (github dgreenheck/ez-tree, MIT) - ~10 baked variants (birch, low pine, bush presets);
- instancing/culling/LOD: @three.ez/instanced-mesh (MIT) or plain InstancedMesh per cell ring;
- grass: our own GPU blade shader (Ghost of Tsushima GDC 2021 technique: blades built in the vertex shader,
  bezier bend, wind, per-blade hash colour, distance thinning).

| Step | What | Time | Gate (user eye on /preview/ + numbers) |
|---|---|---|---|
| PV-a | Scatter core: cell hash, rule-driven density, rings, culling; Poly Haven rocks (scale/rot/sink/tint) | 3 h | rocks sit in plausible places (scree, under cliffs, groups), none float; <=1 ms |
| PV-b | GPU grass + moss tufts with wind, colour from the ground material under it | 3 h | ground texture mostly hidden near; no visible grid or ring edge; <=1.5 ms |
| PV-c | Shrubs (heather/dwarf birch) + pebbles | 2 h | sheltered spots only; <=0.5 ms |
| PV-d | Trees (ez-tree birch groves in valleys, sparse) + impostors | 3 h | no pop at LOD switch; <=1 ms |
Total vegetation budget <= 4 ms GPU on the 3060 at 1080p High (terrain 2.6 ms today).

## 16. PV-a brief, code level (planner 10-30 20:45). Scatter core + scanned rocks. 3 h, ping when done.

**Files (new):** `src/world/scatter/scatter.ts` (pure, CPU, no three), `src/world/scatter/scatter.test.ts` (the ONE
test file), `src/config/scatter.ts` (all knobs), `src/render/scatter/scatterSystem.ts` (System), 
`src/shaders/scatter.vert.glsl` + `scatter.frag.glsl`, `tools/fetch_models.mjs` (Poly Haven GLB fetch + sha pins,
same pattern as tools/fetch_assets.mjs; records assets/LICENSES.md). Register in `app/systems.ts` createSystems
AFTER the terrain system.

**1. Cell hash placement (scatter.ts).** Grid of `cellM` (rocks: 8 m). For cell (ix,iz): `rng = mulberry32(hash2(ix,
iz, seed, kindId))`; candidates per cell = `maxPerCell` (rocks 3). For each candidate: `x = (ix + rng())*cellM`, same z;
density d in [0,1] from the rules (below); keep it iff `rng() < d`. Scale `s = lerp(sMin,sMax, rng()^3)` (many small,
few big), yaw `rng()*2pi`, tilt up to 8 deg toward the downhill normal, model index `floor(rng()*models.length)`, tint
`0.85 + 0.3*rng()`. Deterministic: the same (seed, ix, iz) gives the same rocks; test it.
**Clustering:** multiply d by `0.25 + 1.5 * smoothstep(0.45, 0.75, valueNoise(x/28, z/28))` so rocks come in groups.

**2. Density from the ground rules** (reuse, do NOT re-implement): `queryAt(height, fields, x, z)` from
world/materials/splat.ts and `splatWeights(...)` -> per-material weights. Rock density =
`1.0*w[gravel] + 0.8*w[rock] + 0.6*w[cliff_rock] + 0.08*w[grass_ground] + 0.05*w[forest_floor]`, times
`smoothstep(8, 22, slopeDeg)` (flat meadows get almost none), zero below sea level + 0.5 m, zero if slopeDeg > 55
(no rocks glued on walls). Fields: build `MaterialFields` exactly as workers/fieldJob.ts does.

**3. Height = the SAME live blend the terrain draws (critical, or rocks float/sink at distance).** Per instance store
`cuts = height.cutsAt(x, z)` (h_full, h_mid, h_low) as an instanced vec3 attribute; the vertex shader does
`y = cutsBlend(aCuts, aXZ, uCamXZ)` from lib/cuts.glsl (include it like terrain.vert). Sink each rock by
`sinkFrac*s*modelHeight` (0.25) so it is embedded, never sitting on a point.

**4. Rings + streaming (scatterSystem.ts).** Keep a Map<cellKey, Instances[]> for cells within `drawM` (rocks 350 m);
each frame only when the camera crosses a cell, add new cells (budget: at most 64 new cells per frame; spread the
rest) and drop cells beyond `drawM + 20 m`. Generate on the main thread first (it is cheap: ~3 queries per cell);
move to a worker only if a frame > 4 ms is measured. One `InstancedMesh` per model, `count` rewritten in place
(preallocate `maxInstances` 6000); `frustumCulled=false` + your own per-cell frustum test. LOD: past 120 m use
the model's LOD1 (Poly Haven ships 1 resolution; make LOD1 with meshoptimizer `simplify` at fetch time, or skip
LOD and fade out by `drawM`). Distance fade: dither-dissolve the last 30 m (alpha-to-coverage or screen-door
`discard` on a 4x4 Bayer), never a pop.

**5. Material.** Poly Haven 1K textures for the models (albedo, normal, ARM). Shade with the same lighting includes
as terrain (lib/lighting.glsl hemiLambertAO, key + sky), the same fog call as terrain.frag.glsl, and multiply albedo
by the per-instance tint. Top-facing moss: `mix(albedo, mossColour, smoothstep(0.55, 0.85, nWorld.y) * mossAmt)`
where mossColour = the grass layer's average colour (uMatAvgCol[0] * uMatTint[0]) - rocks then match the ground.

**6. Models (Poly Haven CC0, 1K, glTF):** rock_moss_set_01, rock_moss_set_02, boulder_01, namaqualand_boulder_02,
namaqualand_rock_08 (check names via api.polyhaven.com/assets?t=models&c=rocks, keep 5-8 that look like dark
basalt/mossy stone; NO desert sandstone).

**7. Test patch:** `?veg=test` = default walk pose, scatter only within 60 m, for the user's eye check. Add shot
poses `veg_walk` (1.7 m eye, 15 deg down) and `veg_slope` (looking up a 25-35 deg slope with scree).

**Gate:** (a) scatter.test.ts: determinism, density 0 on flat meadow / >0 on scree, no instance below sea; (b) shots
veg_walk/veg_slope/walk_path_0/vista: rocks in groups on scree and under cliffs, none floating (check 3 distant
rocks in vista against the ground), none on walls; (c) `npm run bench:3060` scatter cost <= 1 ms (scene ms delta vs
fac0eb8: 2.57 ms); (d) build the preview (`npx vite build --base=/preview/` -> /var/www/strand/preview is the
PLANNER's job: just ping). Docs LAST after my verdict. No subagents.

## 17. PV-b brief, code level (planner 10-31 00:25). GPU grass + moss tufts. 3 h, ping when done.

**Files (new):** `src/config/grass.ts`, `src/render/grass/grassSystem.ts`, `src/shaders/grass.vert.glsl`,
`src/shaders/grass.frag.glsl`, `src/world/scatter/grass.test.ts` (the ONE test file). Register after the scatter
system. No new assets.

**1. Geometry: ONE blade mesh, instanced** (Ghost of Tsushima GDC 2021 "Procedural Grass"). A blade = 7 vertices
(3 segments x 2 + tip), local x in [-0.5,0.5] width, y in [0,1] height; built once. Instances are not stored per
blade: draw `N = patchBlades` instances per PATCH, and the vertex shader derives each blade from
`gl_InstanceID` + the patch origin (a uniform per draw, or an instanced vec2 per patch). Patches are 8 x 8 m on a
camera-centred grid out to `grassFarM` (60 m); each frame rebuild only the patch list (origins), not blades.

**2. Per blade in the vertex shader:** `h = hash3(patchOrigin + vec2(id % 64, id / 64))` -> position jitter inside
the patch cell, height `mix(0.15, 0.55, h.y^1.5)` m, width 0.012-0.025 m, facing yaw `h.z*2pi`. Ground y = the
SAME `cutsBlend(aCuts, xz, uCamXZ)` the terrain uses: sample the three cuts per blade from the terrain node height
texture is not possible here, so per PATCH upload a 9x9 grid of the three cut heights (CPU `height.cutsAt`) as a
small float texture / uniform array and bilinear it in the shader (error < 2 cm on 1 m spacing). Normal for
lighting = the blade's own curved normal blended 60 % toward the ground normal (from the same 9x9 grid), so a
field shades like the ground under it, not like 10 000 mirrors.

**3. Shape and wind:** bend with a quadratic Bezier: tip offset = `lean * (wind(t, xz) + h.w*0.3)`, where
wind = `uWindDir * (0.35*sin(t*1.7 + dot(xz, uWindDir)*0.35) + 0.25*valueNoise(xz*0.08 + uWindDir*t*0.6))` -
reuse the world wind uniforms (render/wind.ts). Segment k at height y bends by `offset * y^2`.

**4. Density from the rules (no grass where it is wrong):** per blade, `density = w[grass_ground] + 0.6*w[forest_floor]
+ 0.25*w[dirt]` from the splat weights of the patch centre (CPU `splatWeights(queryAt(...))` on the 9x9 grid, packed
as one more channel); discard the blade (collapse to zero area: set all verts to the root) when `h.x > density`.
Also 0 below sea + 0.3 m, 0 on slope > 40 deg, and thin with distance: keep fraction
`1 - smoothstep(0.5*grassFarM, grassFarM, d)` while WIDENING survivors by 1/sqrt(keep) so coverage holds.

**5. Colour (must match the ground, or it reads as a carpet):** base = the ground's own colour at that point: the
splat-weighted `uMatAvgCol[i]*uMatTint[i]` of the patch's 9x9 weights (same formula as ground.glsl far average),
then root darker x0.55 -> tip lighter x1.25, per-blade hue jitter +-8 % toward dry straw `(1.15,1.05,0.7)` by
`h.y`. AO at the root: x0.4 at y=0. Translucency: add `0.25*sunColour*max(0, dot(-viewDir, sunDir))*y` at the tip.

**6. Moss tufts:** the same system, second mesh: a 5-vertex low dome (0.06-0.12 m tall, 0.15-0.4 m wide) drawn on
`forest_floor` weight and on rock-adjacent ground, colour = forest_floor avg * 1.1, no wind.

**7. Cost:** blades per patch 4096 near (patch < 16 m), 1024 mid, 256 far; target <= 1.5 ms on the 3060 at 1080p
(bench delta vs a0d50cc). Front-to-back patch order; frustum-cull patches on the CPU.

**Gate:** grass.test.ts (density 0 on scree/sea, deterministic blade from (patch,id), 9x9 bilinear error < 2 cm);
shots veg_walk + veg_walk_crop + walk_path_0 + vista: ground texture mostly hidden within 20 m, no visible patch
grid or ring edge, colour continuous with the ground beyond 60 m; bench <= 1.5 ms. Ping in ~/voxel_3js/strand_ping.log.

### 17.1 PV-b2 decisions (planner 10-31, answers TRACKER "Questions for planner"). 2 h, ping when done.
Black blades fixed (missing gl_FragColor) - good catch. Now the look. Decisions:

**Q1 colour source = neither raw ground mean nor a flat green hack: a plant palette driven by the
ground's own macro field.** Grass is a plant, not soil; the terrain reads olive because of the macro
dry/wet field, so share THAT field, not the albedo.
1. `lib/ground.glsl`: pull the macro maths into `vec2 groundMacro(vec2 xz)` returning `(f, dry)` -
   exactly the current warp + 5-octave fbm (`f`, already `/tot - 0.5`) and
   `dry = gNoise(xz / max(uMacro.z*4.0, 1.0) + 23.1) - 0.5`. groundShade calls it (no visual change:
   one-pose diff must be pixel-identical apart from noise). The fwidth fine grain stays in groundShade
   (fwidth is fragment-only). `#include "lib/ground.glsl"` in grass.vert, or move gNoise+groundMacro to
   a new `lib/macro.glsl` included by both if the include drags samplers - your choice, keep one copy.
2. grass.vert, per blade (h = the blade hash vec4):
   ```glsl
   vec2 m = groundMacro(bladeXZ);
   float dryT = smoothstep(-0.22, 0.30, m.y + (h.w - 0.5) * 0.25);   // same field as the ground
   dryT = max(dryT, step(1.0 - uDryMix, h.z));                       // the few straw stragglers
   vec3 c = mix(uLushColour, uStrawColour, dryT);
   c *= 1.0 + uMacro.x * 2.2 * m.x;                                  // same brightness swing as ground
   c *= 1.0 + (h.y - 0.5) * 0.16;                                    // +-8 % per blade
   vColour = mix(c, groundMean, uGroundPull);                        // sit on its own soil a little
   ```
   config/grass.ts: `lushColour: [0.055, 0.085, 0.024]`, `strawColour: [0.20, 0.165, 0.085]` (linear),
   `groundPull: 0.15`; moss: lush `[0.045, 0.075, 0.02]`, straw `[0.12, 0.11, 0.05]`, pull 0.25.
   Delete uDryColour / uColourGain and the vDry path in frag (the palette replaces them).
3. frag: `albedo = vColour * mix(uRootShade, uTipShade, up)`.

**Q2 coverage: do NOT raise the lattice. Two cheap fixes.**
1. Tuft mesh: each instance = 3 blades fanned at 0/120/240 deg + per-blade hash yaw, base offsets
   r = 0.035 m, heights x (1, 0.85, 0.7). Same lattice, same cut/density test (once per instance).
   3x verts, still tiny. Width `widthMinM 0.022, widthMaxM 0.045`.
2. Ground-under-grass (the Ghost of Tsushima trick - gaps read as grass): in groundShade, after the
   macro block, `float gd = dot(weights, uGrassDensityByLayer)` (new `uniform float[8]` from
   densityByLayer, grass only) and
   `albedo = mix(albedo, grassColourAt(world.xz) * 0.8, gd * uGrassGroundTint)` where
   `grassColourAt` is step-2 maths without the per-blade terms (dryT from m.y only), and
   `uGrassGroundTint = 0.45`. Apply at ALL distances: far meadows then read green without blades,
   which is also the far-ground fix. Keep it a knob in splat.ts (0 = off) and add to groundCost if it fetches.

**Q3 root:** rootShade 0.68 -> 0.85, rootAo 0.55 -> 0.75, tipShade 1.35 -> 1.12 (the palette is
already at plant brightness; 1.35 was compensating for the dark soil mean).

Gate: one-pose veg_walk + top shots; field reads green-olive with straw patches that line up with the
ground's dry patches; ground texture mostly hidden within 10 m; no black roots. tests + check green.
Then ONE 3060 bench with grass, delta vs bench/2026-10-30_pvb_baseline.json must be <= 1.5 ms.
Commit, do not deploy (planner builds /preview for the user's eye). Docs/TRACKER last.
