/* grassMaterial.ts - the grass ShaderMaterials: blade, turf, moss (+ near).
 * Purpose: blades and moss tufts are the same geometry drawn by the same
 *   shader - only numbers differ (size, wind, colour gain, which atlas channel
 *   carries the density) - so this builds exactly two ShaderMaterials that share
 *   every per-frame uniform BY REFERENCE: one write per frame updates both. The
 *   moss material adds the `MOSS` define, which is the one stage-level branch: it
 *   compiles a second program variant that carries the borrowed ground grain, and
 *   leaves the blade variant without that varying or that fetch.
 * Inputs: the two atlas textures from render/grass/grassAtlas.ts, CUTS_UNIFORM for
 *   the cut-blend constants, GRASS_V1 for every per-kind number.
 * Outputs: `grass`/`moss` materials and `u`, the live shared bag the grass
 *   system writes each frame (camera, time, wind, screen scale, density).
 * Invariants: uniform names must match shaders/grass.*.glsl exactly; the atlas
 *   textures are shared objects, not copies (a second upload of a 320-block
 *   atlas would be a per-frame stall); `uKind` is the only branch in the vertex
 *   shader, so the two materials cannot drift apart in shape. PV-b2's moss grain
 *   fetch reads the terrain's own albedo array through the SHARED `U.uMatAlbedo`
 *   object (the material library writes that object when the pack lands), so a
 *   tuft and the ground under it can never sample different packs.
 * How to change safely: a new per-frame knob goes in `shared` below; anything
 *   that differs between kinds goes in grassKindUniforms.ts (by stage). Both
 *   materials are DoubleSide because a blade is a one-sided ribbon seen from
 *   both sides, and opaque because the far edge dissolves by discard. */
import { realShadowDefines } from '../shared/realShadowDefines';
import * as THREE from 'three';
import { resolveGlsl } from '../shared/glslIncludes';
import { U } from '../shared/uniforms';
import type { SharedUniforms } from '../shared/uniformTypes';
import { GRASS_V1, type GrassKindTuning, type NearBoost } from '../../config/grass';
import { GRASS_REVEAL_V1 } from '../../config/grass/reveal';
import { BLADE_LOOK_OFF, type BladeCrease, type BladeLook } from '../../config/grass/bladeDetail';
import { MATERIAL_SLICE_IDS } from '../../config/materialVariants';
import type { GrassAtlas } from './grassAtlas';
import { kindUniforms, macroUniforms } from './grassKindUniforms';
import { tintUniforms } from './grassTint';
import vertSrc from '../../shaders/grass.vert.glsl?raw';
import fragSrc from '../../shaders/grass.frag.glsl?raw';
import { CUTS_UNIFORM } from '../terrain/cutsUniform';
import { killDefines, GRASS_KILLS } from '../../debug/kills';
import { habitatGrass } from '../../config/habitatLab';
import { habitatClumpArmed, habitatTrailArmed } from '../../config/habitat/materialBridge';
import { REAL_V1, horizonCompiled } from '../../config/realism';
import { GRASS_STRIP_OFF } from '../../config/realismGrass';
import { realDefines, realGroupArmed, realKilled } from '../shared/realDefines';
import { lightUniforms } from './grassLight';
import { STRIP_FADE_K } from '../../config/realismGrassFootprint'; // RL2.13 strip contrast fade

const VERT = resolveGlsl(vertSrc);
const FRAG = resolveGlsl(fragSrc);

/* The realism defines the sward compiles, BOTH arms (far/moss and NEAR share the two shader
 * sources): CP1.6's shadow receive and CP1.9s's sky-visibility ambient. One object, built the
 * same way scatterMaterial.ts builds its own, so the two programs cannot drift apart on a
 * define - and a define that differs between them would be two programs per kind. */
/* Not spread from grassDefines.json: that file is the WebGPU build-time variant (real-mode
 * defaults only). Spreading it here would compile real terms into every WebGL page, live
 * included, and ignore the default kill list. */
const REAL_GRASS_DEFS = {
  ...realShadowDefines(),
  // RL2.1 CP2.1: the blade shape (arch + lodge). `?rk=SHAPE` takes the define away AND
  // the values back to GRASS_SHAPE_OFF, so the A/B is one query key.
  // RL2.2e: the tangent normal is its OWN switch inside the shape group, so the
  // two can be priced apart. RL2.2e then priced them: the normal is FREE (ABAB on
  // a quiet box, mean -0.009 ms over a 0.489 ms spread) and the shape group's c1
  // millisecond is the arch/lodge geometry, not this term - so it ships ON.
  ...realDefines({
    HORIZON: horizonCompiled(),
    GRASS_SHAPE: realGroupArmed('SHAPE'),
    GRASS_TNORMAL: realGroupArmed('SHAPE') && realGroupArmed('TNORMAL')
      && REAL_V1.grass.shape.tangentNormal,
    // CP2.4: the blade's baked albedo strip. The same CPU-side key that decides
    // whether the boot bake runs also decides whether anything READS it, so
    // `?rk=STRIP` is one-query A/B and the OFF variant carries no fetch at all.
    GRASS_STRIP: realGroupArmed('STRIP'),
    GRASS_TINT: realGroupArmed('TINT') && REAL_V1.grass.color.tintK > 0,  // RL2.4b olive (user 09:40); ?rk=TINT = the pre-olive green
    CARDS: realGroupArmed('CARDS') && REAL_V1.grass.cards.enabled, // RL2.9a: card hand-over; same key as bake + card pass
    SPEC: realGroupArmed('SPEC') // RL2.13: the transmission + sheen group; ?rk=SPEC
  })
};

/** The uniforms both kinds read, written once per frame by the grass system. */
export interface GrassShared {
  /** This frame's camera world XZ: the terrain's own value, so a blade and the
   * ground under it agree on the LOD cut. */
  uCamXZ: { value: THREE.Vector2 };
  uTime: { value: number };
  /** F1: the walked path, shared with the ground's own uniform objects so the
   * blade kill reads the same path the dirt is painted with. */
  uTrailCount: { value: number };
  uTrailSeg: { value: THREE.Vector4[] };
  uTrailHalfAB: { value: THREE.Vector2[] };
  uTrailWidth: { value: THREE.Vector3 };
  uTrailGrass: { value: THREE.Vector2 };
  uWindDir: { value: THREE.Vector2 };
  uWindSpeed: { value: number };
  uGust: { value: number };
  /** the baked moisture/canopy field - the SAME uniform object as
   * fieldLibrary's U.uField; grass.vert's moss-patch cull reads it. */
  uField: { value: THREE.Texture };
  /** Pixels a 1 m object spans at 1 m depth: the screen-space width floor. */
  uPxPerMetre: { value: number };
  /** 1/atlas size in texels. */
  uAtlasScale: { value: THREE.Vector2 };
  uAtlasA: { value: THREE.Texture };
  uAtlasB: { value: THREE.Texture };
  uCuts: { value: THREE.Vector4 };
  /** The GUI's density multiplier (1 = the tuning's own numbers). */
  uDensityScale: { value: number };
  /** The ground's own macro colour field (lib/macro.glsl), which the blade palette
   * reads: (swing, longPeriodM, shortPeriodM) and the dry ramp - the same SPLAT_V1/
   * GRASS_V1 rows createGroundUniforms uses, so ground and blades start identical. */
  uMacro: { value: THREE.Vector3 };
  uDryRamp: { value: THREE.Vector2 };
  /** Boot bake of the macro field (macroTexture.ts singletons): the blade
   * palette samples it once the bake exists; 0 keeps the compute path. */
  uMacroTex: { value: THREE.Texture };
  uMacroTexCfg: { value: THREE.Vector2 };
  uMacroBakeM: { value: number };
  /** The tuft fan: how far each fan blade stands off the slot centre,
   * and the height scale of fan blade 0/1/2. */
  uTuftR: { value: number };
  uTuftHeights: { value: THREE.Vector3 };
  /* Moss grain: the tuft borrows the GRAIN of one ground slice. `uMossGrain` is the
   * switch (0 until the pack resolves the slice), `uMossSlice` the array layer,
   * `uMossGrainNorm` 1/that slice's measured mean (detail only, never brightness),
   * `uMossGrainScale` 1/tile in metres. The blade material carries these and ignores
   * them: three.js skips uniforms the program does not use. */
  uMossGrain: { value: number };
  uMossSlice: { value: number };
  uMossGrainNorm: { value: THREE.Vector3 };
  uMossGrainScale: { value: number };
  /** tuft fans `?gTuft=K`: stem fans per tuft (0 = the FAN ladder in
   * grassLayout). Read only under the G_TUFT define. */
  uTuftFans: { value: number };
  /** sward shade `?gShade=1`: canopy shade depth + in-sward AO floor. Read only
   * under the G_SHADE define. */
  uCanopyShade: { value: number };
  uDensDark: { value: number };
  /** RL2.9c (config/grass/reveal.ts): seconds a streamed patch ramps its keep gate in; 0 = off. */
  uGrassRevealS: { value: number };
}

export type GrassUniforms = SharedUniforms &
  GrassShared & Record<string, { value: unknown }>;

export interface GrassMaterialSet {
  grass: THREE.ShaderMaterial;
  /** the inner-ring turf (same blade program, its own kind tuning). */
  turf: THREE.ShaderMaterial;
  moss: THREE.ShaderMaterial;
  u: GrassShared;
  /** WebGPU only: the generated NEAR program and its own uniform bag, so the
   *  existing nearGrassSystem can run on the TSL backend 1:1. */
  near?: THREE.ShaderMaterial;
  nearU?: GrassShared;
  dispose(): void;
}

/** The optional arm flags BOTH material builders read: tuft fans, the
 * gLod/gShade arms, and the gNear/gTone vectors (null/absent = the
 * vertex-shader identity). Grouped so the blade and near builders share one
 * signature instead of repeating the same five defaults. */
export interface GrassArms {
  tuftK?: number;
  lodOn?: boolean;
  shadeOn?: boolean;
  nearBoostV?: NearBoost | null;
  tonePullK?: readonly [number, number, number] | null;
  /** `?gCrease=1`: the dark crease on the blade axis (config/grass/bladeDetail.ts) */
  creaseK?: BladeCrease | null;
  /** the `?gSpread/gBack/gVein/gKink/gHair` look arms, already resolved to
   * uniform values (config/grass/bladeDetail.ts); BLADE_LOOK_OFF = today. */
  look?: BladeLook;
}

/* arm `?gNear=1`: the near-band boost (config/grass/nearBoost.ts) as the
 * (heightK, widthK, taperNearM, taperFarM) vector plus the straw kill; OFF =
 * (1,1,0,1) and strawKill 0 - the vertex-shader identity (smoothstep(0,1,d)=1,
 * mix(1,1,1)=1) and the palette unchanged. Only the BLADE and NEAR materials
 * ever get the arm vector; moss/turf stay identity. */
function nearBoostUniforms(nb: NearBoost | null) {
  return {
    uNearBoost: {
      value: nb
        ? new THREE.Vector4(nb.heightK, nb.widthK, nb.taperNearM, nb.taperFarM)
        : new THREE.Vector4(1, 1, 0, 1)
    },
    uNearStraw: { value: nb ? nb.strawKill : 0 },
    uEdgeWidthK: { value: nb ? nb.edgeWidthK : 0 }
  };
}
/* arm `?gTone=1`: the blade albedo pull (config/grass/tone.ts); OFF = (1,1,1),
 * the identity. Spread into EVERY blade/moss/near material - a declared
 * uniform the material never sets reads (0,0,0) and would black the kind. */
function toneUniforms(pullK: readonly [number, number, number] | null) {
  return { uTonePull: { value: pullK ? new THREE.Vector3(pullK[0], pullK[1], pullK[2]) : new THREE.Vector3(1, 1, 1) } };
}
/* The blade-detail arms (config/grass/bladeDetail.ts) as uniforms: the crease
 * (halfWidth, dark, minPx), the per-blade tone spread (lightK, hueK), the
 * backlight lobe (pow, gain, tipShare), the veins (ridges, tilt), the kink
 * reach in metres and the hairline rule (px, fade). OFF values are each term's
 * identity, so the flags-off build is bit-for-bit today's. Spread into every
 * blade/moss/near material - a uniform it never sets reads garbage on MOSS. */
function detailUniforms(k: BladeCrease | null, look: BladeLook) {
  return {
    uCrease: { value: k ? new THREE.Vector3(k.halfWidth, k.dark, k.minPx) : new THREE.Vector3(0, 0, 0) },
    uSpread: { value: new THREE.Vector2(look.lightK, look.hueK) },
    uBack: { value: new THREE.Vector3(look.backPow, look.backGain, look.backTip) },
    uVein: { value: new THREE.Vector2(look.veinRidges, look.veinAmp) },
    uKink: { value: look.kinkM },
    uHair: { value: new THREE.Vector2(look.hairPx, look.hairFade) }
  };
}

/* CP2.4 R2: the blade's baked albedo strip, as uniforms. Spread into EVERY
 * blade/moss/near material like the detail bag above - a declared uniform the
 * material never sets reads garbage, and on the MOSS path that garbage is a leaf
 * texture. `uBladeStrip` is the SHARED uniform OBJECT from shared/uniforms, so the
 * boot bake handing its render target to `U.uBladeStrip.value` reaches every
 * material with no rebuild; until then the stand-in is the identity texel.
 * `uStripK` = (strength, tip-brown darkening, root-yellow gain, spare): unarmed
 * (`?rk=STRIP`) or live, strength is 0, every term collapses to its identity. */
function stripUniforms() {
  const strip = realGroupArmed('STRIP') ? REAL_V1.grass.strip : GRASS_STRIP_OFF;
  return {
    uBladeStrip: U.uBladeStrip,
    uStripMean: U.uStripMean, uStripFade: { value: STRIP_FADE_K }, // RL2.13 fade
    uStripK: { value: new THREE.Vector4(strip.strength, strip.tipBrownK, strip.rootYellowK, 0) },
    uTipBrown: { value: new THREE.Color(...strip.tipBrown) },
    uRootYellow: { value: new THREE.Color(...strip.rootYellow) },
    ...tintUniforms() // RL2.4b: the olive hue rides with the strip (same blade albedo stage)
  };
}

/** RL1.7 CP1.7 - the two sward-shade depths, named once for BOTH material bags. Real mode:
 * `densDark` (the SWARD group) deepens the in-sward AO; `canopyUnderShadow` scales the STATIC
 * canopy field wherever the cascades shade the blades (they carry the real crowns' shadow).
 * Not gated on SWARD (a default kill): the field is material noise, not tree placement, and
 * its live 0.85 blacked open meadow it calls forest. Uniform VALUES, no define. */
const LIVE_CANOPY_SHADE = 0.85;
const LIVE_DENS_DARK = 0.35;
function swardShade(): { canopy: number; dens: number } {
  const s = REAL_V1.grass.light.cavity;
  const cast = realGroupArmed('SHADOW') && !realKilled('VEGSHADOW');
  return { canopy: LIVE_CANOPY_SHADE * (cast ? s.canopyUnderShadow : 1),
    dens: realGroupArmed('SWARD') ? s.densDark : LIVE_DENS_DARK };
}

/** The uniforms both kinds read, written once per frame by the grass system.
 * Extracted so the material builder stays one screen. */
export function sharedUniforms(atlas: GrassAtlas, tuftK: number): GrassShared {
  const sw = swardShade();
  return {
    uCamXZ: { value: new THREE.Vector2() },
    uTime: U.uTime,
    uWindDir: U.uWindDir,
    uWindSpeed: U.uWindSpeed,
    uGust: U.uGust,
    uPxPerMetre: { value: 1000 },
    uAtlasScale: { value: new THREE.Vector2(1 / atlas.width, 1 / atlas.height) },
    uAtlasA: { value: atlas.texA },
    uAtlasB: { value: atlas.texB },
    uCuts: { value: CUTS_UNIFORM },
    uDensityScale: { value: 1 },
    /* RL2.9c (config/grass/reveal.ts): arrival window; 0 on live and `?rk=REVEAL`. */
    uGrassRevealS: { value: realGroupArmed('REVEAL') ? GRASS_REVEAL_V1.revealS : 0 },
    ...(macroUniforms() as Pick<GrassShared, 'uMacro' | 'uDryRamp' | 'uMacroTex' | 'uMacroTexCfg' | 'uMacroBakeM'>),
    // must SHARE the object with fieldLibrary's U.uField: a separate one is
    // never bound, and ANGLE then drops the whole grass draw silently
    /* F1 (planner 05:58): the trail uniforms MUST be the ground's own objects, not
     * copies - an unbound uniform makes ANGLE drop the whole grass draw silently. */
    uTrailCount: U.uTrailCount,
    uTrailSeg: U.uTrailSeg,
    uTrailHalfAB: U.uTrailHalfAB,
    uTrailWidth: U.uTrailWidth,
    uTrailGrass: U.uTrailGrass,
    uField: U.uField,
    uTuftR: { value: habitatGrass().tuftBladeR },
    uTuftHeights: { value: new THREE.Vector3(...GRASS_V1.tuftHeights) },
    /* Pack order (config/materialVariants): variant slices `v_<asset>` come
     * after the eight rule layers; -1 (no slice) keeps the switch at 0. */
    uMossGrain: { value: 0 },
    uMossSlice: { value: MATERIAL_SLICE_IDS.indexOf(`v_${GRASS_V1.moss.grainAsset}`) },
    uMossGrainNorm: { value: new THREE.Vector3(1, 1, 1) },
    uMossGrainScale: { value: 1 / Math.max(0.05, GRASS_V1.moss.grainTileM) },
    /* stem fans per tuft (G_TUFT only; moss never gets the define). */
    uTuftFans: { value: tuftK },
    /* sward shade (G_SHADE only): canopy shade + in-sward AO floor. CP1.7: both come from
     * `swardShade()`, so the two material bags can no longer disagree. */
    uCanopyShade: { value: sw.canopy },
    uDensDark: { value: sw.dens }
  };
}

/** ONE uniform bag for both backends. W0b found that a second, partial bag left
 *  near-boost / tone / detail / strip / light uniforms at 0 on WebGPU, which
 *  produced NaN blades. Add a knob here, never in the material factories. */
export function grassUniformBag(
  atlas: GrassAtlas, kind: GrassKindTuning, isMoss: boolean,
  arms: GrassArms, bladeKind: GrassKindTuning,
  shared?: GrassShared
): Record<string, THREE.IUniform> {
  const { tuftK = 0, nearBoostV = null, tonePullK = null, creaseK = null, look = BLADE_LOOK_OFF } = arms;
  return {
    ...kindUniforms(kind, isMoss),
    ...(shared ?? sharedUniforms(atlas, tuftK)),
    ...nearBoostUniforms(kind === bladeKind ? nearBoostV : null),
    ...toneUniforms(tonePullK),
    ...detailUniforms(creaseK, look),
    ...stripUniforms(),
    ...lightUniforms(look)
  } as unknown as Record<string, THREE.IUniform>;
}

export function createGrassMaterials(
  atlas: GrassAtlas,
  arms: GrassArms = {},
  bladeKind: GrassKindTuning = habitatGrass().grass
): GrassMaterialSet {
  const { tuftK = 0, lodOn = false, shadeOn = false,
    nearBoostV: _nearBoostV = null, tonePullK: _tonePullK = null,
    creaseK: _creaseK = null, look: _look = BLADE_LOOK_OFF } = arms;
  const shared = sharedUniforms(atlas, tuftK);
  const build = (kind: GrassKindTuning, isMoss: boolean): THREE.ShaderMaterial =>
    new THREE.ShaderMaterial({
      // a readable name becomes three's program.name, so the link census
      // (linkCensus.ts) says WHICH material re-linked, not `ShaderMaterial`.
      name: isMoss ? 'grass.moss' : 'grass.blade',
      vertexShader: VERT,
      fragmentShader: FRAG,
      // The tuft's borrowed grain is the only branch that
      // has to exist at compile time: `MOSS` pulls in the uv varying and the one
      // albedo-array fetch, so a blade never pays for either.
      defines: {
      ...REAL_GRASS_DEFS, // CP1.6 shadow receive + CP1.9s sky visibility
        ...killDefines('gk', GRASS_KILLS), // dev-only `?gk=` cost arms (debug/kills.ts)
        ...(isMoss ? { MOSS: '' } : {}),
        ...(habitatTrailArmed() ? { HABITAT_TRAIL: '' } : {}),
        ...(habitatClumpArmed() ? { HABITAT_CLUMP: '' } : {}),
        ...(tuftK > 0 && !isMoss ? { G_TUFT: '' } : {}),
        // row-snap LOD (`?gLod=1`): moss stubs are 2-row already, skip it.
        ...(lodOn && !isMoss ? { G_LOD: '' } : {}),
        ...(shadeOn && !isMoss ? { G_SHADE: '' } : {})
      },
      side: THREE.DoubleSide,
      uniforms: grassUniformBag(atlas, kind, isMoss, arms, bladeKind, shared)
    });
  return {
    grass: build(bladeKind, false),
    moss: build(GRASS_V1.moss, true),
    turf: build(GRASS_V1.turf, false),
    u: shared,
    dispose() {
      this.grass.dispose();
      this.moss.dispose();
      this.turf.dispose();
    }
  };
}

/* the WRAPPED NEAR LATTICE material. Same VERT/FRAG
 * with define NEAR (the branch lives in grass.vert.glsl and replaces placement
 * and ground sampling); NO atlas - the near program never references it, so
 * three simply never binds those uniforms. Its own uCamXZ/uPxPerMetre objects:
 * nearGrassSystem writes them per frame; everything shared (time, wind, field,
 * lighting) arrives through the `...U` spread in `kindUniforms` by reference. */
export function createNearMaterial(arms: GrassArms = {}): THREE.ShaderMaterial {
  const { tuftK = 0, lodOn = false, shadeOn = false, nearBoostV = null, tonePullK = null, creaseK = null, look = BLADE_LOOK_OFF } = arms;
  const win = GRASS_V1.nearWindow;
  return new THREE.ShaderMaterial({
    // a readable name for the link census (linkCensus.ts).
    name: 'grass.near',
    vertexShader: VERT,
    fragmentShader: FRAG,
    defines: {
      ...REAL_GRASS_DEFS, // CP1.6 shadow receive + CP1.9s sky visibility
      ...killDefines('gk', GRASS_KILLS),
      NEAR: '',
      ...(tuftK > 0 ? { G_TUFT: '' } : {}),
      ...(habitatTrailArmed() ? { HABITAT_TRAIL: '' } : {}),
      ...(habitatClumpArmed() ? { HABITAT_CLUMP: '' } : {}),
      ...(lodOn ? { G_LOD: '' } : {}),
      ...(shadeOn ? { G_SHADE: '' } : {})
    },
    side: THREE.DoubleSide,
    uniforms: {
      ...kindUniforms(habitatGrass().near, false),
      // the near tier reads the moisture field too (uMoistHeight in bladeHeight):
      // it must SHARE fieldLibrary's object, or ANGLE drops the draw (see above).
      uField: U.uField,
      uCamXZ: { value: new THREE.Vector2() },
      uWinMin: { value: new THREE.Vector2() },
      uW: { value: win.windowM },
      uJitterM: { value: win.jitterM },
      uNearTile: { value: null as THREE.Texture | null },
      uTileOrigin: { value: new THREE.Vector2() },
      uTileUvPerM: { value: new THREE.Vector2(1 / win.tileM, 1 / win.tileM) },
      uTileBaseY: { value: 0 },
      uTileHalf: { value: new THREE.Vector2(0.5 / win.tileN, 0.5 / win.tileN) },
      // uTuftHeights weights every fan's height ("height *= dot(...)") and
      // uTuftR fans the blades off the slot - both unconditional in the VERT,
      // so the NEAR program needs them (three leaves a missing uniform at 0,
      // which would collapse every blade to zero height).
      uTuftR: { value: GRASS_V1.tuftBladeR },
      uTuftHeights: { value: new THREE.Vector3(...GRASS_V1.tuftHeights) },
      uTuftFans: { value: tuftK },
      ...macroUniforms(),
      // CP1.7: the SAME pair as the shared bag, from one function, so the near lattice can
      // never shade its sward differently from the field it wraps.
      uCanopyShade: { value: swardShade().canopy },
      uDensDark: { value: swardShade().dens },
      // `?gNear=1`: the <8 m band lives HERE - the arm vector, or the identity
      ...nearBoostUniforms(nearBoostV),
      ...toneUniforms(tonePullK),
      ...detailUniforms(creaseK, look),
        ...stripUniforms()
    } as unknown as Record<string, THREE.IUniform>
  });
}
