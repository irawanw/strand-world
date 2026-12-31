// siConfig.ts - R1: the ONLY place SI reads its URL query. Parsed once into a typed frozen
// object so every consumer sees the same value. Each field carries its unit and what changes on
// screen (CODE_RULES 4a). To add a knob: one field here, then use cfg.<field> at the call site.
// impConstants + impostorStages are the single source of truth for impostor.wgsl overrides:
// the same object is applied to EVERY pipeline stage, which is what the vertex-only bug broke.

const Q = new URLSearchParams(location.search);
// NOTE: an explicit "0" is a real value (e.g. ?lod=0), never a missing parameter. Only null
// (absent) or "" fall back to the default; using `Number(v) || d` here silently changed the look.
const num = (k: string, d: number): number => { const v = Q.get(k); return v === null || v === '' ? d : Number(v); };
const flag = (k: string): boolean => Q.get(k) === '1';

export interface SiConfig {
  /** Camera x,y,z (m), yaw,pitch (deg). Higher x/z moves the eye; yaw 0 looks toward -Z. */
  cam: number[];
  /** 1 = raster hero follows the CPU picker live; 0 = fixed hero. Debug. */
  SLOT: boolean;
  /** ?labTrees=1 draws the 4 lab trees (mesh + impostor); default: forest only */
  labTrees: boolean;
  /** Forced per-tree mesh fade a (0..1, unitless). Higher = mesh more visible. Debug. */
  FADE_FORCE: number | null;
  /** Leaf-halve LOD level 0..4 (-1 = continuous). Higher = coarser leaves, fewer triangles. */
  LEAF_HALVE: number;
  /** Force wood LOD 0/1/2 (-1 = footprint auto). Higher = coarser wood, fewer triangles. */
  WOOD_LOD_FORCE: number;
  /** Nanite debug view 0/1/2: 0 = shaded, 1 = level colour, 2 = per-group hue. */
  NANITE_VIEW: number;
  /** 1 = show crown boxDist per leaf instead of normal shading. Debug. */
  LAM_DIST_TREE: boolean;
  /** Metres added to the leaf LOD distance; higher = coarser leaves sooner. Debug. */
  LOD_BIAS: number;
  /** Mesh enters at <= this crown boxDist (m); lower = mesh only when closer. */
  MESH_IN: number;
  /** Mesh is kept while <= this crown boxDist (m); lower = drop mesh sooner. */
  MESH_KEEP: number;
  /** 1 = scripted 0.25 m/frame dolly (SI --bench-move). */
  MOTION: boolean;
  /** Number of scripted dolly frames; higher = longer walk. */
  MOTION_N: number;
  /** Dolly step (m/frame); higher = faster walk. */
  MOTION_STEP: number;
  /** Plates/frames to render; higher = longer run. */
  frames: number;
  /** Debug view selector (int); 0 = normal. */
  debug: number;
  /** Forest impostor count; higher = more trees (282442 = full policy forest). */
  FOREST_N: number;
  /** Trees within this distance (m) use the traced F1 path; 0 = raster only. */
  FOREST_NEAR: number;
  /** Generic LOD distance (m); higher = coarser sooner. */
  lod: number;
  /** Display size "WxH" (px); higher = more pixels. */
  size: number[];
  /** Sun azimuth,elevation (deg); changes light direction and shadow length. */
  sunF: number[];
  /** Slot budget on/off; 0 disables the hero mesh budget. Debug. */
  budget: number;
  /** AO ray count; higher = softer, more expensive occlusion. */
  aoRays: number;
  /** Exposure (linear stop); higher = brighter. */
  exposure: number;
  /** 1 = TAA + supersample resolve + CAS. */
  taaOn: boolean;
  /** Supersample scale; higher = sharper, more expensive. */
  ss: number;
  /** CAS sharpen amount; higher = crisper edges. */
  sharpness: number;
  /** BVH SAH max depth override (int); unset = default. Debug. */
  sahDepth: number | null;
  /** Hero mesh slot index; unset = picker/default. */
  hero: number | null;
  /** 1 = raster hero visibility pass. */
  raster: boolean;
  /** 0 disables the raster sun shadow map. */
  shadowMap: boolean;
  /** 1 = skip the shadow-map pass. Debug. */
  NOSHMAP: boolean;
  /** 1 = vis-pixel instance coverage stat. Debug. */
  OCCSTAT: boolean;
  /** 0 = legacy single-slot path (bit-exact reference). */
  SLOTS_MULTI: boolean;
  /** 1 = let per-tree fades progress in plates (no snap). Debug. */
  FADE_WALK: boolean;
  /** Atlas directory name; selects which baked atlas is loaded. */
  atlas: string;
  /** 1 = trace-only debug (distance colour). */
  traceOnly: boolean;
  /** Probe selector (int). Debug. */
  probe: number;
  /** Forest-miss debug view 0/1/2/3. Debug. */
  fmiss: number;
  /** 0 disables the forest composite pass. Debug. */
  fcomp: boolean;
  /** Impostor crown fill amount (0..1); higher = fewer sky holes. */
  fill: number;
  /** Per-plant bitset of impostors left untouched by fill. */
  fillskip: number;
  /** 1 = fill also applies to shadow march. */
  fillsh: boolean;
  /** Force atlas mip (-1 = footprint auto). Debug. */
  envmip: number;
  /** Env-map lower bound; higher = brighter indirect. */
  envlo: number;
  /** Env-map upper bound; higher = brighter sky. */
  envhi: number;
  /** Forced coverage threshold (-1 = stochastic). Debug. */
  dthr: number;
  /** Primary march steps; higher = more accurate, slower. */
  dsteps: number;
  /** Forced march mip (-1 = auto). Debug. */
  dlod: number;
  /** Front shell thickness; higher = fewer crown misses. */
  dshell: number;
  /** Shadow self-bias as a fraction of crown radius; higher = fewer self-shadows. */
  sbias: number;
  /** Vertical parallax amount; higher = brighter stretched leaves looking up. */
  vpar: number;
  /** Vertical parallax anchor. Debug. */
  vanch: number;
  /** 1 = nearest frame only. Debug. */
  pick1: boolean;
  /** 0 disables thin-bark detail. */
  bark: boolean;
  /** Bark gamma; higher = stronger bark contrast. */
  barkg: number;
  /** Bark shell thickness; higher = thicker bark. */
  barksh: number;
  /** March step shell; higher = fewer holes at silhouettes. */
  stepsh: number;
  /** 1 = live wall-clock mode (HUD, fps guard, input). */
  live: boolean;
  /** Forest mesh slots per lab-tree variant (1..4). Slot s = copy*4 + variant; S = 4*FSLOT_K. */
  FSLOT_K: number;
  /** 1 = live fps guard (shrinks mesh distance when slow). */
  guard: boolean;
  /** 1 = rerender shadow map every frame. */
  SHADOW_EVERY: boolean;
  /** Forest march steps; higher = more accurate, slower. */
  fsteps: number;
  /** 1 = forest FS writes box depth without marching. Debug. */
  fnomarch: boolean;
  /** Forest raster cull mode ("front"/"back"/"none"). */
  fcull: GPUCullMode;
  /** 0 disables the GPU cull pass (measurement). */
  fcullpass: boolean;
  /** 0 skips the forest draw (measurement). */
  fdraw: boolean;
  /** 0 disables the forest sun-depth cascades (kill switch, default on). */
  fsun: boolean;
  /** 1 = Q/E free flight from the first press. */
  fly: boolean;
  /** Max frames before auto-stop; 0 = unlimited. */
  maxFrames: number;
  /** 1 = camera dollies forward each frame. */
  moveCam: boolean;
  /** 1 = continuous walk-to-hero path. */
  walkPath: boolean;
  /** Walk start distance (m). */
  w0: number;
  /** Walk end distance (m). */
  w1: number;
  /** Walk step (m/frame). */
  ws: number;
  /** Plate spacing along the walk (m). */
  wp: number;
  /** Walk camera pitch (deg). */
  wpitch: number;
  /** 1 = distance/fade sweep path. */
  fadePath: boolean;
  /** 1 = slot-selection sweep path. */
  slotPath: boolean;
  /** 1 = picker sweep path. */
  pickPath: boolean;
  /** 1 = 20->2 m walk toward a forest tree (10 plates) with per-pixel pop metric. Debug/bench. */
  fswalk: boolean;
  /** forest instance row used as the fswalk target (default: a tree beside the DENSE cam). */
  fswalkRow: number;
  /** 1 = forest vis marks dropped impostors with a sentinel; ?debug=33 paints holes magenta. */
  DBG_HOLE: boolean;
}

const has = (k: string): boolean => Q.get(k) !== null;

export const cfg: SiConfig = Object.freeze({
  cam: Q.get('cam')?.split(',').map(Number) ?? [0, 1.7, 60, 0, 0],
  // lab trees: ?slot=1 as before. Forest only: mesh slots on by default (?fslots=0 = impostors only).
  SLOT: Q.get('labTrees') === '1' ? flag('slot') : Q.get('fslots') !== '0' && num('forest', 0) > 0,
  labTrees: Q.get('labTrees') === '1',
  FADE_FORCE: has('fadeA') ? Number(Q.get('fadeA')) : null,
  LEAF_HALVE: has('leafHalve') ? Math.max(0, Math.min(4, Number(Q.get('leafHalve')))) : -1,
  WOOD_LOD_FORCE: has('woodLod') ? Number(Q.get('woodLod')) : -1,
  NANITE_VIEW: num('nanite', 0),
  LAM_DIST_TREE: Q.get('lamDist') === 'tree',
  LOD_BIAS: num('lodBias', 0),
  // mesh enter/keep distance (m, camera to crown box). MS2F.3: forest uses the plan's 14/15 m
  // ladder (lab trees keep 2/3). searchM = meshKeep + 2 so a slot is ready before it is needed.
  MESH_IN: num('meshIn', Q.get('labTrees') === '1' ? 2 : 14), MESH_KEEP: num('meshKeep', Q.get('labTrees') === '1' ? 3 : 15),
  MOTION: flag('motion'), MOTION_N: num('motionN', 30), MOTION_STEP: num('motionStep', 0.25),
  frames: num('frames', 1), debug: num('debug', 0),
  FOREST_N: Math.max(0, Math.floor(num('forest', 0))),
  FOREST_NEAR: num('fnear', 0),
  lod: num('lod', 400), size: (Q.get('size') || '1200x675').split('x').map(Number),
  sunF: Q.get('sun')?.split(',').map(Number) ?? [35, 38],
  budget: Math.max(0, num('budget', 1)),
  aoRays: num('ao', 1), exposure: num('exposure', 2.2),
  taaOn: flag('taa'), ss: num('ss', 1.5), sharpness: num('sharp', 0.5),
  sahDepth: has('sahDepth') ? Number(Q.get('sahDepth')) : null,
  hero: has('hero') ? Number(Q.get('hero')) : null,
  raster: flag('raster'), shadowMap: Q.get('shadowMap') !== '0',
  NOSHMAP: flag('noshmap'), OCCSTAT: flag('occStat'),
  SLOTS_MULTI: Q.get('slots') !== '1', FADE_WALK: flag('fadeWalk'),
  atlas: Q.get('atlas') || 'si',
  traceOnly: flag('traceOnly'), probe: num('probe', 0), fmiss: num('fmiss', 0),
  fcomp: Q.get('fcomp') !== '0',
  fill: num('fill', 0), fillskip: num('fillskip', 1), fillsh: flag('fillsh'),
  envmip: num('envmip', -1), envlo: num('envlo', 0.25), envhi: num('envhi', 0.6),
  dthr: num('dthr', 0.5), dsteps: num('dsteps', 40), dlod: num('dlod', -1), dshell: num('dshell', 1.0),
  sbias: num('sbias', 0.05), vpar: num('vpar', 0), vanch: num('vanch', 0), pick1: flag('pick1'),
  bark: Q.get('bark') !== '0', barkg: num('barkg', 1.08), barksh: num('barksh', 0.12), stepsh: num('stepsh', 0.12),
  live: flag('live'), guard: flag('guard'), SHADOW_EVERY: flag('shadowEvery'),
  // MS2F: number of mesh-slot copies per lab-tree variant. Default 1 keeps every plate bit-identical.
  FSLOT_K: Math.max(1, Math.min(4, num('fslotK', 1))),
  fsteps: num('fsteps', 40), fnomarch: flag('fnomarch'),
  fcull: (Q.get('fcull') ?? 'front') as GPUCullMode,
  fcullpass: Q.get('fcullpass') !== '0', fdraw: Q.get('fdraw') !== '0',
  fsun: Q.get('fsun') !== '0', fly: flag('fly'),
  maxFrames: num('maxFrames', 0), moveCam: flag('moveCam'),
  walkPath: flag('walkPath'), w0: num('w0', 60), w1: num('w1', 1), ws: num('ws', 0.25),
  wp: num('wp', 5), wpitch: num('wpitch', 10),
  fadePath: flag('fadePath'), slotPath: flag('slotPath'), pickPath: flag('pickPath'),
  fswalk: flag('fswalk'), fswalkRow: num('fswalkRow', 144065),
  DBG_HOLE: flag('dbgHole'),
});

/** The impostor.wgsl override block, built ONCE. `steps` is the only pipeline-specific part. */
export function impConstants(c: SiConfig, steps: number): Record<string, number> {
  return {
    IMP_FILL: c.fill, IMP_FILL_SKIP: c.fillskip, IMP_FILL_SHADOW: c.fillsh ? 1 : 0,
    IMP_ENV_MIP: c.envmip, IMP_ENV_LO: c.envlo, IMP_ENV_HI: c.envhi,
    DBG_THR: c.dthr, DBG_STEPS: steps, DBG_LOD: c.dlod, DBG_SHELL: c.dshell,
    IMP_VPAR: c.vpar, IMP_VANCH: c.vanch, IMP_BARK_THIN: c.bark ? 1 : 0,
    IMP_BARK_G: c.barkg, IMP_BARK_SHELL: c.barksh, IMP_STEP_SHELL: c.stepsh,
    DBG_PICK1: c.pick1 ? 1 : 0,
  };
}

type ComputeStage = GPUComputePipelineDescriptor['compute'];
export function impostorStages<S extends GPUVertexState | GPUFragmentState | ComputeStage>(
  stage: S, constants: Record<string, number>,
): S {
  return { ...stage, constants: { ...(stage.constants ?? {}), ...constants } } as S;
}

/**
 * Render-pipeline factory that CANNOT repeat the vertex-only constants bug: it puts the same
 * object on vertex and fragment itself. New impostor pipelines must use this, not
 * createRenderPipelineAsync with hand-written stage constants.
 */
export async function impostorRenderPipeline(
  d: GPUDevice,
  desc: Omit<GPURenderPipelineDescriptor, 'vertex' | 'fragment'>,
  stages: { vertex: GPUVertexState; fragment: GPUFragmentState },
  constants: Record<string, number>,
): Promise<GPURenderPipeline> {
  return d.createRenderPipelineAsync({ ...desc,
    vertex: impostorStages(stages.vertex, constants),
    fragment: impostorStages(stages.fragment, constants) });
}
