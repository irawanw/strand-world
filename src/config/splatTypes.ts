/* splatTypes.ts - the SHAPE of the splat-rule tunables: what one SplatConfig
 * holds (band softness, the moisture/forest fields, the border warp and fray,
 * and the ground renderer's cost knobs).
 * Purpose: `config/splat.ts` owns the numbers; this file owns the type and the
 * meaning of every field, so a rule's comment lives next to its definition
 * once, not twice.
 * Outputs: the SplatConfig interface.
 * Invariants: the CPU engine and the GLSL twin consume the SAME numbers - they
 * are passed to the shader as uniforms from SPLAT_V1, so a value edited in
 * splat.ts moves both halves together. Band softness must stay smaller than
 * half the narrowest band in config/materials.ts, or two neighbours overlap
 * completely and the splat turns into a flat average.
 * How to change safely: a new field needs a value in SPLAT_V1 (splat.ts), and
 * re-run `npm run check` (splat.test.ts pins the behaviour of each band). */

export interface SplatConfig {
  /** how many layers a point may ask the shader to blend (the shader pays per layer) */
  readonly topK: number;
  /** layers scoring under this share of the winner are dropped before normalising */
  readonly weightFloor: number;
  /** slope band edge softness, degrees; also how far rock bleeds below its cut */
  readonly slopeSoftDeg: number;
  /** height band edge softness, metres */
  readonly heightSoftM: number;
  /** moisture band edge softness, 0..1 field units */
  readonly moistureSoft: number;
  /** forest-density band edge softness, 0..1 field units */
  readonly forestSoft: number;
  /** curvature band edge softness, in normalised curvature units */
  readonly curvatureSoft: number;
  /** finite-difference step (m) used to derive slope and curvature from the height
   * field. This is ALSO the baseline the terrain worker bakes into the height
   * texture's alpha channel (workers/terrainJob.ts), so the CPU rules and the GPU
   * ground pass measure the same curvature. */
  readonly sampleStepM: number;
  /** Laplacian magnitude (1/m) at which normalised curvature saturates at +/-1;
   * 1/80 m saturates at a curvature radius of 40 m, i.e. landforms, not ripples */
  readonly curvatureSatM: number;
  /** per-material preference multiplier on the band score: the tie-breaker when
   * two materials' bands overlap (e.g. grass vs forest_floor on a flat, wet,
   * half-forested plain). Missing entries mean 1. */
  readonly preference: Readonly<Partial<Record<string, number>>>;
  /** Per-material score OFFSET in rule-score units: the worn path's local
   * override of the rule table (docs/G13_HABITAT.md 4 H2). Added AFTER the
   * product in `materialScore`, which is line-for-line the GPU's
   * `trailScoreBoost` in shaders/lib/splat.glsl - that half reads the same two
   * numbers from the uTrail* uniforms. Absent means no offset, so a world with
   * no path reads the shipped table. */
  readonly scoreAdd?: Readonly<Partial<Record<string, number>>>;  /** the moisture / forest-density fields (world/materials/fields.ts). The tree
   * scatter reads the SAME forest field, so a tree and the leaf litter under it
   * can never disagree. */
  readonly fields: {
    /** moisture: base wavelength (m) of the wet/dry pattern */
    readonly moistureWavelengthM: number;
    readonly moistureOctaves: number;
    /** how much drier (moisture units) ground 1000 m above sea is: rain shadow */
    readonly moistureDryPerKm: number;
    /** relief ring (m): the axis offset `MaterialFields.reliefM` compares this point
     * with. Keep it a multiple of the field bake's texel step (worldSizeM /
     * fieldTexelN = 16 m, so 80 = 5 texels): the bake then reads its four ring heights
     * out of its own cached grid at those exact coordinates instead of evaluating the
     * height field again, and the baked texture and a CPU query stay bit-identical. */
    readonly moistureReliefRingM: number;
    /** the relief (m) at which the landform term saturates: a hollow this much below
     * its surroundings is as wet as it gets, a crest this proud as dry. */
    readonly moistureReliefSatM: number;
    /** how much of the 0..1 moisture range the landform alone can move. At 0 the field
     * is the old weather-only fbm, which read as free-floating blobs. */
    readonly moistureReliefWeight: number;
    /** Drainage lines (world/dem/drainage.ts, real survey only): moisture ADDED on a
     * full-strength channel. A gully is where the water is, so it stays green while
     * the spur beside it dries out - the wet/dry structure a far hillside reads by. */
    readonly drainageWet: number;
    /** Dry-ground patchiness: an fbm field MIXED into moisture (wavelength m, octaves,
     * mix share 0..1: moisture = (1 - amp) x clamp(weather + landform) + amp x patch). Only the DRY end of the field crosses the bare-ground band
     * (config/materials dirt), so a wet meadow stays closed sward and a dry spur
     * breaks into grass with bare patches rather than one tan blob. */
    readonly dryPatchWavelengthM: number;
    readonly dryPatchOctaves: number;
    readonly dryPatchAmp: number;
    /** forest: wavelength (m) of the stand pattern and of its fine patchiness */
    readonly forestWavelengthM: number;
    readonly forestOctaves: number;
    readonly forestPatchWavelengthM: number;
    /** share of the density contributed by the patchy octave (clumping) */
    readonly forestPatchWeight: number;
    /** density below which the field is bare ground, and above which it is closed canopy */
    readonly forestOpenAt: number;
    readonly forestClosedAt: number;
    /** treeline and the beach cut: density ramps to zero outside this height band (m) */
    readonly forestSeaCutM: number;
    readonly forestTopM: number;
    /** forest does not stand on slopes steeper than this (deg) */
    readonly forestSlopeCutDeg: number;
    /** width of that slope ramp (deg) above the cut; the shader applies the same
     * two numbers to the baked canopy (MaterialFields.forestSlopeCut) */
    readonly forestSlopeRampDeg: number;
  };
  /** ragged material borders. A rule band thresholds on
   * slope/height, so unwarped it draws that field's CONTOUR - a dead-straight
   * rock line and a snow line at one exact height. The warp perturbs the rule
   * INPUT with a fixed multi-directional sine sum (world/materials/warp.ts and
   * its GLSL twin) before the threshold, so a border becomes a ragged front. */
  readonly warp: {
    /** amplitude (deg) of the slope perturbation: how far the rock line runs
     * above and below its own band edge */
    readonly slopeDeg: number;
    /** amplitude (m) of the height perturbation: the snow line's ragged depth */
    readonly heightM: number;
    /** height above the sea (m) over which that perturbation fades in: 0 at the shore */
    readonly heightFadeM: readonly [number, number];
    /** the ~30 m biome colour drift: how far a layer's albedo swings up/down
     * (linear-light multiplier 1 +/- this), and its two wavelengths (m) */
    readonly biomeShift: number;
    readonly biomeWavelengthM: number;
    readonly biomeWavelength2M: number;
  };
  /** the golf-land fix: the warp above breaks a border into bays
   * over hundreds of metres, but the border is still the CONTOUR of a smooth field, so
   * from 40 m up a patch edge is a clean curve and the patch interior is a flat wash.
   * This perturbs the SAME rule inputs (slope, height, curvature, moisture) with a
   * 2-octave value noise at ~6 m and ~25 m, small enough to ragged an edge without
   * opening an island: 3 deg on a 14 deg-soft slope band moves the boundary by a few
   * per cent of its own width. Twin: `ragged()` in shaders/lib/splat.glsl and
   * world/materials/warp.ts, which share one exact-integer lattice hash. */
  readonly ragged: {
    /** amplitude (deg) of the slope perturbation */
    readonly slopeDeg: number;
    /** amplitude (m) of the height perturbation */
    readonly heightM: number;
    /** amplitude of the curvature perturbation, normalised-curvature units (range 2) */
    readonly curvature: number;
    /** amplitude of the moisture perturbation, 0..1 field units */
    readonly moisture: number;
    /** the two lattice periods (m): the fine one frays the edge, the wide one bends it */
    readonly nearM: number;
    readonly farM: number;
  };
  /** a multiplier on EVERY band softness, applied in encodeSplatTable() so the
   * CPU rules and the shader ramp together. A ragged edge is only half the fix: the
   * transition also has to be wide enough that the raggedness is a fade and not a new
   * contour. 1 = the config's own numbers. */
  readonly borderSoftScale: number;
  /** how the terrain shader turns a splat into pixels (shaders/lib/ground.glsl).
   * These are draw-cost decisions, not rules: they say how many layers get sampled
   * at what distance, never which material wins. */
  readonly render: {
    /** within this view distance the shader height-blends all `topK` layers;
     * the fade to two layers runs to `layersMidM` */
    layersNearM: number;
    /** by this distance only the two best layers are sampled, and the meso->far tile
     * cross-fade starts here (a tile is near one pixel, so it has to grow) */
    layersMidM: number;
    /** by this distance only the single best layer is sampled */
    layersOutM: number;
    /** the view distance by which the meso tile has finished growing to its far tile;
     * independent of `avgFromM`, which is when the texture stops being read at all */
    farScaleToM: number;
    /** the textured pass fades into each layer's STORED mean colour over this range,
     * so at `avgToM` the ground costs zero texture fetches. Must stay > layersOutM, or
     * the average would replace a layer that still carries the near detail. */
    avgFromM: number;
    avgToM: number;
    /** slope (deg) where a face stops reading as ground and starts using the
     * triplanar projection, and the ramp width above it to full triplanar */
    readonly triplanarDeg: number;
    readonly triplanarRampDeg: number;
    /** beyond this view distance triplanar is not worth three samples a layer, and the
     * width of the ramp that hands the projection back to the ground plane */
    readonly triplanarMaxM: number;
    readonly triplanarFadeM: number;
    /** the blend's `cut`: how far a layer's rule weight may fall below the
     * strongest one and still draw (shaders/lib/ground.glsl, height blend) */
    readonly heightCut: number;
    /** anti-repeat: the share of tile cells that also MIRROR their sample, on top
     * of the per-cell 90 deg rotation (shaders/lib/ground.glsl `groundUv`). The
     * rotation comes in 90 deg steps only because those are the angles that keep a
     * tile's edges on integer uv, so a cell border lands on a texture wrap and
     * stays invisible - a per-cell arbitrary angle or scale drew a line on every
     * border. 0 turns the mirroring off. */
    readonly antiRepeatFlip: number;
    /** the far pass's macro tint: how far a macro-scale colour is pulled toward its
     * own luminance, so a sub-pixel tile reads as one surface and not as noise */
    readonly macroDesat: number;
    /** hex-tiling (shaders/lib/hextile.glsl, Mikson "Practical Real-Time
     * Hex-Tiling"): the share of the per-cell random angle applied (0 = off, 1 = a
     * full random rotation), how many texture tiles one hex cell spans, and the
     * blend exponent (the paper's g_exp = 7; higher is a sharper crossing). */
    readonly hexRotStrength: number;
    readonly hexCellTiles: number;
    readonly hexWeightExp: number;
    /** Hex-tiling runs inside this view distance and hands over to the cheap
     * per-cell rotation over `hexRampM` metres - a blend of the two results, so the
     * handover distance never draws a contour. Inside a TRIPLANAR face hex costs three
     * times as much, so there it dies out by `triHexMaxM` over `triHexRampM` instead.
     * The repetition pass pushed this from 25/15 to 130/30: the per-cell form
     * rotates each tile by a hard 90 deg, and the step at every cell edge is a grid of
     * lines one `tileM` apart, which is what the 20 m and 60 m crops showed. Hex blends
     * three rotated copies by continuous weights, so it has no such step, and past
     * 160 m a tile is under 20 px on a blurred mip where the step stops resolving. */
    readonly hexNearM: number;
    readonly hexRampM: number;
    readonly triHexMaxM: number;
    readonly triHexRampM: number;
    /** how far a hex cell's hash may move its SCAN choice, as
     * a FRACTION OF THE WHOLE scan-choice field (`ground.glsl groundSlice` stretches the
     * patch noise to u in 0..1 across a layer's scans, and adds +-jitter/2 to u). The
     * patch field is smooth value noise, so without this every patch edge is a clean
     * CONTOUR of it - the ~200 m ellipse in the golf-land shot. A per-cell jitter makes
     * the boundary cross from cell to cell, so the edge is ragged at hex-cell scale
     * (uHexA.y = 3 tiles, ~15 m) while a cell in the middle of a patch keeps its scan.
     * 0 turns it off. */
    readonly variantEdgeJitter: number;
    /** micro detail: the lattice pitch in METRES of the
     * PROCEDURAL grain (value noise in shaders/lib/ground.glsl), plus a second octave
     * at a third of it. It used to be a fraction of the tile (0.28) and re-used the
     * meso scan, which repeated that scan's motif on a 0.6-1.1 m grid.
     * `microGrain` is the albedo luminance swing, `microNormalMix` how much of the
     * normal it owns, and the two distances fade it in and out so it never shimmers
     * where the grain lands on one pixel. */
    readonly microGrainM: number;
    readonly microGrain: number;
    readonly microNormalMix: number;
    readonly microFadeInM: number;
    readonly microFadeOutM: number;
    /** macro swing: value-noise amplitude on the albedo and its two periods
     * (metres). This is the 50-300 m patch that satellite colour would replace,
     * which is why it stays a multiplier rather than another texture. */
    readonly macroSwing: number;
    readonly macroPeriodM: number;
    readonly macroPeriod2M: number;
    /** The macro bake: the macro field rendered once at boot into a
     * macroBakePx^2 RGBA8 texture (worldSizeM across it) and sampled by every
     * consumer past macroBakeM metres. 0 px disables the bake entirely (the
     * compute path, byte-identical). 4096 over 16384 m = 4 m/texel. */
    readonly macroBakePx: number;
    readonly macroBakeM: number;
    /** the Ghost of Tsushima trick: how far a ground pixel
     * whose SPLAT RULES carry grass goes to the plant palette, so the gaps between
     * blades read as grass instead of bare soil, and far meadows read green without
     * any blade at all. 0 = off. Costs a dot and a mix, NO texture fetch, so it is
     * not in the groundCost fetch budget. */
    readonly grassGroundTint: number;
    /** the ground under a DENSE grass carpet is in the
     * blades' own shade - albedo multiplier at gd=1 (1 = off). The gap colour
     * goes dark with the canopy instead of glowing like bare soil. */
    readonly canopyAo: number;
    /** Distance fade for the moss + under-grass ground stages
     * (metres): blends smoothstep to zero across [0]..[1], and past [1]
     * neither stage runs (their mask noise stops too). 80-100 default. */
    readonly mossUnderFadeM: readonly [number, number];
    /** the sward floor shade (docs/G9_SEAMLESS_GRASS.md item 2): the dark floor
     * under a full sward is canopyAo x floorShadeK, ramped by floorShadeRamp,
     * and faded over floorShadeBand metres (blade share ~3 % at 40 m, so the
     * shade fades there, not out to mossUnderFadeM). */
    readonly floorShadeK: number;
    readonly floorShadeRamp: number;
    readonly floorShadeBand: readonly [number, number];
    /** RL11h: the share of the top-down scan a steep triplanar face keeps - see splat.ts. */
    readonly triplanarTopFloor: number;
    /** moss as a GROUND MATERIAL, replacing the 3D
     * domes (GRASS_V1.moss.densityByLayer is zero). Where the mask fires -
     * forest-floor splat share x moisture x (hollow curvature + north-facing
     * bias) - the albedo goes to a moss green (dry grey-green Racomitrium to
     * wet yellow-green, mixed by moisture), roughness to `roughness`, and the
     * normal gets rounded LUMPS from two noise octaves (`lumpM` 0.3-1 m bumps
     * and `grainM` grain), amplitude `bumpAmp` metres. 0 gain = off. */
    readonly mossGround: {
      readonly gain: number;
      /** sRGB, converted in the shader with the pack's own curve. */
      readonly dryColour: readonly [number, number, number];
      readonly wetColour: readonly [number, number, number];
      /** albedo multiplier inside a wet hollow (the moss
       * bias's own site: grassW x moisture x concavity). The splat rule flips
       * those hollows to the brighter litter variant - the bare band measured
       * 1.38x the floor around it with the moss paint off (hill_ocean cam,
       * dbg 50 mask vs 18/19/21 views). Wet ground is darker; 0.72 puts the
       * band back at the floor's value before anything paints on it. */
      readonly hollowDark: number;
      readonly roughness: number;
      readonly bumpAmp: number;
      readonly lumpM: number;
      readonly grainM: number;
      /** the cushion detail tile size. The tile rides
       * the luminance detail on the PATCH MASK itself (threshold edge = soft
       * edge). */
      readonly photoTileM: number;
      /** mean sRGB luminance of the packed `aerial_grass_rock`
       * scan (measured off public/materials/albedo, dot(rgb,(.3,.59,.11)) =
       * 0.384). The mat uses ONLY the photo's luminance as centimetre detail
       * (0.6 + 0.8 lum/avg) - never its chroma, which is soil-brown. */
      readonly photoAvgLum: number;
    };
    /** the gap turf is the pack's
     * `v_grass_ground` scan tiled `turfPhotoTileM` m over a smooth 2 m
     * rotation field, but ONLY as luminance detail:
     * `grassCol * turfPhotoDark * (0.6 + 0.8 lum/turfPhotoAvgLum)`. The scan's
     * chroma is soil-brown and painted dirt under every blade before the
     * luminance-only rule. The procedural ticks stay as the fallback when the
     * slice is missing. */
    readonly turfPhotoTileM: number;
    /** mean sRGB luminance of the packed `v_grass_ground` scan (0.383, same
     * measurement as mossGround.photoAvgLum). The x 0.65 canopy shade is a fixed
     * number and lives in lib/ground.glsl (the photo uniform is already full at
     * 4 slots). */
    readonly turfPhotoAvgLum: number;
    /** the field texture (workers/fieldJob.ts): texels on a side over the whole
     * world, r = moisture, g = canopy. A power of two so it can carry mipmaps. */
    readonly fieldTexelN: number;
  };
}
