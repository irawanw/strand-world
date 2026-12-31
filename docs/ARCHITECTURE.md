# STRAND architecture

Status: P0 skeleton. Sections marked *(planned)* describe interfaces later phases
must honour; sections without a mark are live.

## Coordinate conventions

- Units: metres, seconds, radians; colors linear-light until the tonemap pass.
- Axes: +Y up, ground plane XZ, right-handed. +X = east, +Z = south.
- World: 16 × 16 km centred on the origin → x, z ∈ [-8192, +8192] (16384 m,
  chosen so the 1024² macro grid tiles it exactly at 16 m/texel).
- Camera yaw: 0 faces -Z (north); yaw increases turning east (right).
- Weather heading (wind, PW3): 0 deg blows TOWARD north (-Z) and increases
  clockwise, so 90 = east (+X) - the same convention as the camera yaw.
- Grid/texel mapping: macro texel (i, j) covers world x = -8192 + 16·(i + 0.5),
  z = -8192 + 16·(j + 0.5). Texture v axis grows with +z (no flip on
  DataTextures; set `flipY = false` semantics by convention).
- Determinism: every random number derives from `core/rng.ts` seeded by
  (worldSeed, purpose, coordinates). `Math.random()` is banned in world code.

## Folder map

| Path | Lives there | three.js? |
|---|---|---|
| `src/core` | rAF loop, rng, typed event bus, config (URL params), math helpers | no |
| `src/app` | `App.ts` (renderer/scene/camera), `systems.ts` registry | yes |
| `src/world` | height function, macro map gen, erosion, rivers, biomes, scatter | **no** (pure data, Node-testable) |
| `src/render` | terrain CDLOD mesh, splat material, sky, water, vegetation, post | yes |
| `src/player` | walking controller, collision, camera rig | yes |
| `src/audio` | Web Audio graph, procedural wind/rain | no |
| `src/workers` | worker pool + terrain/scatter worker entry points | no |
| `src/shaders` | `.glsl` files imported `?raw`, shared chunks in `shaders/lib/` | n/a |
| `src/debug` | lil-gui panel (F1 / `?debug=1`), stats-gl, dev hooks | yes |
| `tools/` | serve, shots, imgstats, gallery, bench harnesses (Node, `.mjs`) | n/a |

## Systems

Every runtime system implements `System { init(ctx), update(dt, ctx), dispose() }`
and is registered in `src/app/systems.ts`. Systems communicate only through
`ctx` (shared services) and the typed event bus — never module globals.

| System | Phase | Role |
|---|---|---|
| `RendererSystem` | P0.5 | WebGLRenderer lifecycle, resize, quality presets |
| `SkySystem` | PW1 (P3 upgrades) | analytic sky dome + sun/moon light rig, time of day |
| `TerrainSystem` | P1 | quadtree CDLOD update, chunk requests, uploads |
| `WaterSystem` | PW2 (P7 replaces) | one camera-centred sea quad; terrain paints the underwater bed |
| `WindSystem` | PW3 | samples `world/wind.ts` at the eye; sole writer of `uWindDir`/`uWindSpeed`/`uGust` |
| `CloudSystem` | PW4 | bakes and binds the cloud field, sole writer of `uCloudTex`/`uCloudShape`/`uCloudGeom`/`uCloudLow`/`uCloudShadow`/`uFogBank`; both layers are drawn inside the sky function |
| `CloudLabSystem` | PW8.1 | Cloud Lab volumetric cloud layer (MIT) on both backends: bakes 3D form/field/light volumes and traces the upper-hemisphere equirect map into `uCloudLabTex` (WebGL2 raw GL passes; WebGPU raw WGSL compute), setting `uCloudLabOn = 1`; `cloudOverSky`/`cloudOverSkyMean` and WebGPU sky/water TSL composite it. On WebGPU it also owns the screen-space cloud pass (`screen/cloudScreenWebGpu.ts` + `cloudScreenApply.ts`): half-res trace + temporal reconstruct + full-res bilateral upsample drawn into the post scene target; `uCloudScreenOn = 1` makes the dome show clear sky, `cloudMs` reports the pass GPU ms, `?clouds=0` keeps the old sheet |
| `RainSystem` | PW5 | instanced streaks, ground wetness, sea splash rings; sole writer of `uRainAmount`/`uWet`/`uWetDarken`/`uRainRings`/`uRainRingAmp` |
| `VegetationSystem` | P6 | GPU grass, ground cover, wind field |
| `WeatherSystem` | P8 | forecast state machine that will drive `params.rainAmount` (and later snow, fog banks); PW5's `RainSystem` stays the renderer |
| `PlayerSystem` | P1 | walk/run/slide/wade, terrain follow |
| `AudioSystem` | P10 | ambience, footsteps |
| `DebugSystem` | P0.5 | lil-gui + stats-gl, hidden by default |
| `PhotoSystem` | P9 | photo mode, exposure |


## Boot sequence (P2.1b)

1. `index.html` paints the static `#loader` overlay (its markup and CSS) before
   the bundle parses; `app/loading.ts` adopts that node and only drives it.
2. The `App` constructor submits `macro:build` to its own worker. Every row band
   emits a bus `progress` event, which relabels the overlay and moves the bar.
3. `createSystems` builds the systems; the terrain system starts streaming and
   its `ready` resolves once the first node is on the GPU (shots never see void;
   `tools/shots.mjs` then waits for a fully converged frame by polling `info()`).
4. `__STRAND.ready` = first rendered frame AND every system's `ready` AND the
   bake. `loader.finish()` runs inside that `.then` and removes the node
   synchronously, so a screenshot taken after `ready` cannot contain the overlay.
5. A failed bake logs a console error and resolves with `null` rather than
   hanging boot; height v2 (P2.5) refuses to sample a missing field.

`tools/probe_boot.mjs` records the whole sequence (label changes, bar width, the
removal timestamp) against a real headless boot.
## Data flow (ASCII)

```
 URL (?seed&quality&pose&bench)          IndexedDB cache (seed+WORLD_VERSION)
        │                                        ▲  ▲
        ▼                                        │  │ (hydrate / persist)
   core/config ──► app/App ──► systems.ts       │  │
                     │  ▲                        │  │
        events ◄─────┘  └───── update(dt)        │  │
                     │                           │  │
                     ▼                           │  │
   player ── camera pose ──► terrain quadtree ───┼──┤ chunk requests
                                 │    ▲          │  │
                          postMessage          worker pool
                                 ▼    │          │  │
                    workers/terrain.worker.ts ◄──┘  │
                       macro map ─► erosion ─► rivers ─► height/splat/scatter
                                 │
                                 ▼  (transferable ArrayBuffers)
   render/terrain ──► GPU textures + CDLOD geometry ──► post ──► canvas
```

## Worker messages (envelope live since P1.3; extend, never break silently)

Envelope (`workers/pool.ts`): main→worker `{id, type, payload}` +
`{id, type: '$cancel'}`; worker→main `{id, ok: true, payload}` /
`{id, ok: false, message}`, plus any number of `{id, type: '$progress',
payload}` updates that always precede that id's response and do NOT free the
pool slot (the loading screen consumes them). Every id gets exactly one
response, even aborted ones; the pool drops responses for cancelled ids.

The worker side of this envelope lives in `workers/workerHost.ts`
(`startWorker`, `reply`, `fail`, `progress`): a `*.worker.ts` file contains only
the job type and the one call into its Node-testable `*Job.ts`.

The pool constructor may also post one BOOTSTRAP message per worker - no id, no
reply, like `$cancel` (T1-DEM: `dem:set` below). Workers read messages in order,
so a task submitted after the bootstrap always sees it, and there is no race
between the first bake and the data it needs.

| type | dir | payload | notes |
|---|---|---|---|
| `chunk:request` | main→worker | `{ seed, key, level, rect }` | key = `l.x.y`; a newer same-key request cancels the stale one. NO camera input (T0b): the bake is a pure function of `(seed, x, z)`, so a chunk stays valid for every camera position and `terrainSystem` never drops one on a camera move (TERRAIN_GUIDE R2) |
| chunk response | worker→main | `{ key, height, heightParent, normals[3], minY, maxY }` | five transferables; minY/maxY are the exact extent of both lattices and build the node cull box (P2.0a); splat/scatter join in P4 |
| `macro:build` | main→worker | `{ seed, n?, worldSizeM? }` | one bake per seed (default 1024² over `LOD_V1.worldSizeM`); `$cancel` is accepted and ignored because the bake is one synchronous ~0.4 s pass, so cancelling only drops its response pool-side |
| macro response | worker→main | `{ n, worldSizeM, heights, ms }` | one transferred Float32Array; `ms` is worker-side bake time, excluding queueing and the transfer |
| `field:bake` | main→worker | `{ seed, n?, worldSizeM? }` | one moisture/canopy bake per seed (default `SPLAT_V1.render.fieldTexelN`² over `LOD_V1.worldSizeM`); key `field:<seed>`, so a re-seed cancels the stale bake; `$cancel` accepted and ignored (one synchronous pass) |
| field response | worker→main | `{ n, data, ms }` | one transferred RG8 Uint8Array; `ms` is worker-side bake time |
| `dem:set` | main→worker | `{ bytes }` | T1-DEM bootstrap, posted once per worker when its pool is built: the 2 MB elevation window (`public/dem/<window>.bin`). Never a task payload field - that would clone 2 MB per chunk request. Each worker decodes it once; one that never receives it keeps `dem = null` and bakes the pure procedural field. Shape lives in `workers/demChannel.ts` |
| `$progress` | worker→main | `{ rowsDone, n }` | every 32 rows then the last row; `app/loading.ts` renders it as the boot bar |

A failed bake logs a console error and resolves `App.macro` with `null`: the
shot harness counts the error, and height v2 (P2.5) refuses to run without a
field. `ready` waits for the bake, so a shot never sees the overlay.

Boot order (T1-DEM): `main.ts` awaits `app/loadDem.ts` (one same-origin fetch plus
`decodeDem`) BEFORE `new App(...)`, because every pool takes the window at
construction and a worker cannot be handed it after its first task. A missing or
corrupt file is a warning, not a throw: the app then builds the pre-T1 procedural
world, and `params.dem` says `procedural` so a shot records which ground it drew.
`world/height/createField.ts` is the single place that turns `(seed, dem)` into the
one `HeightV1` every consumer uses - the walk rig, the chunk workers, the macro and
material bakes - which is what keeps TERRAIN_GUIDE R1 true with real data in play.

## Texture layouts *(planned; one row per GPU texture)*

| Texture | Format | Content | Producer |
|---|---|---|---|
| chunk height | `RGBA32F` (4 × Float32 per texel), TWO textures per node | r,g,b = the three R2 cut channels `h_full / h_mid / h_low` at this node's lattice, a = the splat curvature in [-1,1] (POSITIVE = convex) baked with `curvatureAt` at `SPLAT_V1.sampleStepM`; the second texture holds the same three cuts on the PARENT lattice, bilinearly spread, so at an even texel it is the parent's own value bit-for-bit (and the same curvature in a); metres above sea level, tile-local grid | terrain worker |
| chunk normal | `RGBA16F`, one grid per cut | ch0-1 own-lattice xy, ch2-3 parent-lattice xy, both [-1,1]; ny rebuilt in the shader; the fragment shader blends ch0-1 toward ch2-3 on an edge whose neighbour is one level coarser, then cross-fades the three cuts by the camera distance | terrain worker |
| ground field | `RG8` (`fieldTexelN`² over the world, mipmapped, clamp/clamp, `NoColorSpace`) | r = moisture 0..1, g = canopy 0..1 BEFORE the slope cut (the shader applies the cut per pixel); sampled as `world.xz * uFieldInv + 0.5` | `workers/fieldJob.ts` via `render/materials/fieldLibrary.ts` |
| macro height | `R32F` | 1024² global, bicubic-sampled | macro pipeline |
| water depth | sampled from macro + channel | optical depth for absorption | water system |
| sky LUTs | `RGB16F` | transmittance/sun/multi-scatter (Bruneton-style) | sky system |
| cloud field | `RGBA8` (256², mipmapped, wrapping, `flipY=false`) | four cloud scale bands: R coarse weather, G medium, B fine, A decorrelated detail; periodic in both axes | `world/cloudNoise.ts` via `render/clouds/cloudField.ts` |
| Cloud Lab volumes | 3D `RGBA8`: cells 96³, form 112×80×112 `R8`, field `fieldSize`³ mipmapped, light `lightSize`³ mipmapped | Cloud Lab noise/scaffold/form/density-field/light-cache volumes sampled by the bake and layer shaders | `render/clouds/lab/cloudLabGpu.ts` (cells tile from `cloudLabSystem.ts`) |
| Cloud Lab sky map | `RGBA16F` equirect `mapWidth × mapWidth/4` (WebGL 4096×1024 × core quality; WebGPU with screen pass `mapWidthScreen` 2048×512 × quality), linear, S repeat / T clamp, `NoColorSpace` | upper-hemisphere cloud layer: rgb premultiplied cloud radiance, a transmittance; `u` azimuth `atan(x,z)/(2pi)+0.5`, `v` elevation `asin(y)/(pi/2)`; refreshed as horizontal row bands (horizon first) sized by a ray budget adapted to `mapMsBudget` (0.4 ms) and capped at `mapMaxRows` (8) rows, never the whole map in one frame on WebGPU desktop | `render/clouds/lab/cloudLabGlDevice.ts` (WebGL RenderTarget) or `cloudLabWebGpu.ts` (WebGPU StorageTexture written by raw WGSL compute), sampled by `shaders/lib/clouds.glsl` / `cloudShadowTsl.ts` |
| Screen clouds (WebGPU) | half-res (full/2): `curCol` + ping-pong `histCol[2]` `RGBA16F` premultiplied rgb + T; `zCur` + ping-pong `histZ[2]` `R32F` cloud ray depth km; `rayLim` `R32F` linear view depth km (1e9 sky); full-res `full` `RGBA16F` upsample; row 0 = top of screen | trace reads post-target MSAA depth (`textureLoad`, nearest of 2×2 block), 2×2 Bayer temporal reuse with history clamp, depth-aware 4-tap bilateral upsample (10 % ray-limit rejection), blended into the scene target as dst*T + cloud | `render/clouds/screen/cloudScreenWebGpu.ts` + `cloudScreenLayouts.ts` + `cloudScreenApply.ts`; WGSL `webgpuScreenCommon.wgsl`, `webgpuScreen.wgsl`, `webgpuRecon.wgsl`, `webgpuApply.wgsl`; hook in `render/post/postSystemWebGpu.ts` |
| ground material albedo | `RGBA8` `DataArrayTexture`, 512² x 8 layers, mipmapped, S/T wrap, R clamp | RGB = sRGB-encoded albedo (decode in the shader), A = LINEAR height from the set's displacement map | `tools/pack_materials.mjs` -> `public/materials/albedoHeight.png` -> `render/materials/materialArrays.ts` |
| ground material normal/rough | same shape | RG = OpenGL normal.xy *0.5+0.5 (z rebuilt in the shader), B = roughness, A = AO; a set without a map gets the config constant / 255 | as above, `normalRoughAO.png` |
| macro colour bake | `RGBA8` (`macroBakePx`² over `worldSizeM`, linear-filtered, clamp, `NoColorSpace`) | `groundMacro() + 0.5` - all four fbm channels live in -0.5..0.5; texel centres on (i+0.5)/sizePx; sampled past `macroBakeM` metres, computed inside (byte-identical twin `groundMacroCalc`) | `render/materials/macroTexture.ts` at boot (WebGL only; `?macro=0` skips) |

The two material arrays hold one slice per `config/materials.MATERIALS_V1` row,
in that order, then one per `config/materialVariants.MATERIAL_VARIANTS_V1` row
(`MATERIAL_SLICE_IDS` is the pack order, 21 slices today); the last two are
`v_trail_dirt` and `v_trail_grit`, the walked strip's own scanned ground - they
are in the array but in no layer's live variant count (`TRAIL_SCAN_ASSETS`), and
the strip reaches them through `uMatTrailScan`, so a lab-only scan cannot move a
live pixel. `public/materials/manifest.json` carries the ids and `checkManifest()`
throws on a stale or reordered pack, so a pack/config drift fails loudly at
startup instead of painting grass on a cliff. `U.uField` is the third ground
texture: before it lands, a 1×1 stand-in (moisture 0.5, canopy 0) keeps the
sampler valid, and `info().fieldReady` says which the shot saw. The two
runtime-baked textures are `uField` and the macro colour bake above - every
other texture is packed offline.

## CDLOD node layout (P1.4)

One world: 16384 m square, quadtree levels 2048 → 64 m (`config.LOD_V1`,
k = 1.6, split when camera dist < k·size). Every node draws the SAME
geometry: a 65×65 unit lattice + 4×65 skirt ring (`terrain/nodeGeometry.ts`);
heights are sampled in the vertex shader from the node's RGBA32F texture at the
MORPHED lattice coordinate: the three cut channels are first blended by the LIVE
camera distance (`shaders/lib/cuts.glsl`, bands in `HEIGHT_V1`), then this node's
result is mixed with the parent texture's by the morph factor, which is what keeps
a shared edge crack-free. Morph ramp:
`morphFactor = clamp(dist/size − 1, 0, 1)` applied to vertices whose parent
index is odd (i+1 snap); skirt depth `= size/8` covers the vertical gap at every
level boundary. Node key =
`level/ix/iz` doubles as the worker cancellation key.

**One field, no camera (T0b, TERRAIN_GUIDE R1/R2).** Height may never depend on
which ring samples it or on where the camera is: `HeightV1.heightAt(x, z, cut)`
answers one function of `(x, z)` per FIXED cut, a cut being a wavelength test on
the octave list (`world/height/cuts.ts`), never a distance or a ring. The camera
only chooses how much of each channel the vertex shader draws, continuously, from
`HEIGHT_V1.fullToMid*/midToLow*`; a shared lattice point therefore answers one
value to every node that draws it, and a 64 m cell change re-bakes nothing (the T0
bug: a quantised-camera fade dropped every resident tile on each cell change and
the ground flashed while walking). The identity is pinned by
`render/terrain/seamCheck.test.ts`, `workers/terrainJob.test.ts` and
`world/height/cuts.test.ts`.

Streaming invariants (P1.6b, `terrainSystem.ts`): a node may only be *drawn*
once its chunk is uploaded, so `traverse()` splits a node only when all four
children are resident and otherwise emits the node itself - the ground is never
empty while a worker computes the children. Visibility is set by hiding every
resident mesh and then showing exactly the emitted set, so a chunk that left the
drawn set cannot draw through the camera (that stale-visible bug put a coarse
surface in front of the walking player). Eviction is an LRU over
`TERRAIN_RENDER.idleEvictFrames`, and every ancestor of the kept set is pinned:
the resident set stays a connected subtree containing the root, which is what
makes the partition hole-free after a camera jump. `holes`, `inFlight`,
`resident`, `frontier`, `drawn` and `heightErrorM` (see below) are published on
`App.params` for the harness.

## Sky, light and the shared uniform (PW1)

`params.timeOfDay` (a fraction of the solar day; the URL `?t=` and the GUI speak
hours) is the only lighting input. `render/light.ts` derives the astronomical
sun direction (`render/sky/skyModel.ts`: hour angle + declination, Kasten-Young
air mass), the key light (the sun by day, the moon opposite it at night), the
hemisphere ambient, the sky-model uniforms and the tone-mapping exposure, and
writes them once per frame into `render/shared/uniforms.ts:U`. Every material
spreads `U` (`uniforms: { ...U, ...own }`), so each value exists once in the
process: no per-material, per-node or per-frame copying, and `App.params` keeps
telemetry only. A later pass adds a knob by adding it to `U`, never by giving a
material a private copy.

The scattering function itself lives once, in `shaders/lib/sky.glsl`
(`skyRadiance(dir, sunDir)`, Preetham 1999 as implemented by three.js `Sky.js`),
used by the dome (`render/sky/skyDome.ts`: one draw call, `renderOrder -1`,
`gl_Position.z = w` pins it to the far plane) and by the terrain fog, which asks
it for the colour along each view ray - so the horizon is one continuous value
at any hour and dusk needs no per-hour tint.
Its density carries an altitude term (`altitudeFalloff` in `lib/fog.glsl`, PW1
height fog): mist stays in the sea-level basins while a 400 m ridge reads clear
at the same distance.
`sky/skyModel.ts` is its CPU twin for the sun's hue; the extinction constants
must change in both. Below
sin(elevation) -0.06 the sky blends to a deep-blue palette with hash stars and a
moon disc, and the exposure lerp (day -> `exposureNight`) keeps it readable.

## Sea surface (PW2)

One transparent quad at `WATER_V1.seaLevelM`, re-centred on the camera in XZ each
frame (`render/water/waterSurface.ts`, `shaders/water.{vert,frag}.glsl`): 40 km
wide so it reaches past the 20 km far plane where `exp2Fog` is 99.9 % opaque, and
so the world's 16 km border ends in ocean rather than in a clipped edge. The
division of work is the PW2 guide's: **the terrain paints the depth, the surface
paints the mirror.** `terrain.frag.glsl` mixes a submerged fragment's albedo
toward `uWaterDeep` by `1 - exp(-depth * uWaterAbsorb)` (Beer-Lambert cover, the
terrain already knows its own Y, so no depth texture and no extra render pass);
the surface shader is a Schlick Fresnel mix between that lit bed and
`skyRadiance(reflect(-V, N), uSunDir)` - the same sky the dome draws - plus a
Blinn glint on the key light (so night gets a moon path) and fog coloured by the
same ray as everything else. Its alpha is Fresnel-driven (`0.22 + 6F + fog`),
which is what lets a shallow shelf show the tinted bed and a grazing view become
a mirror.

Waves are the analytic slope of five incommensurate sine bands - chop along
`uWindDir`, two cross-chops at +-25 deg, a swell 90 deg across it and a longer one
at 140 deg, with `omega = sqrt(g k)` so the bands drift apart and each crest bent
by a slower cross-band sine (straight parallel crests read as a stripe grating).
Every band fades out when its own screen-space phase step (`fwidth`) passes
~0.35 rad/pixel, so a distant sea is a calm mirror instead of moire. They perturb
the normal ONLY: the mesh is planar, its Y never moves, and correctness against the
bed is a depth test - land above sea level occludes the quad. `waterSurface.ts`
is the single writer of `uSeaLevel`/`uWaterDeep`/`uWaterAbsorb`/`uBedLight`.
P7 replaces this module with per-body water behind the same `System` interface.
`tools/scan_water.mjs` picked the `sea_level` pose (basin at (-6392,4208), 3 m
deep, 3 km of open water to a ridge, golden hour due west).

## Wind (PW3)

One global wind, sampled rather than baked (`world/wind.ts` + the GPU twin
`shaders/lib/wind.glsl`). `WindV1(seed, WIND_V1)` is pure data: velocity =
`dir * speed * (1 + gustAmp * n)`, where `n` is seeded simplex noise sampled at
the point pushed UPWIND by `speed * t` - pure advection, so gusts travel downwind
at the mean speed and a fixed point sees one every `cellSize / speed` seconds.
The modulation is magnitude-only: the heading never twists, which is what lets
the CPU and GPU twins agree on meaning while their lattices differ.

`render/wind.ts` is the single writer of `U.uWindDir` (unit XZ heading),
`U.uWindSpeed` (mean m/s) and `U.uGust` (amplitude 0..1), sampled at the camera.
Consumers call `windAt()` per fragment, so a gust steepens the sea where it
actually is with no CPU work per frame: `water.frag.glsl` uses the local velocity
for the crest heading and for the amplitude scale
`clamp(|v| / uWindRefMps, 0.15, 2.5)`, where `uWindRefMps` is `WIND_V1.speedMps`
- the speed `WATER_V1`'s amplitudes were tuned at. PW4 clouds and PW5/PW6
precipitation read the same three slots.

Twin caveat: the CPU lattice is the seeded permutation table from `world/noise`,
the GPU one is Ashima simplex. Scale, drift, bounds and mean agree; the PATTERNS
are decorrelated, and every effect reads exactly one side today. The first effect
that must agree with gameplay needs the gust baked into a texture both sides
sample. `world/wind.test.ts` pins the field: analytic heading hand values, gust
bounds, the 4 km mean-speed invariant (mean = `speedMps`), the advection identity
and three regression values.

## Cloud layer (PW4)

One flat sheet at `CLOUD_V1.baseYm` (2 km), drawn **inside the sky function**
(`shaders/lib/clouds.glsl`) instead of as its own mesh: `cloudOverSky()` is called
by the dome, by the sea's mirror (whose origin is the water hit point, not the
eye) and by the terrain's fog colour, so one field is simultaneously the sky, the
reflection and the haze - the PW1 horizon trick again.

The field is baked, not evaluated: `world/cloudNoise.ts` writes one deterministic,
exactly-tiling RGBA8 sheet (`CLOUD_V1.textureSize`²) whose channels are scale
bands - R weather, G medium, B fine, A a decorrelated detail term. The shader
picks a band from the pixel's footprint on the sheet (`fwidth` of the uv,
cross-faded) and mipmaps cover the near end: that is what stops a 12 m/texel field
from shimmering at the horizon, where one pixel is kilometres of cloud. Density is
`smoothstep(1-cover, 1-cover+softness, band)` and the drift is `uv + wind * t` at
the mean speed - the sea's advection, one kilometre up.

Lighting is two taps of the same texture walked UP the sun through
`thickness / sunDir.y`, so a low sun sees a long path through the sheet (dark
side, bright top) instead of uniform grey; the silver lining is Henyey-Greenstein
(`CLOUD_V1.hgG`) normalized to 1 side-lit and capped at 4x. `render/light.ts` owns
the two colours - `uCloudLit` = key x `sunScale`, `uCloudAmbient` = hemisphere sky
x `ambientScale` - so night clouds are moonlit by construction.

Ground shadow: `cloudShadowAt(groundXZ, sunDir, wind, t)` in `terrain.frag` dims
the KEY light only (`uKeyColor * (1 - shade)`), never the hemisphere ambient, so a
cloud shadow stays readable instead of going flat grey. `clouds/cloudSystem.ts`
samples the same two taps on the CPU into `params.cloudShadow`, which is how a
dark valley in a screenshot is checked against the number that darkened it.

Low bank (PW4c): a second, thinner layer at `CLOUD_V1.lowBaseYm` — since 10-30 that
is above the highest ground (1300 m over an 860 m DEM crest), so it is weather you
look UP at, not a card you walk through — tiled at `CLOUD_LOW_TILE` of the sheet's
tile and offset by `CLOUD_LOW_UV` in field space, so the two layers are not copies.
Below it the same ray/plane test runs; **inside** it there is no plane to hit, so `cloudInside()`
reads the field twice along the view (a third and two thirds of the way to the layer
top) and turns the coverage into an optical depth for the whole slant path
(`cov * density / dir.y`): a zenith ray crosses one thickness and stays broken, a ray
at the `CLOUD_MIN_DIR_Y` floor crosses fifty times as much and goes white. Two
fetches, and that horizon-to-zenith gradient is what makes "walking through cloud"
read as weather instead of a grey card. The same coverage is sampled on the CPU at
the eye into `params.cloudBank`, and `uFogBank` = that x `CLOUD_V1.bankFogDensityM`
is ADDED to the terrain and water fog density by `bankFogDensity()` in `lib/fog.glsl`
- a cloud is its own extinction, not valley mist, so it must not be thinned by the
altitude falloff (at the 575 m bench that term alone leaves ten kilometres of
visibility inside a cloud).

PW8.1 (volumetric clouds) replaces the sheet and its two-tap lighting; the field
bake, the drift term and the shadow API stay as they are.

Screen clouds (WebGPU): a single equirect map cannot show clouds below the eye
horizon, inside the deck, or with parallax, and its horizon rows are the slowest
rays; so the WebGPU path traces the cloud PER PIXEL from the post target's
multisampled depth instead (`cloudLabScreen`, `cloudMs` in `__STRAND.info()`).
The shared look functions stay in `webgpuLayer.wgsl` and both the map entry
(`webgpuLayerMain.wgsl`, `tMaxKm = 1e9`) and the screen entry
(`webgpuScreen.wgsl`) call `integrate()`; only where rays start/stop, how many
(2×2 Bayer, 1/4 of half-res pixels per frame, every 4th frame history-only; 3/4 cost duty; geometry-limited rays integrate a fractional final step and use a per-pixel per-frame white PCG dither to avoid depth-contour banding) and how results are reused
(reprojected history clamped to traced neighbours, then a depth-aware bilateral
upsample into the scene target before bloom) differ. The map keeps running at
`mapWidthScreen` (2048) in budgeted bands for the sea mirror / far fog, and the
sky dome shows clear sky (`uCloudScreenOn = 1`) so the screen pass is the only
cloud compositor. Any screen failure logs once and restores `uCloudScreenOn = 0`
(map path).

## Rain (PW5)

One `InstancedMesh` of camera-facing ribbons (`render/weather/rainSystem.ts`,
`shaders/rain.vert.glsl`). A drop's position is solved in the vertex shader in
closed form from `aSeed` and `uTime` inside a box of `RAIN_V1.boxXm/Ym/Zm` half-
extents that follows `cameraPosition`, so the CPU never touches a drop: one draw
call, no buffer uploads, and the same picture at sim step 600 on SwiftShader and
on the 3060 (the streaks lean downwind because the drift is integrated over the
drop's own fall distance, not added as a shear). Width is specified in **screen
pixels**, converted through `projectionMatrix[1][1]` (= cot fov/2), because a
millimetre drop at 40 m is a twentieth of a pixel and would flicker.

The sea's splash rings are not particles either: `shaders/lib/rain.glsl` hashes
one impact per cell of `RAIN_V1.ringCellM` in world space and sums the annulus
gradient of its 3x3 neighbourhood, which `water.frag.glsl` adds to the analytic
wave slope. Because the sea mesh writes no depth, the streak shader reads
`uSeaLevel` and fades a drop over its last metre above the line, or the half of
the box under water would draw rain on top of the surface it fell into.

State is one number: ground wetness on `params.rainAmount` -> `uWet`, a
first-order lag that rises in `wetRiseS` (4 s) and dries in `wetDryS` (25 s).
`wetAlbedo()` darkens and saturates the terrain albedo where `n.y` says the
ground is flat (a wet cliff must not read as a shaded one), and the sea drops its
Fresnel F0 toward `wetF0` so wet water mirrors more sharply. `uRainRingAmp` is
pre-multiplied by the amount, so a dry frame pays one branch. `dispose()` zeroes
the slots, so a second `App` starts dry.

## Player rig (P1.6)

`player/rig.ts` is a pure deterministic sim (no three.js, no DOM): one point at
`PLAYER_V1.eyeM` above `H(x,z)`, stepped at `FIXED_DT`. Collision is the CPU
height function through `player/ground.ts` (central-difference gradient, 0.5 m
half-step); the GPU never feeds back into position. Slope model: full speed to
`slowSlopeDeg` (20°), linear to zero at `slideSlopeDeg` (38°) when going uphill,
and above that the rig slides down-gradient at `slideSpeedMps` — so a 45° face
is unclimbable (`rig.test.ts`). Head bob is a function of travelled distance
(`bobCyclesPerMetre`), never of frame time, and lives in `rig.bobOffset` so it
never perturbs the collision height. The rig clamps XZ to
`worldSizeM/2 − WORLD_EDGE_MARGIN_M` (200 m inside the 16 km edge) in both walk
and fly mode. `player/player.ts` is input plumbing only; the `walk_path` pose
runs a scripted input timeline so shots are reproducible. Telemetry
(agl/slope/speed/flying) is published on `App.params.player`.

## Macro field layout (P2.1)

`world/macro/macroMap.ts` bakes the low-frequency world onto a fixed grid:
`MacroField { n, worldSizeM, heights: Float32Array(n*n) }`, row-major,
`heights[j*n+i]` = metres above sea level at the texel **centre**
`x = −worldSizeM/2 + (i+0.5)·cell`, `cell = worldSizeM/n` (1024² over 16 km →
16 m). Values are `HeightV1.macroAt` (warp + continentalness + mountains, no
detail octave). Measured reconstruction error of the sampler against the
continuous model: RMS 0.79 m, worst 33 m on crests narrower than the lattice
(0.003% of samples over 25 m).

`sampleMacro(field, x, z)` is a separable 4×4 uniform Catmull-Rom over that
lattice — C1, so a mesh sampled from the field shows no crease on cell lines;
border rows/columns are held (the player is clamped 12 cells inside the edge).
`macroGradient(field, x, z, out)` writes dh/dx, dh/dz (central difference at
cell/4). Erosion (P2.2), flow/rivers (P2.4) and height v2 (P2.5) all read this
layout: changing `n`, the centre convention or the filter bumps `WORLD_VERSION`.

## Height source of truth (hard rule)

`world/height/` is the only height definition. Workers run it; the GPU only
samples CPU-produced textures. Never re-implement height noise in GLSL.
`HeightV1.macroAt(x,z)` is the same model minus the 160 m detail octave; it is
what the macro map bakes, so the two can never disagree about a coastline.
`WORLD_VERSION` (in `src/world/version.ts`) bumps whenever the height model
changes, invalidating IndexedDB caches.

## Strata / terraces (PT2)

`world/height/strata.ts` shapes the MACRO term with the terrace modifier ported
from ZyFou/ProceduralTerrains (MIT, `src/engine/terrain/noise/noiseTypes.js`
@`8349b2c8c8637f355bfe17e01c76807d41994407`; see `THIRD_PARTY_NOTICES.md`). Their
normalised `t = h * count` becomes `t = h / bench` in metres with
`bench = reliefRefM / count` (600/7 = 86 m), and their `(floor(t) + s)/steps`
becomes `(floor(t) + s) * bench`; `count 7 / smoothness 0.34 / strength 0.68` are
that source's own `geologicalHybrid` values, and the material's rock ramp
`rockSlopeLo 0.34 / rockSlopeHi 0.64` is its `terrainParams`.

**Shipped off (planner 10-30):** `STRATA_V1.strength = 0` and `bandContrast = 0`,
because the horizontal beds read as "jelly stripes". The transform, the mask and
the analytic `strataCoord` stay in the tree for T3, which may bring beds back on
cliff faces only, tilted and cut by gullies, against an approved shot.
`strata.test.ts` runs the algorithm against an `ACTIVE` tuning and pins that the
shipped one moves no height.

Two things we add, because our terrain is a morphing CDLOD and theirs is a
single mesh:

| Addition | Why |
|---|---|
| `maskAt = smoothstep(slopeLow, slopeHigh, │grad mountain│) × areaMask` | the source masks with `eff * m`; ours keeps the sea, the plains and every walk route (the P1.6 `walk_path` route measures 0.00 m of change) exactly as they were |
| `fitAmp(widthM, minCells, stepEff)` | a riser is a height discontinuity; if it falls between two vertices of the lattice that draws the point the CDLOD morph snaps it and the far country shimmers. Amplitude is 0 while the riser's ground run is under `minCells × stepEff`, 1 by twice that. `stepEff` is the spacing of the lattice the FULL cut is drawn by at its far edge (`HEIGHT_V1.fullToMidFarM / 102.4`, a constant), NOT the ring's step — a ring-indexed fade was exactly the R1 break that drew the tile lines after PT2 |

It runs inside the height function, in `CUT_FULL` only (the beds are the finest
thing in the field, so `h_mid`/`h_low` are the landform without them and the shader
fades them out with the rest of the detail): `macroAt()` (the macro map) and
`rawAt()` (the terrain chunks, the player's ground) terrace identically — one field,
one filter rule.

`strataCoord()` then breaks the layer-cake symmetry the raw port has (planner
review of PT2: horizontal, evenly spaced beds read as a step ladder, not geology):
a regional dip `off = dipX·x + dipZ·z` tilts the beds, a wobble
`w = dipWave·sin(2πx/dipWaveM)` bends them along the strike, and `center` slides
where inside a bed the riser sits, which is what makes the spacing uneven while
every riser stays exactly one bench tall. All three are analytic in world
position - a simplex field would have to be baked into a texture to stay in step
with the shader - and `terrain.frag.glsl` evaluates the same expression, so a
strata band can never sit off a riser. Two invariants there: the slide is clamped
by `strataJitter()` so the riser's smoothstep saturates inside its own bed
(otherwise the terrace jumps vertically at the bed boundary), and the fade gate
adds `hypot(dipX, dipZ)` to the LOD slope, because the terraced surface carries
that gradient on top of the macro one. `uStrata` (bench m, band contrast),
`uStrata2` (dip X/Z, clamped slide, slide period in beds), `uStrata3` (wobble in
benches, its wavelength in m) and `uRockSlope` all come from
`config/terrain.STRATA_V1`, so the shader cannot disagree with the CPU.

Measured on seed 7: 48% of the world has the area noise closed (bit-identical,
the fast path the bake cost depends on), 11.7% is shaped, a flank goes 82°→86°,
the 256² macro bake costs 116 ms against 40 ms unshaped (2.9×), and the shot
gate's lattice alias metric stays at 5.2 px max (bar 6 px).

## Ground material library (PM1)

Three stages, one direction, no cycles:

`tools/fetch_assets.mjs` (pinned asset ids + archive sha256, CC0 ambientCG ->
`assets/raw/`, gitignored) -> `tools/pack_materials.mjs` (parses the layer order
out of `src/config/materials.ts`, so the pack and the table cannot drift; writes
the two PNG atlases + `manifest.json` into `public/materials/`, committed, ~11 MB)
-> `render/materials/materialLibrary.ts` at startup (decode with
`colorSpaceConversion: 'none'`, hand the RGBA bytes straight to two
`DataArrayTexture`s - a PNG row band and an array slice are the same bytes - and
write `U.uMatAlbedo` / `U.uMatNormalRough`).

The pack is optional by design: a checkout that never ran `npm run assets` binds
a 1x1xN tint stand-in and `info().mat` reports `pack: 'fallback'` with the reason,
so the world degrades in look, never in frame. `npm run assets` regenerates both
stages; `--size=1024` is available but ships ~45 MB, over the 30 MB budget, until
the pack moves to KTX2.

## Splat rules (PM2)

Where a material is allowed to win the ground is **data**: each row of
`config/materials.ts` carries a `rule` of bands — `slopeDeg`, `heightM`,
`moisture`, `curvature` (normalised Laplacian, −1 hollow … +1 crest, saturating at
`SPLAT_V1.curvatureSatM`) and `forestMin` — plus a `preference` nudge in
`config/splat.ts`. The engine is ONE function written twice:
`world/materials/splat.ts` (CPU: worker bake, Node tests) and
`shaders/lib/splat.glsl` (GPU: per fragment, PM3). A score is the **product** of
the band memberships times the preference, the top `topK` survive a `weightFloor`
share of the winner, ties go to the **lower layer index**, and a point where every
band is 0 still returns one layer at weight 1 — the shader must never blend nothing.

`world/materials/splatTable.ts` encodes the table once into flat per-layer buffers
so the GLSL holds no policy (an open side arrives as softness 0, an infinite height
ceiling as `1e9` with softness 0, so the shader never tests a domain minimum) and
exports the TS mirror (`bandFromTable` / `scoreFromTable` / `topFromTable`) that
`splatTable.test.ts` pins against the rule engine. Uniform layout, 8 layers:

| Uniform | Type | Contents |
|---|---|---|
| `uMatLo` / `uMatHi` | `vec4[8]` | band lows / highs: x slope deg, y height m, z moisture, w curvature |
| `uMatSoftLo` / `uMatSoftHi` | `vec4[8]` | the softness that side actually gets (0 = open there) |
| `uMatForestMin` / `uMatForestSoft` | `float[8]` | canopy band (softness 0 when `forestMin` is 0) |
| `uMatPrefer` | `float[8]` | preference multiplier |
| `uSplatFloor` | `float` | `weightFloor` |

`world/materials/fields.ts` (`MaterialFields`) is the moisture / forest-density half
of the query: the SAME forest field PV scatters trees from, so a tree and the leaf
litter under it cannot disagree. `moistureAt` is weather fbm − rain shadow (raw
height) − a RELIEF term, and the relief reads `world/materials/relief.ts`
(`MacroRelief`), not the raw height: four raw samples move 0.037 moisture per metre,
which draws a hard wet/dry line at walking height, while the landform lattice
(`macroAt(i*s, j*s)` at every multiple of `moistureReliefRingM`, bilinear between
nodes — the height field's macro term, detail octaves excluded) moves 0.06 over a
3.9 m step and puts the wet patch in the basin where it belongs. Before T0 this used
`heightAt(x, z, filterStep)`; that argument no longer exists, because a camera-driven
fade (R2) has no place in a camera-independent bake. The bake and a CPU splat query
construct the same object, so parity is one function, not two. It splits by what the
bake can know: `moistureAt` and `canopyAt`
are pure functions of `(x, z)` and get baked; `forestAt(x, z, slopeDeg)` =
`canopyAt × forestSlopeCut` and the slope half is applied per pixel in the shader (a
cliff face is treeless but its canopy overhead is a property of the land, not of the
pixel). The rule engine itself is unchanged.

Tests: `splat.test.ts` (each band, the product rule, tie order, the all-zero
fallback, `splatInto` allocation-free path, the whole-domain coverage sweep and the
walk-step anti-pop bound), `splatTable.test.ts` (mirror ≡ engine), `fields.test.ts`
(determinism, ranges, treeline/beach cuts, the per-metre moisture bound, hollow wetter
than crest).

## The worn path (G13 H2)

A trail is a **polyline in the composition** (`config/habitat/compositions/<name>.ts`
`trail.path`, flat world `[x,z]`), not a baked mask: H6 will hand the same shape a
network, and a mask texture would have to be re-baked per plot. One geometry answer
(`world/habitat/trail.ts`: distance to the polyline -> `core` and `edge`, two 0..1
influences) is read by three systems, and each of them keeps the answer in its own
space:

| Reader | Where | How the influence arrives |
|---|---|---|
| ground material | `shaders/lib/trail.glsl` -> `trailScoreBoost` in `lib/splat.glsl` | per fragment, from `uTrailCount/uTrailSeg/uTrailWidth/uTrailSlots/uTrailGain`; dirt is boosted by `core`, pebbles by `edge` |
| sward density | `render/grass/nearTile.ts` (near tile), `world/scatter/grassPatch.ts` (far patch corners) | `habitatTrailGrassMul(x,z)` - 0 in the core, `edgeShortFrac` across the margin |
| seed heads | `render/veg/forbCells.ts` | `habitatTrailForbMul(x,z)` - the forb edge bonus |

The CPU mirror of the material side is `SplatConfig.scoreAdd`: a per-material
offset added to the band product after the multiplication, which is exactly where
the shader adds its boost (outside `splatScore`, inside `splatTop`). It travels as
a config field, so `materialScore`/`splatWeights`/`splatPrimary`/`splatInto` keep
their signatures and every existing reader passes it through; `materialScore`
takes it as a hoisted optional argument so the shipped bake pays one branch
instead of a dictionary lookup per material per sample (the bake budget is a
wall-clock test and this box is noisy).

Two deliberate asymmetries. **Dirt gets `core`, pebbles get `edge`** - the margin
is 2x the walked width and `edge >= core` everywhere, so boosting dirt by both
paves the margin (measured: the dirt share of the core collapsed to 2.1 % once the
pebble gain passed the dirt's). And the **width wobble is computed twice, on
purpose**: the shader uses the ground's own `ragged(xz, 77.0)`, the CPU uses
`rngStream(seed,'trail',x,z)`. Both are deterministic and bounded by `wobbleM`,
both borders are feathered, and they differ by at most half the wobble - cheaper
than writing one noise function in two languages, and stated in both headers.

Scope, H2: the trail is a **near-surface** feature. The baked far splat map does
not carry it, and `TRAIL_MAX` is 20 segments - a longer network becomes a mask
texture, not a longer loop. With no composition loaded `uTrailCount` is 0, both
multipliers return exactly 1 and `habitatSplatConfigAt` returns `SPLAT_V1`
itself, so the shipped world is bit-identical (golden `h2worm` vs `h1worm`:
0.0000 % changed, max 0).

## The tuft and the wet ground (G13 H3)

A composition says how big a tuft is and how tall the wet ground grows
(`GrassStructure`); the grass systems read `GRASS_V1` as a singleton. The one
file where those meet is `src/config/habitat/grassBridge.ts`: it returns a NEW
`GrassTuning` with the composition on top, and `config/habitatLab.ts`
`habitatGrass()` hands it to every consumer - `grassSystem.cfg` (so the CPU bake
twin and the tier margin), `grassMaterial` (blade + near kinds),
`nearGrassSystem`, and the uniforms in `grassKindUniforms`/`sharedUniforms`.
Unarmed `habitatGrass()` returns `GRASS_V1` **itself**, so nothing downstream can
see a difference: the shipped field is byte-identical (golden `h3worm` vs
`h2worm`: 0.000 % changed, max 0).

Two rules the shape of this system forces. A new shader term ships at its
NEUTRAL value: `uMoistHeight` is `(1,1)` in `GRASS_V1` and the blade line is a
`mix`, so the shipped world multiplies by exactly 1. And the term reads the
texture the terrain already binds - `texture(uField, bl.xz * uFieldInv + 0.5).r` -
rather than a new per-instance attribute, because a blade is not stored
anywhere: it is derived from `hash(patch, slot)` in the vertex shader, so
anything the blade knows about its ground has to be sampled, not attached. That
is also why `createNearMaterial` had to be given `uField` - it never bound the
texture, and a sampler that is declared but never bound reads 0.

`clumpEmpty` is a share of CELLS, so growing the tuft cell (0.9 -> 2.0 m) leaves
the same fraction of the ground bare in patches twice as wide. The bridge divides
the share by the cell growth, which keeps the shipped bare AREA and only enlarges
the tuft; without it the meadowSlope plot read as hair plugs in 2 m holes.

The two colour numbers ride the same rail. `bladeStrawTips` used a literal band
(`mix(0.68, 0.82, fh.y)`); it is now `uDryTip` = (pale fraction of the blade,
per-blade spread), and the shipped `[0.25, 0.07]` reproduces that band exactly, so
a composition shortening the green part of a blade is one number in one file. The
tone patchwork is `uTonePatchM`, a wavelength in metres, applied as a multiplier
pair centred on 1 - at 0 (the shipped tuning) the term is skipped, and at any
value it cannot raise or lower the field's mean tone, only move it sideways.

What is deliberately NOT here: the blade's `dryRaw` still comes from the drift
field, not from the baked moisture, because `meadowStrawShare(dryRaw)` is the same
function `lib/meadow.glsl` uses to paint the soil. Moving the grass alone would
break the invariant that the coverage-weighted blade mean equals the floor it
stands on; that change has to take the ground with it.

A rock's skirt is a DISTANCE, so it is answered by an index, not a texture.
`world/scatter/rockIndex.ts` walks `CellScatter.generateCell` - the same call the
renderer streams - memoises every cell it has read, and answers "how far to the
nearest stone", returning `Infinity` past the reach so a reader can never mistake a
far number for a ring. `world/habitat/skirt.ts` turns that one distance into one
weight (`1 - smoothstep(ringMin, ringMax, d)`) and three multipliers, and
`config/habitatLab.ts` is the only place the two meet: it returns EXACTLY 1 when
the lab is closed, when the plot wears no composition, or when no rock field was
injected, which is why the shipped bake is byte-identical and why the index's cache
is bounded by the plot's neighbourhood rather than the island. Reading the stones
through the generator instead of baking a mask costs one memoised lookup per forb
cell and buys the guarantee that a ring never stands on a stone the renderer does
not draw. The other two thirds of a skirt - taller grass, darker moist soil - are
HEIGHT and COLOUR, so they cannot ride the CPU bake at all: they need a texture fine
enough to carry 1.5 m, and the baked field is metres per texel.
`render/shared/maskWindow.ts` owns that window (an R8 64x64 at 0.5 m/texel, re-anchored
on the camera but snapped to WHOLE texels, so the mask stays static in world space and a
walking camera never makes a ring swim under the ground), and the forb field's
short-sward mask and the rock's ring now share it - one window, two writers, and
structure_check's dupBlocks rule is what made the second writer share rather than copy.
`render/scatter/rockSkirtMask.ts` fills it from this same distance field;
`grass/bladeHeight.glsl` reads it through `uSkirtRaise` and `terrain.frag.glsl` through
`lib/skirt.glsl` and `uSkirtSoil`, both defaulting to 0. So the thick flowers, the
taller grass and the darker soil at a stone are three readers of ONE number, and the
CPU bake is still what the gate is measured on.

## Ground shading (PM3)

`shaders/lib/ground.glsl` turns a splat into pixels; `terrain.frag.glsl` includes
`lib/splat.glsl` then `lib/ground.glsl` (no nested `#include`: `resolveGlsl` does
not recurse) and calls `groundShade(world, meshNormal, viewZ, tex, …)`. Per
fragment: read `uField` → moisture + canopy, take the slope from the mesh normal,
read curvature out of channel `a` of the node's height texture — baked by
`workers/terrainJob.ts` with the very `curvatureAt()` of `world/materials/splat.ts`
at the fixed `SPLAT_V1.sampleStepM` baseline, so it is a pure function of world
position and therefore identical on both sides of a tile border and between a ring
and its parent. (The shader used to difference the height texture itself with four
taps around the fragment; near a border those taps clamp to the edge texel, the
Laplacian came out wrong along every tile border, and the curvature-driven splat
painted a tan line on each one.) Then `splatTop()` picks the layers. Nothing in
`ground.glsl` decides WHICH material wins — that stays `splat.glsl`'s alone.

Techniques, by name: McCutcheon dynamic height blending with polynomial sharpening
(`w²` on top of the rule weight, so rock pokes through grass instead of a mushy
fade); per-cell 90° rotation + a share of mirrors for anti-tiling (only 90° steps
keep a tile's edges on integer uv, so cell borders land on a texture wrap; an
arbitrary per-cell angle drew a line on every border) plus a slow continuous warp;
triplanar projection where slope > `triplanarDeg`; near/far tile cross-fade into a
luminance-pulled macro tint past `midM`, where a blend of four sub-pixel tiles is
only an average.

**No hard distance tiers (PM3b).** This used to cut the layer count at fixed view
distances (`n = min(n, viewZ < nearM ? 4 : viewZ < midM ? 2 : 1)`) and switch triplanar
off past `triplanarMaxM`. Both are iso-distance CONTOURS OF THE CAMERA: a dead-straight
material line across the frame that has nothing to do with the land (the line
bottom-right in `walk_path_2`). Slots 2-4 now thin out over `scaleBlendM` and the
projection blends back to the ground plane over one ramp, so the only distance effect
left is a gradual loss of layers, never a line.

**Ragged borders (I4, TERRAIN_GUIDE §6):** a rule band thresholds on slope or
height, so unwarped it paints that field's *contour* — a dead-straight rock line
and a snow line at one exact height. `world/materials/warp.ts` perturbs the rule
INPUT with three oblique sines (240/95/31 m for slope, 300/120/37 m for height)
before the threshold, and `splatWarpS()` / `splatWarpH()` in `lib/splat.glsl` are
its line-for-line GLSL twin, so a CPU splat (PV scatter) and the per-fragment splat
pick the same material at the same place; `queryAt()` warps too, and the canopy cut
keeps the TRUE slope on both sides. `uBiome` adds a ~30 m albedo drift
(`biomeShift()`, twin of the TS function) — paint only, no rule reads it. Amplitudes
are `SPLAT_V1.warp`; the phases are fixed constants, so no seed uniform is needed.

| Uniform group | Contents |
|---|---|
| `uMatTile` / `uMatTint` / `uMatHBlend` | per-layer look (`encodeMaterialLook`, plain data — no arithmetic to mirror, so not in `SplatTableGpu`) |
| `uGroundA` | `nearM`, `midM`, `scaleBlendM`, `heightBias` — the distance fade widths |
| `uGroundB` | `triplanarDeg`, `triplanarRampDeg`, `triplanarMaxM` |
| `uGroundC` | `antiRepeatFlip`, `macroDesat` |
| `uForestSlope` | the canopy slope cut, the CPU twin of `MaterialFields.forestSlopeCut` |
| `uFieldInv` | `1 / LOD_V1.worldSizeM`: the only world→field-texel transform |
| `uWarpA` | border-warp amplitudes (slope deg, height m) — the warp itself is compiled in `lib/splat.glsl` |
| `uBiome` | albedo swing + its two wavelengths (m): the ~30 m biome colour drift |

`SPLAT_LAYERS` is a GLSL `#define` because a loop bound must be compile-time
constant; `render/materials/splatGlslLayers.ts` reads the number back out of the
shader text and `createGroundUniforms()` throws when the table and the shader
disagree, because a short uniform-array upload is silent at compile time and paints
the rules with garbage. The bake's cost lives in one worker (`field:bake`, ~0.5 s at
1024²) beside terrain streaming; `render/materials/fieldLibrary.ts` is the sole
writer of `U.uField` and never fails a frame: no bake means the stand-in and a plain
grass world, reported as `info().fieldReady === false`.

## Shot pipeline

`npm run shots` → `tools/serve.mjs` serves `dist/`; `tools/shots.mjs` drives
headless Chrome (SwiftShader) over `tools/poses.json` with
`?seed=7&pose=<name>&quality=low`, waits for `window.__STRAND.ready` **and** for
a *converged* frame - `info()` reports no holes, no queued uploads, nothing in
flight, and `|mesh − H| < 0.05 m` at the eye - then writes PNGs + `report.json`
(black/NaN/white %, mean luminance, sky %, `lodStats`, `player`, `rain`, `wetness`,
diff vs `shots/prev/`) to `shots/latest/`. A pose's `"rain": 0.85` sets
`params.rainAmount` before the sim runs, and a pose with `"frames": [s0, s1, …]` steps the
sim synchronously to each milestone with `__STRAND.stepTo(n)` (exact FIXED_DT
position, rendering free to keep streaming) and captures one PNG there, so the
`walk_path` sequence is reproducible. Real perf comes from `npm run bench:3060`
(AGENTS.md "3060 box rules").
