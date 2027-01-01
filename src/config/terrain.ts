/* terrain.ts - tunables for terrain generation and rendering (height v1
 * CDLOD P1.4).
 * Units: metres; wavelengths are feature sizes in metres (noise frequency is
 * 1/wavelength). Exposed through the debug GUI as systems wire up.
 * Invariants: heights stay within [seaFloorM, plainsMaxM + mountainMaxM +
 * detailAmpM + STRATA_RANGE_M]; see the range test in
 * world/height/height.test.ts.
 * How to change safely: any edit re-sculpts every seed — bump the world
 * version (world/version.ts, P2.3) once caches exist. */
import { WORLD_REACH } from '../lod/worldReach';

export interface HeightV1Tuning {
  /** Lowest terrain: the deep sea floor, metres. */
  seaFloorM: number;
  /** Plains height reached at continentalness = +1, before mountains, metres. */
  plainsMaxM: number;
  /** Ridged-mountain crest amplitude above the plains, metres. */
  mountainMaxM: number;
  /** Continentalness fbm wavelength (m) and octave count. */
  continentalWavelengthM: number;
  continentalOctaves: number;
  /** Mountain ridge wavelength (m), octaves, crest sharpening exponent. */
  ridgeWavelengthM: number;
  ridgeOctaves: number;
  ridgePower: number;
  /** Static per-octave amplitude weights of the ridged term, index 0 = the
   * `ridgeWavelengthM` octave. These cut octaves out of the FIELD for every
   * distance alike; the distance-dependent part is the fixed CUT set below
   * (world/height/cuts.ts, TERRAIN_GUIDE R1/R2). Nothing else may vary with
   * LOD, because two lattices sharing a border vertex then disagree along the
   * whole shared edge with nothing to hide behind. */
  ridgeOctaveWeights: readonly number[];
  /** Soft-abs epsilon on the ridged term's `1 - |noise|` crease (noise units);
   * 0 restores the hard crease. See world/noise/fields.ts ridged2. */
  ridgeCrease: number;
  /** Mountains fade in between these continentalness values (smoothstep). */
  maskLow: number;
  maskHigh: number;
  /** Domain warp wavelength (m) and offset amplitude (m). */
  warpWavelengthM: number;
  warpAmpM: number;
  /** Walkable small detail: wavelength (m), octaves, amplitude (m). */
  detailWavelengthM: number;
  detailOctaves: number;
  detailAmpM: number;
  /** Same static weights for the walkable detail term. */
  detailOctaveWeights: readonly number[];
  /** The detail term's land mask, in METRES of macro height: 0 at or below
   * `detailSeaLowM`, 1 above `detailSeaHighM`. This used to read the
   * continentality noise (-0.08..0.06), which is the same band in metres for the
   * procedural field (0.06 x plainsMaxM = 15.6 m) but means nothing over a real
   * DEM, where the shoreline is data. */
  detailSeaLowM: number;
  detailSeaHighM: number;
  /** fixed cuts (TERRAIN_GUIDE T0b): the terrain is baked as three channels
   * per vertex - `h_full` (every octave), `h_mid` (octaves shorter than
   * `midCutM` removed) and `h_low` (shorter than `lowCutM` removed) - and the
   * VERTEX SHADER blends them by the live camera distance with the weights in
   * cuts.ts. A cut is a wavelength in metres: an octave survives when its
   * wavelength is at least the cut, so a cut is camera-independent and a shared
   * border vertex gets the same three numbers from every tile. */
  midCutM: number;
  lowCutM: number;
  /** The two blend bands, metres from the camera: `fullToMid*` crosses
   * h_mid -> h_full, `midToLow*` crosses h_low -> h_mid. nearM < farM. */
  fullToMidNearM: number;
  fullToMidFarM: number;
  midToLowNearM: number;
  midToLowFarM: number;
  /** Crease floor per cut, metres: the ridged crease is scale-free, so each
   * lattice widens the soft-abs radius to at least `creaseMinM[cut]` of that
   * octave's own wavelength (world/noise/fields.ts ridged2). Indexed by cut:
   * full = one finest node edge (2 m, the near field keeps its crest), mid = 2
   * x midCutM/102.4, low = 2 x lowCutM/102.4 (the coarse lattices round the
   * 325 m octave over tens of metres, which is what stops the jigsaw). */
  creaseMinM: readonly number[];
}

/** HEIGHT_V1 carries the cut tuning too (world/height/cuts.ts reads it). */
export type HeightCutsTuning = HeightV1Tuning;

export const HEIGHT_V1: HeightV1Tuning = {
  seaFloorM: -50,
  plainsMaxM: 260,
  // Re-tuned 575 -> 700 for PT1b. Cutting ridgeCrease 0.14 -> 0.04 and putting
  // the 325 m ridge and 80/40 m detail octaves back changes the ridged term's
  // amplitude, so the scale moves up to keep the world at the same height.
  // Measured on seed 7 across the POSES table in app/App.ts: with 700 every pose
  // ground level is within 20 m of the pre-PT1b value (worst cloud_walk -19,
  // fly_level +20; the flat poses move under 3 m), so the poses tools/scan_*.mjs
  // picked and the shot diffs stay comparable. Grid max 773 m, min -36 m.
  mountainMaxM: 700,
  continentalWavelengthM: 4800,
  continentalOctaves: 5,
  // broad ridges, few high octaves: at 1400 m/5 oct the crest sharpening
  // produced isolated needles at 8 m sampling (P1.3p shots,)
  ridgeWavelengthM: 2600,
  ridgeOctaves: 4,
  ridgePower: 1.9,
  // octaves are 2600 / 1300 / 650 / 325 m, ALL on (PT1b). Cutting the 325 m
  // octave was the old way to stop the far rings drawing a sawtooth of a
  // wavelength they cannot hold; the per-ring fade below does that per ring
  // instead, so the finest ring - the one under the player's feet - keeps every
  // octave.
  ridgeOctaveWeights: [1, 1, 1, 1],
  // 0.04, not 0.14: the crease rounding was a global band-aid for the same
  // sawtooth and it is what made crests look soft. 4% of wavelength (13 m at
  // 325 m) only stops the exact |noise| kink from becoming a 1-cell spike.
  ridgeCrease: 0.04,
  maskLow: 0.02,
  maskHigh: 0.5,
  warpWavelengthM: 2600,
  warpAmpM: 240,
  detailWavelengthM: 160,
  detailOctaves: 3,
  detailAmpM: 14,
  // 160 / 80 / 40 m, all on: the far lattice band-limits them itself, so the
  // near field gets the 80 and 40 m octaves back (PT1b).
  detailOctaveWeights: [1, 1, 1],
  // Metres, not continentality, and the ramp STARTS at the waterline: below 0 m
  // the floor is exactly the surveyed level minus the rebuilt shelf, so the range
  // bounds stay exact and the shallow basin stays smooth. `detailSeaHighM` is the
  // only definition of "shore" that survives a real elevation window.
  detailSeaLowM: 0,
  detailSeaHighM: 16,
  // fixed cuts. An octave survives a cut when its wavelength >= the cut. The
  // numbers come from the lattice each channel is drawn by (see the bands below),
  // not from taste: h_mid takes over at a 3.9 m lattice and is last used at a
  // 14.6 m one, so a 40 m wave would be 2.7 samples per wavelength at its far
  // edge - dropped. h_mid therefore keeps 80/160 m detail and the >=325 m ridge
  // octaves; the 40 m detail octave and the 2-15 m strata live only in h_full.
  // h_low (>= 160 m) is what the 14.6-24 m lattices at the horizon draw.
  midCutM: 64,
  lowCutM: 160,
  // The blend bands, metres from the camera. Since 10-31 these are DERIVED from
  // the one view-detail distance R (config/detailRings.ts: R, 1.5R, 1.5R, 2.5R) - the
  // values below are ringsFor(200), kept literal because the bake workers read
  // this file without detailRings. The older reasoning follows. The lattice a point is drawn by is
  // step = d / 102.4 m (the CDLOD cell of 32 m divided by the 31 edges of a
  // 32-vertex quad, i.e. 1.032), so 180-400 m is a 1.8-3.9 m lattice (mid hands
  // over to full just as the mesh can hold a 40 m wave), and 700-1500 m is
  // 6.8-14.6 m (low hands over to mid where a 160 m wave still fits in 11
  // cells). The far edge of the world is 2.5 km = a 24 m lattice.
  fullToMidNearM: 200,
  fullToMidFarM: 300,
  midToLowNearM: 300,
  midToLowFarM: 500,
  // Per cut: one finest node edge for the full cut (2 m - the near field keeps
  // its crest), and mid/low floor the crease at 2 x (cut / 102.4) m so the
  // coarse lattices round the 325 m ridge octave over tens of metres instead of
  // drawing the sawtooth called a jigsaw.
  creaseMinM: [2, 12, 48],
};

/** strata: the terrace modifier PORTED from ZyFou/ProceduralTerrains (MIT,
 * src/engine/terrain/noise/noiseTypes.js @8349b2c8c8637f355bfe17e01c76807d41994407)
 * and masked by slope and an area noise, so flats, valleys and the walk routes
 * stay exactly as smooth as before. Applied by `world/height/strata.ts` to the
 * MACRO term, before the walkable detail (the hard rule in world/height/height.ts:
 * one term owns one shape, and the detail stays walkable).
 *
 * `count` and `strength` are the source's canyon preset (14 benches over the
 * reference relief, eff 0.68). `smoothness` and `minCells` DEVIATE from the
 * source, and both deviations are the same fact: a morphing CDLOD lattice has a
 * Nyquist limit the source never had to respect. With the preset values (7
 * benches = 86 m, smoothness 0.34, minCells 3) the alias gate measured 30 px of
 * zigzag on the 1 m lattice and 8-10 px at 4-8 m on every pose with terraces
 * within 2 km - a bench period sampled by 3 cells IS a sawtooth, and the
 * curvature of a 0.34 riser shoulder exceeds 6 px even at 1 m spacing. The
 * values below hold the gate under 6 px (measured 2-6 px over slopes 0.6-1.6 at
 * 800 m) while keeping a visible 43 m bench. `minCells` is ours (see fitAmp). */
export interface StrataTuning {
  enabled: boolean;
  /** Source `count`: benches laid across `reliefRefM`. One bench is
   * reliefRefM/count metres thick (600/7 = 86 m here). 7 is the source's
   * realistic preset and the safe end for us: for a riser that is a fixed
   * FRACTION of the bench the tooth is 6 s^2 slope^2 / (smoothness^2 bench),
   * i.e. finer benches alias HARDER, so 14 (43 m) cost 19 m of tooth on the 4 m
   * ring where 7 holds under the gate. */
  count: number;
  /** Source `heightScale`: the height span those benches are laid over, metres. */
  reliefRefM: number;
  /** Source `smoothness`: the fraction of a bench the riser occupies. 0 is a
   * hard quantise (a one-cell spike: forbidden by the band rule), 1 is a ramp. */
  smoothness: number;
  /** Source `eff`: how far the height moves toward the terraced value. */
  strength: number;
  /** OURS: a bench's RISER (smoothness of its run along the slope) must span
   * this many lattice cells of the ring that draws it, or its amplitude fades
   * out over the next 2x. It is a tooth budget in disguise: at the top of the
   * fade ramp the riser is 2 * minCells * step wide and the tooth
   * 6 * bench * strength / (4 * minCells^2) metres (1.4 m at bench 86). */
  minCells: number;
  /** Baseline of the slope estimate, metres (widened to the ring's step). A
   * bench-scale number on purpose: the mask decides "is this a rock flank", and
   * a 24 m window measures the PT1 crease instead, whose gradient jumps 0.3/m -
   * the terrace correction then ramped from 0 to 12 m within 2 m and put a 12 m
   * tooth on the 1 m ring (seed 7 at (3659,-2236)). At
   * 120 m the mask's own spatial wavelength is >= 120 m, so the correction can
   * never turn on faster than the lattice can draw it. */
  slopeSampleM: number;
  /** |grad| of the UNSHAPED MACRO below which nothing is shaped (smoothstep).
   * 0.35 = 19 deg: benches, valley floors and the walk_path bench (21 deg) stay
   * exactly as they were; the source's material uses 0.34/0.64 for rock. */
  slopeLow: number;
  slopeHigh: number;
  /** Only the country where this noise is above `areaLow` gets strata, so the
   * front between shaped and unshaped country is soft. `areaLow` is in NOISE
   * units of a 2-octave fbm, whose measured distribution (seed 7, 60k samples,
   * ) is p50 0.00 / p60 0.10 / p70 0.21 / p95 0.57 - so 0.1 shapes
   * about 40 % of the world. Re-measure it if the octave count changes: a
   * threshold picked for a UNIFORM noise selects almost nothing, which is how
   * this first shipped zero terraces. */
  areaLow: number;
  areaWavelengthM: number;
  areaSoftness: number;
  /** Source `terrainParams.rockSlopeLo/Hi` (geologicalHybrid): the 1-normal.y
   * ramp where bare rock replaces soil in the material. Ported verbatim. */
  rockSlopeLo: number;
  rockSlopeHi: number;
  /** How much darker a bench riser is than a bench top in the material
   * (0 = no visible strata band, 1 = the riser loses all albedo). */
  bandContrast: number;
  /** look (review: evenly spaced horizontal beds read as a layer
   * cake). Regional dip of the bed surfaces, metres of height per metre of
   * ground, so the strata tilt across a range instead of sitting flat. */
  dipX: number;
  dipZ: number;
  /** How far the RISER slides inside its bed (0 = dead centre in every bed, so
   * the flat bench above each riser is evenly sized). 0.3 swings it between 0.2
   * and 0.8 of a bed, which is what makes the spacing uneven. Keep
   * `spacingJitter * 9.42 / bedPeriod < 1` or the terrace stops being monotone
   * (see `strataCoord`). */
  spacingJitter: number;
  /** Beds per full swing of `spacingJitter`. */
  bedPeriod: number;
  /** How far the whole sequence wobbles, in beds, over what ground wavelength:
   * bends the lines so they do not run dead parallel. */
  dipWave: number;
  dipWaveM: number;
}

export const STRATA_V1: StrataTuning = {
  enabled: true,
  count: 7,
  reliefRefM: 600,
  smoothness: 0.6,
  // the horizontal PT2 beds read as "jelly stripes" - strength 0.
  // T3 may bring strata back on CLIFF FACES only, tilted and cut by gullies, and
  // only against an approved shot. The rest of the tuning stays filled in so T3
  // can re-enable it; `world/height/strata.ts` returns h untouched at amp 0.
  strength: 0,
  minCells: 10,
  slopeSampleM: 120,
  slopeLow: 0.35,
  slopeHigh: 0.7,
  areaLow: 0.22,
  areaWavelengthM: 1500,
  areaSoftness: 0.12,
  rockSlopeLo: 0.34,
  rockSlopeHi: 0.64,
  bandContrast: 0,
  dipX: 0.3,
  dipZ: 0.15,
  spacingJitter: 0.2,
  bedPeriod: 7,
  dipWave: 0.3,
  dipWaveM: 1400
};

/** Metres the transform can add to (or take from) the macro field, used by the
 * range test: the terrace correction is at most half a bench plus the wobble
 * (`dipWave` benches), scaled by strength (the mask is <= 1). */
export const STRATA_RANGE_M =
  (STRATA_V1.reliefRefM / STRATA_V1.count) *
  (0.5 + STRATA_V1.dipWave) *
  STRATA_V1.strength;

/** Aliasing metric (render/terrain/aliasing.ts), reported by info().alias; the
 * pass/fail bar itself lives in tools/shots.mjs next to the seam gate. */
export const ALIAS_V1 = {
  /** Only nodes whose centre is within this of the camera are sampled: what the
   * frame shows is what the number must describe. */
  radiusM: 2000,
  /** rng lattice cells sampled per node; the number is reproducible for a seed. */
  cellsPerNode: 6
};

export interface LodTuning {
  /** Edge of the largest terrain squares, metres (as many as the view needs are laid side by side). */
  worldSizeM: number;
  /** Ground is drawn this far from the camera, metres (the camera's far plane). */
  reachM: number;
  /** Finest node edge, metres; vertex step = minSizeM / 64. */
  minSizeM: number;
  /** CDLOD split constant: split when camera dist < k * node size. */
  k: number;
  /** Skirt extrusion as a fraction of node size (crack cover depth). */
  skirtFactor: number;
}

export const LOD_V1: LodTuning = {
  worldSizeM: 16384,
  reachM: WORLD_REACH.ground,
  minSizeM: 64,
  k: 1.5625, // = detailRings ringsFor(200).lodK: 1 m vertices to 200 m
  skirtFactor: 0.125
};

/** GROUND-V2 B3 REDO (user: "we need more bump terrain even in close not just far
 * texture"): ONE scanned heightfield at a LARGE period (`periodM`), sampled from
 * the detail.webp B channel of the winning material(s). No POM, no noise stacks.
 * The 0.25 m fine node and the next CDLOD ring displace their vertices with it
 * and the fragment derives its hummock normal from the SAME field (3 finite-diff
 * taps), so hummocks show side-lit relief and shade; CPU plants read the same
 * table (world/hummock.ts) and sit on the hummocks. */
const BUMP_PERIOD_M = 5;
const BUMP_NEAR_M = 40;
const BUMP_FAR_M = 60;
const BUMP_HIGH_CUT_M = 60;
// lod-5 hummocks (periodM 5, 15.6 cm/texel after box averaging) have no
// energy above ~1 cycle/m; 0.5 m is above Nyquist and cuts fine-node verts 4x.
const BUMP_FINE_STEP_M = 0.5;
const BUMP_EDGE_FADE_M = 2;
const BUMP_NORMAL_STEP_M = 0.6;
const BUMP_MIP_LEVEL = 5;

export const GROUND_BUMP_V1 = {
  /** Gain on the finite-difference hummock normal (shading only, not geometry). */
  normalGain: 1.5,
  /** Explicit mip level of the 1024 px detail.webp B channel used for the
   * hummock field: lod 5 = 32x32 texels over periodM = ~15.6 cm/texel, so the
   * scan's fine detail cannot turn hummocks into 0.3-1 m black blotches. */
  mipLevel: BUMP_MIP_LEVEL,
  /** World period of the scanned height sample, metres (4-6 m hummocks). */
  periodM: BUMP_PERIOD_M,
  /** Full displacement within this 3D camera distance, metres. */
  nearM: BUMP_NEAR_M,
  /** Displacement faded to zero by this distance (40-60 m fade), metres. */
  farM: BUMP_FAR_M,
  /** Above this camera height above ground (m) no fine node or displacement runs. */
  cameraHighCutM: BUMP_HIGH_CUT_M,
  /** Fine lattice step on the camera's 64 m CDLOD node, metres. */
  fineStepM: BUMP_FINE_STEP_M,
  /** Fade at the fine node's edges so it meets its 1 m CDLOD neighbours. */
  edgeFadeM: BUMP_EDGE_FADE_M,
  /** Finite-difference step for the fragment hummock normal, metres. */
  normalStepM: BUMP_NORMAL_STEP_M,
  /** Shore SDF fade: hummock amplitude is 0 seaward / at the waterline and
   * reaches full strength `shoreFadeM` metres inland, so hummocks can never
   * move the foam line, wet sand band or beach width (planner 11:05). */
  shoreBandM: 15,
  /** Beach rise per metre inland used by the CPU twin where no baked SDF is
   * available: 15 m inland ~= 0.75 m above the sea line on a 5 % beach. */
  shoreFadeSlope: 0.05,
  /** `?bump=0` debug toggle; plain URL always on. */
  on: true
};

export const TERRAIN_RENDER = {
  /** A tile that takes over from its parent turns into itself over this long, ms. */
  arriveMs: 1400,
  /** Tiles applied per frame. A
   * tile costs FIVE GL uploads; the old 4/frame burst was the 101-135 ms terrain
   * frame the `?split=1` run measured, and a burst is also what fills the GPU
   * command ring (the flight p99). */
  uploadsPerFrame: 2,
  /** Stop applying tiles this frame once the uploads have spent this many
   * main-thread ms (review's "~2 ms estimated-ms budget"; measured, not
   * estimated). At least ONE tile always applies: progress guarantee. */
  uploadBudgetMs: 2,
  /** The band-limit itself is height tuning (`HEIGHT_V1.midCutM` / `lowCutM` and
   * the four blend bands), blended in the vertex shader from the live camera
   * distance (shaders/lib/cuts.glsl, twin in world/height/cuts.ts) - never
   * through a ring's vertex step and never by re-baking (TERRAIN_GUIDE R1/R2). */
  /** Resident chunks untouched for this long are evicted (LRU): keeps a short camera
   * move from re-requesting a chunk, without holding the whole visible tree forever.
   * SECONDS, not frames (WG2a): a frame budget tuned at 60 fps is 0.25 s on the WebGPU
   * path (360 fps at the vista pose), and it evicted 972 chunks in one approach - every
   * eviction re-spawns its node, so the tile stream never settled (bench row wg2a_vista9).
   * 1.5 s = the old 90 frames at 60 fps. */
  idleEvictSeconds: 1.5
};

/** How far from its start a journey may go, metres: past this a shader's 32-bit coordinates get coarser
 * than 16 mm. A new start (`?at=`) begins a new frame. */
export const WORLD_REACH_M = 200_000;

/** User 12-28 "still no bump in foot ground (pls not just texture)": the 5 m hummock
 * scan above measured rms 3 cm / peak +-11 cm on grass ground - flat to the eye. This
 * ONE relief field replaces it as real geometry on the near terrain AND on every grass
 * blade (both sample it on the GPU with the same fade, so blades sit on the bumps).
 * Two octaves of the scanned hummock tables (world/hummockTable.ts), each normalised
 * to [-1, 1] and rotated apart so the repeats never line up. No procedural noise.
 * The fade is GROUND_BUMP_V1.nearM..farM by 3D camera distance; zero on the beach. */
export const GROUND_RELIEF_V1 = {
  octaves: [
    /** tussock lumps: 0.5-2 m features (box-blurred once so 0.5 m vertices hold them) */
    { layer: 1, periodM: 5, rotDeg: 0, ampM: 0.2, blur: 2 },
    /** swales: 2-6 m rises and dips */
    { layer: 0, periodM: 19, rotDeg: 37, ampM: 0.3, blur: 1 }
  ],
  /** metres above the sea line: no relief below [0], full relief from [1] */
  seaFadeM: [0.4, 2.0] as const,
  /** finite-difference step for the shading normal, metres */
  normalStepM: 0.35,
  /** gain on that normal (shading only) */
  normalGain: 1.2,
  /** albedo darkening at the bottom of a dip (damp, sheltered soil reads in shade) */
  dipDark: 0.25,
  /** relief metres where the dip darkening starts [0] and is full [1] */
  dipM: [0.05, -0.25] as const
} as const;
