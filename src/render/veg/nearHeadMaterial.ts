/* nearHeadMaterial.ts - the ShaderMaterial for the real-geometry near daisy
 * head: forbHead.vert.glsl + forbHead.frag.glsl over the FORB material's own
 * uniform bag.
 * Purpose: the mesh replaces the forb head card within a few metres, so it must
 *   wear the SAME sun, sky, fog, wind, dry field and head colours as the card -
 *   not a copy of them. The bag is therefore passed in by reference (the forb
 *   material's `uniforms` object) and spread, exactly as forbMaterial.ts spreads
 *   the global bundle U.
 * Inputs: the forb material's uniforms, NEAR_HEAD_V1 (window, proportions,
 *   shade, the ray's own width curve and tip cut - the card's uDaisyJ.z notch is
 *   deliberately NOT shared: the 11-07 review showed why).
 * Outputs: one material; nearHeadSystem.ts writes uActive, uDbgHead and uMinY.
 * Invariants: every LIGHTING/world uniform is the forb bag by reference - a key,
 *   sky or fog edit in the debug panel reaches both draws at once. The head's own
 *   colours are the mesh palette from NEAR_HEAD_V1 (sampled from reference/daisy/),
 *   deliberately NOT the card's painted ones;
 *   DoubleSide (a drooping tip shows its underside) + depth write ON,
 *   transparent OFF (the hand-over is a bayer discard, the blades' contract).
 * How to change safely: new numbers go to config/forbNearHead.ts, then the
 *   builder here and the shader declaration. */
import { hzDefines } from '../../lod/horizonRule';
import { realShadowDefines } from '../shared/realShadowDefines';
import * as THREE from 'three';
import { resolveGlsl } from '../shared/glslIncludes';
import { NEAR_HEAD_V1 } from '../../config/forbNearHead';
import type { NearHeadConfig } from '../../config/forbNearHeadTypes';
import vertSrc from '../../shaders/forbHead.vert.glsl?raw';
import fragSrc from '../../shaders/forbHead.frag.glsl?raw';
import capsVertSrc from '../../shaders/forbCaps.vert.glsl?raw';
import capsFragSrc from '../../shaders/forbCaps.frag.glsl?raw';
import dandVertSrc from '../../shaders/forbHeadDandelion.vert.glsl?raw';
import dandFragSrc from '../../shaders/forbHeadDandelion.frag.glsl?raw';
import { NEAR_HEAD_DANDELION_V1 } from '../../config/forbNearHeadDandelion';
import type { NearHeadDandelionConfig } from '../../config/forbNearHeadDandelionTypes';
import { GOLDEN_ANGLE } from './nearHeadDandelionGeometry';

const VERT = resolveGlsl(vertSrc);
const FRAG = resolveGlsl(fragSrc);
const CAPS_VERT = resolveGlsl(capsVertSrc);
const CAPS_FRAG = resolveGlsl(capsFragSrc);
const DAND_VERT = resolveGlsl(dandVertSrc);
const DAND_FRAG = resolveGlsl(dandFragSrc);

const v4 = (a: number, b: number, c: number, d: number): { value: THREE.Vector4 } => ({
  value: new THREE.Vector4(a, b, c, d)
});

/* The config packed into the head's uniforms. Every u* the two forbHead shaders
 * declare MUST be here: the forb bag is spread in first, and a name it does not
 * carry (uPetalC, uBullet, ...) would silently arrive as (0,0,0,0) - which for
 * uPetalC deletes the whole upper ray layer. */

/** the SHAPE: dome, rays, the two parts under the disc, the tip cut */
function shapeUniforms(c: NearHeadConfig): Record<string, THREE.IUniform> {
  return {
    // the cross-dissolve band with the card head
    uFade: { value: new THREE.Vector2(c.fadeFromM, c.fadeToM) },
    uDome: v4(c.domeRadiusFrac, c.domeLiftFrac, c.discFloretsAcross, c.domeSides),
    uPetalA: v4(c.petalsLower, c.petalsUpper, c.petalRootFrac, c.petalLengthFrac),
    uPetalB: v4(c.petalArcFrac, c.petalDroopFrac, c.petalWidthFrac, c.lowerDropFrac),
    // the ray's leaf-shaped width curve (mirrors petalWidthProfile exactly)
    uPetalW: v4(c.petalRootWidth, c.petalRootPinchT, c.petalWideT, c.petalTipTaper),
    /* The per-ray variation and the upper layer's size. */
    uPetalC: v4(c.petalYawJitterRad, c.lengthJitter, c.droopJitter, c.upperScale),
    // the two parts under the disc (collar cone, calyx cup)
    uCollar: v4(c.collarInnerFrac, c.collarOuterFrac, c.collarZInFrac, c.collarZOutFrac),
    uCalyx: v4(c.calyxTopFrac, c.calyxStemFrac, c.calyxTopZFrac, c.calyxStemZFrac),
    uCalyxBracts: { value: c.calyxBracts },
    // .x/.y shape the strap here (roll, curl); .z/.w paint it (grooves, tip)
    uPetalD: v4(c.petalRollJitterRad, c.petalCurlFrac, c.petalGrooves, c.petalTipRoundFrac),
    uShingle: { value: c.petalShingleFrac },
    /* RANDOM PITCH about the root (degrees) and the two fold depths: what makes
     * the crown a tangle of straps instead of one plane of identical droops. */
    uPetalE: v4(c.petalPitchMinDeg, c.petalPitchMaxDeg, c.petalFoldFrac, c.petalFoldMaxFrac),
    // the edge wave along the length, and the share of rays that fold hard
    uPetalF: { value: new THREE.Vector2(c.petalWaveFrac, c.petalFoldMoreShare) },
    /* The disc's superellipse exponent, and the ring of REAL bullets on its rim
     * (count, height, lean window about the base lean). */
    uDomeSuperP: { value: c.domeSuperP },
    uBullet: v4(c.bulletRimCount, c.bulletRimSizeFrac, c.bulletRimLeanRad, c.bulletRimBaseRad),
    // the cap's own cast shade on the rays nearest it (dark, reach in ray lengths)
    uDomeCast: { value: new THREE.Vector2(c.domeCastDark, c.domeCastReach) },
    uBulletNormalK: { value: c.bulletNormalK },
    uUpperLift: { value: c.upperLiftFrac },
    // the mesh's own tip cut: share, depth (the card keeps uDaisyJ.z)
    uPetalNotch: { value: new THREE.Vector2(c.petalNotchShare, c.petalNotchDepth) },
    uPetalAmbNeutral: { value: c.petalAmbientNeutral },
    uPetalKeyNeutral: { value: c.petalKeyNeutral },
    uPetalFoldShade: {
      value: new THREE.Vector2(c.petalFoldShade, c.petalFoldWidthFrac)
    },
    uPetalRidgeAlb: { value: c.petalRidgeAlb },
    uPetalGrain: { value: c.petalGrain },
    uBulletRelief: { value: new THREE.Vector4(...c.bulletRelief) },
    uDomeBase: { value: new THREE.Vector2(c.domeBaseDark, c.domeBaseReach) }
  };
}

/** the PAINT: the mesh's own sampled palette and its shading terms */
function paintUniforms(c: NearHeadConfig): Record<string, THREE.IUniform> {
  return {
    uShadeJit: { value: c.shadeJitter },
    uNearShade: v4(c.lowerDark, c.outerDark, c.edgeDark, c.contactDark),
    uNearPetal: { value: new THREE.Vector3(...c.petalLit) },
    uNearPetalShade: { value: new THREE.Vector3(...c.petalShade) },
    /* The cap wears the two golds the config sampled: the lit top of a bullet,
     * and the deep gold of the gap between two of them, which is also the cap's
     * shadow side and its base ring. */
    uNearDisc: { value: new THREE.Vector3(...c.bulletTop) },
    uNearDiscShade: { value: new THREE.Vector3(...c.bulletGap) },
    uNearDiscMean: { value: new THREE.Vector3(...c.discFarMean) },
    uNearDiscShadeAmt: { value: c.discSunShade },
    uNearCollar: { value: new THREE.Vector3(...c.collarOlive) },
    uNearCalyx: { value: new THREE.Vector3(...c.calyxGreen) },
    /* A neighbour's cast shadow on a ray: the cool grey sampled from the photos,
     * at this share of the ray's own brightness; and the grey-green tint where a
     * ray leaves the receptacle. */
    uNearNeighbour: { value: new THREE.Vector3(...c.neighbourShade) },
    uNearNeighbourAmt: { value: c.neighbourDark },
    uNearRootTint: { value: new THREE.Vector3(...c.petalRootTint) },
    // a little warm gain through a thin ray floret when the sun is behind it
    uNearTrans: { value: c.petalTrans }
  };
}

export function createNearHeadMaterial(
  forbUniforms: Record<string, THREE.IUniform>
): THREE.ShaderMaterial {
  const c = NEAR_HEAD_V1;
  return new THREE.ShaderMaterial({
    name: 'forbHeadNear', defines: { ...realShadowDefines(), ...hzDefines() }, // CP1.6: the heads receive the sun's shadow
    vertexShader: VERT,
    fragmentShader: FRAG,
    side: THREE.DoubleSide,
    /* the ray's round tip is an alpha-to-coverage cut (forbHead.frag.glsl): the
     * shipped MSAA resolves it to a smooth silhouette, where a discard left
     * stair-steps. The material stays opaque - no blend, depth write on. */
    alphaToCoverage: true,
    uniforms: {
      ...forbUniforms,
      ...shapeUniforms(c),
      ...paintUniforms(c),
      // armed flag x AGL fade, written per frame by the system
      uActive: { value: 0 },
      // the sea foot and the ?nhDbg=1 probe, written by the system
      uMinY: { value: 0 },
      uDbgHead: { value: 0 }
    } as unknown as Record<string, THREE.IUniform>
  });
}

/* The dome's own REAL floret caps ride their OWN instanced mesh, so their
 * uniforms are their own small set: the same bag (sun, sky, fog, wind) by
 * reference, the cap shape/fade, the disc's two golds and the two shape numbers
 * the vertex shader needs to sit a cap on the dome. */
export function createNearHeadCapsMaterial(
  forbUniforms: Record<string, THREE.IUniform>
): THREE.ShaderMaterial {
  const c = NEAR_HEAD_V1;
  return new THREE.ShaderMaterial({
    name: 'forbHeadCaps', defines: { ...realShadowDefines(), ...hzDefines() }, // CP1.6: the heads receive the sun's shadow
    vertexShader: CAPS_VERT,
    fragmentShader: CAPS_FRAG,
    // a cap is a closed bump, but its foot is sunk into the disc: let the
    // fragment shader flip the normal on the far side rather than lose faces
    side: THREE.DoubleSide,
    uniforms: {
      ...forbUniforms,
      uCap: v4(c.domeBulletCount, c.domeBulletRadiusFrac, c.domeBulletHeightK, c.domeBulletGrowK),
      uCapFade: {
        value: new THREE.Vector4(
          c.domeBulletNearM,
          c.domeBulletFadeM,
          c.domeBulletLeanRad,
          c.domeBulletSinkFrac
        )
      },
      uDome: v4(c.domeRadiusFrac, c.domeLiftFrac, c.discFloretsAcross, c.domeSides),
      uDomeSuperP: { value: c.domeSuperP },
      uNearDisc: { value: new THREE.Vector3(...c.bulletTop) },
      uNearDiscShade: { value: new THREE.Vector3(...c.bulletGap) },
      uActive: { value: 0 },
      uMinY: { value: 0 }
    } as unknown as Record<string, THREE.IUniform>
  });
}

/** The dandelion's own colours and paint numbers, kept out of the material's
 * literal so neither reads as a wall of data. THREE silently ZEROES a uniform the
 * bag does not carry, so a uniform a shader declares must be added here too. */
function dandelionPaintUniforms(
  c: NearHeadDandelionConfig
): Record<string, THREE.IUniform> {
  return {
    uCentreGold: { value: new THREE.Vector3(...c.centreGold) },
    uMidGold: { value: new THREE.Vector3(...c.midGold) },
    uRimGold: { value: new THREE.Vector3(...c.rimGold) },
    uGapOrange: { value: new THREE.Vector3(...c.gapOrange) },
    uThreadTip: { value: new THREE.Vector3(...c.threadTip) },
    // round 3 item 7: where a thread's dark orange anther starts
    uThreadTipT: { value: c.threadTipT },
    /* round 5 "Bracts": a new aKind in the SAME instanced draw - the inner cup and
     * the curled-down outer ring - so the plant stays one draw call. */
    uBract: v4(c.bracts, c.bractInner, c.bractFootR, c.bractFootZ),
    uBractB: v4(c.bractInnerTipR, c.bractInnerTipZ, c.bractOuterTipR, c.bractOuterTipZ),
    uBractC: v4(c.bractInnerWidth, c.bractOuterWidth, c.bractBulge, c.bractBrownFrom),
    uBractGreen: { value: new THREE.Vector3(...c.bractGreen) },
    uBractBrown: { value: new THREE.Vector3(...c.bractBrown) },
    uBractBrownHalf: { value: c.bractBrownHalf },
    // round 5 item b: the knot's length jitter and the body top's cell mosaic
    uKnotLenJit: { value: c.knotLenJitter },
    uBodyGold: { value: new THREE.Vector3(...c.bodyGold) },
    uShadeTint: { value: new THREE.Vector2(c.shadeTintR, c.shadeTintG) },
    // round 5 item d: the underside's pull towards midGold
    uUnder: { value: c.undersideGold }
  };
}

/* The dandelion's REAL pompom wears the same shared bag (sun, sky, fog, wind) by
 * reference, its own envelope/receptacle/arch numbers (docs/G12_REFERENCE_PASS.md
 * "Dandelion: rebuild the strap layout": one spiral, no zones), and its OWN fade
 * window: the band where it hands over to the far parasol in forb.frag.glsl,
 * which is this species' distance, not the daisy's card window. */
export function createNearHeadDandelionMaterial(
  forbUniforms: Record<string, THREE.IUniform>,
  c: NearHeadDandelionConfig = NEAR_HEAD_DANDELION_V1
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'forbHeadDandelionNear', defines: { ...realShadowDefines(), ...hzDefines() }, // CP1.6: the heads receive the sun's shadow
    vertexShader: DAND_VERT,
    fragmentShader: DAND_FRAG,
    // a hanging strap shows its underside; the fragment side flips the normal
    side: THREE.DoubleSide,
    /* the square-cut toothed tip is an alpha-to-coverage cut (forbHeadDandelion
     * .frag.glsl): the shipped MSAA resolves the teeth into a clean edge, where
     * a discard left stair-steps. The material stays opaque - depth write on. */
    alphaToCoverage: true,
    uniforms: {
      ...forbUniforms,
      uCount: v4(c.straps, c.threads, 0, 0),
      uEnv: v4(c.envelopeRxy, c.envelopeRz, c.envelopeZ0, c.phiMaxDeg),
      // the spiral's density law and how far the knot sinks into the dome
      uPow: { value: c.uPow },
      uKnotSink: { value: c.knotSink },
      // the receptacle the feet sit on: radius, base z, dome height, foot law
      uRec: v4(c.receptacleR, c.receptacleZ, c.receptacleH, c.footPow),
      // the three-stop width curve on u, and the foot's share of it
      uWidth: v4(c.widthPole, c.widthMid, c.widthRim, c.rootK),
      // round 3 item 2: the knot's own law (slot count, foot, tip radii / top, arch,
      // one width, tip taper)
      uKnot: v4(c.knotStraps, c.knotFootR, c.knotTipR0, c.knotTipR1),
      uKnotB: v4(c.knotTopZ, c.knotBulge, c.knotWidth, c.tipTaper),
      uBulge: v4(c.bulgeRim, c.bulgePole, c.knotU, c.gutter),
      uThread: v4(c.threadLengthFrac, c.threadPhiMaxDeg, c.threadFootK, c.threadFootSink),
      // .w: the club - the thread tip's share of its root's width
      uShape: v4(c.threadWidthFrac, c.threadBulge, GOLDEN_ANGLE, c.threadWidthEndK),
      // round 3 item 7: the thread's hook, as a share of its own length
      uThreadHook: { value: c.threadHook },
      uJit: v4(c.yawJitterRad, c.tipPhiJitterDeg, c.tipRadiusJitter, c.bulgeJitter),
      // round 3 items 3 and 5: the tip jitter's growth, and the waist's extra roll
      uJitB: v4(c.tipJitLo, c.rollMidExtra, c.rollBandLo, c.rollBandHi),
      uRoll: { value: c.rollJitterRad },
      // the per-strap brightness spread (item 1)
      uShadeJit: { value: c.shadeJitter },
      uBody: v4(c.bodyRadiusFrac, c.bodyLiftFrac, c.bodyTaperFrac, c.bodyDepthFrac),
      uBodyBase: { value: c.bodyBaseFrac },
      // this species' own colours, the bracts and the round-5 paint numbers
      ...dandelionPaintUniforms(c),
      uPaint: v4(c.rootShadeT, c.ridges, c.ridgeAlbedo, c.shadeFloor),
      // round 3: the ridge in the NORMAL, the AA floor of the tip cut, the tip's
      // lift, and how the body is painted
      uPaintB: v4(c.ridgeNormal, c.tipAaMinFrac, c.tipLift, c.bodyPaint),
      // edge darkening and the per-strap hue pull (item 1), .w the ambient gain
      uEdge: v4(c.edgeDark, c.edgeFrom, c.strapHueShift, c.ambGain),
      uTip: { value: new THREE.Vector3(c.tipTeeth, c.tipToothDepthFrac, c.tipCornerDepthFrac) },
      // round 3 item 1 / round 4 item 3: grade (sat, gain) + additive linear blue
      // floor, and petal translucency
      uGrade: { value: new THREE.Vector4(c.gradeSat, c.gradeGain, c.gradeBlueFloor, c.gradeGreenCut) },
      uTrans: { value: c.transK },
      // the hand-over band with the far parasol, this species' own distances
      uFade: { value: new THREE.Vector2(c.fadeFromM, c.fadeToM) },
      // armed flag x AGL fade, the sea foot and the ?nhDbg=1 probe
      uActive: { value: 0 },
      uMinY: { value: 0 },
      uDbgHead: { value: 0 }
    } as unknown as Record<string, THREE.IUniform>
  });
}
