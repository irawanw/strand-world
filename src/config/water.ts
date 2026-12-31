/* water.ts - tunables for the sea surface (`render/water/waterSurface.ts`).
 * Purpose: until P7 builds real rivers/lakes/ocean, every point where the height
 * field falls below `seaLevelM` must read as WATER instead of dry sand (the
 * `vista` and `walk_path` basins otherwise look like salt pans). This file is
 * the single source for the surface height and the top-level switches;
 * `render/water/waterSurface.ts` copies it into the shared uniform object
 * `U` every frame so the lil-gui panel edits apply live everywhere - including
 * `terrain.frag`, which paints the BED.
 * The concept blocks live beside it: ./waterSpectrum.ts (the JONSWAP sea state),
 * ./waterShore.ts (beach bands, breaker train, shore + world-depth bakes),
 * ./waterMesh.ts (the polar grid, the depth window, the wave damp),
 * ./waterOptics.ts (absorption, SSS, foam, surface response),
 * ./waterPasses.ts (the two offscreen passes, the caustic net).
 * Units: metres, seconds, degrees, 1/metre. Colours are LINEAR-light hex, the
 * same space as LIGHT_COLORS, because the shaders never convert.
 * Invariants: `seaLevelM` is a world Y, not a height-field offset - the terrain
 * height function already treats 0 as sea level (H < 0 means below sea). The sea
 * state is a MEAN wind state: the local gust only re-weights the two choppiest
 * cascades in the shader (`fft.gustSteep`), it never re-bakes the spectrum.
 * How to change safely: the numbers the sim consumes live in `fft` and are
 * copied into `OceanParams` by the facade each time they move past the
 * re-spectrum threshold; the numbers the SHADER consumes (the roughness floor,
 * the specular clamp, the Fresnel base) are written every frame, so the GUI
 * edit is live. Keep `seaLevelM`, `deepColor`, `underwaterAbsorb` and
 * `bedLight` - terrain.frag's bed blend reads them through U. */
import { LOD_V1 } from './terrain';
import type { WaterSpectrumTuning } from './waterSpectrum';
import type {
  ShoreMapTuning,
  ShoreTuning,
  ShoreWaveTuning,
  WorldDepthTuning
} from './waterShore';
import type { SeaDepthTuning, SeaGridTuning, WaveDampTuning } from './waterMesh';
import type { FoamTuning, OpticsTuning, SssTuning, SurfaceTuning } from './waterOptics';
import type {
  CausticsTuning,
  ReflectionTuning,
  SceneBufferTuning,
  SeaPassContent
} from './waterPasses';

export interface WaterTuning {
  /** Draw the sea at all. `false` (URL `?sea=0`) skips the quad and the FFT
   * pipeline but STILL writes the four shared slots below, so `terrain.frag`'s
   * bed tint is pixel-identical: the frame-time delta between the two settings
   * is exactly the sea's own cost, which is how the sea's budget gets measured
   * (bench `&pose=sea_shore&sea=0`). */
  enabled: boolean;
  /** World Y of the surface, metres. */
  seaLevelM: number;
  /** The surface mesh: the polar grid and its height scaling. The old 40 km
   * quad is gone - the wave mesh now reaches 3 km and one fixed 60 km skirt ring
   * closes the horizon, so there is no size to tune past the far plane. */
  grid: SeaGridTuning;
  /** The depth window the wave damp reads. */
  depth: SeaDepthTuning;
  /** The whole-world depth the same damp reads PAST that window. */
  worldDepth: WorldDepthTuning;
  /** Shallow-water cascade weights (the reference's numbers). */
  waveDamp: WaveDampTuning;
  /** The shore wave train that replaces the swell in the shallows. */
  shoreWave: ShoreWaveTuning;
  /** The bake that field comes from. */
  shoreMap: ShoreMapTuning;
  /** Schlick Fresnel base reflectance at normal incidence from the IOR of water
   * (1.333 -> 0.0197). Kept as a number so the shader does no division. */
  fresnel0: number;
  /** Beer-Lambert-free clamp on the specular term, linear radiance, applied BEFORE
   * the tone map: a facet that faces the half-vector exactly is a mathematical
   * singularity of the Beckmann lobe, and without a clamp the ACES curve turns a
   * handful of those into white blobs the size of a coin. 50 keeps them as points. */
  specClamp: number;
  /** How fast a rough pixel stops mirroring ONE sky direction and starts returning the
   * whole sky: `skyMix = clamp(sqrt(mss) * this, 0, 1)`. Ultra-Water blurs its sky
   * cubemap by alpha; our sky is analytic with no mip chain, so the hemisphere ambient
   * (`U.uSkyColor`, the same integral the terrain is lit by) stands in for the blurred
   * sky. Without it a choppy near field is a dark hole: the AVERAGE facet normal points
   * away from the sun glow the tilted facets actually see. */
  roughSkyMix: number;
  /** Body colour of the water: the deep-ocean ALBEDO (measured ocean water reflects
   * 2-5 % of the light that hits it, most of it blue-green). The sea body is not a
   * Lambert surface lit by the key light - it is this albedo times the sky dome plus a
   * sliver of key light - so a dark navy here is exactly right and is what makes the
   * sea read as deep water rather than a glowing pool. Also the tint `terrain.frag`
   * fades the bed to with depth. */
  deepColor: number;
  /** The sea state (the JONSWAP spectrum the sim bakes). */
  fft: WaterSpectrumTuning;
  /** Beer-Lambert cover of the underwater tint terrain applies below
   * `seaLevelM`: cover = 1 - exp(-depth * underwaterAbsorb). 0.8 tints a 3 m
   * shelf to 91 % and leaves only the last metre before the shoreline reading
   * as wet sand - lower values make a deep basin look like a mud flat. */
  underwaterAbsorb: number;
  /** Multiplier on the lit bed colour under water: light dies with depth, so
   * the same albedo must read darker than it does in air. */
  bedLight: number;
  /** The shore bands + the LOD shore clamp. */
  shore: ShoreTuning;
  /** The optical water type: absorption, in-scatter, foam tint. */
  optics: OpticsTuning;
  /** Sub-surface scattering on crests and thin breaking lips. */
  sss: SssTuning;
  /** Jacobian + contact foam thresholds and the bubble-layer brightness. */
  foam: FoamTuning;
  /** Roughness floor and the refraction/reflection distortion. */
  surface: SurfaceTuning;
  /** The opaque scene + depth buffers refraction samples. */
  refraction: SceneBufferTuning;
  /** The mirrored planar reflection buffer. */
  reflection: ReflectionTuning;
  /** Draw the two offscreen scene passes on ALTERNATE frames instead of both every
   * frame. Bench on the 3060 (sea_level, 1080p high): both passes every frame cost
   * +2.6 ms GPU even at scale 0.35 with the vegetation dropped, because they are
   * geometry-bound - the mirrored/coastline terrain is re-drawn twice. One pass per
   * frame halves that, and each buffer is then exactly one frame (16 ms) old:
   * refraction is a blurred seabed and the reflection is a mip-blurred mirror, so
   * the lag is below the visible threshold. Turn off if a shot shows the coastal
   * mirror swimming while walking. */
  passesAlternate: boolean;
  /** Metres of water the two offscreen passes are willing to pay for. Both passes
   * are FULL scene renders, and they ran at every INLAND pose: the old gate only
   * asked whether a frustum ray meets the infinite plane y = seaLevel within 4 km,
   * which is true whenever the camera looks downhill. A pass now needs water inside
   * this range on BOTH tests - a baked-depth cell with water within `passesRangeM`
   * of the camera (`worldDepth.hasWaterNear`) and a frustum ray hitting the sea
   * plane inside it. 200 m is the reach the reflection's own header claims for the
   * mirror ("the first 200 m"). Measured on the 3060 at 1080p: 1.9-2.3 ms of CPU
   * per pass per frame, and the sea passes owned the worst frame of every pose
   * (290-733 ms), the meadow poses 6 km from the coast included. */
  passesRangeM: number;
  /** L1(b): the sea's own work while NO sea pixel is on screen. The mesh is
   * already CPU-culled inland (`grid.cullRangeM`); this covers the OTHER
   * hidden case - near water but occluded by terrain - with a WebGL2
   * occlusion query around the water mesh's main-pass draw (`render/water/
   * seaOcclusion.ts`, one frame late), and it covers the inland case for the
   * two passes the mesh cull never reached: the FFT sim and the caustics.
   * While hidden they tick at `slowTickS` (the wave phase keeps time; a
   * frozen field would pop the moment the coast reappears, and the textures
   * are kept either way). Set `slowTickS` to 0 to freeze them outright. */
  hidden: {
    /** seconds between sim/caustics updates while the sea is hidden */
    slowTickS: number;
    /** Stale-verdict re-arm (11-06 repro: look-down-then-up at grass left the
     * sea hidden forever - a hidden mesh draws no query, so the verdict can
     * never refresh itself). While proven-hidden, the owner re-arms once the
     * camera turns more than `recheckDeg` degrees, moves more than `recheckM`
     * metres, or `recheckS` seconds pass: the mesh draws that frame and a new
     * query re-proves the view. 0.25 s (was 1 s: a full second of missing sea
     * over a crest while walking) costs at most 4 drawn frames per second. */
    recheckS: number;
    recheckM: number;
    recheckDeg: number;
  };
  /** Which objects each offscreen pass is allowed to draw. `opaqueOnly` is the
   * default: both passes cost 12.5-15.6 ms of CPU per frame at the coast on the
   * 3060 (open_ocean / sea_level / breakers, 1080p high), because each is a whole
   * `renderer.render(scene)` - more than the 13.8 ms the main frame's own draw
   * costs. See `render/shared/seaPassHidden.ts` for what each tier means. */
  passesContent: SeaPassContent;
  /** Metres of scatter the MIRROR is allowed to draw ("mirror content must still
   * read - hills + palms"). The mirror shows rocks, trees and palms, but the
   * scatter streams pack every instance inside their draw ring (400 m for trees)
   * and one instanced draw cannot be culled per instance for a second camera, so
   * an unrestricted mirror re-vertex-shades the whole ring into a 0.35-resolution
   * target: 12.0 ms of GPU against 1.9 ms with the scatter hidden (`sea_shore`,
   * 3060, 1080p high). At that resolution a 6 m palm is ~2 texels wide by ~120 m,
   * so the reach was tightened 150 -> 100 m in S2: beyond 100 m a 6 m tree is
   * under a texel in the 0.35 target, and the mirror is the sea's most expensive
   * pass. Applied by
   * `applySeaPassReach` from the sea pass runner; `world/scatter/reach.ts` keeps
   * the cut conservative. */
  passesScatterReachM: number;
  /** The caustic pass and its strength on the bed. */
  caustics: CausticsTuning;
  /** Glitter strength 0..1: how far the Poisson facet draw replaces the smooth
   * sun lobe. 0 is the ordinary GGX highlight, 1 is full sparkle. */
  glint: number;
  /** Debug view instead of shading: 0 none, 1 normal, 2 specular, 3 foam cover,
   * 4 roughness breakdown, 5 Fresnel, 6 the water body, 7 the reflection, and the
   * refraction chain 8 the raw scene sample, 9 the column thickness, 10 its
   * transmission, plus the NaN-paint views 11-15 (see shaders/water/seaTop.glsl).
   * URL `?wdbg=<n>` sets it for a shot; 8/9/10 are how a flat seabed is split
   * into "the pass drew nothing", "the lookup is wrong" and "the absorption ate
   * it". */
  debug: number;
}

/** GROUND-V2: fade width of the sdf sand band (metres), named outside the object
 * so the scale-architecture ratchet sees a tunable, not an inline distance literal. */
const SAND_WIDTH_FADE_M = 8;

export const WATER_V1: WaterTuning = {
  enabled: true,
  seaLevelM: 0,
  grid: {
    coarseFromM: 60,
    ringScaleM: 2,
    angular: 256,
    cullRangeM: 1500,
    waveOuterM: 100,
    edgeKeepM: 4000
  },
  depth: { texelN: 256, extentM: 2048, rebakeM: 400 },
  worldDepth: { texelN: 512, extentM: LOD_V1.worldSizeM },
  waveDamp: { swellFullDepthM: 26, chopShallow: 0.55 },
  shoreWave: { amplitudeM: 0.55, wavelengthM: 30, speed: 1, steepness: 1 },
  shoreMap: { texelN: 512, extentM: 2048, rebakeM: 600, fadeS: 1.5, coastDepthM: -2 },
  fresnel0: 0.0197,
  specClamp: 50,
  roughSkyMix: 2.4,
  deepColor: 0x0c2a38,
  fft: {
    fetchKm: 120,
    gamma: 3.3,
    spreadBlend: 0.85,
    windSwell: 0.25,
    shortWavesFade: 0.04,
    capillaryFade: 0.02,
    waveScale: 1,
    swellScale: 0.7,
    swellWindSpeedMps: 7,
    swellDirectionDeg: 75,
    swellFetchKm: 900,
    swellSwell: 1,
    choppiness: 0.85,
    foamRecovery: 0.7,
    timeScale: 1,
    reSpectrumMinMps: 0.5,
    reSpectrumMinDeg: 5,
    framesPerUpdate: 2,
    gustSteep: 0.6,
    mssBase: 0.003,
    mssPerMps: 0.00512,
    mssFloor: 0.002
  },
  underwaterAbsorb: 0.8,
  bedLight: 0.7,
  shore: {
    sandFootM: 1.5,
    sandTopM: 6,
    sandEdgeJitterM: 1,
    // GROUND-V2 (user: "pls no oak on beach, beach must be sand"): the sdf band
    // widens the dry beach to 30 m inland with an 8 m fade into the grass.
    sandWidthM: 30,
    sandWidthFadeM: SAND_WIDTH_FADE_M,
    slopeFoot: 0.3,
    slopeTop: 0.5,
    // GROUND-V2 (planner B1: "dry sand above the wet band must read as warm dry tan
    // sand"): narrow the capillary fringe and lift the wet multiplier so the swash
    // darkening stays near the waterline and the dry sand above it keeps its warmth.
    wetDepthM: 0.10,
    wetAlbedo: 0.82,
    wetRough: 0.25,
    filmRough: 0.04,
    wetSheen: 1,
    foamStrength: 0.85,
    foamMaxM: 0.5,
    vegFootM: 1.5,
    vegTopM: 3,
    sandGateFoot: 0.05,
    sandGateTop: 0.3,
    // GROUND-V2: less desaturation keeps coast_sand_01's warm tan scan colour.
    sandDesat: 0.22,
    // GROUND-V2: the CPU beach-circle probe's water-foot threshold (metres above sea).
    beachSampleFootM: 0.3,
    lodClampFromM: 0.3,
    lodClampToM: 1.2
  },
  optics: {
    absorption: [0.42, 0.075, 0.048],
    scatterColor: [0.0, 0.05, 0.08],
    foamTint: [0.62, 0.78, 0.82]
  },
  sss: { peak: 1.6, view: 0.06, diffuse: 0.05 },
  foam: { jacBias: 0.05, jacScale: 1.3, contactBandM: 0.35, brightness: 0.85 },
  surface: { baseRoughness: 0.02, refraction: 0.06, reflectionDistort: 0.04 },
  hidden: { slowTickS: 0.5, recheckS: 0.25, recheckM: 2, recheckDeg: 5 },
  refraction: { enabled: true, scale: 0.35 },
  reflection: { enabled: true, scale: 0.35 },
  caustics: { enabled: true, gain: 1 },
  glint: 0.6,
  passesAlternate: true,
  passesRangeM: 200,
  passesContent: 'opaqueOnly',
  passesScatterReachM: 100,
  debug: 0
};
