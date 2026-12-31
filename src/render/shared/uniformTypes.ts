/* uniformTypes.ts - the SHAPE of the ONE shared uniform object: every slot,
 * its type, its writer and its readers.
 * Purpose: the rule "a uniform lives in exactly one place" needs a single
 * place that says what the shared bag holds; the values and their stand-ins
 * are built in uniforms.ts.
 * Outputs: the SharedUniforms interface.
 * Invariants: never replace a `.value` object (materials and the rig hold the
 * same references - write INTO them: `.value.copy/set`); never add a uniform
 * here that a second owner also writes. Names match the .glsl declarations.
 * How to change safely: a new shared knob goes here first, then the shader
 * declares it and uniforms.ts builds its stand-in; if only one material uses
 * it, keep it in that material instead. */
import * as THREE from 'three';

export interface SharedUniforms {
  /** Seconds since boot; fixed-step driven. Water ripples, cloud UVs. */
  uTime: { value: number };
  /** The streamed-instance reveal window (SCATTER_V1.revealS, seconds):
   * lib/vegReveal.glsl ramps `keep` from a record's aBirth over it, so a cell
   * that lands late dithers in instead of popping. Seeded at boot. */
  uRevealS: { value: number };
  /** How close the eye is to the ground, 0..1, eased (config/realism.ts `macro`, written by
   * the player system): 1 crouched, 0 standing. Nothing reads it until R3/R9 compile a term
   * behind REAL_POM / REAL_DOF, so in live mode it is a number no shader sees. Named
   * uRealMacro, not uMacro: `uMacro` is the ground's macro-bake tile origin/size (Vector3) in
   * materials/groundUniformGroups.ts, and SharedUniforms + GroundUniforms are merged into
   * TerrainUniforms, where one name cannot mean two types. */
  uRealMacro: { value: number };
  /** The sun's cascade depth maps, near to far (R1, SHADING.md 4). Written once by
   * render/shadow/shadowSystem.ts at creation; stand-in 1x1 white = nothing occluded, so a
   * page without the system samples "no shadow". Read by the shadow term behind REAL_SHADOW
   * (CP1.3+), sampled as sampler2DShadow (compareFunction LessEqual). */
  uShadow0: { value: THREE.Texture };
  uShadow1: { value: THREE.Texture };
  uShadow2: { value: THREE.Texture };
  /** Dev-only (RL1 CP1.3c): the world point `__STRAND.shadowProbe()` measured on the CPU, so
   * terrain debug view 62 projects the SAME point in the fragment shader. Debug shaders only. */
  uProbeWorld: { value: THREE.Vector3 };
  /** SHADOW_BIAS * light view-projection per cascade: world -> shadow map uv + depth.
   * Identity until the system fits the cascades (identity = the term must not be used). */
  uShadowVP0: { value: THREE.Matrix4 };
  uShadowVP1: { value: THREE.Matrix4 };
  uShadowVP2: { value: THREE.Matrix4 };
  /** Far edge of each cascade in metres of view depth, .w = the crossfade band width.
   * Written by shadowSystem from REAL_V1.shadow.splitM; read by the cascade select and by
   * the debug view 60 bands. */
  uShadowSplit: { value: THREE.Vector4 };
  /** Metres per shadow-map texel per cascade (the normal offset scales with this). */
  uShadowTexel: { value: THREE.Vector3 };
  /** (normalBiasTexels, depthBias in [0,1] depth, far-fade start m, strength).
   * w = 0 IS the off switch: the term multiplies by it, and shadowSystem writes 0 when the
   * sun is grazing or the bench hid the system. */
  uShadowParams: { value: THREE.Vector4 };
  /** 1 / map size in texels per cascade (the PCF tap offset). */
  uShadowSizeInv: { value: THREE.Vector3 };
  /** The REAL camera position, world m: the shadow term needs view distance from the eye,
   * and the terrain's own varyings are the ones its vertex shader wrote. Written by
   * shadowSystem.update; only compiled readers behind REAL_SHADOW use it. */
  uEye: { value: THREE.Vector3 };
  /** Unit vector toward the ASTRONOMICAL sun: the dome, the sun disc and the
   * fog tint use this, so the glow sits where the sun really is. */
  uSunDir: { value: THREE.Vector3 };
  /** Unit vector of the key light that actually shades the world: the sun by
   * day, the moon (opposite the sun) at night, blended by uNight. */
  uKeyDir: { value: THREE.Vector3 };
  /** Linear key colour, already multiplied by intensity and by the day ramp. */
  uKeyColor: { value: THREE.Color };
  /** Hemisphere ambient: sky (up) and ground (down), intensity included. */
  uSkyColor: { value: THREE.Color };
  uGroundColor: { value: THREE.Color };
  /** lib/sky.glsl inputs, rewritten from SKY_V1 every frame so a GUI edit lands
   * on the next frame: (turbidity, rayleigh, mieCoefficient, mieDirectionalG)
   * and (sunBrightness, skyExposure, nightAmount, starAmount), plus the moon. */
  uSkyParams: { value: THREE.Vector4 };
  uSkyTune: { value: THREE.Vector4 };
  uSkyMoon: { value: number };
  /** `?off=<bitmask>`: which POST-MIX albedo terms are disabled. Bit 1 biomeShift/far
   * tint, 2 under-grass tint, 4 micro grain, 8 = alias of 1 (there is no separate far
   * desat), 16 shore/sand, 32 swash wet/film/foam, 64 strata band, 128 wetAlbedo, 256 the
   * underwater bed tint, 512 reserved ("nothing else writes col"). 0 = all
   * on. A bisect switch: one build, one sweep, and the shot that loses the ground polygons
   * names the term. */
  uOffMask: { value: number };
  /** `?wg2ab=<bitmask>`: split the TEXTURED path in one build.
   * 1 = sharp = 0 (no height-blend sharpening) · 2 = every fetched albedo replaced by the
   * layer's stored mean (weights and `hs` untouched: if the facets vanish the cause is
   * WHAT is sampled, if they stay it is the WEIGHTS) · 4 = plain world UV for every fetch
   * (no hex, no per-cell rotate/mirror/offset, no variant slice) · 8 = force the scan slot
   * to 0 for every layer. 0 = normal. */
  uWg2Ab: { value: number };
  /** Cost-probe stage mask (`?stageMask=<bitmask>` or `__STRAND.costProbe`):
   * 0 = every ground stage runs (the only value any normal URL carries). Past
   * `uFlatPast` only the SET stages keep running, so `stage - flat` windows price
   * one stage per distance band in one boot. Bits: 1 strata, 2 hex, 4 triplanar,
   * 8 layer slots 3-4, 16 texture fetches (stored mean only), 32 micro grain,
   * 64 biome tint, 128 macro terms, 256 under-grass, 512 moss, 1024 far streaks.
   * JS twin of `stageAt` in ground/groundUniforms.glsl. */
  uStageMask: { value: number };
  /** Cost-probe flat distance (metres): > 0 draws the stored-mean flat ground
   * past this view distance (the same terms the `KILL_NOHEX/NOTRI/LAY2/NOTEX`
   * defines zero, applied by distance). 0 = off, the shipped value. */
  uFlatPast: { value: number };
  /** exp2 fog density in 1/m (LIGHT_V1.fogDensity). */
  uFogDensity: { value: number };
  /** Altitude falloff of that density (height fog): x = baseY in metres,
   * y = e-folding height in metres. Read by every fogged material through
   * lib/fog.glsl's altitudeFalloff, so terrain and water haze the same way. */
  uFogHeight: { value: THREE.Vector2 };
  /** Extra fog density in 1/m while the eye is inside the low cloud bank:
   * bank cover at the eye x CLOUD_V1.bankFogDensityM, 0 in clear air. Written by
   * render/clouds/cloudSystem.ts, added to the mist density by lib/fog.glsl's
   * bankFogDensity in terrain and water. */
  uFogBank: { value: number };
  /** RL2.11d: 1 (default) = the fog colour reads the cloud sheet's low-pass MEAN
   * (cloudOverSkyMean in shaders/lib/clouds.glsl), 0 = the full sheet. Written by
   * render/light.ts from `FOG_V1.cloudInFog`; `?tk=FOGCLOUD` forces 0. Only
   * lib/atmosFog.glsl reads it, so the dome and the sea are untouched. */
  uFogCloudMean: { value: number };
  /** Sea surface: world Y of the plane in metres; the body colour that
   * both the water shader and terrain's underwater blend use; the Beer-Lambert
   * cover constant of that blend, 1/m; and the share of the light that still
   * reaches the submerged bed. `waterSurface.ts` owns all four, so terrain and
   * sea can never disagree about where the water is. */
  uSeaLevel: { value: number };
  uWaterDeep: { value: THREE.Color };
  uWaterAbsorb: { value: number };
  uBedLight: { value: number };
  /** The shore (beach + swash): `WATER_V1.shore` packed into three vec4s so the
   * terrain shaders read the beach, the damp strip, the foam edge and the wet sheen in
   * three fetches -
   * uShoreA = (sandFootM, sandTopM, slopeFoot, slopeTop),
   * uShoreB = (wetDepthM, wetAlbedo, wetRough, filmRough),
   * uShoreC = (foamStrength, foamMaxM, sandEdgeJitterM, wetSheen).
   * `waterSurface.ts` writes all three every frame - the same one-writer rule as the
   * four slots above - so a GUI drag on the beach lands in the terrain live. The
   * old `uShoreD` (three sine terms) was deleted: the swash's timing comes from the
   * field below, and the slot was reused for `wetSheen`, the gain on the sky
   * reflection a filmed or damp surface gets (lib/lighting.glsl `skySpec`). */
  uShoreA: { value: THREE.Vector4 };
  uShoreB: { value: THREE.Vector4 };
  uShoreC: { value: THREE.Vector4 };
  /** The shore field: the two float4 maps third_party/ultra-water/ShoreMap.ts
   * bakes around the camera, plus the previous bake and the cross-fade between them -
   * the window jumps by `shoreMap.rebakeM` metres and the surf zone must not jump with
   * it. uShore = (height above sea m, signed distance to the coast m, dsdf/dx, dsdf/dz),
   * uTravel = (tau s from the waterline, front dir x, dir z, shoal factor).
   * `render/water/shoreMap.ts` owns the two pairs and the fade; `uShoreWave` and
   * `uSwellDir` are written from config by waterSurface. They are shared (not private to
   * the water material) because terrain.frag reads the SAME phase for the swash. */
  uShore: { value: THREE.Texture };
  uShorePrev: { value: THREE.Texture };
  uTravel: { value: THREE.Texture };
  uTravelPrev: { value: THREE.Texture };
  /** WebGPU-only: the same four maps as four layers of one sampled texture. */
  uShoreAll: { value: THREE.Texture };
  uShoreCentre: { value: THREE.Vector2 };
  uShorePrevCentre: { value: THREE.Vector2 };
  uShoreExtent: { value: number };
  /** 0 = read the new bake, 1 = the previous one; animated to 0 over
   * `shoreMap.fadeS` whenever a bake is published. */
  uShoreFade: { value: number };
  /** The seabed's light net: the two caustic targets written by
   * `render/water/caustics.ts` and read by terrain.frag through lib/caustics.glsl.
   * Shared because the BED is terrain, not water. The stand-in is 1x1 WHITE on purpose:
   * the field is a multiplier with mean 1, so a sea that has not been built yet paints
   * no net rather than a black one. `uCausticGain` is the same system's switch. */
  uCaustics: { value: THREE.Texture };
  uCausticsDeep: { value: THREE.Texture };
  /** How much of the net reaches the bed: `caustics.gain`, or 0 with the sea off, the
   sun down or the pass disabled. */
  uCausticGain: { value: number };
  uShoreWave: { value: THREE.Vector4 };
  /** Unit XZ travel direction of the open-ocean swell: what a coast must face to take
   * the big sets (from `fft.swellDirectionDeg`, so breakers arrive from the same side
   * the swell does). */
  uSwellDir: { value: THREE.Vector2 };
  /** Whole-world coarse water depth (R16F metres, positive = water) and its
   * extent, shared by the sea depthSample and the shore map's window-edge miss
   * (terrain.frag reads the same swash field). render/water/worldDepth.ts owns
   * the bake and writes both slots. */
  uWorldDepthTex: { value: THREE.Texture };
  uWorldDepthExtent: { value: number };
  /* The worn path (shaders/lib/trail.glsl, docs/G13_HABITAT.md 4 H2). Plain
   * uniforms, not GroundTables members: they are one path, not a rule table, and
   * the WebGPU ground does not read them yet. uTrailCount 0 = no path, and the
   * shader then adds exactly 0.0 to every material score. */
  uTrailCount: { value: number };
  /** P3f (planner 01:45): (minX, minZ, maxX, maxZ) of the path grown by the widest
   * reach anything about it can cover. Zeroed = unset. Outside it no segment bites. */
  uTrailBox: { value: THREE.Vector4 };
  uTrailSeg: { value: THREE.Vector4[] };
  /** the worn half width of each segment above, metres; 0 = no strip there, which
   * is how a fork tapers out and how a zero-length join draws nothing. */
  /** F0: the half width at each end of a segment (the vertex table), metres. */
  uTrailHalfAB: { value: THREE.Vector2[] };
  /** F0: the score gap that lets one segment own the frame alone. */
  uTrailOwnBand: { value: number };
  uTrailWidth: { value: THREE.Vector3 };
  uTrailSlots: { value: THREE.Vector2 };
  uTrailGain: { value: THREE.Vector2 };
  /** R3 (planner 03:18): the dirt's SURFACE - trodden centre lift, damp edge,
   * 0.5 m compaction mottle, rut darkening. All zero while no composition is
   * armed, so the shipped ground is bit for bit itself. */
  uTrailStyle: { value: THREE.Vector4 };
  /** R3: grit gain, bay metres, bay wavelength m, rut spacing m. */
  uTrailStyle2: { value: THREE.Vector4 };
  uTrailPebble: { value: THREE.Vector2 };
  /** P2a: the walked strip's own LIT relief - (bump height m, feature size m,
   * fade-in m, fade-out m). All 0 = no bump, the shipped state. */
  uTrailBump: { value: THREE.Vector4 };
  /** P2a: `?tb=` multiplier on that bump height. 1 = the composition's own number. */
  uTrailBumpK: { value: number };
  uTrailStyle4: { value: THREE.Vector4 };
  /** F3f: the border bay - (bank seed m, octave-2 ratio, amp-scale m, amp floor share) */
  uTrailStyle5: { value: THREE.Vector4 };
  /** F3g: the share of the inward border wander the path keeps */
  uTrailBayNarrowK: { value: number };
  /** F3h: metres of the sward kill's hard edge at the drawn border; 0 = the old ramp */
  uTrailKillRampM: { value: number };
  /** F3i: graze band - (min height share, width m, edge-wander period m) */
  uTrailGraze: { value: THREE.Vector3 };
  /** F3j: the damp band (width m, min share, noise m, darkening gain); width 0 = the old band */
  uTrailGrain: { value: THREE.Vector4 };
  uTrailGrainTone: { value: number };
  uTrailDamp: { value: THREE.Vector4 };
  /** R3c: share of the trail's core influence that counts as fully walked for
   * the dirt row; 1 when unarmed. Twin of trailCorePlateau (world/habitat/trail.ts). */
  uTrailDirtPlateau: { value: number };
  /** R3c: the soil albedo the walked strip is painted with; zero unarmed. */
  uTrailSoil: { value: THREE.Vector3 };
  /** how hard the soil colour replaces what the ground table already picked: 1 = the old
   * flat fill, less lets the scanned tread under it (its grit and stones) show through. */
  uTrailSoilK: { value: number };
  uTrailDirtTint: { value: THREE.Vector4 };
  uTrailScanTint: { value: THREE.Vector4 };
  /** F1: (coreKillFrac, edgeShortFrac) of the per-blade trail kill. */
  uTrailGrass: { value: THREE.Vector2 };
  /** R3d: (edgeRagFrac, ragScaleM, spare) for the ragged dirt border. */
  uTrailStyle3: { value: THREE.Vector3 };
  /** How far the beach colour goes to its own luma (config/water.ts `shore.sandDesat`). */
  uSandDesat: { value: number };
  /** GROUND-V2 sand-width band: (sandWidthM, sandWidthFadeM), measured on the shore
   * bake's signed distance to the coast (|sdf|, metres). */
  uSandWidth: { value: THREE.Vector2 };
  /** Shore clamp band, metres above sea level (config/water.ts `shore.lodClamp*M`). */
  uShoreLod: { value: THREE.Vector2 };
  /** The splat-sand-weight gate (config/water.ts `shore.sandGateFoot/Top`):
   * terrain.frag stops PAINTING the beach with it, world/scatter/grass.ts stops
   * GROWING grass and moss with the same pair, so sand, wet band and vegetation all
   * end on one line instead of three. Written by waterSurface with the rest of `shore`. */
  uSandGate: { value: THREE.Vector2 };
  /** renderer.toneMappingExposure for this hour (night needs more). */
  uExposure: { value: number };
  /** Brightness ramp [nightFloor, 1] and the sun->moon crossfade 0..1. Cloud
   * lighting and weather read these instead of re-deriving them. */
  uDay: { value: number };
  uNight: { value: number };
  // --- slots the weather systems fill; declared once so a material
  // only ever adds its own private uniforms.
  /** Unit XZ wind direction. Written by world/wind.ts. */
  uWindDir: { value: THREE.Vector2 };
  /** Wind speed in m/s. */
  uWindSpeed: { value: number };
  /** Gust amplitude 0..1, the noise term on top of uWindSpeed. */
  uGust: { value: number };
  /** Cloud layer. `render/clouds/cloudSystem.ts` owns the baked field and
   * the two vec4 bundles; `render/light.ts` owns the two colours, so a cloud is
   * lit by the same key as the ground (the moon at night). shape = (cover,
   * density, edge softness, haze distance m); geom = (sheet Y m, thickness m,
   * tile size m, Henyey-Greenstein g); low = (bank base Y m, bank thickness m,
   * bank cover, bank density); uCloudShadow scales the shade the sheet casts on
   * the terrain; uCloudMacro = (macro scale, warp in tiles, cover variation),
   * the anti-repeat weather read (CLOUD_V1.macro*). Read by lib/clouds.glsl, which declares them, through every
   * pass that includes it - sky dome, sea mirror, terrain fog + shadow. */
  uCloudTex: { value: THREE.Texture };
  /** Cloud Lab volumetric layer: upper-hemisphere equirect RGBA16F, rgb =
   * premultiplied cloud radiance, a = transmittance. Written by
   * render/clouds/lab/cloudLabSystem.ts; uCloudLabOn 0 falls back to the sheet. */
  uCloudLabTex: { value: THREE.Texture };
  uCloudLabOn: { value: number };
  /** 1 while the WebGPU screen-space cloud pass draws the clouds; the sky dome
   * then shows clear sky (the screen apply pass adds the clouds) while the map
   * stays for sea/far fog. 0 = dome composites the equirect map (WebGL /
   * fallback). Written by CloudLabSystem.setupScreen/disableScreen. */
  uCloudScreenOn: { value: number };
  uCloudShape: { value: THREE.Vector4 };
  uCloudGeom: { value: THREE.Vector4 };
  uCloudLow: { value: THREE.Vector4 };
  uCloudLit: { value: THREE.Color };
  uCloudAmbient: { value: THREE.Color };
  uCloudShadow: { value: number };
  uCloudMacro: { value: THREE.Vector3 };
  /** Rain intensity 0..1 - how hard it is falling right now. Owned by
   * render/weather/rainSystem.ts; read by rain.vert.glsl for the streak alpha and
   * by water.frag.glsl for the ripple rings. uWet below is its lagging partner:
   * the rain can stop and the ground stay wet for tens of seconds. */
  uRainAmount: { value: number };
  /** Wetness 0..1: darker, more saturated ground, and puddles at the top end. */
  uWet: { value: number };
  /** Ground albedo multiplier at full wetness (RAIN_V1.wetDarken), so the wet look
   * is GUI-tunable without recompiling the terrain material. */
  uWetDarken: { value: number };
  /** Ripple-ring geometry as (cell spacing m, ring life s, final radius m,
   * annulus sigma m) from RAIN_V1, and the ring height in metres PRE-MULTIPLIED by
   * uRainAmount so a dry frame costs only a branch in water.frag. Both written by
   * render/weather/rainSystem.ts. */
  uRainRings: { value: THREE.Vector4 };
  uRainRingAmp: { value: number };
  /** Snow cover 0..1: the terrain palette's snow blend. */
  uSnow: { value: number };
  /** Lightning flash 0..1, a brief additive sky/ambient boost. */
  uLightning: { value: number };
  /** The ground DEBUG view (`?dbg=N` + the dev panel): 0 off, 1 the winning
   * splat layer as false colour, 2 the second layer's weight, 3 slope / curvature /
   * moisture as RGB, 4 the SECOND splat layer as false colour (the one the height
   * blend mixes into the winner, which is what actually colours a patch), 65 the CP1.8
   * horizon map's own answer for this point and the current sun (white = clear sky). Written by
   * App from `Config.debugView` and by debug/dev.ts; only terrain.frag reads it. */
  uDebugView: { value: number };
  /** RL3 CP3.3: the litter atlas - 16 cards of 256 px in a 1024 plate (linear albedo in RGB,
   * coverage in A), baked ONCE at boot by `render/veg/litterAtlasBake.ts`. REAL ONLY: null on
   * a live boot, so live spends no ms and uploads nothing. `?dbg=litteratlas` reads it. */
  uLitterAtlas: { value: THREE.Texture | null };
  /** Ground material arrays, one layer per config/materials MATERIALS_V1
   * row: RGB = sRGB-encoded albedo (alpha pinned to 255, so the shader decodes RGB
   * itself), RGB = OpenGL normal.xy*0.5+0.5 + the LINEAR height ramp, and RG (at
   * half the edge) = roughness + AO. Bound by render/materials/materialLibrary.ts;
   * the default is a 1x1xN tint stand-in, so a sampler2DArray is never null and
   * never bound to the wrong target type. */
  uMatAlbedo: { value: THREE.DataArrayTexture };
  uMatDetail: { value: THREE.DataArrayTexture };
  uMatSRAO: { value: THREE.DataArrayTexture };
  /** The per-layer MEAN surface (materialArrays.layerMeans): linear albedo rgb with
   * AO in `a`, and roughness. shaders/lib/ground.glsl draws these past
   * `SPLAT_V1.render.avgToM` instead of sampling the arrays, so the far ground costs
   * no texture fetch. Written by materialLibrary with the pack it loaded. */
  uMatAvgCol: { value: THREE.Vector4[] };
  uMatAvgRough: { value: number[] };
  /** per rule layer (first variant slice, scans incl. the base): config/materialVariants.ts */
  uMatVar: { value: Float32Array };
  /** per rule layer (slice, min strip cover): the walked strip's scanned ground. */
  uMatTrailScan: { value: Float32Array };
  /** per array slice, the linear-albedo pivot onto the base layer's measured colour:
   * `albedo * uMatVarGain[slice] + uMatVarBias[slice]` (mean AND per-channel spread).
   * Identity on the eight rule slices. config/materialVariants.ts `variantColour`. */
  uMatVarGain: { value: THREE.Vector3[] };
  uMatVarBias: { value: THREE.Vector3[] };
  /** The baked moisture/canopy field, RG8 over the whole world: r = moisture,
   * g = canopy before the slope cut. Sampled by WORLD XZ, so every system that
   * asks "what grows here" reads one texture - the terrain now, the scatter later.
   * Bound by render/materials/fieldLibrary.ts; the default is a 1x1 stand-in. */
  uField: { value: THREE.Texture };
  /** The SHORT-SWARD mask - an R8 64x64 window (0.5 m
   * texels, 32 m) that the forb system splats around every dandelion rosette;
   * grass.vert shortens blades where it reads 1, so flowers sit in grazed
   * turf instead of being buried in it. Owned by
   * render/veg/forbSystem.ts (it replaces the stand-in texture); the default
   * is a 1x1 ZERO, so with `?dan=0` or before the first rebuild nothing is
   * cut. uForbMaskWin = (originX, originZ, sizeM) - world-aligned, snapped to
   * whole texels so the mask never swims under the sward. */
  uForbMask: { value: THREE.Texture };
  uForbMaskWin: { value: THREE.Vector3 };
  /** grass height multiplier inside the mask: `config/forbs.ts` sward.tuckFrac,
   * so the turf under a rosette is a tunable, not a shader literal. */
  uForbTuck: { value: number };
  /** The ROCK SKIRT ring - an R8 64x64 window (0.5 m texels, 32 m) filled from
   * the rock index by render/scatter/rockSkirtMask.ts, because the baked field
   * is metres per texel and a 1.5 m ring cannot live in it. Read by the blade
   * height (taller grass at the stone) and by the ground (darker, moister soil).
   * The default is a 1x1 ZERO with both gains 0, so the shipped world pays an
   * identity. uSkirtWin = (originX, originZ, sizeM), world-aligned and snapped to
   * whole texels, exactly like the forb mask above. */
  uSkirtMask: { value: THREE.Texture };
  uSkirtWin: { value: THREE.Vector3 };
  /** extra grass height at full ring weight (composition `grassRaiseFrac`; 0 = off) */
  uSkirtRaise: { value: number };
  /** how far the ground darkens at full ring weight (`soilDarken`; 0 = off) */
  uSkirtSoil: { value: number };
  /** R2 CP2.3: the blade albedo strip - 256x32, R luminance gain, G browned tip,
   * B yellow root. Stands at a 1x1 identity texel (1, 0, 0, 1) until the boot bake
   * (render/grass/bladeStripBake.ts) replaces it; nothing samples it before CP2.4. */
  uBladeStrip: { value: THREE.Texture }; uStripMean: { value: THREE.Vector3 }; // RL2.13 mean
  /** RL2.8 CP2.8: the CLUMP CARD ATLAS - RGBA16F, one cell per (variant, view) of a
   * 0.6 m clump baked from our own blade material at boot
   * (render/grass/clumpCardAtlas.ts). rgb = the blade's lit albedo, a = coverage
   * (0 = the sward-mean background showing through). Written once by the bake;
   * `grassCard.frag` (CP2.9a) is the only reader. Stands at the shared white 1x1 when
   * the bake was skipped (`?rk=CARDS`, live mode), which is why the reader gates on
   * `uClumpAtlasCfg` and not on this texture. */
  uClumpAtlas: { value: THREE.Texture };
  /** CP2.6 plume card (veg/plumeCardBake.ts): the 128x256 seed-spike card and its
   * alpha-weighted mean colour (Recipe H7, the CP2.7 far card). Black/1x1 until baked. */
  uPlumeCard: { value: THREE.Texture };
  uPlumeMean: { value: THREE.Color };
  /** CP2.9a blade cut band (startM, fullM, endM - endFadeM, endM); zeros until
   * the atlas boots, so a skipped or failed bake leaves the blades whole. */
  uCardCut: { value: THREE.Vector4 };
  /** R2 FIX.1 aerial fade (config/grass/air.ts): 0 at eye level, 1 above 30 m of
   * ground; shared by reference, shared/airFade.ts is its only writer. */
  uAir: { value: number };
  /** R2 FIX.1c aerial albedo (config/grass/aerial.ts): the colour the ground's `uAir`
   * terms pull to, and its weight (0.5 = the CP2.10 weight). Shared by reference;
   * render/shared/aerialAlbedo.ts is the only writer, once, at boot. */
  uAerialAlbedo: { value: THREE.Vector3 };
  uAerialAlbedoK: { value: number };
  /** CP2.9a BAKE-only per-blade yaw randomiser (0 on the live page). */
  uBakeYawK: { value: number };
  /** The atlas cell's size in UV: (1/cols, 1/rows) = (0.25, 0.25) for the 4x4 grid of
   * 512 px cells in 2048². (0, 0) means "no atlas" - the reader must not draw cards. */
  uClumpAtlasCfg: { value: THREE.Vector2 };
  /** R2: how far the ground at the foot reads as dirt (`footDirtFrac`; 0 = off) */
  uSkirtDirt: { value: number };
  /** R2: that dirt's colour - the ground's brightness times this (`footTint`) */
  uSkirtDirtTint: { value: THREE.Vector3 };
  /** R2: height taken off the sward at the stone's foot (`grassTuckFrac`; 0 = off) */
  uSkirtTuck: { value: number };
  /** R2b: tip lean (rad) of the sward against the stone; 0 = identity */
  uSkirtLean: { value: number };
  uSkirtShade: { value: number };
}
