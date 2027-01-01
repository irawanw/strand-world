/* terrainMaterialTsl.ts — the WebGPU ground material (WG2a).
 * Purpose: the TSL twin of `terrainMaterial.ts`'s ShaderMaterial. Same inputs, same
 * per-node slots (so `terrainSystem` streams and draws either backend with no fork),
 * same vertex maths (morph ramp + skirt + cut blend + the R1d shore clamp) and the
 * fragment stage: the three normal cuts with the signed rim edge blend and the morph
 * ramp, the cut-blended normal, the splat rule blend, the R4-P1 ranked ids/ws texture
 * blend near the camera mixed with the layers' stored mean beyond its far fade, the
 * sun + sky rig, and the sky-coloured fog.
 * Inputs: `TERRAIN_TSL` (the shared uniform nodes) and the per-node values the terrain
 * system writes.
 * Outputs: a template with `make()`, which returns ONE CLOD mesh material + its per-node
 * bag (`u`) shaped like the WebGL uniforms bag (`.value` reads/writes).
 * THE KEY DESIGN POINT: the node GRAPH is built ONCE, and every node material is a
 * `clone()` of that template. Per-node values are MATERIAL PROPERTIES read through
 * `materialReference()` (three's intended pattern: a reference node binds per object),
 * including the five per-node textures. Why: three caches a material's generated WGSL by
 * the node graph's identity, so a separately built graph per node means a full WGSL build
 * per node - measured on the 3060 at the vista pose: 245 nodes, minutes of main-thread
 * stalls, the tile stream never converging, as low as 0.55 fps. With one shared graph the
 * builder state, the program and the pipeline are shared and a node material is a copy.
 * Invariants: the height is SAMPLED (never re-derived - AGENTS' single-source rule);
 * uMorph must land on the surface the coarser neighbour draws; the skirt is pushed down
 * by uSkirtH; a node whose textures are still placeholders is never visible (the terrain
 * system's hole guard), so a 1x1 stand-in can never reach the screen.
 * R4-P1 here: the ranked top-4 texture fetch (mat albedo/detail/SRAO, per-cell
 * anti-repeat uv, height-blend sharpening, distance fades, grass-cover near fade).
 * Still absent: hex tiling, triplanar, variant scans, micro grain, shore/swash,
 * strata, caustics, the water bed tint, cloud shadow, shadow map.
 * How to change safely: change terrain.vert.glsl/terrain.frag.glsl and this file in one
 * commit, then run the three gate poses on both backends (`?clouds=0` on both). */
import { pageSearch } from '../../core/pageSearch';
import * as THREE from 'three';
import { BAND_FROM_M } from '../../world/earth/climate';
import { DEM_V1 } from '../../config/dem';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import {
  Fn,
  acos,
  attribute,
  cameraViewMatrix,
  clamp,
  degrees,
  dot,
  float,
  materialReference,
  max,
  min,
  mix,
  normalize,
  positionLocal,
  smoothstep,
  sqrt,
  step,
  varying,
  vec4,
  vec3,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import { SPLAT_V1 } from '../../config/splat';
import { TERRAIN_TSL } from '../tsl/terrainSharedTsl';
import { createSkyRadianceTsl, type SkyRadianceTsl } from '../tsl/skyRadianceTsl';
import { cutsBlendNTsl, cutsBlendTsl } from '../tsl/cutsTsl';
import { splatTopTsl } from '../tsl/splatTsl';
import { grassCoverTsl, litGroundTsl, storedMeanGroundTsl } from '../tsl/terrainShadeTsl';
import { cloudShadowAtTsl } from '../tsl/cloudShadowTsl';
import { bladeCoverTsl } from '../tsl/farSwardTsl';
import { MEADOW_FAR_V1 } from '../../config/ground/groundSurface';
import { FAR_SWARD_V1 } from '../../config/ground/farSward';
import { reliefDyTsl, reliefTiltTsl, reliefVaryingTsl, reliefWeightTsl } from '../tsl/groundReliefTsl';
import { shorePaint, shoreSampleTsl, shoreSurface, syncShoreTsl } from '../tsl/terrainShoreTsl';
import { groundTexBlendTsl } from '../tsl/groundTexTsl';
import { rillColourTsl, rillTsl, farWoodTsl, turfTintTsl } from '../tsl/landLookTsl';
import { GROUND_SURFACE_ON, groundMeadowTsl, groundSurfaceTsl, landPaintTsl } from '../tsl/groundSurfaceTsl';
import { soilFieldTsl, soilOpenTsl } from '../tsl/groundSoilTsl';
import { raggedTsl, splatWarpHTsl, splatWarpSTsl } from '../tsl/noiseTsl';
import type { TerrainNodeUniforms } from './terrainMaterial';
import { CUTS_UNIFORM } from './cutsUniform';

const GRID_N = 65; // must equal quadtree.GRID / terrainSystem.GRID_N
/** GROUND-V2 B3 fix: two COMPILE-TIME templates (near = with hummock code,
 * far = none). A runtime uniform branch still cost +0.55 ms / -5.5 fps at
 * fly650, so altitude switches the material graph itself. */

/** R4-P2: set by systemsWebGpu BEFORE the terrain system builds its (shared, once-only)
 *  node graph. The shadow samplers need a comparison sampler, so a backend with no shadow
 *  system must not compile those fetches at all - a 1x1 placeholder has no compareFunction. */
let TERRAIN_TSL_SHADOW = false;
export function setTerrainTslShadow(on: boolean): void {
  TERRAIN_TSL_SHADOW = on;
}

/** PT.14 CP3: whether sun-shadow samplers are live this boot (systemsWebGpu sets
 *  it before any graph builds) - groundShade graphs must not compile otherwise. */
export function terrainTslShadowOn(): boolean {
  return TERRAIN_TSL_SHADOW;
}

/** One fog sky for every terrain material (per-frame shared state, synced with U). */
export const TERRAIN_SKY: SkyRadianceTsl = createSkyRadianceTsl();

/** Copy the shared U slots the terrain material reads. Once per frame, before the draw
 * (the terrain system calls it when it runs on the WebGPU backend). */
export function syncTerrainTsl(): void {
  TERRAIN_TSL.sync();
  TERRAIN_SKY.sync();
  syncShoreTsl(); // S4: the generated swash's shore maps/uniforms
}

/** 1x1 stand-ins with the SAME format as the real tiles (RGBA32F heights, RGBA16F
 * normals): a bind group's texture format cannot change after creation. */
const PLACEHOLDER_FLOAT = ((): THREE.DataTexture => {
  const t = new THREE.DataTexture(new Float32Array(4), 1, 1, THREE.RGBAFormat, THREE.FloatType);
  t.needsUpdate = true;
  return t;
})();
const PLACEHOLDER_HALF = ((): THREE.DataTexture => {
  const t = new THREE.DataTexture(
    new Uint16Array([0, 0, 0, 0]),
    1,
    1,
    THREE.RGBAFormat,
    THREE.HalfFloatType
  );
  t.needsUpdate = true;
  return t;
})();

/** The stand-ins, so the terrain system can tell "placeholder bound" from "this node's
 * own bake" and only ever dispose the latter. */
export const TERRAIN_TSL_PLACEHOLDERS: readonly THREE.Texture[] = [
  PLACEHOLDER_FLOAT,
  PLACEHOLDER_HALF
];

/** A per-material property exposed as `{ value }`, so `terrainSystem`'s WebGL-shaped
 * writes (`u.uOrigin.value.set(...)`, `u.uHeight.value = tex`) drive both backends. */
export function bind<T>(mat: THREE.Material, key: string, initial: T): { value: T } {
  const bag = mat as unknown as Record<string, unknown>;
  bag[key] = initial;
  return {
    get value(): T {
      return bag[key] as T;
    },
    set value(v: T) {
      bag[key] = v;
    },
  };
}

export interface TerrainMaterialTsl {
  mat: MeshBasicNodeMaterial;
  u: TerrainNodeUniforms;
}

/** The template: build the graph once, then `make()` a material per CDLOD node. */
export interface TerrainTemplateTsl {
  make(): TerrainMaterialTsl;
}

/** The baked normals' xy -> unit up-facing normal (terrain.frag.glsl `unpackNormal`). */
const unpackNormal = (xy: Node<'vec2'>): Node<'vec3'> =>
  vec3(xy.x, sqrt(max(float(0), float(1).sub(dot(xy, xy)))), xy.y);

/** Per-node references, read from the CLONE's own properties (see the header). The
 * helper only names the TS type: `materialReference` returns the generic reference
 * node, whose type comes from the material property at runtime. */
export interface TerrainRefs {
  uOrigin: Node<'vec2'>;
  uSize: Node<'float'>;
  uMorph: Node<'float'>;
  /** 1 = just streamed in: still drawn as its parent (terrainSystem.ts arrival) */
  uArrive: Node<'float'>;
  uMorphCam: Node<'vec2'>;
  uMorphSplit: Node<'float'>;
  uSkirtH: Node<'float'>;
  uCamXZ: Node<'vec2'>;
  uEdgeBlend: Node<'vec4'>;
  uFineAmp: Node<'float'>;
}

export function makeRefs(): TerrainRefs {
  const ref = <T extends Node>(name: string, type: string): T =>
    materialReference(name, type) as unknown as T;
  return {
    uOrigin: ref<Node<'vec2'>>('uOrigin', 'vec2'),
    uSize: ref<Node<'float'>>('uSize', 'float'),
    uMorph: ref<Node<'float'>>('uMorph', 'float'),
    uArrive: ref<Node<'float'>>('uArrive', 'float'),
    uMorphCam: ref<Node<'vec2'>>('uMorphCam', 'vec2'),
    uMorphSplit: ref<Node<'float'>>('uMorphSplit', 'float'),
    uSkirtH: ref<Node<'float'>>('uSkirtH', 'float'),
    uCamXZ: ref<Node<'vec2'>>('uCamXZ', 'vec2'),
    uEdgeBlend: ref<Node<'vec4'>>('uEdgeBlend', 'vec4'),
    uFineAmp: ref<Node<'float'>>('uFineAmp', 'float')
  };
}

/** Per-node textures: a reference node with type 'texture' binds the material's own
 * Texture and samples it with this uv (three's matcap pattern). */
export function texRef(name: string, uv: () => Node): Node<'vec4'> {
  const withUv = materialReference(name, 'texture') as unknown as {
    context(o: { getUV: () => Node }): Node<'vec4'>;
  };
  return withUv.context({ getUV: uv });
}

interface VertexOut {
  worldVertex: Node<'vec3'>;
  vWorld: Node<'vec3'>;
  vTex: Node<'vec2'>;
  vViewZ: Node<'float'>;
  /** PT.14: the vertex-stage lattice uv (not the varying) - shells sample the
   *  normal tiles in the vertex shader to offset along the true normal. */
  tex: Node<'vec2'>;
  /** relief slope x weight (groundReliefTsl), vec2(0) without bumps */
  vRelief: Node<'vec3'>;
  /** land paint of this tile (world/earth/cover.ts paintAt), coarse but there to the horizon */
  vPaint: Node<'float'>;
  /** baked curvature: on the mesh's own lattice, so a varying says the same as a texture read (16 is the limit) */
  vCurv: Node<'float'>;
}

/** ---- vertex: terrain.vert.glsl, term for term ---- */
export function buildVertex(r: TerrainRefs, bumpOn: boolean): VertexOut {
  const cuts = TERRAIN_TSL.cuts;
  const aMorph = attribute('aMorph', 'vec2');
  const aSkirt = attribute('aSkirt', 'float');
  const g = mix(positionLocal.xz, aMorph, r.uMorph);
  const tex = g.mul(GRID_N - 1).add(0.5).div(GRID_N);

  // the vertex stage samples the two height tiles at the LATTICE uv; the fragment samples
  // the normal tiles at the interpolated `vTex` (the lattice uv is gone there, see below)
  const own = texRef('uHeight', () => tex);
  const parent = texRef('uHeightParent', () => tex);

  const worldXZ = r.uOrigin.add(g.mul(r.uSize));
  const hOwn = cutsBlendTsl(own.rgb, worldXZ, r.uCamXZ, cuts);
  const hPar = cutsBlendTsl(parent.rgb, worldXZ, r.uCamXZ, cuts);
  const h = mix(hOwn, hPar, r.uMorph);
  // shore clamp: below the waterline band the drawn height may never exceed the TRUE
  // field (r), and the rule fades out by shoreLod.y (terrain.vert.glsl)
  const shoreBand = float(1).sub(
    smoothstep(
      TERRAIN_TSL.seaLevel.add(TERRAIN_TSL.shoreLod.x),
      TERRAIN_TSL.seaLevel.add(TERRAIN_TSL.shoreLod.y),
      own.r
    )
  );
  // User 12-28: ONE relief field (groundReliefTsl) displaces the fine node and the next
  // CDLOD ring; grass blades add the SAME reliefDyTsl, so they sit on the bumps.
  const hummock = bumpOn ? reliefDyTsl(worldXZ, h) : float(0);
  const worldVertex = vec3(
    worldXZ.x,
    min(h, mix(h, own.r, shoreBand)).add(hummock).sub(aSkirt.mul(r.uSkirtH)),
    worldXZ.y
  );
  const vViewZ = varying(cameraViewMatrix.mul(vec4(worldVertex, 1)).z.negate(), 'vViewZ');
  // A skirt hangs straight down, so ground paint sampled there smears into stripes. The
  // paint sees it folded flat instead: back inward by as much as it drops.
  const inward = vec3(step(g.x, 0).sub(step(1, g.x)), 1, step(g.y, 0).sub(step(1, g.y)));
  const vWorld = varying(worldVertex.add(inward.mul(aSkirt.mul(r.uSkirtH))), 'vWorld');
  const vTex = varying(tex, 'vTex');
  const vRelief = varying(bumpOn ? reliefVaryingTsl(worldXZ, reliefWeightTsl(worldXZ, h)) : vec3(0, 0, 1), 'vRelief') as unknown as Node<'vec3'>;
  const vPaint = varying(parent.a, 'vPaint');
  const vCurv = varying(own.a, 'vCurv');
  return { worldVertex, vWorld, vTex, vViewZ, tex, vRelief, vPaint, vCurv };
}

/** Signed rim weight + cut-blended normal (terrain.frag.glsl). */
export function buildNormal(
  r: TerrainRefs,
  vTex: Node<'vec2'>,
  vWorld: Node<'vec3'>
): { n: Node<'vec3'>; landSlopeDeg: Node<'float'> } {
  const cuts = TERRAIN_TSL.cuts;
  // one normal tile sampled once, both halves used (terrain.frag.glsl `unpackNormal`)
  const blendTile = Fn(
    ([t, w]: [Node<'vec4'>, Node<'float'>]) =>
      mix(unpackNormal(t.xy), unpackNormal(t.zw), w),
    { t: 'vec4', w: 'float', return: 'vec3' }
  );
  const nFull = texRef('uNormalFull', () => vTex);
  const nMid = texRef('uNormalMid', () => vTex);
  const nLow = texRef('uNormalLow', () => vTex);
  const lat = vTex.mul(GRID_N - 1).sub(0.5);
  const far = float(GRID_N - 1).sub(lat);
  const w0 = max(r.uArrive, clamp(vWorld.xz.sub(r.uMorphCam).length().sub(r.uMorphSplit).div(r.uMorphSplit), 0, 1));
  // signed rim weight on the outermost texel (terrain.frag.glsl: +1 -> parent channel).
  // Masks are `1 - step(0.5, x)` (the WGSL intrinsic): TSL's `select` is an if/else in
  // a flow and cost the fragment its register allocation (see splatTsl.ts's header).
  const mask = (x: Node<'float'>): Node<'float'> => float(1).sub(step(float(0.5), x));
  const sel = vec4(mask(lat.x), mask(far.x), mask(lat.y), mask(far.y));
  const eb = clamp(dot(r.uEdgeBlend, sel), -1, 1);
  // eb>0 ramps toward the parent channel, eb<0 toward the node's own; one expression:
  // w0 + (1-w0)*max(eb,0) + w0*min(eb,0)
  const w = w0
    .add(float(1).sub(w0).mul(max(eb, 0)))
    .add(w0.mul(min(eb, 0)));
  const n = cutsBlendNTsl(
    blendTile(nFull, w),
    blendTile(nMid, w),
    blendTile(nLow, w),
    vWorld.xz,
    r.uCamXZ,
    cuts
  );
  // the slope the RULES threshold on: the low cut's normal at the same morph weight.
  // (nLow is sampled a second time here - one extra tile fetch, cache-local; keeping it
  // shared would need a flow var, which is what this refactor removed.)
  const nLand = normalize(mix(unpackNormal(nLow.xy), unpackNormal(nLow.zw), w));
  const landSlopeDeg = degrees(acos(clamp(nLand.y, -1, 1)));
  return { n, landSlopeDeg };
}

/** The splat rule blend: curvature, moisture/canopy, ragged borders + warp. */
export function buildSplat(r: TerrainRefs, v: VertexOut, landSlopeDeg: Node<'float'>) {
  const curv = v.vCurv;
  // the baked moisture/canopy field and the canopy's own slope cut (sampled twice:
  // `.x` for moisture, `.y` for the forest rule)
  const fld = TERRAIN_TSL.field.sample(v.vWorld.xz.mul(TERRAIN_TSL.fieldInv).add(0.5));
  const forest = fld.y.mul(
    float(1).sub(
      smoothstep(
        TERRAIN_TSL.forestSlope.x,
        TERRAIN_TSL.forestSlope.x.add(TERRAIN_TSL.forestSlope.y),
        landSlopeDeg
      )
    )
  );
  // ragged borders + warp (splat.glsl): the same inputs, amplitudes and offsets
  const nearM = TERRAIN_TSL.raggedP.x;
  const farM = TERRAIN_TSL.raggedP.y;
  const ruleSlope = landSlopeDeg
    .add(TERRAIN_TSL.warpA.x.mul(splatWarpSTsl(v.vWorld.xz)))
    .add(TERRAIN_TSL.ragged.x.mul(raggedTsl(v.vWorld.xz, 0, nearM, farM)));
  // heights as the home country's bands count them (world/earth/climate.ts bandHeight)
  const bandY = min(v.vWorld.y, BAND_FROM_M).add(max(v.vWorld.y.sub(BAND_FROM_M), 0).mul(TERRAIN_TSL.place.x));
  const ruleHeight = bandY
    .add(TERRAIN_TSL.warpA.y.mul(smoothstep(SPLAT_V1.warp.heightFadeM[0], SPLAT_V1.warp.heightFadeM[1], bandY)).mul(splatWarpHTsl(v.vWorld.xz)))
    .add(TERRAIN_TSL.ragged.y.mul(raggedTsl(v.vWorld.xz, 137, nearM, farM)));
  const ruleCurv = clamp(
    curv.add(TERRAIN_TSL.ragged.z.mul(raggedTsl(v.vWorld.xz, 411, nearM, farM))),
    -1,
    1
  );
  const ruleMoist = clamp(
    fld.x.add(TERRAIN_TSL.ragged.w.mul(raggedTsl(v.vWorld.xz, 733, nearM, farM))),
    0,
    1
  );
  const top = splatTopTsl(ruleSlope, ruleHeight, ruleCurv, ruleMoist, forest, TERRAIN_TSL);
  // ?terDbg=3: WebGL ?dbg=3 twin - (rule slope / 60, curvature * 0.5 + 0.5, rule moisture).
  const ruleView = vec3(clamp(ruleSlope.div(60), 0, 1), ruleCurv.mul(0.5).add(0.5), ruleMoist);
  // the DEM drainage lines (fieldJob.ts channel b)
  const soilField = GROUND_SURFACE_ON ? soilFieldTsl(v.vWorld.xz, ruleMoist).sub(TERRAIN_TSL.place.w)
    .sub(float(1).sub(smoothstep(TERRAIN_TSL.seaLevel.add(2.5), TERRAIN_TSL.seaLevel.add(4.5), v.vWorld.y))) // no earth on the beach
    .toVar() : float(-1);
  return { ...top, ruleView, ruleMoist, ruleCurv, wood: fld.y, drain: fld.z, paint: landPaintTsl(fld.w, v.vPaint, v.vWorld),
    soilField, soil: soilOpenTsl(soilField, landSlopeDeg) };
}

/** ---- fragment: normals, rules, stored-mean colour, light, fog ----
 * NO outer Fn (fallback (b), 11-02): an inline `Fn(() => ...)()` closure makes three
 * hoist every intermediate to a module-scope `var<private>` (384 in the WG2a dump),
 * which the driver then cannot promote - the fragment is a pure expression graph
 * instead, and the ONLY Fns are splatTopTsl (its scores need flow; the 8 live weights
 * are confined to that function's boundary) and `blendTile` above. A node used twice
 * re-emits its expression, so anything feeding a texture sample goes through a
 * function argument, which is evaluated once at the call site. */
const TER_DBG = typeof location === 'undefined' ? 0 : Number(new URLSearchParams(pageSearch()).get('terDbg') ?? 0);
function buildFragment(r: TerrainRefs, v: VertexOut, bumpOn: boolean): Node<'vec3'> {
  const { n: meshN, landSlopeDeg } = buildNormal(r, v.vTex, v.vWorld);
  const rill = rillTsl(v.vWorld, meshN, v.vViewZ, smoothstep(float(0.3), float(0.5), v.vPaint)); // what the mesh is too coarse for
  const n = normalize(meshN.add(vec3(rill.main.x, 0, rill.main.y).mul(meshN.y)));
  const splat = buildSplat(r, v, landSlopeDeg);
  // Grass cover from the RANKED ids/weights, 1:1 with WebGL's groundGrassCover:
  // the texture's near-only fade gates on this, so rock/bare soil keep their
  // texture. The by-id wLo/wHi path dropped the three REAL rows (density-2
  // meadow_thatch), which made gd ~0 and left WebGPU's meadow bare/brown.
  const gd = grassCoverTsl(splat.ids, splat.ws, TERRAIN_TSL, splat.ruleMoist).mul(float(1).sub(splat.soil));
  // ?terDbg=1 (probe): R = winning layer id / 10, G = grass cover gd, B = its ranked weight.
  if (TER_DBG === 1) return vec3(splat.ids.x.div(10), gd, splat.ws.x);
  if (TER_DBG === 3) return splat.ruleView;
  if (TER_DBG === 13) return vec3(float(1).sub(cloudShadowAtTsl(v.vWorld.xz, false, v.vWorld.y)));
  // user 12-30: rocky slopes over the splat's ground (shaders/ground/groundSurface.wgsl)
  const surfOver = GROUND_SURFACE_ON
    ? groundSurfaceTsl(v.vWorld, n, landSlopeDeg, splat.ruleMoist, splat.drain, splat.ruleCurv, splat.soilField, v.vViewZ, splat.paint, TERRAIN_TSL)
    : null;
  // ?terDbg=5: cover of the soil + slope layer, slope / 60, soil field
  if (TER_DBG === 5 && surfOver) return vec3(surfOver.k, landSlopeDeg.div(60), splat.soilField.add(0.5));
  // R4-P1: the ranked ids/ws texture blend. WebGL groundResolve mixes it with the
  // stored mean BEFORE the post-tints (storedMeanGroundTsl does that now).
  const tex = groundTexBlendTsl(v.vWorld, v.vViewZ, gd, splat.ids, splat.ws, TERRAIN_TSL,
    surfOver ? float(1).sub(surfOver.k) : float(1));
  const ground = storedMeanGroundTsl(v.vWorld, v.vViewZ, splat.ids, splat.ws, TERRAIN_TSL, {
    albedo: tex.albedo, rough: tex.rough, ao: tex.ao, fade: tex.fade
  }, splat.ruleMoist, splat.soil);
  // PT.10h ARM A: past the blades (bladeCover -> 0) the flat mean gets tussock
  // mottle + drift + micro-shadow; inside the blades k=0 and it is untouched.
  // ?fs=0 removes the node from the graph entirely (the flat far ground).
  // Ground request 12-30: the waterways a far hillside reads by - the drainage strip
  // darker and greener than the spur beside it (config/dem DEM_V1.drainage.wetTint).
  const dr = DEM_V1.drainage;
  const drainK = splat.drain.mul(
    mix(float(dr.tintNearK), float(1), smoothstep(float(dr.tintFadeM[0]), float(dr.tintFadeM[1]), v.vViewZ))
  );
  const wetAlbedo = ground.albedo.mul(v.vRelief.z).mul(mix(vec3(1, 1, 1), vec3(...dr.wetTint), drainK));
  // user 12-31: the turf is a photo scan from above, not noise mottle; a little weaker
  // under the blades, where it shows between the clumps
  const meadow = FAR_SWARD_V1.on
    ? groundMeadowTsl(v.vWorld, gd.mul(float(1).sub(bladeCoverTsl(v.vViewZ, TERRAIN_TSL.bladeCover).mul(MEADOW_FAR_V1.underBlades)))
        .mul(surfOver ? float(1).sub(surfOver.k) : float(1)), TERRAIN_TSL)
    : null;
  const turf = mix(vec3(1, 1, 1), turfTintTsl(splat.paint, meshN.y).mul(farWoodTsl(v.vViewZ)), gd);
  const swarded = (meadow ? wetAlbedo.mul(meadow.factor) : wetAlbedo).mul(turf);
  // groundResolve: the detail normal takes over fully within 8 m, easing to
  // GROUND_NORMAL_DETAIL (0.6) by 40 m, and always scaled by texFade.
  const nDetailK = mix(float(1), float(0.6), smoothstep(float(8), float(40), v.vViewZ)).mul(tex.fade);
  // GROUND-V2 B3: the SAME 5 m scanned heightfield's normal (3 finite-diff taps)
  // shades the displaced hummocks; micro detail is added on top so both scales
  // show, and the geometric normal passed to litGroundTsl carries the hummock
  // tilt (cascade 0 sees the displaced vWorld + normal).
  const sh = shoreSampleTsl(v.vWorld.xz); // GROUND-V2: one fetch for sand + swash
  // the relief's own slope shades its bumps (same weight as the displacement)
  const hN = bumpOn ? reliefTiltTsl(n, v.vRelief.xy) : n;
  const micro = tex.nDetail.sub(vec3(0, 1, 0)).mul(nDetailK);
  const splatN = normalize(hN.add(meadow ? micro.add(vec3(meadow.tilt.x, 0, meadow.tilt.y)) : micro));
  const shadedN = surfOver ? normalize(mix(splatN, surfOver.n, surfOver.k)) : splatN;
  const open = surfOver ? mix(swarded, surfOver.col, surfOver.k) : swarded;
  const covered = rillColourTsl(open, rill, splat.wood, v.vViewZ);
  const rough = surfOver ? mix(ground.rough, surfOver.rough, surfOver.k) : ground.rough;
  const ao = surfOver ? mix(ground.ao, float(1), surfOver.k) : ground.ao;
  // S3: the shore slope gate is WebGL's `1 - n.y` (terrain.frag.glsl:176), a
  // 0..1 gradient, NOT the degrees used by the splat rules. Passing the degrees
  // here failed smoothstep(0.3, 0.5, 8..18) -> sand always 0 on WebGPU.
  const sp = shorePaint(covered, v.vWorld, float(1).sub(n.y), splat.ids, splat.ws, TERRAIN_TSL, sh);
  // terrainShorePaint's roughness/AO writes + the wet sheen (wet sand mirrors the sky)
  const surf = shoreSurface(rough, ao, sp);
  return litGroundTsl(
    v.vWorld,
    shadedN,
    v.vViewZ,
    sp.col,
    surf.rough,
    surf.ao,
    TERRAIN_TSL,
    TERRAIN_SKY,
    hN, // displaced geometric normal (before micro detail) slides cascade-0 shadow bias
    TERRAIN_TSL_SHADOW,
    surf.sheen
  );
}

/** The graph's per-node property names, so a clone always carries every slot. */
export function bindTemplate(template: MeshBasicNodeMaterial): void {
  bind(template, 'uOrigin', new THREE.Vector2());
  bind(template, 'uSize', 1);
  bind(template, 'uMorph', 0);
  bind(template, 'uArrive', 0);
  bind(template, 'uMorphCam', new THREE.Vector2());
  bind(template, 'uMorphSplit', 1);
  bind(template, 'uSkirtH', 1);
  bind(template, 'uCamXZ', new THREE.Vector2());
  bind(template, 'uFineAmp', 0);
  bind(template, 'uEdgeBlend', new THREE.Vector4());
  bind(template, 'uHeight', PLACEHOLDER_FLOAT);
  bind(template, 'uHeightParent', PLACEHOLDER_FLOAT);
  bind(template, 'uNormalFull', PLACEHOLDER_HALF);
  bind(template, 'uNormalMid', PLACEHOLDER_HALF);
  bind(template, 'uNormalLow', PLACEHOLDER_HALF);
}

/** One CDLOD node's uniform bag, shaped like the WebGL one (`.value` in/out). */
export function makeNodeUniforms(mat: MeshBasicNodeMaterial): TerrainNodeUniforms {
  return {
    uOrigin: bind(mat, 'uOrigin', new THREE.Vector2()),
    uSize: bind(mat, 'uSize', 1),
    uMorph: bind(mat, 'uMorph', 0),
    uArrive: bind(mat, 'uArrive', 0),
    uMorphCam: bind(mat, 'uMorphCam', new THREE.Vector2()),
    uMorphSplit: bind(mat, 'uMorphSplit', 1),
    uSkirtH: bind(mat, 'uSkirtH', 1),
    // the tile-stream probe is a debug view on the GLSL path only; keep the slot so
    // the terrain system's per-node write has somewhere to go
    uTileState: bind(mat, 'uTileState', new THREE.Vector4()),
    uHeight: bind<THREE.Texture>(mat, 'uHeight', PLACEHOLDER_FLOAT),
    uHeightParent: bind<THREE.Texture>(mat, 'uHeightParent', PLACEHOLDER_FLOAT),
    uNormalFull: bind<THREE.Texture>(mat, 'uNormalFull', PLACEHOLDER_HALF),
    uNormalMid: bind<THREE.Texture>(mat, 'uNormalMid', PLACEHOLDER_HALF),
    uNormalLow: bind<THREE.Texture>(mat, 'uNormalLow', PLACEHOLDER_HALF),
    uCamXZ: bind(mat, 'uCamXZ', new THREE.Vector2()),
    uFineAmp: bind(mat, 'uFineAmp', 0),
    uCuts: { value: CUTS_UNIFORM },
    uEdgeBlend: bind(mat, 'uEdgeBlend', new THREE.Vector4())
  };
}

export function createTerrainMaterialTsl(includeBump: boolean): TerrainTemplateTsl {
  const refs = makeRefs();
  const vert = buildVertex(refs, includeBump);
  const lit = buildFragment(refs, vert, includeBump);

  const template = new MeshBasicNodeMaterial({
    // skirts fold downward; keep them lit from below-ish like the GLSL material
    side: THREE.DoubleSide,
    fog: false
  });
  template.positionNode = vert.worldVertex;
  template.colorNode = lit;
  bindTemplate(template);

  return {
    make(): TerrainMaterialTsl {
      // clone() SHARES the node graph (Node has no copy()): one builder state, one
      // program, one pipeline for every CDLOD node (see the header).
      const mat = template.clone();
      return { mat, u: makeNodeUniforms(mat) };
    }
  };
}
