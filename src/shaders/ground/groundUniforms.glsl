/* ground/groundUniforms.glsl - constants and uniforms of the ground material.
 *
 * Values come from src/config/{materials,splat,grass}.ts through
 * src/render/materials/groundUniforms.ts. The per-layer tables (uMatTile,
 * uMatTint, uMatHBlend, uMatAvgCol, uMatAvgRough, uMatVar*, uGrassDensityByLayer)
 * are members of the GroundTables uniform buffer (lib/groundTables.glsl), never
 * plain uniforms here: re-uploading array uniforms per drawn node cost frame time. */

#ifndef SPLAT_LAYERS
#define SPLAT_LAYERS 8
#endif

// share of the final normal taken from the texture detail: 1 near (crisp close
// ground), easing to 0.6 by 40 m so the mesh slope (the LOD morph) still shades
const float GROUND_NORMAL_DETAIL = 0.6;
const float GROUND_NORMAL_FULL_M = 8.0;
const float GROUND_NORMAL_FAR_M = 40.0;
// height-blend sharpening: full within NEAR, plain rule weights from FAR out
const float BLEND_SHARP_NEAR_M = 20.0;
const float BLEND_SHARP_FAR_M = 60.0;
// layer-count budget: the runner-up keeps this share of its weight at infinity,
// and every layer-count fade is at least BAND_M wide (a narrow fade at a fixed
// view distance draws an iso-distance contour of the camera)
const float GROUND_TWO_FLOOR = 0.28;
const float GROUND_BAND_M = 150.0;
// far world-XZ colour modulation strength on the stored-mean far ground
const float GROUND_AVG_NOISE = 0.4;
// procedural micro grain height amplitude, metres
const float MICRO_BUMP_M = 0.02;
// scanned AO also dims the DIRECT light by this share (full AO on the sun
// flattens a face, none makes crevices float); the ambient takes it fully
const float GROUND_AO_ON_KEY = 0.35;
const float GROUND_PI = 3.141592653589793;
// patch size of the variant-scan choice field, metres
const float VARIANT_PATCH_M = 22.0;

// ---- textures ----
uniform sampler2DArray uMatAlbedo; // RGBA8 sRGB albedo per layer/slice
uniform sampler2DArray uMatDetail; // RGBA8 tangent normal.xy*0.5+0.5 (OpenGL) + height
uniform sampler2DArray uMatSRAO;   // RGBA8 roughness, AO (half resolution)
uniform sampler2D uField;          // RG8 world field: r moisture, g canopy
uniform float uFieldInv;           // 1 / world size, metres
uniform sampler2D uHeight;         // node lattice; only .a (baked curvature) is read here

// ---- distance budget and anti-repeat ----
uniform vec4 uGroundA;  // layersNearM, layersMidM, layersOutM, heightCut
uniform vec4 uGroundB;  // triplanarDeg, triplanarRampDeg, triplanarMaxM, triplanarFadeM
uniform vec4 uGroundC;  // antiRepeatFlip, macroDesat, avgFromM, avgToM
uniform float uFarScale; // view distance where the meso tile reaches its far tile
uniform vec2 uTexNear; // (D m, grass-cover threshold): ground texture near-only; x=0 is off
uniform vec3 uHexB;     // hexNearM, hexRampM, microGrainM
uniform vec2 uHexC;     // triHexMaxM, triHexRampM
uniform float uVarJitter; // per-cell scan-slot jitter (groundSlice)
// ---- L3 grass-cover cost arm (?gCover=1) ----
// (enabled, cover threshold, near M, far M): in the near..far band, where the
// splat says the pixel is under a grass carpet (gd > threshold), the blades hide
// the ground texture, so hex anti-repeat and the 3rd/4th splat layers drop there.
// Past far M the blades are sub-pixel and the ground shows through, so it keeps
// full detail. Default (0, ., ., .) => the groundFades branch never fires.
uniform vec4 uCoverArm;
// ?gCheap=1 cost arm: (enabled, radiusM, coverThresh) - inside radiusM, where
// gd > coverThresh, the ground is the stored floor colour only.
uniform vec3 uCheapGrass;
uniform vec4 uMicro;    // albedo grain, normal mix, fade-in M, fade-out M
uniform vec3 uBiome;    // albedo swing, wavelength m, wavelength2 m
uniform vec2 uForestSlope; // canopy slope cut, degrees (cut, ramp)
uniform float uSandLayer;  // MAT_LAYER.sand

// ---- A/B switches (debug, 0 in normal play) ----
/* `?off=<bits>` disables one post-mix albedo term per bit: 1 far tint, 2 under-
 * grass tint, 4 micro grain, 16 shore/sand, 32 swash, 64 strata, 128 rain,
 * 256 underwater bed, 1024 the whole moss block. */
uniform int uOffMask;
#define OFFB(b) ((uOffMask & (b)) != 0)
/* `?wg2ab=<bits>`: 1 no sharpening, 2 fetched albedo -> stored mean, 4 plain
 * world UV, 8 scan slot 0, 16 no slot fades, 32 albedo = stored mean, 64 field
 * fetch at mip 0. */
uniform int uWg2Ab;
#define ABB(b) ((uWg2Ab & (b)) != 0)

// ---- L2.1 cost probe (dev-only; both defaults keep the shipped path) ----
/* `?stageMask=<bits>` + `?flat=<m>` / `__STRAND.costProbe(flat, mask)`: past
 * `uFlatPast` metres of view depth the ground draws the stored-mean FLAT form
 * (no textures, no hex, no triplanar, no slots 3-4, no detail); `uStageMask`
 * re-admits individual stages PAST that line, so `stage - flat` windows price
 * one stage per distance band in ONE boot. Bits: 1 strata, 2 hex, 4 triplanar,
 * 8 layer slots 3-4, 16 texture fetches, 32 micro grain, 64 biome tint,
 * 128 macro terms, 256 under-grass, 512 moss, 1024 far streaks. Inside the line
 * every stage always runs, and flat 0 (any normal URL) means no line at all:
 * the byte-identical shipped path. */
uniform int uStageMask;
uniform float uFlatPast;
/** true where stage `bit` runs: inside the flat line (or with no line), or past
 * it only if `bit` is set in `uStageMask`. */
bool stageAt(float bit, float distM) {
  if (uFlatPast <= 0.0 || distM <= uFlatPast) return true;
  return (uStageMask & int(bit)) != 0;
}

// ---- grass floor (the gaps between blades read as grass) ----
uniform float uGrassGroundTint; // 0 = off: how far grass ground goes to the blade mean
uniform vec2 uLabGround;      // lab only: (blade shade, mix weight at the final albedo); (0,0) = off
uniform float uCanopyAo;        // albedo multiplier under a full grass carpet
uniform float uFloorShadeK;     // sward floor shade: dark floor = canopyAo x this (docs/G9_SEAMLESS_GRASS.md item 2)
uniform float uFloorShadeRamp;  // how fast the shade ramps with blade share x drift
uniform vec2  uFloorShadeBand;  // the shade fades to 0 across (nearM, farM): blade share ~3 % at 40 m
uniform float uTriTopFloor;     // RL11h: share of the top-down scan a steep triplanar face keeps
#if defined(REAL_SWARD) && !defined(KILL_REAL_SWARD)
/* RL1.7 CP1.7: inside a DENSE sward (cover above ~0.6) the floor is the bottom of a volume,
 * not a surface in the open, so it takes one more multiply. Guarded so the live program does
 * not even carry the uniform; `?rk=SWARD` is the arm (docs/realism/R1_light_shadow.md CP1.7). */
uniform float uFloorDark;       // 1 = off (the live value); 0.45 = the real-mode cavity floor
#endif
#if defined(REAL_GROUND) && !defined(KILL_REAL_GROUND)
/* R3 CP3.2 (docs/realism/R3_ground.md): the THATCH FLOOR under the sward. What the eye finds
 * in a gap is last year's dead material, so the floor colour is pulled onto the winning
 * layer's own scan (CP3.1's `meadow_thatch` wins those tiles) and the scan's AO deepens the
 * hollows of its grain. Guarded, exactly like `uFloorDark` above: a live program does not
 * carry the uniform at all, so the shipped frame is byte-identical.
 * `?rk=GROUND` is the attribution arm - this is the FIRST term that define has ever owned
 * (RL3.1 measured it as a dead kill: `GROUND` was listed in `debug/kills.ts` and no shader
 * read `KILL_REAL_GROUND`), so a gap box that reads 0.000 against `?real=1` now means the
 * define never reached this program, and the program log is the place to look. */
uniform vec2 uFloor;            // (thatchMix, floorAoK); (0,0) = off, the live arm
#endif
/* CP2.5c (docs/realism/R2_grass.md): past the blade range the ground IS the canopy, seen
 * from above. NOT guarded by REAL_SWARD: user 09:50 widened the fix to live too ("it
 * happened before realism, an old bug"), so live and real run ONE code path and only the
 * VALUES differ (src/config/grass/standIn.ts). `?tk=STANDIN` compiles the term out.
 * No albedo here: the floor already wears `bladeMeanCol` (lib/meadow.glsl), the mean of
 * these same blades as rendered - a second canopy colour would double-count the light. */
uniform vec2  uStandInLift;     // (liftK = tip/transmission lift, wrap = the blades' half-lambert)
uniform vec3  uStandInTint;     // planner 11:50: per-channel pull toward the blades' rendered hue past the fade
/* RL2.5c-3: and the blades' TEXTURE. Past the blade range the ground loses its detail (the
 * band profile's |lap| falls), and the no-procedural-fragment-noise rule makes the fix a
 * baked tile, not a hash stack: one 256^2 RGBA8 fBm from render/materials/noiseTex.ts, four
 * independent fields in four channels, sampled three times at three scales. 0 = off, and
 * `?tk=MOTT` compiles the lookups out (both modes - the seam the user reported is in live).
 * NOISE_TILE_M mirrors NOISE_TILE_M in noiseTex.ts; a test pins the two together. */
uniform sampler2D uNoiseTex;
uniform float uStandInMott;
const float NOISE_TILE_M = 256.0;
uniform vec2 uMossUnderFade;    // L2.4a moss+under-grass fade (nearM, farM)
uniform float uTurfOn;          // 0 = turf pattern off (`?turf=0`)
uniform vec4 uTurfPhoto;        // turf scan luminance: (slice, tileM, avgLum, enabled)
uniform float uFieldScaleM;     // the blades' drift field cell, metres
uniform float uDryFieldMax;     // the blades' dryness cap
uniform vec2 uFieldDens;        // the blades' drift density range
uniform vec3 uLushColour;       // grass palette (config/grass.ts), linear
uniform vec3 uStrawColour;

// ---- moss as a ground material ----
uniform vec4 uMoss;          // (maskGain, bumpAmp m, lumpM, grainM)
uniform sampler2D uMossTips; // CPU-baked seamless cm tips tile
uniform float uMossTipsInv;  // 1 / tile metres
uniform vec3 uMossDry;       // sRGB dry moss
uniform vec3 uMossWet;       // sRGB wet moss
uniform float uMossRough;
uniform float uMossHollowDark; // albedo multiplier under the moss mask (same as the blades)
uniform vec3 uMossRock;      // splat ids of the rock/gravel homes
uniform float uMossGrass;    // grass_ground id
uniform float uMossSand;     // sand id (never mossed)
uniform float uMossForest;   // forest_floor id
uniform vec4 uMossPhoto;     // moss scan luminance: (slice, tileM, avgLum, enabled)
