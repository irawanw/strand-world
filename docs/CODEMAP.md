# STRAND code map: symptom → function → config → debug view

Find the row that matches what you see, open the function, and check it with the debug view.
Every function named here is at most 70 lines long (`docs/CODE_RULES.md`). Add a row in the same
commit whenever you add a module.

How to look at one stage alone: add `?dbg=N` to the URL (terrain views are listed in
`src/shaders/terrain/terrainDebug.glsl`; grass views 51-52 are in `grass.frag.glsl`). To switch
one term off, use `?off=<bits>` (bit table in `src/shaders/ground/groundUniforms.glsl`).

## Grass blades (`src/shaders/grass.vert.glsl` → `src/shaders/grass/`)

| symptom | stage / function | config (`src/config/grass.ts`, per kind) |
|---|---|---|
| lone blades standing apart, not in tufts | `bladeClump` (bladePlace.glsl): only `tussockShare` of the slots clump | `tussockShare`, `clumpCellM`, `clumpPull`, `clumpEmpty`, `clumpSize` |
| rows or a visible 8 m grid | `bladeRootXZ` (R2 sequence + jitter) | `bladesNear` |
| field thins or pops with distance | `bladePlace` share/rank, `bladeBaseHeight` grow-in, `bladeFades` | `rankR0`, `rankShareMin`, `formLin`, `fan2Fade`, `fadeM` |
| grass on sea, cliffs or sand | `bladeGround` (`uMinY`, `uMinNy`), `bladeDensityKeep` | `minY`, `maxSlope`, `densityByLayer` |
| bare patches, or a uniform lawn | `bladeDensityKeep` (drift field + carpet floor) | `fieldDens`, `fieldScaleM`, `carpetDensFloor` |
| blades too short or too tall | `bladeBaseHeight`, `bladeStem`, `bladeFinalHeight` | `heightMinM/MaxM`, `carpetHeight`, `clumpHeight`, `clumpRange`, `heightCeilM` |
| blades too fat, or "worms" | `bladeWidth` (population width → px floor → sparse boost → straw/leaf → tall narrowing) | `carpetWidth`, `widthMinM/MaxM`, `minPxWidth`, `widthBoostMax`, `widthTallScale` |
| hooked or elbowed blades | `bladeTuftOffsets` (carpet bend, droop), `bladeRow` (row shape), and the row ladder of the kind that draws there | `carpetBend`, `droopRange`; rows in `render/grass/grassLayout.ts`: grass tier 0 `ROWS_CURVE` (7 rows), turf kind `ROWS_TURF` (4), leaf `ROWS_LEAF` (3), far tiers `ROWS_FLAT` (2) |
| blunt or strap-like tips | `bladeBodyOffset` taper | `taper`, `tipTaperFrom` |
| blades lying flat | `bladeConeClamp` (tussocks), `bladeLeanAfterClamp` (crossing lean) | `crossShare`, `crossLeanDeg`, `clumpLean` |
| whole mat leans one way and swings with the camera | `bladeFrame` (face0 vs face, yaw target sign) | `faceYawBlend` |
| wind looks wrong | `bladeFrame` sway/gust, lib/wind.glsl | `src/config/wind.ts`, grass `swayRate`, `leanPerMps`, `gustLean` |
| too many or too few gold straw blades | `bladeDryness` (straw = per-blade share) | `strawShare`, `dryMix`, `dryFieldMax` |
| blade colour wrong (too green, olive, blue) | `bladePalette`, `bladeVariation` | `lushColour`, `tipColour`, `strawColour`, `dryYellowTint`, `clumpHue`, `hueCurvGain` |
| black roots or pins | `bladeValueRamp` | `tuftRootDark`, `carpetRootDark` |
| tan tips everywhere | `bladeStrawTips` | `seedTipFrom`, `dryMix` |
| blades brighter or darker than the ground | `bladeColour` (soil pull) vs `groundGrassFloorCol` | `groundPull`, `SPLAT_V1.render.grassGroundTint` |
| grass over moss looks wrong | `bladeMossField` (stub, cull, darkening) | lib/moss.glsl, `SPLAT_V1.render.mossGround` |
| short turf around flowers | `bladeForbTuck` | `render/veg/forbMask.ts` mask |
| ground bare past the blade cut, or a grid/seam in the far sward | `groundShell` (ground/groundShell.glsl), tip field `createShellTexture` (render/grass/shellBake.ts) | `?gShell=1` cones / `?gFar=1` blade strokes; `far.cutM`, `far.bladesPerTuft`, `far.bladeLenF`, `far.bladeWidthPx`, `far.tipKeepF` |
| the <8 m band thin vs the refs (short straws over soil) | `nearBoostH`/width twin (`grass/bladeWidth.glsl`), `nearStrawK` (`grass/bladeColour.glsl`), `uEdgeWidthK` (`grass/bladeVertex.glsl`) — a camera-distance vertex taper, no data rebuild | `nearBoost.heightK/widthK/taperNearM/taperFarM/strawKill/edgeWidthK` (ships `gNear=1`; `?gNear=0` off) |

Three grass kinds overlap near the camera (config/grass.ts): `grass` (tiers out to `farM`),
`turf` (short and thin, `farM` ~8 m, `ROWS_TURF`) and `moss`. The near lattice program (`NEAR`) is
switched off. Before you fix a blade, find out which kind draws it: `?turf=0`, `?tuft=0` and
`?blades=0` each drop one kind.

The CPU twin of placement, height and width is `bladeOf` in `src/world/scatter/grass.ts`. If you
change a stage, change it there too (`grass.test.ts` pins the hash).

## Ground (`src/shaders/lib/ground.glsl` → `src/shaders/ground/`)

| symptom | stage / function | debug view |
|---|---|---|
| wrong material in a place (rock on a meadow, sand on a hill) | `groundRules` → lib/splat.glsl `splatTop` (rule table in `config/materials.ts`) | 1 winner, 4 runner-up, 3 rule inputs |
| hard or straight material borders | `groundRules` warp/fray (`SPLAT_V1.warp`, `.ragged`) | 2 runner-up share |
| visible texture repeat | `groundLayerHex` / `groundUv` (`groundLayers*.glsl`) | 16 grids, 5 scan slot |
| patch of a different scan | `groundSlice` | 5, 21 |
| line or contour at a fixed distance from the camera | `groundFades` (every distance smoothstep) | 20 texFade |
| far hills flat or one colour | `groundResolve` far tint, `groundMacroTerms` | 18 stored mean, 41 macro |
| far colour blocky, banded, or stale | `bakeMacroField` (render/materials/macroTexture.ts) → `groundMacroBaked` (lib/macro.glsl) | `?macro=0` (byte-identical compute twin); `macroBakePx`, `macroBakeM` |
| blurry close ground | `groundResolve` detail normal, `groundMicro` | 7 normal |
| golf-course or watermelon green floor under grass | `groundUnderGrass` → `groundGrassFloorCol` → lib/meadow.glsl `bladeMeanCol` | 33 weight, 34 colour |
| speckled or tiled turf near the feet | `groundTurf` | `?turf=0` |
| dark blobs under dense grass | `groundUnderGrass` canopy AO | `uCanopyAo` |
| moss decals, dark holes or camo print | `groundMoss` (mask, value clamp, tilt) | 50 mask, `?off=1024` |
| streaks on far grass slopes | `groundFarStreaks` | `?off` none; set `gd`/`farMix` |

## Terrain pixel (`src/shaders/terrain.frag.glsl` → `src/shaders/terrain/`)

| symptom | function | debug view |
|---|---|---|
| seam or crease along a tile / LOD border | `terrainNormals`, `terrainParentWeight` | 6 node, 7 normal, 40 weight, 48/49 |
| tile normal looks wrong, or a seam check reads a bad half | `encodeNormal`/`decodeNormal` (`src/workers/terrainJob.ts`) -> `floatToHalf`/`halfToFloat` (`src/core/half.ts`) | 7 normal |
| WebGPU ground looks unlike the GLSL ground | `buildVertex` / `buildNormal` / `buildSplat` / `buildFragment` (`terrainMaterialTsl.ts`) | `?gpu=webgpu` |
| ground picks the wrong layer, or a rule seam flickers | `splatTopTsl` (`src/render/tsl/splatTsl.ts`) / `splatTop` (`src/shaders/lib/splat.glsl`) | `?dbg=` ground views |
| the variant hue gate disagrees with the far ground colour | `ColourStats` (`src/world/materials/colourStats.ts`) | `tools/check_variant_hue.mjs` |
| terrain silhouette bands or ridged crests are wrong | `fbm2` / `ridged2` (`src/world/noise/fields.ts`) | height probe |
| tree albedo, crown light or its ground mark is wrong | `treeAlbedo` / `shadeTree` (`shaders/tree.frag.glsl`), `groundMark` / `treeBody` (`shaders/tree.vert.glsl`) | pose `veg_grove` |
| flower head/leaf silhouette or stem curve is wrong | `headAlbedo` / `leafAlbedo` (`shaders/forb.frag.glsl`), `makeStem` / `leafPart` / `stemPart` / `headPart` (`shaders/forb.vert.glsl`) | `?dandbg=1`, pose `veg_near` |
| a dandelion ray crown, a daisy petal ring or the eye's dome looks wrong | `daisyHead` / `daisyStrap` / `rayGap` / `yarrowBunch` (`shaders/forb.frag.glsl`) | `head.dandelion.ray*`, `head.daisy.petal*` / `ring*` / `domeLight` (`src/config/forbHeads.ts`), `?flowerLab=1` |
| WebGPU far ground colour or under-grass tint is wrong | `blendAlbedo` / `applyTints` (`terrainShadeTsl.ts`) | `?gpu=webgpu` |
| a WebGPU terrain uniform stops updating (fog, sun, material means) | `makeSync` / `syncMeans` (`terrainSharedTsl.ts`) | `?gpu=webgpu` |
| beach band wrong, black dashes at the waterline | `terrainSand`, `terrainShorePaint` | 9 swash mask, 11 albedo |
| stripes on rock | `terrainStrata` | `?off=64` |
| too dark or bright overall, shadows wrong | `terrainLight` | 12 light, 13 key, 37 N.L, 38 ambient |
| underwater bed or caustics | `terrainCaustic`, `terrainLight` | 10 caustics |
| fog or horizon seam | `terrainLight` fog block, lib/fog.glsl | 15 fog |

## Wiring (`src/app/systemDeps.ts`)

| symptom | function | debug view |
|---|---|---|
| a cover system is wired to the wrong scene/camera/DEM | `SystemDeps` and `VegDeps` (`app/systemDeps.ts`, `render/scatter/vegStreamSystem.ts`) | boot console |
| a palm trunk or frond is malformed | `trunkGeometry` / `frondGeometry` / `makeGeometry` (`render/scatter/palm.ts`) | pose `coast_palm` |

## Workers (`src/workers/`)

| symptom | function | debug view |
|---|---|---|
| a pool slot stuck, or a bake never answers | `startWorker`/`reply`/`fail`/`progress` (`workerHost.ts`); job type and payload shape in each `*.worker.ts` | pool `pending` / `dispatched` counters |

## Sky (`src/render/tsl/skyRadianceTsl.ts`, `src/shaders/lib/sky.glsl`)

| symptom | function | debug view |
|---|---|---|
| sky banding, wrong dusk colour, or fog that does not match the sky | `createSkyRadianceTsl` (day terms + `nightLayer`) | `?clouds=0` |

## Clouds and rain (`src/render/clouds/`, `src/render/weather/`)

| symptom | function | debug view |
|---|---|---|
| cloud shadow too dark/light, or a white-out inside the low bank | `shadowAtEye`, `bankAtEye` (`cloudSystem.ts`) and their GLSL twins `cloudMacro`/`cloudInside` (`shaders/lib/clouds.glsl`) | `params.cloudShadow` / `params.cloudBank` in shots/info |
| volumetric sky cloud wrong shape, lighting or horizon seam; old sheet appears instead | `renderLayer` (`cloudLabSystem.ts`) -> `cloudLabGlDevice.ts`/`cloudLabWebGpu.ts` -> bake/trace (`cloudLabGpu.ts` or `shaders/cloudlab/webgpu*.wgsl`), `structure`/`sampleVolume`/`integrate` (`shaders/cloudlab/`), `cloudLabUV`/`cloudLabOverSky` (`shaders/lib/clouds.glsl`) or `cloudOverSkyTsl` (`tsl/cloudShadowTsl.ts`) | `?clouds=0` for the old sheet; `CLOUD_LAB_V1` in `config/cloudLab.ts` |
| clouds behind terrain, flat beige wall when flying inside the deck, no cloud below the horizon, or horizon stripes | WebGPU screen pass: `cloudScreenWebGpu.ts` + `cloudScreenApply.ts`, `webgpuScreen.wgsl` (trace), `webgpuRecon.wgsl` (history), `webgpuApply.wgsl` (upsample), hook in `postSystemWebGpu.composite()`; map-band budget in `traceMapBanded` (`cloudLabSystem.ts`) | `__STRAND.info().cloudMs` `{screen, apply, map}`; `U.uCloudScreenOn` / `uCloudLabOn`; `CLOUD_LAB_V1.mapWidthScreen` / `mapMsBudget` / `mapMaxRows` |
| screen cloud ghost trails / smear while flying, blurry cloud edges | history reset (frame 0, resize, > 200 m jump, > 30 deg turn) and clamp in `cloudScreenWebGpu.packScreen` + `webgpuRecon.wgsl`; bilateral 10 % ray-limit rejection in `webgpuApply.wgsl` | `bench/remote/cloud_cams.mjs` plates; compare with `?clouds=0` |
| rain streaks too wide/faint, ground stays wet too long, no rings on the sea | `applyStreakUniforms`, `advanceWet`, `applyWeather` (`rainSystem.ts`) | `params.wetness`, `?rain=` |

## Sea surface (`src/render/water/`)

| symptom | function | debug view |
|---|---|---|
| sea missing inland, or pops at the coast | `hasWaterNear` gate in `step` (`waterSurface.ts`), world-depth lattice built in `seaResources.ts` | `params.seaMesh` |
| swell swims over sand, or chop vanishes at distance | `cascadeDamp` and `stepGrid` (`waterSurface.ts`) | `params.ocean` |
| foam too solid/thin, or its billows light from the wrong side | `foamSources` / `foamShade` (`shaders/lib/foam.glsl`) | sea poses `sea_shore`, `breakers` |

## Scatter streaming (`src/render/scatter/cellStream.ts` + `cellPlanner.ts` + `cellCache.ts`)

| symptom | function | config (`src/config/scatter.ts` per kind; switches in `scatterSwitches.ts`) |
|---|---|---|
| a whole kind never appears | `CellPlanner.bucket` (the mesh must join the group exactly once) | `bushEnabled`, `treeEnabled` (read once at boot) |
| ground under the camera empty after arrival | `CellPlanner.obtainCell` (the near ring is never queued to the worker) | `nearSyncM`, `queueCells` |
| the ring never settles; harness waits forever | `CellPlanner.plan` stopRing, `CellStream.update` nearDone | `cellsPerFrame`, `cellBudgetMs`, `settleM` |
| hitch when moving/turning the camera | `CellStream.markDirty` triggers; shared `core/frameBudget.ts` | `rebuildDistM`, `rebuildTurnDeg` |
| worker died, cells fill late or never | `CellCache.requeue` + `wantsLocal` main-thread fallback | veg worker wiring in `vegRemote.ts` |
| rocks/trees missing in the sea mirror | `hideFromSeaPass` tier at stream construction | `seaPassTier` ('opaque' vs 'subTexel') |
| instance count wrong vs what is drawn | `CellPlanner.forEachBucket` (plan and pack share it) | `maxInstances`, `crumbCutoffM` |

## Tools

| a bench flight row disagrees with the still row | `summarize` / `sampleFrames` (`src/debug/flight.ts`) | bench JSON |


| question | tool |
|---|---|
| did my change alter any pixel? | `node tools/golden.mjs --label X --against baseline` (5 gate cams, one boot each, about 2.5 min) |
| does every shader variant compile? | `node tools/glsl_check.mjs` |
| does a shader read a uniform nobody sets? | `npx vitest run src/render/materials/shaderUniforms.test.ts` |
| does the code still follow the size and comment rules? | `node tools/structure_check.mjs` (`--report` lists what is left) |
| one shader stage's cost is unknown | `killDefines` (`src/debug/kills.ts`): `?tk=`/`?gk=` add `KILL_*` defines around the matching `#ifdef` blocks; the arms run through `tools/cost_remote.mjs` -> `bench/remote/cost_probe.mjs` (hide-one, 150 f settle, x3) |

## SmartImposter SI (`src/rtlab/si/`)

R1-R5 refactor: query parsing, camera maths, the forest pass and (since S6) every setup and run
mode each have one home. `siMain.ts` `main()` is now an orchestrator (94 code lines): load scene
→ build GPU assets → build render setup → run runtime → write result. Debug views are query flags
on `si.html`; all run with `forest=282442`, `frames=30`, `taa=1`, `ss=1`.
The SI gate is six cameras against the R0 lossless plates - u3 `cam=4.679118872,1.7,3,0,20`,
clearing `-6,1.7,18,0,0`, edge `0,1.7,40,0,0`, in-forest `0,1.7,120,0,10`,
aerial `0,60,120,0,-25`, lookback `0,1.7,-10,90,15` - PLUS the default view
`?forest=282442&taa=1` (no other params). Shoot that default plate on EVERY deploy and have the
planner view it: it is the only view where the per-frame fade write may not run, so a bad fade
uniform init shows up as solid red hero trees even when all six gated cameras pass.

| symptom | file / function | debug view |
|---|---|---|
| sky holes in the crown (forest or hero) | `shaders/si/camera.wgsl` `primaryRay` + `camSeed`; `siConfig.ts` `impConstants` / `impostorStages` (identical constants on every stage) | `?fmiss=1\|2\|3`, `?fill=1`, `?dthr=0.5`, `?dshell=1.0` |
| camera ray / projection differs between stages | `camera.wgsl` `pinhole`, `camera.ts` `viewProjFromGlobals` / `frustumPlanesFromGlobals` | `?fmiss=2`, `?fcull=none` |
| forest missing, or near trees culled | `forestPass.ts` `createForestPass` (cull → visible list → indexed cube draw) | `?fcullpass=0`, `?fdraw=0`, `?fcomp=0` |
| forest shadow wrong / missing | `forestSunPass.ts` `createForestSunPass` (near map follows the camera, texel-snapped; far map fitted to the whole forest per sun - `camera.ts` `fitSunBox`/`snapSunCentre`) and `shaders/si/forestSun.wgsl` `forestSunShadow` (3x3 PCF); numbers in `config/forestShadow.ts` | `?fsun=0` (kill switch), `?fsunFarPx=`, `?fsunNearM=` |
| forest shadow on the GAME terrain wrong / missing | `render/rtHybrid/forestShadowShare.ts` `forestShadowTsl.term` (TSL port of `forestSunShadow`, samples three's copies of the two maps) | `?fshadow=0` (terrain term off) |
| forest crowns flicker / sparkle while moving | `shaders/si/impostor.wgsl` `marchPlant` (`keyPx`: noise keyed on a tree-local cell, FX5) | none |
| tree mesh appears too far / too near, or pops | `treeFade.ts` `TreeFade.update` (`meshIn`/`meshKeep`, 0.4-0.6 s) | `?meshIn=14&meshKeep=15`, `?fadeWalk=1` |
| Q/E / drag-look not working | `liveLoop.ts` `CameraInput.apply` | `?fly=1` |
| slow first load | `buildCache.ts` `cacheGet` / `cachePut` (BLAS + wood LOD) | `?nocache=1`, `?cacheExport=1` |
| atlas textures missing / wrong mip | `atlas.ts` `loadAtlases` (fetch with retry + coverage-weighted mip chain) | `?atlas=si`, `?envmip=0..4` |
| scene/BLAS load slow or wrong forest | `sceneLoad.ts` `loadScene` (mtree, policy forest, BLAS cache, tree metrics) | `?forest=282442`, `?nocache=1` |
| leaf LOD wrong / all leaves culled | `leafRank.ts` `buildLeafRank` (Morton rank texture) | `?leafHalve=-1`, `?lodBias` |
| wood level wrong / pops | `woodSelect.ts` `selectWoodLevels` (projected error -> fractional L0..L2) | `?woodLod=0\|1\|2` |
| trace pipeline / WGSL error | `mainPipeline.ts` `buildMainPipeline`; `gpuBuffers.ts` `buildGpuBuffers` | `?fill`, `?traceOnly=1` |
| frame commands missing / shadow stale | `frameEncode.ts` `makeEncoder` (cull, vis, trace, TAA dispatch) | `?fdraw=0`, `?fcullpass=0`, `?shadowEvery=1` |
| plate/fullscreen post wrong | `taaResolve.ts` `resolveAndSharpen` + `readPlate` (one path for plate and live) | `?taa=0\|1`, `?sharp` |
| live fps guard wrong | `liveGuard.ts` `updateGuard` | `?guard=1` |
| live HUD wrong | `liveHud.ts` `formatHud`, `liveLoop.ts` `setupLiveView`/`CameraInput` | `?live=1`, `?fly=1` |
| walk/fade/slot bench wrong | `motionBench.ts` `runWalkPath`, `slotBench.ts` `runSlotBench`, `pickPath.ts` `runPickPath` | `?walkPath=1`, `?fadePath=1`, `?slotPath=1`, `?pickPath=1` |
| taa=0 legacy plate wrong | `legacyAccum.ts` `runLegacyAsync` (unchanged branch) | `?taa=0` |
| visibility coverage stat wrong | `occStat.ts` `probeOcc` | `?occStat=1` |
| wrong number / can't find a knob | `siConfig.ts` `cfg` (one typed field per query, with unit and on-screen effect) | `docs/TUNING.md` (SI rows) |
| hero mesh missing / wrong triangles | `heroRaster.ts` (`buildDraws`, `buildSpheres`, `buildPipes`, `createHeroRaster`) + `shaders/si/heroRaster.wgsl` (`vs`/`fs`) | `?nanite=1\|2`, `?woodLod=0\|1\|2`, `?slots=1` |
| slot picker wrong / wrong hero tree | `slotPicker.ts` `pickSlot` (one hysteresis picker over `FrameState`) | `?slotPath=1`, `?slots=1` |
| frame state / fade handover wrong | `frameState.ts` `makeFrameState`, `fadeState.ts` `updateFade`, `treeFade.ts` | `?slots=1`, `?fadeWalk=1` |
| atlas / CWBVH / leaf-rank asset wrong | `gpuAssets.ts` `buildGpuAssets` (one scene-derived asset object) | `?atlas=si`, `?leafHalve=-1` |
| main binding wrong (1-43) | `mainBindings.ts` `buildMainBindGroup` (one sorted literal list) | `?traceOnly=1` |
| TAA history / resolve targets wrong | `taaTargets.ts` `buildTaa` (pipelines + ping-pong history) | `?taa=1`, `?sharp` |
| raster uniforms / sun shadow wrong | `rasterSetup.ts` `buildRasterPasses` (hero pass + baked sun map) | `?shadowMap=0`, `?nanite=1\|2` |
| trace/raster/forest pipeline wiring wrong | `renderSetup.ts` `buildRenderSetup` (pipeline, passes, forest, bind group) | `?fcomp=0`, `?fcull=none` |
| one frame advances wrong | `frameStep.ts` `makeStep` (globals, fade, wood select, encode, GPU timing) | `?ao=1`, `?debug=1` |
| plate / live run mode wrong | `runRuntime.ts` `runRuntime` (finish, encoder, step, live/plate/legacy dispatch), `platePlan.ts` `runPlateModes`, `liveRunner.ts` `runLive` | `?live=1`, `?walkPath=1`, `?taa=0` |
