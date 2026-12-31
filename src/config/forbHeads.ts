/* forbHeads.ts - the SHAPE and PAINT numbers of a forb head card: the daisy
 * petal rings, the dandelion ray crown, the yarrow corymb, and the head light
 * that fakes depth on a flat card. Read by `render/veg/forbUniforms.ts`, which
 * packs these into uniforms, and drawn by `shaders/forb.frag.glsl` /
 * `shaders/forb.vert.glsl`; nothing here reaches the CPU scatter.
 *
 * Inputs: none (pure data). Outputs: FORB_HEADS_V1, spread into FORBS_V1.head
 * by `config/forbs.ts`, so `FORBS_V1.head.daisy.petalCount` still reads.
 *
 * Invariants: every number that moves the picture is a field here - a shader
 * literal for a look value is a rule break (docs/CODE_RULES.md 4a). Ratios are
 * fractions of the head card radius (the card spans -1..1) unless the comment
 * says otherwise. `bunches` and `tilt*Rad` are per-species triples and must
 * keep all three keys.
 *
 * How to change safely: change the field, shoot the flower cameras
 * (`tools/golden_cams_lab45.json` for the heads, `golden_cams_f4.json` for the
 * field), and add a row to docs/TUNING.md if the field is new. The file may not
 * pass 400 lines; if it does, split by species. */

export const FORB_HEADS_V1 = {
  /** how far a head card turns to face the camera, radians. Up = heads track
   * you as you walk (a "sticker" look); 0 = the card
   * keeps a fixed world tilt. Unit: radians. Safe 0-0.9. forb.vert.glsl. */
  nodRad: 0,
  /* Least tilt of the head disc from vertical, PER SPECIES, radians. Ref 09
   * (side view): a daisy is a nearly flat disc tipped 20-40 deg, so from the
   * side it reads as a 2:1 to 3:1 ellipse instead of a painted plate.
   * YARROW sits near LEVEL: 0 = the disc faces a level eye, so the mass reads
   * full - tipped 0.5-1.0 (flatter) a corymb VANISHES at eye height, because
   * the tilt is FROM VERTICAL. Unit: rad, 0-1.2. */
  tiltMinRad: { dandelion: 0.05, daisy: 0.15, yarrow: 0.0 },
  /** Most tilt of the head disc from vertical, per species, radians. Up = more
   * edge-on heads. Unit: radians. Safe >= min, <= 1.4. forb.vert (uHeadTiltMax3).
   * The tilt is FROM VERTICAL, so a bigger number tips the disc AWAY from an
   * eye-height sight line: a flatter disc reads MORE edge-on at 1.7 m, which is
   * why the shipped range stays low (0.15-0.45 for the daisy). */
  tiltMaxRad: { dandelion: 0.3, daisy: 0.45, yarrow: 0.2 },
  /* ---- head LIGHTING ----
   * Petals are translucent: light enters the petal, scatters inside it and
   * leaves again, so a head turned away from the sun keeps its colour. Plain
   * half-lambert does not model that - it drops to the hemisphere ambient,
   * which is SKY BLUE, and a tilted daisy went slate (#6F7A8A on the plate).
   * The floor is the share of full diffuse a head keeps at N.L = 0. */
  /** diffuse floor of a head, multiplier of the lit diffuse term. Up = a
   * tilted head goes brighter overall; down = it takes the sky's blue.
   * Measured on the side plate: 0 gave |R-B| = 34 sRGB on a tilted head,
   * 0.6 keeps it neutral. Unit: multiplier. Safe 0-1. forb.frag.glsl. */
  diffuseFloor: 0.6,
  /** a flat card seen near edge-on is a line of petal edges, every one of
   * them in the shade of its neighbour - the ref-06 side view shows a THIN
   * DARK band there, not a bright one. Without this the eye-level plate gets
   * bright dashed streaks wherever a card's plane passes through the eye.
   * Up = an edge-on head stays lit; down = it reads as a dark sliver.
   * Unit: multiplier of the head's lit colour. Safe 0.2-1. forb.frag.glsl. */
  edgeShade: 0.45,
  /** how close to edge-on (1 - |N.V|) that shade starts. Up = it bites on
   * heads you can still see face-on (flattens the mass). Unit: ratio.
   * Safe 0.5-1. forb.frag.glsl. */
  edgeFrom: 0.86,
  /** random spread of the lean AZIMUTH around the sunward anchor, radians
   * (full width, centred). 6.28 = the heads face every direction equally
   * often (ref 09); lower = one clump leans sunward together.
   * Unit: radians. Safe 0-6.28. forb.vert.glsl. */
  spreadRad: 6.283,
  /* Head CARDS per stem, per species (geometry.headQuads is the template
   * maximum): daisy one card, DANDELION the 4 sectors of its parasol, yarrow a
   * corymb of bunch cards; spare slots collapse to zero area. Unit: cards.
   * Safe 1-headQuads. forb.vert.glsl. */
  bunches: { dandelion: 4, daisy: 1, yarrow: 5 },
  /* DANDELION parasol (ref 09: "a shallow parasol, not a plate - rays fan down
   * from a raised centre to a ragged fringe"). The 4 head slots are the 4
   * sectors of a shallow pyramid: apex above the stem tip, rim dropped. */
  dandelion: {
    /** rim drop below the apex, fraction of the head radius (the apex rises half
     * that over the stem tip); 0 = the old flat card. forb.vert uDandParasol.x. */
    parasolDrop: 0.3,
    /** share of its colour the UNDERSIDE keeps, tinted a shade greener (a shaded
     * calyx, never grey-blue). Unit: multiplier. Safe 0.3-1. forb.frag. */
    underShade: 0.65,
    /* RAYS (ref fab_mountain_meadow_06 crop x1010-1125 y655-755): a crown of
     * separate ray florets around a deep gold centre; the ray index drives the
     * tip AND the shade. Card uv: the card spans -1..1, so aa ~ 2/head px. */
    /** pixel footprint (card uv) where the rays start to close. Up = rays
     * survive on smaller heads; too low and a far head shimmers. Unit: card uv
     * of one pixel (a head N px wide has aa ~ 2/N). Safe 0.02-0.3 (< to).
     * forb.frag.glsl (uDandRay3.x). */
    rayFadeFromAa: 0.14,
    /** footprint where the rays are gone and the head is a plain disc again -
     * 0.28 is a ~7 px head, so the fade always finishes before the rays could
     * alias. Up = rays die while still readable. Unit: card uv of one pixel.
     * Safe > rayFadeFromAa, <= 0.5. forb.frag.glsl (uDandRay3.y). */
    rayFadeToAa: 0.28,
    /** radius of the solid gold centre, fraction of the card radius; its edge
     * is ragged per ray (+-0.05). Up = a bigger plain disc and shorter rays.
     * Unit: ratio of the card radius. Safe 0.2-0.6 (< rayTipMinFrac).
     * forb.frag.glsl (uDandRay3.z). */
    raySolidR: 0.4,
    /** ray florets per head (sectors of the disc). ONE sector index drives that
     * ray's tip AND its brightness, so a long ray is a bright ray. Up = a finer
     * fringe; past ~36 it out-resolves the pixels and reads as a painted wheel.
     * Unit: count. Safe 12-48. forb.frag.glsl (uDandRay3.w). */
    rayCount: 24,
    /** shortest ray tip, fraction of the card radius. Up = the head fills out.
     * Unit: ratio of the card radius. Safe 0.5-0.95 (< rayTipMaxFrac).
     * forb.frag.glsl (uDandRay4.x). */
    rayTipMinFrac: 0.72,
    /** longest ray tip, fraction of the card radius. Keep under 1 so the card
     * never cuts a tip. Up = a raggeder fringe. Unit: ratio. Safe >
     * rayTipMinFrac, < 1. forb.frag.glsl (uDandRay4.y). */
    rayTipMaxFrac: 0.98,
    /** per-ray brightness spread (full width). Up = a scorched, patchy crown;
     * 0 = a flat disc again. Unit: multiplier. Safe 0-0.5.
     * forb.frag.glsl (uDandRay4.z). */
    rayShadeVar: 0.15,
    /** share of its sector a ray keeps at its own tip. 1 = the ray closes to a
     * strand at the tip; 0 = the disc is solid out to the tips. Up = deeper
     * gaps between rays. Unit: ratio. Safe 0-1. forb.frag.glsl (uDandRay4.w). */
    rayKeepFrac: 1.0,
    /** how fast a ray narrows along its length: it keeps
     * `(1 - rayKeepFrac * t^this)` of its sector at t of its own length. 1 is a
     * needle from root to tip (the head reads as a seed clock); 2.2 is a broad
     * strap that tapers over its last third. Up = the taper moves to the tip.
     * Unit: exponent. Safe 1-4. forb.frag.glsl (uDandRay5.w). */
    rayThinPow: 2.2,
    /** width of the dark seam between neighbouring rays, fraction of the
     * sector, drawn on the solid centre only. Up = the rays separate across the
     * centre. Unit: ratio. Safe 0-0.6. forb.frag.glsl (uDandRay5.x). */
    rayGapWidth: 0.3,
    /** how far that seam darkens the centre colour. Up = a dark ring of gaps;
     * 0 = a flat centre. Unit: multiplier. Safe 0-0.8.
     * forb.frag.glsl (uDandRay5.y). */
    rayGapDark: 0.35,
    /** how far the centre sits below the ray colour. Down to 0.12 and the
     * centre washes out to the same lemon as the rays. Up = a deep gold-brown
     * eye. Unit: multiplier of the core colour. Safe 0-0.6.
     * forb.frag.glsl (uDandRay5.z). */
    coreDeep: 0.3
  },
  daisy: {
    /** petals in the FRONT ring. Up = a denser fringe, thinner straps.
     * Unit: count. Safe 8-24 (ref 06 counts ~13-21). forb.frag.glsl. */
    petalCount: 17,
    /** azimuth offset of the BACK ring, in steps of the front ring (0.5 = between
     * two front petals). Up = the back petals peek through wider. Safe 0-1. */
    backOffsetSteps: 0.5,
    /** where a strap starts, fraction of the card radius. Up = shorter
     * petals with a wider bare ring around the disc. Unit: ratio. Safe
     * 0-0.5 (below discShare). forb.frag.glsl. */
    petalInner: 0.3,
    /** widest half-width of one strap, fraction of the card radius. The ref's
     * straps nearly touch at the middle of their length and only part near the
     * tips, so the gaps read as seams, not as a cog. Unit: ratio. Safe 0.05-0.2.
     * forb.frag.glsl. */
    petalHalfWidth: 0.13,
    /** where the round cap starts, fraction of the petal length. Ref 06's
     * petals are broad STRAPS: nearly constant width to this point, then a
     * circular cap (half-width = w*sqrt(1-u^2)), not a pointed spindle. Up =
     * a longer parallel part and a smaller tip. Unit: ratio. Safe 0.4-0.95.
     * forb.frag.glsl. */
    strapFrac: 0.78,
    /** shortest petal tip, fraction of the card radius. Up = the head fills out. */
    petalLenMin: 0.88,
    /** per-petal tip-length jitter range, fraction of the card radius. Up = a
     * ragged, uneven fringe. Unit: ratio. Safe 0-0.3. forb.frag.glsl. */
    petalLenVar: 0.11,
    /** per-petal angle jitter, radians (full width). Up = no two petals parallel,
     * the wheel breaks up. Unit: radians. Safe 0-0.2. forb.frag.glsl. */
    petalAngleJitRad: 0.045,
    /** per-petal width jitter, fraction of petalHalfWidth. Up = some petals fat,
     * some thin, like a real head. Unit: ratio. Safe 0-0.8. forb.frag.glsl. */
    petalWidthJit: 0.30,
    /** tip length of the BACK ring, fraction of the front ring's. Below 1 so
     * the front petals part at the rim and dark gaps show there (ref 06).
     * Unit: ratio. Safe 0.4-1. forb.frag.glsl. */
    backLengthMul: 0.80,
    /** per-petal brightness spread: some straps read darker, as if tilted
     * away from the sun, which is what keeps a one-card head from looking
     * like a flat plate. Unit: multiplier (full width). Safe 0-0.6.
     * forb.frag.glsl (uDaisyG.y). */
    petalShadeVar: 0.16,
    /** albedo of a back petal in the front ring's shade. Up = the back ring
     * is as bright as the front and the head flattens. Unit: multiplier.
     * Safe 0.3-1. forb.frag.glsl. */
    backShade: 0.55,
    /** how far that shade reaches, in petal half-widths from the front
     * petal's edge. Up = a wide dark collar under each front petal. Unit:
     * half-widths. Safe 0-2. forb.frag.glsl. */
    backShadowWidth: 0.45,
    /** darkness of the crease on the petal axis. Up = each petal folds.
     * Unit: multiplier of the petal colour. Safe 0-0.5. forb.frag.glsl. */
    petalCrease: 0.12,
    /** width of that crease, in half-widths of the petal. Up = a broad
     * shaded underside instead of a spine. Unit: half-widths. Safe
     * 0.05-1.5. forb.frag.glsl. */
    petalCreaseFrac: 0.7,
    /** how far the shading normal tips outward at the petal tip (droop).
     * Up = petals curl down and catch the sky at their tips. Unit:
     * normal tilt. Safe 0-1. forb.frag.glsl. */
    petalTipBend: 0.45,
    /** the pattern is gone when the pixel footprint reaches this many petal
     * half-widths; past it the head is the mean colour (no shimmer). Up =
     * the head dissolves sooner. Unit: half-widths. Safe 0.2-3.
     * forb.frag.glsl. */
    fadeHalfWidths: 1.17,
    /** disc radius as a fraction of the card radius. The ref's eye is ~40 % of
     * the flower width and its petal length is ~0.8 of the eye's diameter,
     * which pins (discShare, petalLenMin) to about (0.38, 0.94) on a card the
     * flower just fills. Up = a huge yellow eye and short petals. Unit: ratio.
     * Safe 0.2-0.55. forb.frag.glsl. */
    discShare: 0.38,
    /** floret spacing on the disc, fraction of the card radius. Up = fewer,
     * bigger florets. Unit: ratio. Safe 0.03-0.12. forb.frag.glsl. */
    floretPitch: 0.048,
    /** azimuth offset between one floret ring and the next, radians: the
     * golden angle makes the rings read as spiral arms. Up = tighter spirals.
     * Unit: radians. Safe 1.5-3.5. forb.frag.glsl. */
    floretGoldenRad: 2.3999632,
    /** jitter of a floret centre inside its cell, fraction of the pitch.
     * Up = a looser, less tiled disc; past about a third the cells stop reading
     * as round florets and start reading as a lattice. Unit: ratio. Safe 0-0.7.
     * forb.frag.glsl. */
    floretJitter: 0.32,
    /** darkness of the wall between florets. The ref's eye is packed round
     * florets with thin dark gaps, so this stays a thin seam: high values turn
     * the eye into a honeycomb of tiles. Unit: multiplier. Safe 0-0.8.
     * forb.frag.glsl. */
    floretEdgeDark: 0.55,
    /** the floret pattern is gone when the pixel footprint reaches this many
     * pitches; past it the eye is the mean colour below. The eye needs its OWN
     * fade: the pitch is a fifth of a petal width, so a head at 80-120 px
     * minified the florets while the petal fade still said "pattern on" and the
     * eye went PALE PEACH (g10side review). Unit: pitches. Safe 0.3-3. */
    floretFadePitches: 1.0,
    /** the eye's mean colour once its florets are sub-pixel: this multiplier of
     * uDaisyDisc, the gap-weighted gold of ref 06's disc (mean #B28311..#CFA422
     * = floret colour with the dark gaps averaged in). Unit: multiplier. 0.4-1. */
    floretMeanDark: 0.66,
    /** outward tilt of the disc normal at the rim (dome). Up = the eye reads
     * as a button standing over the petals. Unit: normal tilt. Safe 0-1.
     * forb.frag.glsl. */
    discDome: 0.7,
    /** width of the soft dark ring where the petals meet the disc, fraction
     * of the card radius. Up = a wide collar shadow. Unit: ratio.
     * Safe 0.01-0.15. forb.frag.glsl. */
    junctionWidth: 0.045,
    /** darkness of that ring - the shadow the raised eye drops on the petal
     * fringe, which is most of what makes the head read as a solid, not a
     * painted plate. Up = the petals look stapled on. Unit: multiplier.
     * Safe 0-0.7. forb.frag.glsl. */
    junctionDark: 0.18,
    /** radius (fraction of the disc radius) from which the disc turns from
     * yellow to the rim colour. Up = the orange rim creeps inward. Unit:
     * ratio. Safe 0-1. forb.frag.glsl. */
    discRimStart: 0.72,
    /** the far mean colour: mix(disc, petal, this). Up = a whiter blur when
     * the head is sub-pixel. Unit: ratio. Safe 0-1. forb.frag.glsl. */
    meanMix: 0.7,
    /** disc rim colour, LINEAR sRGB components: the orange ring of ref 06's
     * gold eye. Up = redder rim. Unit: linear rgb. Safe 0-1.
     * forb.frag.glsl (uDaisyDiscRim). */
    discRim: [0.72, 0.22, 0.008],
    /* FAKE DOME (ref fab_mountain_meadow_06 crop x565-745 y490-650): the eye is a
     * button - top catches the sky, rim falls into shadow, gold-orange ring. */
    /** how much the top of the eye is brightened, faking a dome. The eye is a
     * deep gold button, so this stays small: high values bleach it to cream.
     * Unit: multiplier of the disc colour. Safe 0-0.5. forb.frag.glsl
     * (uDaisyH.x). */
    domeLight: 0.10,
    /** colour of the deep band where the outer florets open, LINEAR sRGB.
     * Up = redder; it must stay under the petal cream or a far head loses its
     * centre. Unit: linear rgb. Safe 0-1. forb.frag.glsl (uDaisyRing). */
    /* ROUND 7: was sRGB (224,133,17) ORANGE; now the mesh's gold - the eye is band. */
    ringColour: [0.6585, 0.3231, 0.0203],
    /** share of that band's colour over the disc colour. The band is a rim, not
     * the eye: above about two thirds it covers the gold and the head turns
     * orange. Unit: ratio. Safe 0-1. forb.frag.glsl (uDaisyH.y). */
    ringMix: 0.35, // ROUND 7: 0.55 -> 0.35, so the band stays a rim and not the eye
    /** disc radius where the band starts, fraction of the disc radius. Up = the
     * ring eats the centre. Unit: ratio. Safe 0-1 (< ringToFrac).
     * forb.frag.glsl (uDaisyH.z). */
    ringFromFrac: 0.70,
    /** disc radius where the band ends. Keep it inside the disc so the rim
     * still goes to `discRim`. Unit: ratio. Safe > ringFromFrac, <= 1.
     * forb.frag.glsl (uDaisyH.w). */
    ringToFrac: 0.95,
    /** how dark a petal root sits in the eye's shade, at t = 0 of the petal.
     * Up = the petals look glued on a ring; 0 = the head flattens. Unit:
     * multiplier of the petal colour. Safe 0-0.7. forb.frag.glsl (uDaisyI.x). */
    petalRootDark: 0.28,
    /** how fast that root shade dies along the petal (`exp(-t * this)`). Up = a
     * thin dark collar only at the root; down = half the petal darkens.
     * Unit: per unit petal length. Safe 1-8. forb.frag.glsl (uDaisyI.y). */
    petalRootFall: 4.5,
    /** how much of a petal is grey-blue shade: the furrows between its ridges,
     * the collar beside the disc, the root in the disc's shade and the petals
     * that turn away all take this share of the petal shade colour. Pure white
     * then survives only on the crests and the sunlit middle. Unit: ratio.
     * Safe 0-0.5. forb.frag.glsl (uDaisyJ.x). */
    petalCool: 0.16,
    /* ROUND 7 CARD-ONLY PUSH (uDaisyCard), read inside forb/daisy.glsl (card only). */
    cardCoolMul: 1.9,
    cardRootMul: 0.55, // Up = the root sits deeper in the eye's shade
    cardShadeVarMul: 1.9, // Up = wider per-petal brightness spread
    /** lengthwise ridges across half a strap. Up = finer folds; each ridge's
     * pitch is `2 * petalHalfWidth / this`, and it fades with the footprint
     * before it aliases. Unit: count. Safe 1-6. forb.frag.glsl (uDaisyJ.y). */
    petalRidges: 3,
    /** depth of the notch cut into the middle of about half the petal tips,
     * fraction of the petal length. 0 = every tip blunt and round. Unit: ratio.
     * Safe 0-0.2. forb.frag.glsl (uDaisyJ.z). */
    tipNotch: 0.06,
    /** how far the side of the disc that turns from the sun falls into shade.
     * This is what makes a painted disc read as a raised button. Unit:
     * multiplier. Safe 0-0.6. forb.frag.glsl (uDaisyJ.w). */
    discSunShade: 0.45,
  },
  /* ---- YARROW head ----
   * A yarrow inflorescence is a CORYMB: a level mass of several small
   * bunches, each a mini-head of florets, with dark gaps between them
   * (ref 06/09: "a lumpy mass with depth, not one flat disc"). The bunches
   * are real cards (head.bunches.yarrow per stem, placed by the vertex
   * shader) so the mass has parallax; florets inside one are a fragment. */
  yarrow: {
    /** radius the bunch CENTRES may sit at, fraction of the head card
     * radius. Up = a looser mass with bigger gaps; down = the bunches merge
     * into one plate. The cards OVERLAP on purpose (0.6 spread with cards of
     * 0.5 radius): the mass is one lumpy dome with a ragged rim, not five
     * separate discs, and each card only shows its own ragged edge.
     * Unit: ratio. Safe 0-1.1. forb.vert.glsl. */
    /* ROUND 7: 0.6 -> 0.5 with the smaller cards, so the domes still overlap. */
    corymbSpread: 0.5,
    /** azimuth turn from one bunch centre to the next, radians: the golden
     * angle spreads N points evenly over the disc, not in rows.
     * Unit: radians. Safe 1.5-3.5. forb.vert.glsl. */
    corymbGoldenRad: 2.3999632,
    /** one bunch card's radius, fraction of the head card radius. With the
     * 0.6 spread the cards overlap, so the corymb reads as one mass and each
     * card only shows its own ragged edge. Unit: ratio. Safe 0.15-0.9. */
    /* ROUND 7: 0.5 -> 0.375 (area ~0.56). The 4.5 m A/B: card cream 133 px vs the
     * mesh's 74 - colour matched, silhouette did not. Card-only (forb.vert.glsl). (round 8's field plate shows the cost: the domes stop overlapping). */
    bunchRadiusFrac: 0.375,
    /** how far the bunches step along the head normal, fraction of the head
     * card radius (full width, centre-zero). This IS the depth of the mass:
     * 0 makes a painted plate, more makes a heap that casts its own gaps.
     * Unit: ratio. Safe 0-0.4. forb.vert.glsl. */
    bunchDepthFrac: 0.3, // ROUND 8 REVERT of round 7's 0.38 (never measured)
    /** flat-topped DOME: how far the rim bunches hang below the middle one,
     * fraction of the head card radius. The middle is the plateau and the
     * rim droops, so the eye sees through the gaps under the edge.
     * Unit: ratio. Safe 0-0.5. forb.vert.glsl (uYarrowDome). */
    domeFrac: 0.5,
    /** how far a bunch's face tips OUTWARD, per unit of its spiral radius
     * (0.8 = the rim turns ~39 deg off the head plane). Without it every
     * card shares one plane and the mass is a flat sliver seen edge-on.
     * Unit: ratio (tan of the tilt). Safe 0-2. forb.vert.glsl. */
    domeTiltRatio: 0.8,
    /** extra tilt of one bunch off the head's tilt, radians (full width).
     * Up = the mass catches the sun unevenly. Unit: radians. Safe 0-1.2. */
    bunchTiltJitRad: 0.3,
    /* ROUND 5: the far head is painted as ONE SOFT DOME per bunch card (there are
     * head.bunches.yarrow = 5 overlapping cards, so the head reads as 3-5 domes).
     * The stippled floret grid is gone, so these numbers are the dome, not a
     * floret pattern. */
    /** where the dome's coverage starts to fall, fraction of its own radius. The
     * silhouette is the fall's 50 % line, so this IS the plateau's width: up = a
     * flatter, harder-edged button, down = a rounder, softer dome that shrinks.
     * Unit: ratio. Safe 0.3-0.95. forb.frag.glsl (uYarrowA.x). */
    domeSoftFrom: 0.62,
    /** how dark a dome's skirt is against its plateau, as a multiplier of the
     * cream. This is the gap between domes: two overlapping skirts darken twice,
     * which is what makes 5 cards read as 5 bumps instead of one plate.
     * Unit: multiplier. Safe 0.3-1. forb.frag.glsl (uYarrowA.y). */
    gapDark: 0.62,
    /** extra darkening on the LOWER rim, so the mass sits on a shaded underside
     * instead of glowing all round. Unit: multiplier. Safe 0.3-1. (uYarrowA.z). */
    rimDark: 0.8,
    /** outward tilt of the bunch normal at its rim (dome). Up = each bunch
     * reads as a button, lit on top, shaded at its skirt. Unit: tilt. 0-1. */
    bunchDome: 0.6,
    /** irregular outline: how far a bunch's rim may wobble, fraction of its
     * radius. Up = ragged clumps, no two alike. Unit: ratio. Safe 0-0.4.
     * forb.frag.glsl. */
    edgeJitter: 0.14,
    /** how far each dome's shading normal is pushed toward world UP, so the caps
     * face the sky and the sun the way the near florets do (the photo's caps are
     * level plates of light, not cards facing the eye). Unit: multiplier of the
     * unit up vector. Safe 0-1.2. forb.frag.glsl (uYarrowB.x). */
    upBias: 0.45,
    /** per-bunch tone variation: one dome is darker than its neighbour by up to
     * this fraction, which is what keeps 5 overlapping domes countable.
     * Unit: ratio. Safe 0-0.4. forb.frag.glsl (uYarrowB.y). */
    toneJit: 0.14,
    /** how much of the gold eye is left, as a mix at the dome's CENTRE only, so a
     * few-pixel cap still has a warm heart. Up = a goldier cap. Unit: ratio.
     * Safe 0-0.5. forb.frag.glsl (uYarrowB.z). */
    centreWarm: 0.14
  }
} as const;
