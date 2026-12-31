/* grass/bladeUniforms.glsl - every uniform the grass vertex stages read.
 *
 * One declaration per uniform, grouped by the stage that reads it. Values come
 * from src/config/grass.ts through src/render/grass/grassMaterial.ts
 * (kindUniforms); src/render/materials/shaderUniforms.test.ts fails if a name
 * here is missing there (an unset uniform reads 0).
 * Wind (uWindDir/uWindSpeed/uGust/uTime) is declared at the end; cut blend
 * (uCuts), macro field (uMacro, uDryRamp) and moss (lib/moss.glsl) uniforms
 * are declared by their own lib chunks. */

// ---- placement (bladePlace) ----
uniform float uBladesNear;    // tier-0 slot count: sets the R2 jitter scale and the rank
uniform float uPatchM;        // patch edge, metres
uniform vec2 uCamXZ;          // camera XZ this frame (distance + cut blend)
uniform float uFarM;          // this kind's draw distance, metres
// CP2.5c: uRankR0 became uBladeCover.x (lib/bladeCover.glsl), which the ground reads too.
uniform float uRankSMin;      // share floor of the (r0/d)^2 curve
uniform float uTussockShare;  // fraction of slots that are clumped tussocks
uniform float uClumpCellM;    // clump cell edge, metres
uniform float uClumpPull;     // 0..1 how far a tussock moves to its cell centre
uniform float uClumpJitter;   // cell-centre jitter, fraction of the cell
uniform float uClumpEmpty;    // fraction of clump cells with no tussocks
uniform vec2 uClumpSize;      // per-clump spread multiplier range
uniform float uClumpRound;    // 0 = the square cell, 1 = its inscribed disk
uniform vec4 uClumpShape;     // lobe amp, lobe count, bare-field cell m, bare cut

// ---- ground and density (bladeGround) ----
uniform sampler2D uAtlasA;    // 9x9 RGBA16F per patch: rgb = cut heights - iBaseY, a = grass density
uniform sampler2D uAtlasB;    // 9x9 RGBA16F per patch: rgb = ground albedo, a = moss density
uniform vec2 uAtlasScale;     // 1 / atlas size in texels
uniform float uGridN;         // samples per patch edge (9)
uniform float uMinY;          // lowest ground Y that may carry this kind (sea + margin)
uniform float uMinNy;         // lowest ground normal .y (cos of the max slope)
uniform float uDensityScale;  // GUI density multiplier
uniform float uFieldScaleM;   // density/height drift field cell, metres
uniform sampler2D uField;     // baked world field: r = moisture, g = canopy
uniform float uFieldInv;      // 1 / uField's world size
uniform float uCanopyShade;   // sward shade: how deep the canopy over the root sinks the key
uniform vec2 uFieldDens;      // drift field density share range
uniform float uCarpetDensFloor; // min density share kept by the carpet
uniform float uKind;          // 0 = grass blades (atlas A), 1 = moss domes (atlas B)

// ---- height (bladeBaseHeight .. bladeFinalHeight) ----
uniform vec2 uHeightRange;    // tussock blade height range, metres
uniform float uHeightExp;     // height hash exponent (> 1 biases short)
uniform float uHeightExpFar;  // CP2.2c R2: the kind's own exponent, what the far
                              // field uses past uFan3Fade (identity when unarmed)
uniform vec2 uFieldHeight;    // drift field height multiplier range
uniform vec2 uMoistHeight;    // moisture -> height range, from uField.r; (1,1) = off
uniform vec2 uCarpetHeight;   // carpet height multiplier range
uniform vec2 uClumpHeight;    // per-clump tussock height multiplier range
uniform vec3 uTuftHeights;    // height scale of fan 0 / 1 / 2
// tuft fans (`?gTuft=K`, docs/G6_GRASS_POC.md): stem blades per tuft. Only
// declared under the define - the flags-off program is byte-identical to today.
#ifdef G_TUFT
uniform float uTuftFans;      // K: stem fans per slot (the leaf is fan K)
#endif
uniform float uWidthBoostMax; // cap on the sparse-field survivor boost
uniform float uSparseHeightGain; // 0..1 how much of that boost goes to height
uniform float uFadeM;         // edge fade length, metres
uniform vec2 uFormLin;        // d window (m) where the curved shape turns into the far quad
uniform vec2 uFan2Fade;       // d window (m) where fan 2 shrinks out before its tier drops it
uniform vec2 uFan3Fade;       // d window (m) where the 4th fan (moss dome corner) shrinks out
uniform vec2 uClumpRange;     // 2-scale clump field height multiplier range
uniform float uTallStemShare; // fraction of slots that are tall poke-through stems
uniform float uTallStemGain;  // their height multiplier
uniform float uHeightCeil;    // tallest plant allowed, metres
uniform float uSeedStemShare; // fraction of tufts whose fan 0 is a seed stem
uniform float uSeedStemHeight; // seed stem height multiplier
uniform vec2 uLeafLength;     // leaf length, fraction of the stem
uniform sampler2D uForbMask;  // short-sward mask around flowers (1x1 zero = off)
uniform vec3 uForbMaskWin;    // mask window (originX, originZ, sizeM)
uniform float uForbTuck;    // grass height multiplier inside the rosette mask

// ---- rock skirt (docs/G13_HABITAT.md 4 H4b): the ring at a stone ----
uniform sampler2D uSkirtMask; // ring window around stones (1x1 zero = off)
uniform vec3 uSkirtWin;       // window (originX, originZ, sizeM)
uniform float uSkirtRaise;    // EXTRA height at full ring weight (0 = off)
uniform float uSkirtTuck;     // height taken OFF at the stone's foot (0 = off)
uniform float uSkirtLean;     // R2b: tip lean (rad) against the stone at full foot weight
uniform float uSkirtShade;      // R2e: the stone's occlusion ON the blade (0 = off)

// ---- width (bladeWidth) ----
uniform vec2 uWidthRange;     // tussock blade width range, metres
uniform vec2 uCarpetWidth;    // carpet blade width range, metres
uniform float uMinPxWidth;    // screen-space width floor, pixels
uniform float uMinPxScale;    // scale on that floor, all kinds (config/perfLook.ts)
uniform float uRoundScale;    // scale on the across-blade normal roll (config/perfLook.ts)
uniform float uPxPerMetre;    // pixels a 1 m object spans at 1 m depth
uniform float uSeedStemWidth; // seed stem width multiplier
uniform float uLeafWidth;     // leaf width multiplier
uniform float uWidthTallFromM; // height (m) where tall blades start to narrow
uniform float uWidthTallScale; // width multiplier at 2x that height

// ---- leaf frame (bladeLeafFrame) ----
uniform vec2 uLeafRootFrac;   // leaf root, fraction of the stem height
uniform vec2 uLeafLeanDeg;    // leaf lean out of vertical, degrees

// ---- facing and wind (bladeFrame) ----
uniform float uFaceYawBlend;  // 0..1 yaw of edge-on blades toward the viewer
uniform float uSwayRate;      // flutter, rad/s
uniform float uLeanPerMps;    // wind lean per m/s of wind
uniform float uGustLean;      // extra lean from the gust field
uniform float uPhaseJitter;   // per-blade flutter phase spread
uniform float uCurl;          // static curl, fraction of the height

// ---- vertex geometry (bladeVertex) ----
uniform float uTuftR;         // tuft blade root offset from the slot centre, metres
uniform float uTaper;         // width fraction left at the tip (linear part)
uniform float uTipTaperFrom;  // `up` where the width collapses to a point
uniform vec2 uDroopRange;     // tip droop, fraction of the height
uniform vec3 uArch;           // CP2.1 R2: (min, max) tip drop as a fraction of length, + long-blade bias
uniform vec4 uLodge;          // CP2.1 R2: (share, degMin, degMax, length x) of blades lying across
uniform vec4 uWidthProf;      // CP2.2 R2: (bellyAt, rootK, tipFrom, tipK) of the width profile
uniform vec2 uCarpetBend;     // carpet tip reach, fraction of the height
uniform float uClumpLean;     // per-clump static lean at the tip, radians
uniform float uCrossShare;    // fraction of tussock blades with a crossing lean
uniform vec2 uCrossLeanDeg;   // that lean, degrees out of vertical
uniform float uLeafDroop;     // leaf tip drop, fraction of the leaf length
uniform float uGroundNormalMix; // how far the blade normal goes to the ground normal
uniform float uMossGrainScale;  // 1 / moss grain tile, 1/m

// ---- colour (bladeColour) ----
uniform vec3 uLushColour;     // green blade body, linear
uniform vec3 uStrawColour;    // dry blade, linear
uniform vec3 uTipColour;      // lush blade tip (two-tone), linear
uniform float uDryMix;        // fraction of random dead stragglers
uniform float uDryFieldMax;   // cap on the field-driven dryness
uniform float uDryYellowTint; // how far dryness tints green blades toward straw
uniform float uMossHollowDark; // wet-hollow / moss albedo multiplier (same as the ground)
uniform float uClumpHue;      // per-clump hue swing
uniform float uHueCurvGain;   // patch curvature (1/m) -> +-1 hue swing
uniform float uTuftRootDark;  // tussock root value floor
uniform float uCarpetRootDark; // carpet root value floor
uniform float uSeedTipFrom;   // `up` where a seed stem turns straw
uniform vec2 uDryTip;         // dry-tip band (pale fraction of the blade, per-blade spread); shipped (0.25, 0.07) = the old 0.68..0.82 band
uniform float uTonePatchM;    // habitat tone-patch wavelength (m); 0 = off (docs/G13_HABITAT.md 4 H3)
uniform vec4 uToneWarp;       // (warp of the lattice in cells, feather field scale, feather gain, straw strength); grass.ts
uniform vec3 uToneStraw;      // linear colour a dry sward turns toward; (1,1,1) = off
uniform float uGroundPull;    // share of the soil colour in the final blade colour
uniform float uSoilTint;      // how far the soil goes from the scan albedo to meadowBase
uniform float uColourGain;    // this kind's palette gain (moss runs brighter)
// ---- blade look arms (config/grass/bladeDetail.ts) ----
uniform vec2 uSpread;         // (lightness, hue) multipliers on the per-blade swing; (1,1) = off
uniform float uKink;          // sideways mid-height arc of the blade axis, metres; 0 = off

#ifdef NEAR
// ---- NEAR lattice program: a camera window over a fixed world lattice ----
uniform vec2 uWinMin;         // window west/north corner, world XZ
uniform float uW;             // window edge, metres
uniform float uJitterM;       // lattice jitter half-range, metres
uniform sampler2D uNearTile;  // RGBA16F: r = height - uTileBaseY, gb = normal xz, a = density
uniform vec2 uTileOrigin;     // tile west/north corner, world XZ
uniform vec2 uTileUvPerM;     // 1 / tile size, world metres -> uv
uniform float uTileBaseY;     // tile centre height, metres
uniform vec2 uTileHalf;       // half a texel in uv (bilinear centre offset)
#endif

#ifdef REAL_CARDS
// CP2.9a hand-over: uCardCut = (startM, fullM, endM - endFadeM, endM) while the
// atlas is live, (0,0,0,0) until it is (a failed or skipped bake leaves blades
// whole); uBakeYawK is the BAKE's per-blade yaw randomiser, 0 on the live page.
uniform vec4 uCardCut;
uniform float uBakeYawK;
uniform vec2 uClumpAtlasCfg; // zero until the atlas is live: the cut's kill switch
// R2 FIX.1 (config/grass/air.ts): the aerial fade, 0 at eye level, 1 above 30 m of
// ground. One object in U (shared/airFade.ts is its only writer); `?rk=AIR` pins 0.
uniform float uAir;
#endif
uniform vec2 uWindDir;
uniform float uWindSpeed;
uniform float uGust;
uniform float uTime;
// R2 RL2.9c (config/grass/reveal.ts): the arrival window for a patch that just
// streamed in. 0 = off - what a live page and `?rk=REVEAL` get, so live is bit-exact.
uniform float uGrassRevealS;

// 12-27 clump zones + plant groups (grassTypes clumpZone / patchVar).
uniform vec3 uClumpZone;       // scaleM, share mul lo, share mul hi
uniform float uClumpLight;     // per-tuft lightness swing (tussocks only)
uniform vec4 uPatchVar;        // scaleM, light swing, height swing, hue swing
/** Smooth 0..1 noise of ~scaleM on a domain rotated 37 deg, so the value-noise
 * lattice never lines up with the world axes (no rows). CPU twin: rotNoise in
 * world/scatter/grassBlade.ts. */
float grassRotNoise(vec2 xz, float scaleM, float seed) {
  vec2 q = xz / max(scaleM, 0.05);
  return grassClump(vec2(q.x * 0.8 - q.y * 0.6, q.x * 0.6 + q.y * 0.8) + seed);
}
