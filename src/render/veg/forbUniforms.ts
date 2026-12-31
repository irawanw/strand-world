/* forbUniforms.ts - the forb material's own uniforms, grouped by what they
 * shape: plant geometry (per species) and colour/shade.
 * Purpose: the forb draw shares the global bundle `U` (see
 * shared/uniforms.ts); everything else is a named FORBS_V1 number, split
 * here so a geometry change and a colour change are separate, small diffs.
 * Inputs: FORBS_V1 (species geometry, plant sizes, sway, colour, shade) and
 * SPLAT_V1/GRASS_V1 for the dry field the ground and blades also wear.
 * Outputs: fresh uniform objects per call (one material in practice; tests
 * get isolation).
 * Invariants: the species vector3 slots pack (dandelion, daisy, yarrow) in (3 =
 * poppy borrows the yarrow's component; see the POPPY note in forbShapeUniforms) in
 * the SAME order as vSpecies / the packed aSeed in forbSystem; the uMacro /
 * uDryRamp values are the SAME config rows lib/macro.glsl and the grass
 * materials use - a flower must wilt on the same line as the sward under it.
 * How to change safely: a new uniform goes in config/forbs.ts (or, for a head
 * number, config/forbHeads.ts) first, then the matching builder here and the
 * shader declaration; never hard-code a number in the shader (the debug panel
 * edits the config twin). */
import * as THREE from 'three';
import { FORBS_V1 } from '../../config/forbs';
import { NEAR_HEAD_DANDELION_V1 } from '../../config/forbNearHeadDandelion';
import { NEAR_HEAD_POPPY_V1 } from '../../config/forbNearHeadPoppy';
import { SPLAT_V1 } from '../../config/splat';
import { GRASS_V1 } from '../../config/grass';
import { PLUME_V1 } from '../../config/grass/plume';
import { uMacroBakeM, uMacroTex, uMacroTexCfg } from '../materials/macroTexture';

const v3 = (...a: [number, number, number]): { value: THREE.Vector3 } => ({
  value: new THREE.Vector3(...a)
});

/** One packed vec4 of head-pattern numbers (config/forbHeads.ts head.daisy). */
const v4 = (a: number, b: number, c: number, d: number): { value: THREE.Vector4 } => ({
  value: new THREE.Vector4(a, b, c, d)
});

const v2 = (a: number, b: number): { value: THREE.Vector2 } => ({
  value: new THREE.Vector2(a, b)
});

/** Leaf width and lay are PER SPECIES - yarrow stands up, dandelion lies
 * flat; lean + curve likewise: dandelions stand nearly straight, daisy and
 * yarrow lean and curve. Pack order: (dandelion, daisy, yarrow). */
/* The dandelion's FAR head card (forb.frag.glsl): the parasol's rim drop and the
 * share of colour its underside keeps, plus the ray crown.
 *   uDandRay3 = (aa where the rays start closing, aa where they are gone,
 *     solid centre radius, rays per head) - card uv.
 *   uDandRay4 = (near tip, far tip, per-ray brightness spread, angular keep).
 * Split out of forbShapeUniforms, which had outgrown its length cap. */
function dandelionRayUniforms(d: (typeof FORBS_V1)['head']['dandelion']) {
  return {
    uDandParasol: { value: new THREE.Vector2(d.parasolDrop, d.underShade) },
    uDandRay3: {
      value: new THREE.Vector4(d.rayFadeFromAa, d.rayFadeToAa, d.raySolidR, d.rayCount)
    },
    uDandRay4: {
      value: new THREE.Vector4(d.rayTipMinFrac, d.rayTipMaxFrac, d.rayShadeVar, d.rayKeepFrac)
    }
  };
}

/* The dandelion's CARVED leaf edge (round 6 job 2): six vec4s of shape numbers that
 * live in the species table (config/forbs.ts, species dandelion.leafCarve*) and are
 * read only by the dandelion branch of leafAlbedo in forb.frag.glsl. The other two
 * species never look at these. */
function dandelionLeafUniforms(d: {
  readonly leafCarveA: readonly number[];
  readonly leafCarveB: readonly number[];
  readonly leafCarveC: readonly number[];
  readonly leafCarveD: readonly number[];
  readonly leafCarveE: readonly number[];
  readonly leafCarveF: readonly number[];
}) {
  const vec4 = (a: readonly number[]): { value: THREE.Vector4 } => ({
    value: new THREE.Vector4(a[0]!, a[1]!, a[2]!, a[3]!)
  });
  return {
    uDandCarveA: vec4(d.leafCarveA),
    uDandCarveB: vec4(d.leafCarveB),
    uDandCarveC: vec4(d.leafCarveC),
    uDandCarveD: vec4(d.leafCarveD),
    uDandCarveE: vec4(d.leafCarveE),
    uDandCarveF: vec4(d.leafCarveF)
  };
}

/** The POPPY far card (species 3, docs/G13_HABITAT.md 7): one red disc, one dark
 * dot. Both albedos are the near mesh's own numbers, so a red measured off a field
 * plate and the same red off the near mesh are the same number by construction.
 * Species 3 has no slot in the packed vec3 species uniforms: speciesPick() hands any
 * sp >= 1.5 the THIRD component, so a poppy wears the yarrow's leaf and stem FORM -
 * what the far card can show at 3 m anyway - and nBunch is overridden in the vertex
 * shader so a poppy draws one head card, not a corymb. */
export function poppyCardUniforms() {
  const c = NEAR_HEAD_POPPY_V1;
  return {
    uPoppyCard: v4(c.cardDotR, c.cardLobe, c.cardAA, 0),
    uPoppyPetal: v3(c.petalSunCol[0], c.petalSunCol[1], c.petalSunCol[2]),
    uPoppyDotCol: v3(c.stamenCol[0], c.stamenCol[1], c.stamenCol[2])
  };
}

/* GRASS PLUME (R2 CP2.7, docs/realism/R2_grass.md): every number is
 * config/grass/plume.ts PLUME_V1. uPlumeA = (cardW m, cardH m, swayK, spare) is
 * read by forb.vert.glsl's head branch; uPlumeB = (farM, transmit) by
 * forb.frag.glsl's. The CARD TEXTURE and its painted mean are not here: the
 * boot bake publishes them into the shared bundle U (uPlumeCard, uPlumeMean),
 * which this material already spreads. */
export function plumeUniforms() {
  const p = PLUME_V1;
  return {
    uPlumeA: v4(p.cardWM, p.cardHM, p.swayK, 0),
    uPlumeB: v2(p.farM, p.transmit)
  };
}

export function forbShapeUniforms() {
  const c = FORBS_V1;
  const s = c.species;
  const rng = (r: readonly number[]): number => r[1]! - r[0]!;
  return {
    uLeafWidth3: v3(s.dandelion.leafWidthFrac, s.daisy.leafWidthFrac, s.yarrow.leafWidthFrac),
    // round 6 job 2: only the dandelion's runcinate edge needs the full-width envelope
    uLeafFlat3: v3(s.dandelion.leafFlat, s.daisy.leafFlat, s.yarrow.leafFlat),
    /* round 7 hand-over: the card's dandelion head runs the SAME grade chunk as the
     * near-geometry head, so it takes the SAME four numbers from the SAME config
     * object (config/forbNearHeadDandelion.ts) that nearHeadMaterial.ts fills. */
    uCardBlueExtra: { value: NEAR_HEAD_DANDELION_V1.cardGradeBlueExtra },
    uGrade: v4(
      NEAR_HEAD_DANDELION_V1.gradeSat,
      NEAR_HEAD_DANDELION_V1.gradeGain,
      NEAR_HEAD_DANDELION_V1.gradeBlueFloor,
      NEAR_HEAD_DANDELION_V1.gradeGreenCut
    ),
    // round 6 job 3: the dandelion's own sage; the others keep the shared colour
    uDandLeafCol: v3(
      s.dandelion.leafCol[0]!,
      s.dandelion.leafCol[1]!,
      s.dandelion.leafCol[2]!
    ),
    // the dandelion's carved edge; the other species never read these
    ...dandelionLeafUniforms(s.dandelion),
    uLeafTiltR3: v3(s.dandelion.leafTiltRad[0], s.daisy.leafTiltRad[0], s.yarrow.leafTiltRad[0]),
    uLeafTiltT3: v3(s.dandelion.leafTiltRad[1], s.daisy.leafTiltRad[1], s.yarrow.leafTiltRad[1]),
    uStemWidth3: v3(c.plant.stemWidthM.dandelion, c.plant.stemWidthM.daisy, c.plant.stemWidthM.yarrow),
    uStemRingFrac: { value: c.plant.stemRingFrac },
    uStemRound3: v3(s.dandelion.stemRound, s.daisy.stemRound, s.yarrow.stemRound), // round 6 item 7
    uStemAmb: { value: c.plant.stemAmb },
    uStemLeanMin3: v3(s.dandelion.stemLeanRad[0], s.daisy.stemLeanRad[0], s.yarrow.stemLeanRad[0]),
    uStemLeanRng3: v3(rng(s.dandelion.stemLeanRad), rng(s.daisy.stemLeanRad), rng(s.yarrow.stemLeanRad)),
    uStemCurve3: v3(s.dandelion.stemCurveRad, s.daisy.stemCurveRad, s.yarrow.stemCurveRad),
    // the head card's world orientation (config/forbHeads.ts)
    uHeadNodRad: { value: c.head.nodRad },
    uHeadTiltMin3: v3(c.head.tiltMinRad.dandelion, c.head.tiltMinRad.daisy, c.head.tiltMinRad.yarrow),
    uHeadTiltMax3: v3(c.head.tiltMaxRad.dandelion, c.head.tiltMaxRad.daisy, c.head.tiltMaxRad.yarrow),
    uHeadTiltSpreadRad: { value: c.head.spreadRad },
    /* head lighting: the translucent-petal diffuse floor and the edge-on shade
     * band that keeps an edge-on card from drawing a bright dashed streak. */
    uHeadDiffuseFloor: { value: c.head.diffuseFloor },
    uHeadEdgeShade: { value: c.head.edgeShade },
    uHeadEdgeFrom: { value: c.head.edgeFrom },
    /* head cards: the template maximum (geometry.headQuads) the shader divides
     * aIdx by, and the per-species count of LIVE cards (uBunches3). */
    uHeadQuads: { value: c.geometry.headQuads },
    uBunches3: v3(c.head.bunches.dandelion, c.head.bunches.daisy, c.head.bunches.yarrow),
    /* the corymb LAYOUT (vertex side, forb.vert.glsl): centre spread, golden
     * angle, one bunch's card radius, and the depth step along the head
     * normal; plus the per-bunch extra tilt. */
    uYarrowLayout: v4(c.head.yarrow.corymbSpread, c.head.yarrow.corymbGoldenRad,
      c.head.yarrow.bunchRadiusFrac, c.head.yarrow.bunchDepthFrac),
    uYarrowTiltJitRad: { value: c.head.yarrow.bunchTiltJitRad },
    /* the corymb dome: how far the outer bunches droop below the middle one */
    uYarrowDome: { value: c.head.yarrow.domeFrac },
    /* how far a bunch's face tips outward with its spiral radius (the dome) */
    uYarrowDomeTilt: { value: c.head.yarrow.domeTiltRatio },
    /* the dandelion ray crown and parasol (forb.frag.glsl): dandelionRayUniforms */
    ...dandelionRayUniforms(c.head.dandelion),
    uSway: { value: new THREE.Vector2(c.sway.perMps, c.sway.rateRadPerS) },
    /* the per-plant RESPONSE to the one wind field, keyed by plantKey():
     * amplitude, rate, bend-direction spread (rad), stem-height spread */
    uPlantJit: { value: new THREE.Vector4(c.sway.ampJit, c.sway.rateJit, c.sway.dirJitRad, c.sway.stemHeightJit) },
  };
}

/* The head-pattern parameter types, inferred from the config object so a new
 * head field needs no second declaration (docs/CODE_RULES.md 4a). */
type ForbColourCfg = typeof FORBS_V1.colour;
type ForbDaisyCfg = typeof FORBS_V1.head.daisy;
type ForbYarrowCfg = typeof FORBS_V1.head.yarrow;

/* The DAISY head's colours and its nine packed pattern vectors, in the order
 * forb/daisy.glsl reads them (A petals, B length/strap profile, C width and
 * shade, D crease/bend/fade/disc, E florets, F dome and junction, G the back
 * ring's length and the per-petal shade spread, H the fake dome and the gold
 * ring, I the petal root shade, J the ridges and grey-blue). */
function daisyColourUniforms(d: ForbDaisyCfg, colour: ForbColourCfg) {
  return {
    uDaisyPetal: v3(...colour.daisyPetal),
    uDaisyDisc: v3(...colour.daisyDisc),
    uDaisyA: v4(d.petalCount, d.backOffsetSteps, d.petalInner, d.petalHalfWidth),
    uDaisyB: v4(d.strapFrac, d.petalLenMin, d.petalLenVar, d.petalAngleJitRad),
    uDaisyC: v4(d.petalWidthJit, d.backShade, d.backShadowWidth, d.petalCrease),
    uDaisyD: v4(d.petalCreaseFrac, d.petalTipBend, d.fadeHalfWidths, d.discShare),
    uDaisyE: v4(d.floretPitch, d.floretGoldenRad, d.floretJitter, d.floretEdgeDark),
    uDaisyF: v4(d.discDome, d.junctionWidth, d.junctionDark, d.discRimStart),
    uDaisyG: v4(d.backLengthMul, d.petalShadeVar, d.floretFadePitches, d.floretMeanDark),
    uDaisyMeanMix: { value: d.meanMix },
    uDaisyDiscRim: v3(...d.discRim),
    /* the fake dome and the gold-orange ring (H: domeLight, ringMix, ringFrom,
     * ringTo) and the petal root shade (I: rootDark, rootFall). */
    uDaisyH: v4(d.domeLight, d.ringMix, d.ringFromFrac, d.ringToFrac),
    uDaisyI: { value: new THREE.Vector2(d.petalRootDark, d.petalRootFall) },
    uDaisyRing: v3(...d.ringColour),
    /* the petal ridges and grey-blue shade (J: petalCool, petalRidges,
     * tipNotch, discSunShade) and the shade's own colour. */
    uDaisyJ: v4(d.petalCool, d.petalRidges, d.tipNotch, d.discSunShade),
    uDaisyPetalShade: v3(...colour.daisyPetalShade),
    /* CARD-ONLY petal shade: read inside forb/daisy.glsl alone (round 7). */
    uDaisyCard: v4(d.cardCoolMul, d.cardRootMul, d.cardShadeVarMul, 1.0),
  };
}

/* The YARROW bunch pattern: A the floret grid and the lace hole, B the eye and
 * the far fade, C the dome. The bunch LAYOUT numbers (spread, golden angle,
 * radius, depth, tilt) are vertex-side in forb.vert.glsl and ride uYarrowLayout. */
function yarrowColourUniforms(y: ForbYarrowCfg, colour: ForbColourCfg) {
  return {
    uYarrow: v3(...colour.yarrow),
    uYarrowGold: v3(...colour.yarrowGold),
    uYarrowA: v4(y.domeSoftFrom, y.gapDark, y.rimDark, y.edgeJitter),
    uYarrowB: v4(y.upBias, y.toneJit, y.centreWarm, 0),
    uYarrowC: v4(y.bunchDome, 0, 0, 0)
  };
}

/** The plant colours, the head patterns, the dry-field swing and the
 * root/tip shading. */
export function forbColourUniforms() {
  const c = FORBS_V1;
  const r = SPLAT_V1.render;
  const d = c.head.daisy;
  const y = c.head.yarrow;
  return {
    uLeafCol: v3(...c.colour.leaf),
    uHeadCol: v3(...c.colour.head),
    // the dandelion head pattern (forb.frag.glsl)
    uDandRay: v3(...c.colour.dandRay),
    uDandCore: v3(...c.colour.dandCore),
    /* the dandelion ray crown shading: (seam half-width in gap units, seam depth,
     * how far the centre sits below the ray colour, the ray width curve).
     * forb.frag.glsl. */
    uDandRay5: {
      value: new THREE.Vector4(
        c.head.dandelion.rayGapWidth,
        c.head.dandelion.rayGapDark,
        c.head.dandelion.coreDeep,
        c.head.dandelion.rayThinPow
      )
    },
    ...daisyColourUniforms(d, c.colour),
    ...yarrowColourUniforms(y, c.colour),
    uStemCol: v3(...c.colour.stem),
    uDandStemCol: v3(...c.colour.dandelionStem),
    uColourJit: { value: c.plant.colourJitter },
    uDryMix: { value: c.colour.dryMix },
    uHeadDryMul: { value: c.colour.headDryMul },
    // lib/macro.glsl's dry field: the SAME swing/period the ground and the
    // blades wear, or a flower wilts on a different line than the sward.
    uMacro: v3(r.macroSwing, r.macroPeriodM, r.macroPeriod2M),
    uDryRamp: { value: new THREE.Vector2(...GRASS_V1.dryRamp) },
    // Boot bake of that field (macroTexture.ts singletons, shared by identity)
    uMacroTex,
    uMacroTexCfg,
    uMacroBakeM,
    uRootShade: { value: c.shade.rootShade },
    uTipShade: { value: c.shade.tipShade },
    uRootAo: { value: c.shade.rootAo },
    uTranslucency: { value: c.colour.translucency }
  };
}
