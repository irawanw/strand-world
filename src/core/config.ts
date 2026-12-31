/* config.ts - URL-parameter config: the single source of run settings.
 * Purpose: shots (`?seed=7&pose=side&quality=low`), bench (`?bench=1`) and
 * interactive dev (`?debug=1`) all enter through parseConfig, so a run is
 * fully reproducible from its URL.
 * Invariants: parseConfig never throws - invalid values fall back to
 * defaults; seed is coerced to uint32 because rng domains are uint32.
 * How to change safely: keep defaults stable (shot baselines pin seed 7);
 * new params go through here, never ad-hoc URLSearchParams elsewhere. */
import { clamp, clampToWorld } from './math';
import { PERF_LOOK_V1 } from '../config/perfLook';
import { SEA_PASS_CONTENTS, type SeaPassContent } from '../config/waterPasses';
import { LOD_V1, WORLD_EDGE_MARGIN_M } from '../config/terrain';
import { FORBS_V1 } from '../config/forbs';
import { tree3dDefault } from '../config/realism';
import { NEAR_HEAD_V1, resolveNearHeadArms, type NearHeadArms } from '../config/forbNearHead';
import { resolveRes, type Arms, parseArms } from './configArms';
import { FOREST_WALK_LAB } from '../config/forestWalkLab';

export type Quality = 'low' | 'medium' | 'high';
/** Which renderer the app boots (the WebGPU migration switch). `webgl` is the
 * `WebGLRenderer` + GLSL path that ships today and stays the DEFAULT until the
 * WebGPU path passes every gate;
 * `webgpu` is the parallel `WebGPURenderer` + TSL path. The switch is a URL
 * parameter and nothing else, so one build serves both backends and every
 * WebGL-vs-WebGPU plate is the same commit. */
export type GpuBackend = 'webgl' | 'webgpu';

/** `?cam=x,z,y,yaw,pitch,tHours`: an explicit camera in the URL.
 * The order matches the POSES table (x, z, y, yaw, pitch) plus the hour of day, so a
 * pose row and a cam URL are the same six numbers; yaw/pitch are RADIANS (the pose
 * convention, `camera.rotation.set(pitch, yaw, 0)` with order YXZ). */
export interface CamSpec {
  x: number;
  z: number;
  y: number;
  yaw: number;
  pitch: number;
  tHours: number;
}

export interface Config extends Arms {
  seed: number;
  quality: Quality;
  /** `?cam=`: the camera as typed; null when absent or malformed. It OVERRIDES
   * `pose` at the App's pose path — the HUD's Key C writes exactly this URL so a
   * reviewer can open the user's exact view at strand.example.com. */
  cam: CamSpec | null;
  pose: string;
  /** `?lab=fw` boots the high-quality forest-walk lab: the /wg-test/ WebGPU
   * system set, SI forest OFF, spawn at the stand edge. The lab's counts, seed,
   * spawn and cams live in config/forestWalkLab.ts (composition as data). */
  labFw: boolean;
  debug: boolean;
  bench: boolean;
  /** `?gpu=webgpu` boots the WebGPU path; absent or anything else is `webgl`.
   * Until the WebGPU renderer behind it lands,
   * a `webgpu` request still renders on WebGL and says so (info().gpu.actual), so a
   * bench row can never silently claim a WebGPU number it did not measure. */
  gpu: GpuBackend;
  /** renderer pixel-ratio scale, 0.5..2 */
  res: number;
  /** Hour of the solar day from `?t=17.5` (0..24), or null to use the pose's
   * own time of day. One URL pins the sky for a shot or a bug report. */
  timeHours: number | null;
  /** Rain intensity 0..1 from `?rain=0.8`, or null to use the pose's own weather
   * Like `?t=`, it lets one URL reproduce a wet shot exactly. */
  rain: number | null;
  /** The MEAN wind the sea spectrum is baked from, from `?wind=14` (m/s) and
   * `?winddir=245` (compass heading the wind blows toward, deg) - PO1. Like `?t=`
   * and `?rain=`, one URL reproduces a calm or a rough sea exactly; null keeps the
   * tuning in config/wind.ts. */
  windMps: number | null;
  windDirDeg: number | null;
  /** Ground cover: `?veg=test` freezes a 60 m scatter patch around the
   * pose's eye for the agreed close look (TERRAIN_GUIDE 15); anything else
   * is the normal unlimited world. */
  veg: 'all' | 'test';
  /** P2 spike `?tree3d=1`: card-free 3D trees, stochastic leaf thinning (docs/arch/P2_TREE3D_BRIEF.md). Off = byte-identical. */
  tree3d: boolean;
  /** The sea: `?sea=0` turns the surface and its FFT pipeline off while the
   * shared water slots stay written, so a shot or a bench run can measure the sea's
   * own cost against the same terrain. Anything else is the normal sea. */
  sea: boolean;
  /** `?angular=256`: the sea grid's vertices per ring (config/water.ts `grid.angular`,
   * the reference ships 384). A cost A/B: the grid and
   * its band-limit pitch are rebuilt from this at boot, so a bench run can time two
   * densities without a rebuild. null keeps the tuning. */
  seaAngular: number | null;
  /** `?wdbg=3`: the sea's own debug view (config/water.ts `debug`) - 1 normal,
   * 2 specular, 3 foam (crest, cover, shore), 4 roughness (alpha, geometric,
   * unresolved), 5 Fresnel, 6 the water body, 7 the reflection, and the refraction
   * chain 8 the raw scene sample, 9 the column thickness, 10 its transmission.
   * Absent or 0 is the shading. The views split a flat seabed into "the
   * pass drew nothing", "the lookup lands wrong" and "absorption ate it". */
  waterDebug: number;
  /** `?glint=0`: kill the sun-glitter multiplier (config/water.ts `glint`,
   * lib/glint.glsl). The hill_ocean "lens" patch bisect - the Poisson facet
   * draw is the suspect, so the shot harness needs to switch ONLY it.
   * null keeps the tuning (0.6). */
  waterGlint: number | null;
  /** `?refr=0`: no refraction pass; `?refl=0`: no planar reflection pass (the two
   * `enabled` slots in config/water.ts). A cost A/B: the offscreen scene renders
   * ARE the price of a see-through sea, so each needs its own switch to be timed
   * alone on the 3060. */
  waterRefraction: boolean;
  /** `?refl=0`: no planar reflection pass (config/water.ts `reflection.enabled`). */
  waterReflection: boolean;
  /** `?seapass=opaqueOnly|full|bare`: what the two offscreen sea passes draw
   * (config/water.ts `passesContent`, PF1b). null keeps the tuning. One build then
   * answers the cost A/B: 12.5-15.6 ms of CPU per pass at the coast came from drawing
   * the whole frustum, so the content list is the knob the review gates on. */
  seaPassContent: SeaPassContent | null;
  /** `?detail=300`: the view-detail ring in metres (config/detailRings.ts), the
   * URL twin of the debug panel's DETAIL DISTANCE slider; null keeps 200. */
  detailM: number | null;
  /** `?off=<bitmask>`: disables post-mix albedo terms, see
   * `uniforms.ts` `uOffMask` for the bit table. 0 = every term on. */
  off: number;
  /** `?wg2ab=<bitmask>`: the TEXTURED-path split (sharp=0 / stored mean / plain UV /
  * scan slot 0), see `uniforms.ts` `uWg2Ab`. 0 = normal. */
  wg2ab: number;
  /** `?flat=<m>`: L2.1 cost probe - stored-mean flat ground past m metres of view
   * depth (`uniforms.ts` `uFlatPast`). 0 = off, the shipped value. */
  flatPast: number;
  /** `?tb=<k>`: P2a - a multiplier on the armed composition's trail bump height
   * (`uTrailBumpK`). 1 = the config value, 0 = off; ABSENT is 1, a present 0 stays 0. */
  trailBumpK: number;
  /** `?stageMask=<bitmask>`: L2.1 cost probe - run ONLY the set ground stages
   * (`uniforms.ts` `uStageMask` for the bit table). 0 = every stage. */
  stageMask: number;
  /** `?sky=0`: no sky dome at all (a sky-cost A/B; the fog still evaluates the sky
   * model per pixel, so this removes the DOME, which is what a per-backend cost needs).
   * A dome-less frame shows the clear colour, so it is a measurement switch, not a look. */
  sky: boolean;
  /** `?terrain=0`: no terrain system at all, in BOTH backends - the A/B that prices
   * the ground's own share of `main` (the GPU-ms gate: WebGPU terrain <= the WebGL
   * terrain segment). A ground-less frame is a measurement switch, not a look. */
  terrain: boolean;
  /** `?clouds=0`: no cloud sheet and no low bank, in BOTH backends. The sky
   * comparison needs it: the TSL sky lands before the cloud composite, so a
   * cloudless A/B isolates the atmosphere/sun/fog model the two backends must agree
   * on, and a with-clouds pair then measures what the cloud system itself costs. */
  clouds: boolean;
  /** `?dbg=1`: the ground DEBUG view in terrain.frag - 0 off, 1 the winning splat
   * layer as false colour, 2 the second layer's weight, 3 slope/curvature/moisture
   * as RGB, 4 the SECOND layer as false colour, 5 the SCAN the winning layer drew
   * (black = the layer's own scan, one hue per variant): the tool that names a
   * camouflage blob by its rule, or by the scan that painted it, instead of by guessing.
   * Lit shading, fog and the shore paint are skipped, so what you see is the rule table's
   * answer at that pixel and nothing else. The probes added later are 6 the CDLOD node
   * that drew the pixel, 7 the shading normal, 8 the height wrapped every 16 m, 9 the
   * swash mask (r film, g wetness, b edge foam) and 10 the caustic net the
   * seabed gets (grey, 0.25 = the field's mean of 1); the ceiling is `DEBUG_VIEWS`. */
  debugView: number;
  /** `?pan=<deg/s>`: turn the camera at a constant yaw rate after the pose is
   * applied. The user's desktop bug - black "broken TV"
   * patches on the ocean that MOVE AND FLICKER WITH CAMERA MOTION - cannot be
   * reproduced by a still pose, and every harness so far shoots stills. A slow
   * pan is the cheapest camera motion that still exercises reprojection, the
   * sea's screen-space passes and the LOD/streaming path. null = no pan. */
  panDegS: number | null;
  /** `?cover=0`: no grass and no scatter (rocks, shrubs), the same way `?sea=0`
   * removes the sea. The A/B that says whether a camouflage patch on the ground
   * is the SPLAT or the ground COVER drawn on top of it. */
  cover: boolean;
  /** `?grass=0`: grass only, with `?cover` still on — isolates the grass cost from the
   *  rock/shrub/tree scatter cost (C6; `?cover=0` kills both and cannot attribute). */
  grass: boolean;
  /** `?scatter=0`: the rock/shrub/tree scatter only, with `?cover` still on — the
   *  complementary half of the `?grass` A/B (C6). */
  scatter: boolean;
  /** `?turf=0`: OFF the C3 inner-ring turf kind AND the C2 ground turf
   * pattern together - the GPU-ms A/B that prices the 0-8 m turf (cut the ring
   * if it costs more than 1.5 ms at veg_walk). */
  turf: boolean;
  /** `?macro=0`: skip the L2.3 macro-field boot bake - every consumer computes
   * the field again (the byte-identical pre-L2.3 path). The GPU-ms A/B that
   * prices the bake on the ground fragment and the grass vertex. */
  macroBake: boolean;
  /** `?near=0`: OFF the B2 wrapped near lattice (the GPU-ms A/B that prices
   * the 0-4.5 m field). */
  near: boolean;
  /** `?dan=0` OFF / `?dan=1` ON the C1 forb field; default FORBS_V1.enabled. */
  forb: boolean;
  /** `?dandbg=1`: C1 debug probe - forces the forb mesh
   * visible (skips the AGL fade), forces real plant sizes, scales every plant
   * x10 and paints the heads magenta: one shot separates "placement/draw is
   * broken" (nothing visible) from "the look is buried" (magenta blobs). */
  forbDebug: boolean;
  /** `?nh=1` draws the real-geometry near daisy head
   * (render/veg/nearHeadSystem.ts); `?nhDbg=1` paints its shading normal.
   * Both default OFF (config/forbNearHead.ts), so the golden is untouched. */
  nearHead: NearHeadArms;
  /** `?mosspot=0`: OFF the moss PHOTO detail (uMossPhoto.w -> 0). The A/B: the
   * veg_moss "camouflage print" is either the scan
   * luminance detail (this) or the cushion bump (`mossBump`) - shoot both. */
  mossPhoto: boolean;
  /** `?mossgl=0`: OFF the ground MOSS PAINT entirely (uMoss.x gain -> 0).
   * An A/B that separates "the moss decal glows" from
   * "the bare floor under the mask is bright" at the hill_ocean lens cam. */
  mossGround: boolean;
  /** `?mossbump=0`: OFF the moss cushion bump (uMoss.y -> 0, kills gx/gz AND
   * the cm tips gradient). The other half of the moss detail A/B. */
  mossBump: boolean;
  /** `?tuft=0`: OFF the moss TUFT kind (the grass pass's second population).
   * The walk_ground "black shard" A/B - blades vs domes. */
  tuft: boolean;
  /** `?blades=0`: OFF the grass BLADE kind (the third half of the grass
   * population A/B: blades vs tufts vs turf). */
  blades: boolean;
  /** `?gpucheck=1`: after the first frames, compare the LINKED shader programs with the
   * CPU-side std140 model of the `GroundTables` uniform buffer (the driver's own
   * UNIFORM_OFFSET / UNIFORM_ARRAY_STRIDE) and log the result. a wrong stride or
   * member order compiles, links and paints the ground with its neighbours' bytes, so the
   * unit test's model needs the driver as a second opinion. Off by default: it walks every
   * program once. */
  gpuCheck: boolean;
  /** `?tncheck=1`: debug arm for the TSL texture-node patch. Keeps three's per-object
   * TextureNode update alive for flip-Y nodes and counts per-draw flip-class mismatches
   * into `__STRAND.info().tnMismatch`. Off by default; it only slows the CPU down. */
  tncheck: boolean;
  /** `?prof=1`: time every system's `update()` and the render halves, keep the
   * slowest few frames with their per-segment split and warn on each one: the
   * 3060 profile showed 279-355 ms frames at a still camera and
   * could not say which system paid. Off by default - it reads the clock once per
   * segment, about 40 times a frame. */
  prof: boolean;
  /** `?profslow=<ms>`: the frame cost that gets recorded (default 50). */
  profSlowMs: number;
  /** `?notimer=1`: keep bench mode but create NO GPU timer queries. ANGLE
   * emulates EXT_disjoint_timer_query_webgl2 with a capped query pool (~256
   * concurrent, cpu2_seaprof runs 11-02: 247 outstanding at run end); when the
   * pool saturates, begin/endQuery and getQueryParameter block on the GPU and
   * the p99 tail becomes measurement-induced. Use this to price a frame
   * WITHOUT the observer. */
  notimer: boolean;
  /** `?split=1`: the main scene draw runs as FOUR staged passes (terrain, veg,
   * grass, sea, then everything else) with `autoClear` off between them, each
   * timed with `performance.now` and logged when > 50 ms. CPU2 diagnostic: the
   * p99 tail hides inside one `renderer.render` call; this says WHICH part
   * owns the slow frame. Costs a visibility-flag swap per frame - bench only. */
  split: boolean;
}

/* The non-arm defaults. The experiment/look arms have NO default here:
 * parseArms (configArms.ts) is their only source, so a default cannot be set in
 * one table and silently overridden by the other. */
export const DEFAULTS: Omit<Config, keyof Arms> = {
  seed: 7,
  quality: 'high',
  cam: null,
  pose: 'default',
  labFw: false,
  debug: false,
  bench: false,
  gpu: 'webgl',
  res: PERF_LOOK_V1.resScale,
  timeHours: null,
  rain: null,
  windMps: null,
  windDirDeg: null,
  veg: 'all',
  tree3d: false,
  sea: true,
  seaAngular: null,
  waterDebug: 0,
  waterGlint: null,
  waterRefraction: true,
  waterReflection: true,
  seaPassContent: null,
  detailM: null,
  debugView: 0,
  panDegS: null,
  gpuCheck: false,
  tncheck: false,
  prof: false,
  profSlowMs: 50,
  notimer: false,
  split: false,
  cover: true,
  grass: true,
  scatter: true,
  turf: true,
  macroBake: true,
  near: true,
  mossPhoto: true,
  forb: FORBS_V1.enabled,
  forbDebug: false,
  // ?nh / ?nhDbg (config/forbNearHead.ts): off until asked for
  // ?nhd / ?nhn / ?nhy / ?nhp = one species' near mesh off; see config/forbNearHead.ts
  nearHead: { enabled: NEAR_HEAD_V1.enabled, dbg: false, daisy: true, dandelion: true, yarrow: true, poppy: true },
  mossBump: true,
  mossGround: true,
  tuft: true,
  terrain: true,
  clouds: true,
  blades: true,
  sky: true,
  off: 0,
  wg2ab: 0,
  flatPast: 0,
  trailBumpK: 1,
  stageMask: 0,
};

const QUALITIES: readonly string[] = ['low', 'medium', 'high'];
/** the number of debug views terrain.frag implements (0 = off); 6 = the node that
 * drew the pixel, 7 = the final shading normal, 9 = the swash mask, 10 = the bed
 * caustic net, 46 = NaN-paint, 47 = albedo before lighting, 48/49 = LOW-cut normal
 * slope, 50 = the moss mask, 51/52/53 = the BLADE ISOLATION views in grass.frag,
 * 60-79 = the REALISM range (docs/realism, RECIPES Recipe I: 60 = the shadow cascade
 * bands); the ceiling is 79 so R1-R9 have room, and `?dbg=60` clamps to it. */
export const DEBUG_VIEWS = 79;
/** the number of debug views water.frag implements (0 = off); the ceiling of
 * `?wdbg=` - see `Config.waterDebug`; 11-14 are the NaN-paint views (disp/slope
 * samples, normal, foam Jacobian, depth/shore path) */
const WATER_DEBUG_VIEWS = 14;
/** `?seapass=` as typed: anything else is null, which means "keep the tuning". */
function isSeaPassContent(v: string | null): SeaPassContent | null {
  return SEA_PASS_CONTENTS.includes(v as SeaPassContent) ? (v as SeaPassContent) : null;
}
/* One full turn: the yaw normalisation bound. rotation.y is periodic, and the HUD's
 * Key C writes the LIVE value, which a long `?pan=` run can leave outside one turn —
 * so yaw WRAPS into [0, 2pi) instead of being clamped (clamping would move the view). */
const YAW_PERIOD = Math.PI * 2;

/** The regressed HUD wrote `tHours = trueHour * 24`: a pose whose `timeOfDay`
 * held HOURS (8.4) instead of a fraction (0.35) made the HUD emit 201.60. A
 * copied link from that build must still open at the same daytime frame, so undo
 * that exact double scale (8.40 h round-trips to a 2-decimal hour). A plain
 * out-of-range value (e.g. 25 h) is NOT a scale artifact and stays clamped. */
function unscaleCopiedHours(t: number): number {
  while (t > 24) {
    const scaled = (t * 100) / 24;
    if (Math.abs(scaled - Math.round(scaled)) > 1e-6) break;
    t /= 24;
  }
  return t;
}

/** `?cam=x,z,y,yaw,pitch,tHours[,extra]`: six finite numbers or the HUD's
 * seven or null. A malformed cam must NOT silently become some default camera —
 * it returns null so the App falls back to `?pose=`, and a typo in a pasted URL
 * still lands somewhere sane. The first five fields are the camera in POSE order;
 * the LAST is the hour, so the HUD's optional 7th field (its own extra) cannot
 * shift the hour. x/z go through the SAME world clamp `App.applyPose` uses (one
 * rule, two callers); pitch clamps to +/-90 deg (past it the camera flips),
 * tHours to the day. */
function parseCam(v: string | null): CamSpec | null {
  if (v === null) return null;
  const parts = v.split(',').map((s) => Number.parseFloat(s));
  if ((parts.length !== 6 && parts.length !== 7) || parts.some((n) => !Number.isFinite(n))) return null;
  const half = LOD_V1.worldSizeM / 2;
  // Wrap ONLY outside one turn: a value already in [0, 2pi) passes through bit-exact,
  // so a copied URL round-trips (the HUD writes the live rotation.y).
  let yaw = parts[3]!;
  if (yaw < 0 || yaw >= YAW_PERIOD) yaw = ((yaw % YAW_PERIOD) + YAW_PERIOD) % YAW_PERIOD;
  return {
    x: clampToWorld(parts[0]!, half, WORLD_EDGE_MARGIN_M),
    z: clampToWorld(parts[1]!, half, WORLD_EDGE_MARGIN_M),
    y: clamp(parts[2]!, -1024, 8192),
    yaw,
    pitch: clamp(parts[4]!, -Math.PI / 2, Math.PI / 2),
    tHours: clamp(unscaleCopiedHours(parts.at(-1)!), 0, 24)
  };
}
export function parseConfig(search: string): Config {
  const p = new URLSearchParams(search), seedRaw = Number.parseInt(p.get('seed') ?? '', 10);
  const quality = p.get('quality');
  const resRaw = Number.parseFloat(p.get('res') ?? '');
  const tRaw = Number.parseFloat(p.get('t') ?? '');
  const rainRaw = Number.parseFloat(p.get('rain') ?? '');
  const windRaw = Number.parseFloat(p.get('wind') ?? '');
  const windDirRaw = Number.parseFloat(p.get('winddir') ?? '');
  const detailRaw = Number.parseFloat(p.get('detail') ?? '');
  const dbgRaw = Number.parseFloat(p.get('dbg') ?? ''), panRaw = Number.parseFloat(p.get('pan') ?? '');
  const angularRaw = Number.parseFloat(p.get('angular') ?? '');
  const wdbgRaw = Number.parseFloat(p.get('wdbg') ?? '');
  const glintRaw = Number.parseFloat(p.get('glint') ?? '');
  const profSlowRaw = Number.parseFloat(p.get('profslow') ?? '');
  const flag = (k: string): boolean => p.get(k) !== null && p.get(k) !== '0', num = (k: string): number => Number.parseFloat(p.get(k) ?? '') || 0;
  const labFw = p.get('lab') === 'fw';
  return {
    seed: Number.isFinite(seedRaw) ? seedRaw >>> 0 : DEFAULTS.seed,
    quality: quality !== null && QUALITIES.includes(quality) ? (quality as Quality) : DEFAULTS.quality,
    // An explicit ?cam or ?pose always wins. With neither, the lab spawns at
    // the stand edge from config/forestWalkLab.ts instead of the game's default pose.
    cam: parseCam(p.get('cam')) ?? (labFw && p.get('pose') === null
      ? { ...FOREST_WALK_LAB.spawn } : null),
    pose: p.get('pose') || DEFAULTS.pose,
    labFw,
    debug: flag('debug'),
    bench: flag('bench'),
    gpu: p.get('gpu') === 'webgpu' ? 'webgpu' : 'webgl',
    res: resolveRes(resRaw, p.get('perf')),
    timeHours: Number.isFinite(tRaw) ? clamp(tRaw, 0, 24) : null,
    rain: Number.isFinite(rainRaw) ? clamp(rainRaw, 0, 1) : null,
    windMps: Number.isFinite(windRaw) ? clamp(windRaw, 0, 40) : null,
    windDirDeg: Number.isFinite(windDirRaw) ? clamp(windDirRaw, 0, 360) : null,
    veg: p.get('veg') === 'test' ? 'test' : 'all',
    /* RP1 (planner RP1 brief): real mode defaults to the mesh crown (LOD fix); `tree3d=0` = A/B arm; the mode branch lives in the overlay (arch 4.4), so live stays exact. */
    tree3d: tree3dDefault(p.get('tree3d')),
    sea: p.get('sea') !== '0',
    seaAngular: Number.isFinite(angularRaw) ? clamp(Math.round(angularRaw / 2) * 2, 64, 768) : null,
    waterDebug: Number.isFinite(wdbgRaw) ? clamp(Math.round(wdbgRaw), 0, WATER_DEBUG_VIEWS) : 0,
    waterGlint: Number.isFinite(glintRaw) ? clamp(glintRaw, 0, 1) : null,
    waterRefraction: p.get('refr') !== '0',
    waterReflection: p.get('refl') !== '0',
    seaPassContent: isSeaPassContent(p.get('seapass')),
    detailM: Number.isFinite(detailRaw) ? clamp(detailRaw, 50, 500) : null,
    debugView: Number.isFinite(dbgRaw) ? clamp(Math.round(dbgRaw), 0, DEBUG_VIEWS) : 0,
    panDegS: Number.isFinite(panRaw) ? clamp(panRaw, -90, 90) : null,
    gpuCheck: flag('gpucheck'),
    tncheck: flag('tncheck'),
    prof: flag('prof'),
    profSlowMs: Number.isFinite(profSlowRaw) ? clamp(profSlowRaw, 1, 5000) : DEFAULTS.profSlowMs,
    notimer: flag('notimer'),
    split: flag('split'),
    cover: p.get('cover') !== '0',
    grass: p.get('grass') !== '0',
    scatter: p.get('scatter') !== '0',
    turf: p.get('turf') !== '0',
    macroBake: p.get('macro') !== '0',
    near: p.get('near') !== '0',
    mossPhoto: p.get('mosspot') !== '0',
    mossBump: p.get('mossbump') !== '0',
    mossGround: p.get('mossgl') !== '0',
    // ?dan=1 forces the forb field on, ?dan=0 off; otherwise FORBS_V1.enabled decides
    forb: p.get('dan') === '1' || p.get('flowerLab') === '1' || p.get('habitatLab') === '1' || (p.get('dan') !== '0' && FORBS_V1.enabled),
    forbDebug: p.get('dandbg') === '1',
    nearHead: resolveNearHeadArms(p),
    terrain: p.get('terrain') !== '0',
    clouds: p.get('clouds') !== '0',
    tuft: p.get('tuft') !== '0',
    ...parseArms(p),
    sky: p.get('sky') !== '0',
    off: Math.max(0, Math.round(num('off'))),
    blades: p.get('blades') !== '0',
    wg2ab: Math.max(0, Math.round(num('wg2ab'))),
    flatPast: Math.max(0, num('flat')), trailBumpK: p.has('tb') ? Math.max(0, num('tb')) : 1,
    stageMask: Math.max(0, Math.round(num('stageMask'))),
  };
}
