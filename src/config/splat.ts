/* splat.ts - the splat-rule tunables: the VALUES.
 * Purpose: every number the ground-material rules (world/materials/splat.ts and
 * its GLSL twin shaders/lib/splat.glsl) need, in one typed object, so a rule
 * change is a config edit and not a shader edit.
 * Inputs: none (pure data; no three.js, so Node tests and workers can read it).
 * Outputs: `SPLAT_V1`. The field meanings and the SplatConfig type live in
 * splatTypes.ts.
 * Invariants: the CPU engine and the GLSL twin consume the SAME numbers - they
 * are passed to the shader as uniforms from this object, so a value edited
 * here moves both halves together. Band softness must stay smaller than half the
 * narrowest band in config/materials.ts, or two neighbours overlap completely and
 * the splat turns into a flat average.
 * How to change safely: re-run `npm run check` (splat.test.ts pins the behaviour
 * of each band) and, once the renderer uses it, `npm run shots` - the rules
 * decide where grass stops and rock starts, so a bad number is a visible
 * landscape change. */
import type { SplatConfig } from './splatTypes';

export const SPLAT_V1: SplatConfig = {
  topK: 4,
  weightFloor: 0.03,
  // The patches read as hard-edged blobs. A band's softness IS the
  // width of the transition between two materials, so every ramp here went up 3-4x
  // (the sand row keeps its own 2 m override, because a shore band must stay a line).
  // 14 deg is a wide scree apron rather than a cliff-edge switch at 30 deg; 150 m of
  // height ramp is a hillside gradient, not a contour; curvature 0.85 means a hollow
  // grades into its shoulder instead of being painted with a Laplacian isoline; 0.32
  // of moisture is a wet flush a hundred metres across, not a stain.
  slopeSoftDeg: 14,
  heightSoftM: 150,
  moistureSoft: 0.32,
  forestSoft: 0.25,
  curvatureSoft: 0.85,
  // 60 m, not 4 and not 14. The Laplacian of a smooth surface of radius R reads about
  // 2/R at any step small against R, so the step is a LOW-PASS, not a gain: at 4 m the
  // field answers for every 5-15 m dimple the noise and the DEM's own 16 m quantisation
  // leave, and the curvature-driven row (dirt) painted a tan blob on each one - the
  // camouflage rejected three times. Measured on the real Ísafjörður
  // field over +/-1.5 km: at step 30 the tails CLAMP (5.7 % of the land at
  // -1, 20 % of ground under 20 deg below -0.5) - the value is noise, not landform. At 60
  // m nothing clamps (q05 -0.59, q95 +0.65) and only 3.9 % of gentle ground is concave
  // enough to be a channel, which is the share a drainage line should have.
  sampleStepM: 60,
  curvatureSatM: 80,
  preference: {
    // Moss is the DEFAULT ground (palette pass: "dominant ground = muted
    // moss green, dry grass a minor patch"). On a plain grass and forest_floor both fit,
    // so grass keeps a nudge to stay the default; forest_floor's density band alone caps
    // it at 1.0, so without a bigger multiplier it could never win anywhere - 1.12 lets
    // the dark moss take the ground once the canopy closes past ~0.5 on the forestMask
    // ramp, and hand it back on the open edge.
    grass_ground: 1.08,
    // 1.2: dirt has to beat grass (1.08) INSIDE its band, or the row draws nowhere at
    // all. What keeps it a drainage line is the band, not the multiplier - at sampleStepM
    // 60 the concave band covers 3.9 % of gentle ground (measured, see above), where the
    // old step-30 field covered 20 % and painted the tan pools called
    // camouflage. forest_floor 1.12 keeps the canopy floor winning its own mask while
    // leaving open ground to grass, so one hillside reads as one vegetated family.
    dirt: 1.2,
    forest_floor: 1.12,
    // Sand's band is the narrowest in the table (a shore strip a few metres tall), so it
    // has to win every tie it is in: grass is at full strength from the seabed up, and
    // without this the wet-sand strip would be grass right up to the water. It was
    // raised 1.2 -> 1.35: the shore row's own height ramp is 8 m wide now (the anti-pop
    // guarantee is measured in metres of GROUND, so the shoreline may not pop), and 2 m
    // above the waterline that ramp is down to 0.92 of the band.
    sand: 1.35,
    // Rock is the honest answer on a planar or concave steep flank, so it must not
    // lose a tie there; gravel (1.05) beats it only where rock's curvature band has
    // already given the ground up, i.e. convex talus. Below 1.0, gravel lost every
    // tie and drew nowhere in the world.
    rock: 1.12,
    cliff_rock: 1.2,
    gravel: 1.05,
    /* R3 CP3.1: the three REAL-mode rows. Each is one notch above the live row it
     * replaces, and below the live row that must keep its ground:
     *  meadow_thatch 1.15 - beats grass_ground (1.08) inside the sward band, loses to
     *    dirt (1.2) so a dry hollow stays a drainage line;
     *  forest_litter 1.18 - beats forest_floor (1.12) once the canopy closes past 0.35,
     *    and beats thatch, so the woodland floor is needles rather than moss;
     *  scree 1.25 - beats rock (1.12) and gravel (1.05) on its own dry 22-38 deg belt,
     *    and loses to nothing there. cliff_rock (1.2) never competes: its band starts
     *    at 45 deg, above scree's ceiling. */
    meadow_thatch: 1.15,
    forest_litter: 1.18,
    scree: 1.25,
  },
  fields: {
    moistureWavelengthM: 1800,
    moistureOctaves: 4,
    moistureDryPerKm: 0.35,
    // A basin, not a dip: the ring is 240 m, which is also the lattice spacing and the
    // filter step of the band-limited surface `MacroRelief` (world/materials/relief.ts)
    // measures. Measuring the ring on the RAW height instead made the term follow the
    // terrain's own detail - 0.037 moisture per METRE across a crest, a hard wet/dry
    // line at walking height (fields.test.ts pins the per-metre rate under 0.01).
    // Measured on the band-limited surface over 12 km of seed 7: relief percentiles -29 / -12 / -1 / +13 / +57 m at the 1/10/50/90/99
    // points. Saturation at 30 m with weight 0.5 puts a real basin (p10 = -12 m) at
    // 0.2 of the wet range and a full p1 hollow at the whole 0.5, which is what makes
    // the moss follow the landform instead of the weather noise. The same probe
    // measured the resulting moisture step over a 3.9 m walk at 0.062 - the splat
    // anti-pop test (largest weight step under 0.12) still passes; 25 m at 0.4 did not.
    moistureReliefRingM: 240,
    moistureReliefSatM: 30,
    moistureReliefWeight: 0.5,
    // ground request 12-30 ("hill ... water way", "not full green ... dirt small rock"):
    // a valley stream gets +0.45 (any dry spur turns wet green along its gully); the
    // patch field takes 0.4 of the range (moisture = 0.6 x weather/landform + 0.4 x
    // patch), so a bone-dry plateau reads 0..0.4 in 20-80 m patches - about half
    // under the dirt band - and ground at 0.5 never reaches it. Two octaves (80, 40 m):
    // the GPU reads this field from the 16 m bake, and a 20 m octave would draw dirt
    // where the CPU's exact grass density says sward; the metre-scale fray is the
    // ragged term (SPLAT_V1.ragged), which both halves compute identically.
    drainageWet: 0.45,
    dryPatchWavelengthM: 80,
    dryPatchOctaves: 2,
    dryPatchAmp: 0.4,
    forestWavelengthM: 900,
    forestOctaves: 4,
    forestPatchWavelengthM: 220,
    forestPatchWeight: 0.35,
    forestOpenAt: 0.42,
    forestClosedAt: 0.72,
    forestSeaCutM: 4,
    forestTopM: 1150,
    forestSlopeCutDeg: 34,
    forestSlopeRampDeg: 14,
  },
  warp: {
    // 5 deg on a 14 deg-soft band: the rock front still follows the slope field, and its
    // edge licks up a spur and dips into a gully over a couple of hundred metres instead
    // of ruling a contour. It came down from 7 deg because a 7 deg wander on the SHORTEST
    // warp octave opened and closed the rock band in islands a few tens of metres across
    // ("if a band yields islands < 40 m wide at 300 m view, widen it").
    slopeDeg: 5,
    // 30 m on the 150 m-soft height band: the snow line breaks into fingers over a
    // couple of hundred metres without detaching from the height field it is supposed to
    // be a line of. It came down from 40 m with the warp's shortest wavelength going from
    // 37 m to 110 m, so a finger cannot start and stop inside one slope panel.
    heightM: 30,
    // The height wobble is for the snow line: near the sea it walked the 3.5 m sand band
    // up to 30 m on any gentle shore and killed the grass there. None below 6 m, all of
    // it from 60 m. Twin literal in shaders/ground/groundRules.glsl.
    heightFadeM: [6, 60],
    // The colour drift is LANDFORM-scale on purpose (second camouflage
    // pass): a 30 m swing paints a patch the size of a room on every hillside, which is
    // the print. 260 m plus a 120 m partner keeps two identical slopes apart from each
    // other without drawing spots.
    biomeShift: 0.1,
    biomeWavelengthM: 260,
    biomeWavelength2M: 120,
  },
  /* The golf-land camouflage is patches with a smooth crisp
   * edge and nothing inside them. The amplitudes here are SMALL on purpose - the
   * lesson ("a band that yields islands < 40 m wide at 300 m view must widen")
   * still binds, and a 7 deg wander at 80 m is what caused it. 3 deg of fraying on a
   * 14 deg-soft band, at a 6 m lattice, moves the rock front by metres, not by a
   * hillside; the 25 m octave keeps the fray from reading as a 6 m sawtooth at 100 m. */
  ragged: {
    slopeDeg: 3,
    heightM: 4,
    // 0.12 of a field whose softness is 0.85 / 0.32: a fray, not a re-paint. Curvature
    // is the input the dirt row lives on, so it is the one that could draw a new
    // channel network if this went much past 0.2.
    curvature: 0.12,
    moisture: 0.12,
    nearM: 6,
    farM: 25,
  },
  // 1.5 on every ramp ("widen uMatSoftLo/Hi x1.5"). The narrowest row
  // override in config/materials.ts is rock's 0.2 curvature, which stays under half its
  // 1.5-wide band (the invariant in this file's header).
  borderSoftScale: 1.5,
  render: {
    // The fetch budget: four layers inside 30 m, where a 2 m tile is
    // still several pixels wide; two by 150 m; one by 240 m. Every step is a smoothstep
    // in the shader - a hard tier cut is an iso-view-distance contour of the camera,
    // which is the long dead-straight material edge seen in walk_path_2.
    layersNearM: 50,
    // By here the third and fourth layers are gone, and the meso tile starts growing
    // toward its far scale because a tile is approaching one pixel.
    layersMidM: 70,
    // One textured layer from here on.
    layersOutM: 90,
    // The dual-scale mix reaches the FAR tile (tile x farScale, 10-14 m) here, not at
    // `avgFromM`: the two distances are different questions - when the tile stops
    // aliasing, and when the eye stops reading grain at all (far
    // hillsides were a flat tint). 320 m is where a 2 m tile is one pixel at 1080p.
    farScaleToM: 300,
    // The zero-fetch far pass: over this range the textured result cross-fades into
    // each layer's STORED mean colour, so past `avgToM` the ground reads no texture at
    // all. It used to be 340/400, which flattened every hillside in the `default` and
    // `wide` frames (a hill at 700 m is still 200 px wide and a 12 m tile is still
    // 12 px there). 900/1300 keeps one layer's grain over them at 3 fetches a pixel,
    // which is what the 3060 ground-pass gate has to absorb; it must stay > layersOutM.
    // These six distances follow the view-detail ring (config/
    // detailRings.ts; the literals are ringsFor(200)); an earlier 12/45 m ended every
    // photo texture at 45 m, which is the flat far ground the user kept seeing and
    // the reason the old detail slider changed nothing. One textured layer now runs
    // from layersOutM to R at its near tile, then grows + fades to the stored mean
    // over R..1.5R (the blur band, where no rock or grass is drawn any more).
    avgFromM: 200,
    avgToM: 300,
    // The rock ramp starts at 34 deg; the projection switch sits above it so
    // a face is already rock before it stops being UV-mapped on the ground plane.
    triplanarDeg: 40,
    triplanarRampDeg: 8,
    triplanarMaxM: 220,
    // The handover back to the ground-plane projection is a 60 m ramp, not a switch:
    // a switch at one exact distance is another camera contour.
    triplanarFadeM: 60,
    // The blend's `cut` (TERRAIN_GUIDE section 11 item 2): a layer keeps drawing while
    // its rule weight is within this of the strongest one, and the texture's own height
    // channel decides the crossing inside that band, so a boundary is centimetres of
    // overlap in the rock. An earlier 1.25 made every boundary a black-white seam.
    heightCut: 0.25,
    antiRepeatFlip: 0.08,
    // 0.35 keeps the far ground its own colour; at 1.0 the far rings go grey.
    macroDesat: 0.35,
    // Three tiles per hex cell: below ~2 the rotation churns so often that the
    // cell grid itself starts to read as a pattern, above ~6 you can follow one tile
    // across the ground again. 45 m is where a 2 m tile still resolves on a 1080p
    // screen; past the 35 m ramp the per-cell 90 deg form takes over, which is
    // cheaper and invisible at that size.
    hexRotStrength: 1.0,
    hexCellTiles: 3.0,
    hexWeightExp: 7.0,
    // 130 m + a 30 m ramp (was 25/15, repetition gate): the per-cell form
    // the handover leads into rotates every tile by a hard 90 deg, and the value step at
    // each cell edge is a grid of lines one tile apart - visible at 20 m and 60 m in the
    // walk_path_0 crops. Hex has no such step. Past 160 m a 2 m tile is under 20 px on a
    // mip-4 blur and the step stops resolving, which is where the cheap form is safe.
    hexNearM: 900,
    hexRampM: 30,
    // Hex inside a triplanar FACE stops paying by 15 m: a face already costs three
    // samples a layer, so it keeps hex only while it is close enough to resolve. The
    // 6 m ramp keeps the band where BOTH forms are sampled - the price of a
    // contour-free handover - a thin shell rather than a 10 m one.
    triHexMaxM: 40,
    triHexRampM: 10,
    // 0.18 of the field: with 3 scans per layer one slot is 0.333 wide, so a cell moves at
    // most a quarter-slot either way. Enough to break a 200 m contour into cell-sized
    // steps; past 0.333 (a whole slot) a patch's interior starts coin-flipping per cell.
    variantEdgeJitter: 0.18,
    // 0.35 m pitch for the first octave, 0.11 m for the second: the grain band the
    // guide names (0.3-1 m), now on a NON-repeating lattice. The swing is on luminance
    // only, so the micro scale never paints a hue the meso albedo does not have; it dies
    // out by 26 m, where the lattice is one pixel and only adds shimmer.
    microGrainM: 0.35,
    microGrain: 0.0,
    microNormalMix: 0.0,
    microFadeInM: 0.6,
    microFadeOutM: 26,
    // +/-8 % over 380 m and 150 m (second camouflage pass): the colour
    // variation has to be 100-500 m, so a hillside is a few tonal bays, not a patchwork.
    // The old 70 m partner put a tonal spot every few dozen metres, which is the same
    // print as the 30 m biome drift it was paired with. Kept below the biome drift's own
    // swing (0.1) so the two do not beat each other.
    macroSwing: 0.28,
    macroPeriodM: 140,
    macroPeriod2M: 37,
    // 4 m/texel over the 16384 m world (32 MB RGBA8); the shortest fbm
    // octave is ~9 m, so the near field keeps computing (macroBakeM) and only
    // distant pixels, where a texel is far sub-pixel, read the bake.
    macroBakePx: 4096,
    macroBakeM: 25,
    // The under-grass tint fix: gaps in the carpet read as brown dirt. The tint is
    // applied at EVERY distance (ground.glsl under-grass), scaled by the splat
    // rule's own per-layer grassiness - 0 on dirt paths (0.15), ~1 in meadow -
    // so raising it greens the meadow floor without touching the worn spots.
    grassGroundTint: 0.9, // the floor is turf colour, scan luminance only
    /* "dark sward ground": ref 01's gap percentiles are
     * p5 21 / p15 34 sRGB; ours measured 38/42 at the USER cam with 0.7. The
     * floor under a FULL sward now goes to 0.4 x its colour; a dirt path
     * (gd 0.15) moves 0.955 -> 0.91, i.e. untouched. */
    canopyAo: 0.4,
    /* the sward floor shade (docs/G9_SEAMLESS_GRASS.md item 2), promoted from
     * the old sward-shade branch: the dark floor under a full sward is
     * `canopyAo x floorShadeK`, ramped by `floorShadeRamp`, and now FADED over
     * `floorShadeBand` metres. Blade share falls as (r0/d)^2 (~3 % at 40 m), so
     * most of the 40-100 m ring is bare floor and the shade must not hold out
     * to the old mossUnderFadeM. */
    floorShadeK: 0.7,
    floorShadeRamp: 1.5,
    floorShadeBand: [12, 40] as const,
    /* RL11h CP1.11h: how much of the layer's OWN top-down scan a steep face keeps.
     * The triplanar plane weights used to drive it to zero at `triplanarDeg +
     * triplanarRampDeg` (40 + 8 deg), so a 49 deg grass bank was painted from the X/Z
     * projections of a top-down photo alone and read far darker than the same grass on
     * flat ground - the far1 oval (box 450,420,300,140: 12 863 px under 40 codes, mean
     * 57.9,60.1,27.6 against 85,80.5,37 on the open slope; `?tk=NOTRI` empties it to 132).
     * At 0.35 a bank keeps a third of its soil/grass read; 1 is the old behaviour with
     * no top scan lost at all, and the term is then constant. */
    triplanarTopFloor: 0.35,
    /* (stage x band matrix): moss and the under-grass tint used to
     * cost 1.4 ms past 100 m at the vista camera and read sub-pixel there, so
     * Smoothstep: full below [0] m, zero past [1] m, and past [1] MOSS stops
     * computing. The under-grass COLOUR now keeps running past [1] (only its
     * detail fades), so the meadow green does not stop at [1]
     * (docs/G9_SEAMLESS_GRASS.md item 3). */
    mossUnderFadeM: [80, 100] as const,
    mossGround: {
      gain: 1.0,
      /* rule A: "base darker and more saturated
       * green, wet hollows darker, no pale yellow" - dry lit sRGB
       * (78,92,52), wet (60,74,40). The previous (100,108,80)/(78,94,60) still
       * read khaki-yellow next to the lit turf. */
      dryColour: [0.306, 0.361, 0.204],
      wetColour: [0.235, 0.29, 0.157],
      hollowDark: 0.72,
      roughness: 0.95,
      /* lumpy height = two named octaves
       * (0.3 m cushions over 0.08 m grain); above the photo gate the grey-green
       * mossCol wears the aerial_grass_rock scan's LUMINANCE as detail
       * (photoAvgLum normalises it to 1 at the scan's mean) - never its
       * brown chroma. */
      bumpAmp: 0.09,
      lumpM: 0.3,
      grainM: 0.08,
      photoTileM: 0.35, // 1.5 m tiling was invisible at 1 m - 0.35 m
      photoAvgLum: 0.384,
    },
    /* gap turf = grassCol x 0.65 x the v_grass_ground luminance
     * detail, 0.7 m tile. */
    turfPhotoTileM: 0.7,
    turfPhotoAvgLum: 0.383,
    // 16 m per texel over 16 km: a third of the shortest field wavelength (the
    // 220 m forest patch octave), which is what the bilinear sample needs.
    fieldTexelN: 1024,
  },
};
