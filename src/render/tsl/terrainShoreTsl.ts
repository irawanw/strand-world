/* terrainShoreTsl.ts - O6: the beach painted on the WebGPU ground, a 1:1 mirror of
 * `shaders/terrain/terrainShore.glsl` (`terrainSand` + the sand/damp half of
 * `terrainShorePaint`). The sea is a transparent sheet and cannot paint the land, so
 * every backend has to paint the sand band, the damp strip and the wet darkening on the
 * terrain itself.
 * Inputs: the ground albedo the stored-mean chain produced, the world position, the
 * slope in degrees, the ranked splat ids/weights (for the sand layer's share) and the
 * terrain tables (the per-layer mean colour + tint, the sea level).
 * Outputs: the shore-painted albedo, LINEAR, in the same space as the input.
 * Invariants: term order and every constant are terrainShore.glsl's - the mask is the
 * macro-jittered height band times the slope gate times the splat's own sand share, and
 * the paint is `sandCol * clamp(col/luma, 0.55, 1.8)` under the -0.3 m line. Since S4 the
 * swash sheet, its leading-edge foam and the swash wetness are NOT written by hand: they
 * come from `lib/shore.glsl`'s own `swash()` through the generated `shoreSwash.glsl?tsl`
 * module, so the film/foam land exactly where the WebGL arm puts them. The one term still
 * hand-mirrored is the sand/damp pair above (it needs the terrain's own tables), and the
 * specular/roughness writes (`sr`) are not ported - only the beach's colour differs there.
 * the generated module is the SHORE_ARRAY variant - the four shore maps
 * are the four layers of one RGBA16F DataArrayTexture, packed from the SAME U objects
 * whenever a bake lands. The WebGL arm keeps variant=default and its four samplers, so
 * its GLSL program and golden plates are byte-identical.
 * How to change safely: change terrainShore.glsl and this file in one commit and check
 * the SEA_SHORE pair; the shore uniforms are the same shared U slots, so the GUI and
 * the WebGL arm stay the source of truth for the numbers. */
import * as THREE from 'three';
import type { Node } from 'three/webgpu';
import {
  abs, clamp, dot, equal, float, floor, fract, max, min, mix, select, smoothstep, vec2, vec3
} from 'three/tsl';
import { sceneUniform } from '../shared/sceneUniform';
import { U } from '../shared/uniforms';
import { groundMacroTsl } from './noiseTsl';
import { MAT_LAYER } from '../../config/materials';
import type { TerrainSharedTsl } from './terrainSharedTsl';
/* the WebGPU arm takes the SHORE_ARRAY variant of the SAME lib/shore.glsl.
 * Its four RGBA16F maps are the four layers of ONE sampled texture, so the terrain
 * fragment binds 15 instead of 17 textures (WebGPU's per-stage cap is 16). The WebGL
 * material keeps variant=default: its GLSL program and golden plates are unchanged. */
import * as SWASH from '../../shaders/shoreSwash.glsl?tsl&variant=array';

/* S4: the swash sheet, its leading-edge foam and the wetness come from lib/shore.glsl
 * itself, so the two backends cannot drift. Every scalar slot below is one of the SAME
 * shared U objects the WebGL terrain material binds. The four map objects are packed
 * into the array on change; the numbers (centres, extent, fade) are never copied. */
const S = SWASH as unknown as Record<string, { value: unknown }>;
/* The transpiler emits `uShoreAll.sample( vec3( uv, layer ) )`. TextureNode's default
 * updateMatrix rewrites that uv through a mat3 and drops .z, so WGSL sees a vec2 coord
 * on a texture_2d_array and the pipeline is rejected. The shore bake's uv is already in
 * the field's own frame: no matrix is wanted, so the vec3 (uv, layer) passes through. */
(SWASH as unknown as { uShoreAll: { setUpdateMatrix(on: boolean): void } })
  .uShoreAll.setUpdateMatrix(false);
let shoreArray: THREE.DataArrayTexture | null = null;
let packedSignature = '';
export function syncShoreTsl(): void {
  const rawSources = [U.uShore.value, U.uShorePrev.value, U.uTravel.value, U.uTravelPrev.value];
  const sources = rawSources as unknown as THREE.DataTexture[];
  const n = Math.max(...sources.map((t) => t.image?.width ?? 1));
  if (!shoreArray || shoreArray.image.width !== n || shoreArray.image.depth !== 4) {
    shoreArray?.dispose();
    shoreArray = new THREE.DataArrayTexture(new Uint16Array(n * n * 4 * 4), n, n, 4);
    shoreArray.format = THREE.RGBAFormat;
    shoreArray.type = THREE.HalfFloatType;
    shoreArray.minFilter = THREE.LinearFilter;
    shoreArray.magFilter = THREE.LinearFilter;
    shoreArray.wrapS = THREE.ClampToEdgeWrapping;
    shoreArray.wrapT = THREE.ClampToEdgeWrapping;
    shoreArray.generateMipmaps = false;
    shoreArray.needsUpdate = true;
    S.uShoreAll!.value = shoreArray;
    packedSignature = '';
  }
  const signature = sources.map((t) => `${t.id}:${t.version}`).join('|');
  if (signature !== packedSignature) {
    const dst = shoreArray.image.data as Uint16Array;
    for (let i = 0; i < 4; i++) {
      const data = sources[i]!.image?.data as Uint16Array | Float32Array | undefined;
      if (!data) continue;
      const off = i * n * n * 4;
      if (data instanceof Float32Array) {
        for (let j = 0; j < data.length; j++) dst[off + j] = THREE.DataUtils.toHalfFloat(data[j]!);
      } else {
        dst.set(data as Uint16Array, off);
      }
    }
    shoreArray.needsUpdate = true;
    packedSignature = signature;
  }
  S.uShoreCentre!.value = U.uShoreCentre.value;
  S.uShorePrevCentre!.value = U.uShorePrevCentre.value;
  S.uShoreExtent!.value = U.uShoreExtent.value;
  S.uShoreFade!.value = U.uShoreFade.value;
  S.uShoreWave!.value = U.uShoreWave.value;
  S.uSwellDir!.value = U.uSwellDir.value;
  S.uTime!.value = U.uTime.value;
  uWetRain.value = U.uWet.value as number;
}

const REC709 = vec3(0.2126, 0.7152, 0.0722);
const SAND_LAYER = float(MAT_LAYER.sand ?? 0);

/* The shore slots are the WebGL material's own uniforms; seaConfigSync writes them with
 * Vector.set() every frame, so binding the value object keeps this node live. */
const uShoreA = sceneUniform(U.uShoreA.value);
const uShoreB = sceneUniform(U.uShoreB.value);
const uShoreC = sceneUniform(U.uShoreC.value);
const uSandGate = sceneUniform(U.uSandGate.value);
const uSandDesat = sceneUniform(U.uSandDesat.value);
const uSandWidth = sceneUniform(U.uSandWidth.value);
/** the rain's global wetness (a number slot, so it is copied in syncShoreTsl). */
const uWetRain = sceneUniform(0);

/** shore.glsl's value noise (hash12 + bilinear smoothstep), same constants. */
function shoreHash(p: Node<'vec2'>): Node<'float'> {
  const p3 = fract(vec3(p.x, p.y, p.x).mul(float(0.1031)));
  return fract(p3.x.add(p3.y).mul(p3.z));
}

function shoreNoise(p: Node<'vec2'>): Node<'float'> {
  const i = floor(p);
  const f = fract(p);
  const u = f.mul(f).mul(float(3).sub(f.mul(2)));
  return mix(
    mix(shoreHash(i), shoreHash(i.add(vec2(1, 0))), u.x),
    mix(shoreHash(i.add(vec2(0, 1))), shoreHash(i.add(vec2(1, 1))), u.x),
    u.y
  );
}

/** What terrainShorePaint() hands the light rig besides the colour: the swash
 * wetness, the moving film and the sand mask (they drive `sr` and the sheen). */
export interface ShorePaintTsl {
  col: Node<'vec3'>;
  wet: Node<'float'>;
  film: Node<'float'>;
  sand: Node<'float'>;
}

/** The shore bake's (height, sdf, dsdf/dx, dsdf/dz) at world xz, fetched once by
 * the terrain fragment for both the sdf sand band and the swash. */
export const shoreSampleTsl = (xz: Node<'vec2'>): Node<'vec4'> => SWASH.shoreSdfSample(xz);

/** Vertex variant: same baked shore SDF, but no-coast sentinel (-60, 1e4, 0, 0)
 * outside the bake window, so displaced vertices never invent a shore. */
export const shoreSampleVertexTsl = (xz: Node<'vec2'>): Node<'vec4'> => SWASH.shoreSampleVertex(xz);

/** The shore paint: sand band, damp strip, wet darkening, swash film/foam - the
 * colour plus the wet/film/sand masks (terrainShorePaint's `sp`). */
export function shorePaint(
  albedo: Node<'vec3'>,
  world: Node<'vec3'>,
  /** 0..1 gradient `1 - n.y`, the SAME quantity terrain.frag.glsl passes as
   * `slope` (NOT degrees - the 0.3/0.5 uShoreA gate is on that scale). */
  slope: Node<'float'>,
  ids: Node<'vec4'>,
  ws: Node<'vec4'>,
  tables: TerrainSharedTsl,
  /** GROUND-V2: the shore field fetched once for BOTH the sdf sand band and swash. */
  sh: Node<'vec4'>
): ShorePaintTsl {
  const id = [ids.x, ids.y, ids.z, ids.w];
  const w = [ws.x, ws.y, ws.z, ws.w];
  let sandW: Node<'float'> = float(0);
  for (let i = 0; i < 4; i++) sandW = sandW.add(select(equal(id[i]!, SAND_LAYER), w[i]!, float(0)));
  let col = albedo;
  const hAbove = world.y.sub(tables.seaLevel);
  // the mesh's cm relief crosses the sea line over and over: a smoothstep, not a step
  const under = smoothstep(float(-0.3), float(-0.05), hAbove);
  const macro = groundMacroTsl(world.xz, tables.macro);
  // GROUND-V2 ("beach must be sand"): mirror of terrainShore.glsl - max of the old
  // height+splat band and the coast sdf width band, both slope-gated so sea cliffs
  // stay rock. shoreSample's own window edge weight fades |sdf| to 1e4 outside the
  // 2 km bake, so no separate window mask is needed.
  const sdfSand = float(1)
    .sub(smoothstep(uSandWidth.x.sub(uSandWidth.y), uSandWidth.x, abs(sh.y)))
    .mul(float(1).sub(smoothstep(uShoreA.z, uShoreA.w, slope)));
  const heightSand = float(1)
    .sub(smoothstep(uShoreA.x, uShoreA.y, hAbove.add(uShoreC.z.mul(macro.x))))
    .mul(float(1).sub(smoothstep(uShoreA.z, uShoreA.w, slope)))
    .mul(smoothstep(uSandGate.x, uSandGate.y, sandW));
  const sand = max(heightSand, sdfSand);
  const luma = max(dot(col, REC709), float(1e-3));
  const sandMean = tables.atDyn('avgCol', SAND_LAYER).xyz.mul(tables.atDyn('tint', SAND_LAYER).xyz);
  const sandCol = mix(sandMean, vec3(dot(sandMean, REC709)), uSandDesat);
  // S3: same SAND_GRAIN 0.2 as terrain/terrainShore.glsl - the splat's own hue may
  // only tint the sand, never replace it (100 % turned grass-green ground into
  // green sand, the report's "beach should be sand not green").
  const grain = mix(vec3(1), clamp(col.div(luma), float(0.55), float(1.8)), float(0.2));
  col = mix(col, sandCol.mul(grain), sand.mul(under));
  const dampTop = uShoreB.x.mul(float(0.55).add(shoreNoise(world.xz.mul(0.55)).mul(0.9)));
  const damp = float(1).sub(smoothstep(uShoreB.x.mul(0.35), dampTop, hAbove)).mul(under);
  // S4: swash sheet + edge foam + wetness, terrainShorePaint()'s own order and
  // constants. sw = (film m, edge foam, wetness) from the generated swash().
  const sw = SWASH.shoreSwashWithSample(world.xz, hAbove, sh);
  const film = smoothstep(float(0), float(0.015), sw.x).mul(under);
  const wet = max(damp, max(sw.z, film));
  col = col.mul(mix(float(1), uShoreB.y, wet));
  col = mix(col, col.mul(vec3(0.8, 0.88, 0.92)), film);
  const foam = uShoreC.x.mul(sw.y).mul(sand).mul(smoothstep(float(-0.05), float(0.02), hAbove))
    .mul(float(1).sub(smoothstep(uShoreC.y.mul(0.6), uShoreC.y, hAbove)));
  return { col: mix(col, vec3(0.92, 0.94, 0.95), foam), wet, film, sand };
}

/** terrainShorePaint()'s `sr` writes and terrainLight()'s sheen, which the WebGPU arm
 * lacked: wet sand and the swash film were matte there, so the troughs between shore
 * crests showed dark dry-looking sand instead of WebGL's glossy sheet that mirrors the
 * sky (the user's "dirty" sea at the beach). Same order and constants as
 * terrainShore.glsl:60-63; sheen = min(1, uWet + wet * uShoreC.w) as terrainLight.glsl. */
export function shoreSurface(
  rough: Node<'float'>,
  ao: Node<'float'>,
  sp: ShorePaintTsl
): { rough: Node<'float'>; ao: Node<'float'>; sheen: Node<'float'> } {
  let r = mix(rough, uShoreB.z, sp.wet);
  r = mix(r, uShoreB.w, sp.film);
  r = mix(r, float(0.92), sp.sand.mul(float(1).sub(sp.wet)));
  return {
    rough: r,
    ao: mix(ao, float(0.9), sp.sand),
    sheen: min(float(1), uWetRain.add(sp.wet.mul(uShoreC.w)))
  };
}
