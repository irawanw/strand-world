/* terrainShadeTsl.ts — the WebGPU ground shading on the STORED-MEAN path (WG2a).
 * Purpose: the twin of the part of `shaders/lib/ground.glsl` that runs with
 * `texFade == 0` - the zero-fetch surface: the rule weights over each layer's stored
 * mean colour / roughness / AO, the biome drift, the macro swing, the under-grass tint
 * and the far luminance pull - followed by `terrain.frag.glsl`'s light rig and fog.
 * That is what a far hillside IS, so it is the slice the vista/walk_path/terrain_edge gate
 * compares. R4-P1: the near TEXTURE blend (groundTexTsl) is passed in and mixed with the
 * stored mean by texFade BEFORE these post-tints, exactly as WebGL groundResolve does,
 * so near texture and far mean share one tint chain. WG2b: the mean, rough/AO and the
 * under-grass cover now read the RANKED layer ids (splat.ids/ws), so the three REAL rows
 * carry through just like WebGL's `uMatAvgCol[layer]`/`groundGrassCover`. Still absent:
 * hex tiling, triplanar, variant scans, micro grain, shore, strata, caustics, thatch/turf.
 * Inputs: world position, the shading normal (the cut-blended one), the view depth, the
 * splat weights, the shared uniform nodes and the sky radiance (fog colour).
 * Outputs: LINEAR lit colour (the renderer applies ACES + sRGB).
 * Invariants: the term ORDER is ground.glsl's - avg blend, avg far tint, biome drift,
 * macro swing, grass tint, luma pull - because these are multiplications and mixes whose
 * order changes the result. Lighting is `lib/lighting.glsl`'s: ambient gets the full AO,
 * the key gets GROUND_AO_ON_KEY of it, and there is no sky sheen while the ground is dry
 * (`uWet` and the shore film are WG2b/).
 * How to change safely: change ground.glsl/terrain.frag.glsl and this file in one
 * commit; the comparison is the three gate poses on the 3060, WebGL vs WebGPU. */
import {
  Fn,
  add,
  cameraPosition,
  clamp,
  dot,
  exp,
  float,
  max,
  mix,
  mul,
  normalize,
  pow,
  smoothstep,
  vec2,
  vec3,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import { biomeShiftTsl, gNoiseTsl, grassClumpTsl, groundMacroTsl } from './noiseTsl';
import { sunShadowAtTsl } from './shadowTsl';
import { forestShadeMap } from '../shadow/forestShadeMap';
import { cloudShadowAtTsl } from './cloudShadowTsl';
import { forestOverlayOn, urlParam } from '../../core/urlQuery';
// FX gate: forest=0 / WebGL must not even add the forest term to the terrain node graph.
// FAR SHADE: the field lab also hooks the splat map; with no bake both terms are 1.
const FOREST_BUILD = typeof location !== 'undefined' && (forestOverlayOn() || urlParam('field') === '1');
import type { TerrainSharedTsl } from './terrainSharedTsl';
import type { SkyRadianceTsl } from './skyRadianceTsl';
import { MATERIALS_LIVE_V1 } from '../../config/materials';
import { SPLAT_V1 } from '../../config/splat';
import { GRASS_V1 } from '../../config/grass';
import { CANOPY_V1 } from '../../config/canopy';

/** R4-T0: the stored-mean / splat blends below index 8-wide vec4 weight packs
 *  (wLo/wHi = 8 layers). REAL-only rows live in MATERIALS_V1 for texture-array addressing
 *  but are NEVER blended here - a longer loop leaves undefined operands in the node graph
 *  (OperatorNode.getNodeType crash + WGSL 'unresolved null'). Fail loudly if that changes. */
if (MATERIALS_LIVE_V1.length !== 8) {
  throw new Error('[R4-T0] terrain TSL blends assume exactly 8 LIVE material layers');
}

/** ground.glsl's constants, one for one. */
const GROUND_AVG_NOISE = 0.4;
const GROUND_AO_ON_KEY = 0.35;
const REC709 = vec3(0.2126, 0.7152, 0.0722);

export interface StoredMeanGround {
  albedo: Node<'vec3'>;
  rough: Node<'float'>;
  ao: Node<'float'>;
}

/** R4-P1: the near texture blend, mixed with the stored mean BEFORE the post-tints
 *  (WebGL groundResolve does exactly this). `fade` is groundFades.texFade. */
export interface TexBlendInput {
  albedo: Node<'vec3'>;
  rough: Node<'float'>;
  ao: Node<'float'>;
  fade: Node<'float'>;
}

/** The 8 rule weights and the uniforms the albedo chain touches, as one record. */
interface MeanInputs {
  wIn: Node<'float'>[];
  /** the ranked top-4 layer ids, one per wIn slot (WebGL's `gr.layerIds`). */
  layerIds: Node<'float'>[];
  world: Node<'vec3'>;
  viewZ: Node<'float'>;
  groundC: Node<'vec4'>;
  farScale: Node<'float'>;
  biome: Node<'vec3'>;
  macroU: Node<'vec3'>;
  lush: Node<'vec3'>;
  straw: Node<'vec3'>;
  dryRamp: Node<'vec2'>;
  grassTint: Node<'float'>;
  canopyAo: Node<'float'>;
  /** GRASS_V1.dryThin at this pixel (grassCoverTsl's factor): the under-grass tint
   * and the sward floor shade follow the blades that actually grow. */
  dryK: Node<'float'>;
}

/** The rule blend of the layers' stored mean colour (ground.glsl's `b.avg`).
 * WebGL indexes `uMatAvgCol[layer]`/`uMatTint[layer]` by the RANKED layer id -
 * including the three REAL rows past the live eight. The dynamic table read is
 * the 1:1 twin; a fixed i would silently drop those rows. */
function blendAlbedo(
  wIn: Node<'float'>[], layerIds: Node<'float'>[], tables: TerrainSharedTsl
): Node<'vec3'> {
  let avg: Node<'vec3'> = vec3(0);
  // `mul`/`add` free functions, not the methods: @types/three's float method
  // overloads resolve to vec3 (see the note in splatTsl.ts `scoreOf`).
  for (let i = 0; i < wIn.length; i++) {
    avg = avg.add(tables.atDyn('avgCol', layerIds[i]!).xyz
      .mul(tables.atDyn('tint', layerIds[i]!).xyz).mul(wIn[i]!));
  }
  return avg;
}

/** The post-mix tints, in ground.glsl's order: avg far tint, biome drift, macro
 * swing and hue, under-grass palette, canopy AO, far luminance pull. */
function applyTints(
  inp: MeanInputs,
  avg: Node<'vec3'>,
  tables: TerrainSharedTsl
): Node<'vec3'> {
  // farMix: the meso tile's growth ramp. With no texture fetch the tile is only
  // a colour, but the ramp still gates the two far tints (luma pull).
  const farMix = smoothstep(inp.groundC.z, max(inp.farScale, inp.groundC.z.add(1)), inp.viewZ);
  const avgN = biomeShiftTsl(inp.world.xz, vec2(300, 520))
    .add(biomeShiftTsl(inp.world.xz, vec2(520, 300)))
    .sub(1);
  const avgTint = mix(
    vec3(0.78, 0.88, 1.24),
    vec3(1.22, 1.05, 0.82),
    clamp(avgN.mul(0.5).add(0.5), 0, 1)
  );
  let albedo: Node<'vec3'> = avg.mul(mix(vec3(1), avgTint, farMix.mul(GROUND_AVG_NOISE)));
  // the ~30 m biome drift (warm/cool), then the macro swing and hue
  const bio = biomeShiftTsl(inp.world.xz, inp.biome.yz);
  albedo = albedo.mul(
    mix(
      vec3(float(1).sub(inp.biome.x), float(1).sub(inp.biome.x.mul(0.85)), float(1).add(inp.biome.x.mul(0.8))),
      vec3(float(1).add(inp.biome.x), float(1).sub(inp.biome.x.mul(0.35)), float(1).sub(inp.biome.x.mul(0.7))),
      bio
    )
  );
  const m = groundMacroTsl(inp.world.xz, inp.macroU);
  albedo = albedo.mul(float(1).add(inp.macroU.x.mul(2.2).mul(m.x)));
  albedo = albedo.mul(
    vec3(float(1).add(m.y.mul(0.35)), float(1).add(m.y.mul(0.18)), float(1).sub(m.y.mul(0.3)))
  );
  // Under-grass: the splat's grass layers paint the plant palette into
  // the ground, which is what carries the green past the grass ring.
  // groundGrassCover's twin: ranked weight x density of its (dynamic) layer.
  // Dropping the REAL rows here made gd ~0 on a meadow_thatch slope, so the
  // under-grass tint never fired and WebGPU painted bare brown soil over the
  // green carpet WebGL gets from the same layer.
  let gd: Node<'float'> = float(0);
  for (let i = 0; i < inp.wIn.length; i++) {
    gd = add(gd, mul(inp.wIn[i]!, tables.atDyn('grassDensity', inp.layerIds[i]!).x));
  }
  gd = mul(gd, inp.dryK);
  /* X10SEA_R3 R3b: groundGrassFloor.glsl's groundGrassFloorCol, ported term for term.
   * The DRYNESS is NOT the macro dry channel: the GLSL reads `grassClump(xz / fieldScale
   * + 41) - 0.62` (lib/hash.glsl), a ~14 m clump field, which is what makes the big
   * lush/straw PATCHES a hillside wears. Using m.y here gave one smooth 150 m ramp, so
   * the WebGPU hill was one even green (user: "watermelon"). The 3 m value mottle is the
   * second missing term; it fades out over `mossUnderFadeM` exactly like the GLSL's
   * `guFade` (the far floor pays no noise). */
  const fieldScale = float(GRASS_V1.grass.fieldScaleM);
  const gapDry = smoothstep(
    inp.dryRamp.x,
    inp.dryRamp.y,
    grassClumpTsl(inp.world.xz.div(fieldScale).add(41)).sub(0.62)
  );
  /* The STRAW SHARE is what lib/meadow.glsl's meadowStrawShare returns: (base, dryMax)
   * from GRASS_V1.grass.strawShare, i.e. 0.18..0.40 - "a dry patch may NEVER turn every
   * blade gold (the worm-cam failure)". R3 shipped the raw dryness as the mix factor, so
   * a dry patch went to 100 % straw and drew a beige hill WebGL does not have at the same
   * xz. Same numbers as the GLSL now, not a new tuning. */
  const share = mix(
    float(GRASS_V1.strawShare[0]),
    float(GRASS_V1.strawShare[1]),
    clamp(gapDry, 0, 1)
  );
  const detail = float(1).sub(smoothstep(
    float(SPLAT_V1.render.mossUnderFadeM[0]),
    float(SPLAT_V1.render.mossUnderFadeM[1]),
    inp.viewZ
  ));
  const mottle = mix(float(1), float(0.8).add(gNoiseTsl(inp.world.xz.div(3)).mul(0.4)), detail);
  const grassCol = mix(inp.lush, inp.straw, share)
    .mul(mottle)
    .mul(float(1).add(inp.macroU.x.mul(2.2).mul(m.x)));
  // the under-grass COLOUR runs at every distance (docs/G9_SEAMLESS_GRASS.md
  // item 3): no guFade gate on the tint. The sward shade now fades over
  // floorShadeBand (item 2), not mossUnderFadeM - blade share is ~3 % at 40 m,
  // so the dark floor must go there. The drift-field gate still has no TSL twin
  // (no grassClump port); the WG gate compares basics, not the sward gaps.
  // R4-P1: WebGL groundUnderGrass mixes the FULL bladeMeanCol (uFloorBladeGain 1,
  // uTonePull 1 on the shipped build) - the old WG2a 0.8 fudge dulled/darkened hills.
  albedo = mix(albedo, grassCol, clamp(gd, 0, 1).mul(inp.grassTint));
  const aoBand = float(1).sub(smoothstep(
    float(SPLAT_V1.render.floorShadeBand[0]),
    float(SPLAT_V1.render.floorShadeBand[1]),
    inp.viewZ
  ));
  // Clamped like groundGrassFloor.glsl's aoK: unclamped, gd x ramp (1.5) pushes the mix past
  // canopyAo x K to a NEGATIVE albedo - a black floor under the near sward that shows through
  // the blades as dark dots. drift x cover have no TSL twin yet (no grassClump port).
  albedo = albedo.mul(mix(float(1),
    inp.canopyAo.mul(float(SPLAT_V1.render.floorShadeK)),
    clamp(clamp(gd, 0, 1).mul(float(SPLAT_V1.render.floorShadeRamp)).mul(aoBand), 0, 1)));
  // far luminance pull: a sub-pixel surface reads as one colour, not coloured noise
  const lum = dot(albedo, REC709);
  return mix(albedo, vec3(lum), inp.groundC.y.mul(farMix));
}

type MeanArgs = [
  Node<'vec4'>,
  Node<'vec4'>,
  Node<'vec3'>,
  Node<'float'>,
  Node<'vec4'>,
  Node<'float'>,
  Node<'vec3'>,
  Node<'vec3'>,
  Node<'vec3'>,
  Node<'vec3'>,
  Node<'vec2'>,
  Node<'float'>,
  Node<'float'>,
  Node<'vec3'>,
  Node<'float'>,
  Node<'float'>
];

const MEAN_FN_OPTS = {
  ids: 'vec4',
  ws: 'vec4',
  world: 'vec3',
  viewZ: 'float',
  groundC: 'vec4',
  farScale: 'float',
  biome: 'vec3',
  macroU: 'vec3',
  lush: 'vec3',
  straw: 'vec3',
  dryRamp: 'vec2',
  grassTint: 'float',
  canopyAo: 'float',
  texAlbedo: 'vec3',
  texFade: 'float',
  dryK: 'float',
  return: 'vec3'
} as const;

const MEAN_INPUTS = [
  { name: 'ids', type: 'vec4' },
  { name: 'ws', type: 'vec4' },
  { name: 'world', type: 'vec3' },
  { name: 'viewZ', type: 'float' },
  { name: 'groundC', type: 'vec4' },
  { name: 'farScale', type: 'float' },
  { name: 'biome', type: 'vec3' },
  { name: 'macroU', type: 'vec3' },
  { name: 'lush', type: 'vec3' },
  { name: 'straw', type: 'vec3' },
  { name: 'dryRamp', type: 'vec2' },
  { name: 'grassTint', type: 'float' },
  { name: 'canopyAo', type: 'float' },
  { name: 'texAlbedo', type: 'vec3' },
  { name: 'texFade', type: 'float' },
  { name: 'dryK', type: 'float' }
];

/** The real WGSL fn `storedMeanGround` (`setLayout` - the measured winner on the
 * 3060, see the note below). */
function makeMeanFn(tables: TerrainSharedTsl) {
  // experiment, decided: the albedo chain is a REAL WGSL fn
  // (`setLayout`). Measured walk_path main ms, 3060, 3 runs each: all-inline
  // (handover c8eba21) 23.6-35.9; this 2-fn form 8.8-15.1; fallback (b) (only
  // splatTop a fn, shade inline) 17.9-24.3. The fn boundary is what pays - the
  // inlined chain forces a huge `main` expression graph and spills.
  // THREE r186 BUG (found 11-02): a `uniform()` node captured by the closure of a
  // `setLayout` Fn emits `object.nodeUniformN` references whose STRUCT FIELD is
  // typed by the wrong node (groundC vec4 -> f32, farScale -> a missing field).
  // Storage-buffer reads (avgCol/tint/grassDensity, like splatTop's ruleTable) are
  // module-scope var<storage> and survive capture; uniforms do NOT. So every
  // uniform the chain touches is an explicit input.
  return Fn(
    ([
      ids,
      ws,
      world,
      viewZ,
      groundC,
      farScale,
      biome,
      macroU,
      lush,
      straw,
      dryRamp,
      grassTint,
      canopyAo,
      texAlbedo,
      texFade,
      dryK
    ]: MeanArgs) => {
      const layerIds = [ids.x, ids.y, ids.z, ids.w];
      const wIn = [ws.x, ws.y, ws.z, ws.w];
      const avg = blendAlbedo(wIn, layerIds, tables);
      // R4-P1: WebGL groundResolve mixes the stored mean with the fetched texture
      // BEFORE the post-mix tints, so textured near ground and far mean share the
      // biome/macro/grass tint chain (and cannot disagree across texFade).
      const raw = mix(avg, texAlbedo, texFade);
      return applyTints(
        { wIn, layerIds, world, viewZ, groundC, farScale, biome, macroU, lush, straw, dryRamp, grassTint, canopyAo, dryK },
        raw,
        tables
      );
    },
    MEAN_FN_OPTS
  ).setLayout({
    name: 'storedMeanGround',
    type: 'vec3',
    inputs: MEAN_INPUTS
  });
}

/** The zero-fetch surface: the rule blend of the layers' stored means, plus every
 * post-mix tint ground.glsl applies before the light (see the header).
 * The RANKED top-4 layer ids and weights cross in as two vec4s (`ids`/`ws`) -
 * WebGL's `gr.layerIds`/`gr.weights`, so the three REAL rows are carried too. The
 * albedo chain is one real WGSL fn `storedMeanGround` (`setLayout` - the measured
 * winner on the 3060, see the note at the chain). `rough`/`ao` are plain 4-term
 * dot products, cheap and pressure-free, so they stay in `main`. */
export function storedMeanGroundTsl(
  world: Node<'vec3'>,
  viewZ: Node<'float'>,
  ids: Node<'vec4'>,
  ws: Node<'vec4'>,
  tables: TerrainSharedTsl,
  tex?: TexBlendInput,
  /** the splat's frayed moisture: GRASS_V1.dryThin on the under-grass terms */
  moist?: Node<'float'>,
  /** open soil 0..1 (groundSoilTsl): no under-grass tint or sward shade there */
  soil: Node<'float'> = float(0)
): StoredMeanGround {
  let rough: Node<'float'> = float(0);
  let ao: Node<'float'> = float(0);
  const id = [ids.x, ids.y, ids.z, ids.w];
  const w = [ws.x, ws.y, ws.z, ws.w];
  for (let i = 0; i < w.length; i++) {
    rough = add(rough, mul(tables.atDyn('avgRough', id[i]!).x, w[i]!));
    ao = add(ao, mul(tables.atDyn('avgCol', id[i]!).w, w[i]!));
  }
  // R4-P1: groundResolve also mixes rough/AO by texFade (b.avgSR.xy/avgW -> b.sr/srW).
  if (tex) {
    rough = mix(rough, tex.rough, tex.fade);
    ao = mix(ao, tex.ao, tex.fade);
  }
  const meanFn = makeMeanFn(tables);
  const albedo = meanFn(
    ids,
    ws,
    world,
    viewZ,
    tables.groundC,
    tables.farScale,
    tables.biome,
    tables.macro,
    tables.lushColour,
    tables.strawColour,
    tables.dryRamp,
    tables.grassGroundTint,
    tables.canopyAo,
    tex ? tex.albedo : vec3(0),
    tex ? tex.fade : float(0),
    (moist ? dryThinTsl(moist) : float(1)).mul(float(1).sub(soil))
  );
  return { albedo, rough: clamp(rough, 0, 1), ao: clamp(ao, 0, 1) };
}

/** groundGrassFloor.glsl's `groundGrassCover`: sum of ranked weight x the density
 * of its (dynamic, REAL-inclusive) layer. Used for the texture near-fade gate and
 * the under-grass tint; kept here so it shares the same table read as the mean. */
export function grassCoverTsl(
  ids: Node<'vec4'>, ws: Node<'vec4'>, tables: TerrainSharedTsl,
  /** the splat's frayed moisture (buildSplat ruleMoist = the CPU's q.moisture): the
   * dry-ground thinning GRASS_V1.dryThin that densityAtQuery applies to the blades */
  moist?: Node<'float'>
): Node<'float'> {
  const id = [ids.x, ids.y, ids.z, ids.w];
  const w = [ws.x, ws.y, ws.z, ws.w];
  let gd: Node<'float'> = float(0);
  for (let i = 0; i < w.length; i++) {
    gd = add(gd, mul(w[i]!, tables.atDyn('grassDensity', id[i]!).x));
  }
  if (moist) gd = mul(gd, dryThinTsl(moist));
  return clamp(gd, 0, 1);
}

/** GRASS_V1.dryThin: the share of the sward dry ground keeps - the GPU twin of
 * world/scatter/grassPatch dryThinAt. */
export function dryThinTsl(moist: Node<'float'>): Node<'float'> {
  const t = GRASS_V1.dryThin;
  return float(t.floor).add(float(1 - t.floor).mul(smoothstep(float(t.lo), float(t.hi), moist)));
}

/** terrain.frag.glsl's light rig + aerial perspective, minus the cloud shadow and the
 * underwater bed tint (own those; `?clouds=0` is the gate's setting anyway). */
export function litGroundTsl(
  world: Node<'vec3'>,
  n: Node<'vec3'>,
  viewZ: Node<'float'>,
  albedo: Node<'vec3'>,
  rough: Node<'float'>,
  ao: Node<'float'>,
  tables: TerrainSharedTsl,
  sky: SkyRadianceTsl,
  /** R4-P2: the geometric (un-bumped) normal the shadow bias slides along. When absent
   *  (no shadow system on this backend) the key is not dimmed. */
  geometricN?: Node<'vec3'>,
  withShadow = false,
  /** min(1, uWet + shore wetness * wetSheen) (terrainLight.glsl); 0 = dry ground. */
  sheen: Node<'float'> = float(0)
): Node<'vec3'> {
  const viewDir = normalize(cameraPosition.sub(world));
  // ambient takes the full scanned AO, the key GROUND_AO_ON_KEY of it (lib/lighting.glsl).
  // R4-P2: the sun's cascaded coverage multiplies the KEY only (terrainLight.glsl), so
  // the sky bounce and the fog stay as they are and a shadow cools toward the sky.
  const shadow = withShadow && geometricN
    ? (FOREST_BUILD
      ? sunShadowAtTsl(world, geometricN, viewZ, tables).mul(forestShadeMap.term(world))
      : sunShadowAtTsl(world, geometricN, viewZ, tables))
    : float(1);
  const cloudKey = float(1).sub(cloudShadowAtTsl(world.xz, false, world.y));
  const keyAO = tables.keyColor.mul(mix(float(1), ao, float(GROUND_AO_ON_KEY))).mul(shadow).mul(cloudKey);
  // R-T2: under a cast shadow the occluder (mostly a crown) also hides the sky.
  const hemi = mix(tables.groundColor, tables.skyColor, n.y.mul(0.5).add(0.5)).mul(ao)
    .mul(float(1).sub(float(CANOPY_V1.castShadeSkyOcc).mul(float(1).sub(shadow))));
  const ndl = max(dot(n, tables.keyDir), 0);
  let lit: Node<'vec3'> = albedo.mul(hemi.add(keyAO.mul(ndl)));
  // the one specular a walking camera reads: a Blinn sun lobe narrowed by roughness
  const ndv = max(dot(n, viewDir), 0);
  const ndh = max(dot(n, normalize(viewDir.add(tables.keyDir))), 0);
  // lib/lighting.glsl sunSpec: the wet sheen raises F from 0.04 toward 0.40
  const fresnel = float(0.04).add(float(0.36).mul(clamp(sheen, 0, 1))).mul(float(1).sub(rough.mul(0.5)));
  lit = lit.add(
    keyAO.mul(pow(ndh, mix(float(120), float(2), rough))).mul(fresnel).mul(ndl).mul(ndv)
  );
  // lib/lighting.glsl skySpec: wet sand / the swash film mirror the sky with water's
  // Fresnel (F0 0.02, F90 falling with roughness). Zero on dry ground (w = 0).
  const w = clamp(sheen, 0, 1);
  const f0 = w.mul(0.02);
  const f90 = w.mul(mix(float(0.9), float(0.2), clamp(rough, 0, 1)));
  lit = lit.add(tables.skyColor.mul(f0.add(f90.sub(f0).mul(pow(float(1).sub(ndv), 5)))));
  // aerial perspective: the fog colour is the SKY ALONG THIS RAY, and the height
  // term is the mean altitude of the eye and this point (lib/fog.glsl)
  const eyeToPoint = world.sub(cameraPosition);
  const fogDir = normalize(vec3(eyeToPoint.x, max(eyeToPoint.y, 0.02), eyeToPoint.z));
  // A5 one sky: skyRadianceTsl is the term-for-term twin of webgpuSky.wgsl:42
  // skyRadiance that produced the clouds' `air` and the Cloud Lab equirect map.
  const fogColor = sky.air(fogDir); // no sun disc in the fog
  const meanH = max(cameraPosition.y.add(world.y).mul(0.5).sub(tables.fogHeight.x), 0);
  const altFall = clamp(exp(meanH.div(max(tables.fogHeight.y, 1)).negate()), 0, 1);
  const fogD = tables.fogDensity.mul(altFall).add(max(tables.fogBank, 0));
  const fogF = clamp(
    float(1).sub(exp(fogD.mul(fogD).mul(viewZ).mul(viewZ).negate())),
    0,
    1
  );
  return mix(lit, fogColor, fogF);
}
