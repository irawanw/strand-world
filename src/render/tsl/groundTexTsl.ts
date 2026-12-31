/* groundTexTsl.ts — R4-P1: the WebGPU near ground's TEXTURE blend.
 * Purpose: the TSL twin of the WG2b slice of `shaders/lib/ground.glsl` that was absent
 * from WG2a: fetch the material-array textures for the splat's RANKED top-4 layers
 * (`splatTopTsl`'s `ids`/`ws`) and return a linear albedo, a detail normal and
 * (roughness, AO), plus the distance `texFade` that mixes them with the stored mean.
 * WebGL's `groundResolve` does `mix(storedMean, textured, texFade)`; P1 feeds this
 * record to `storedMeanGroundTsl`, which performs that mix BEFORE the post-tints so
 * the textured near ground gets the same biome/macro/grass tints as the far mean.
 * Inputs: world position, view depth, the mesh + landform slopes, the ranked
 * ids/weights and `TERRAIN_TSL` (the per-layer tile/tint/heightBlend tables, the
 * material-array texture nodes and the distance uniforms).
 * Outputs: `TexGround` — raw textured albedo/rough/AO/normal and `fade`.
 * Invariants: sRGB decode on ALBEDO ONLY (the array is NoColorSpace, like WebGL);
 * the layer ids are the 8 LIVE layers (splat applies no REAL-only rows), so every
 * dynamic table index stays < MATERIALS_LIVE_V1.length; the ranked slot fades and
 * the height-blend sharpening follow ground.glsl verbatim (50/70/90 m layer budget,
 * 20-60 m sharpen, 200-300 m texture fade, gDetailM grass-cover near fade).
 * Deliberately absent (P1): hex tiling, triplanar, variant scans, micro grain, moss,
 * shore/swash/strata — those are later port rows; P1 is the dominant texture detail.
 * How to change safely: mirror a change in ground/groundBlend.glsl + groundRules.glsl
 * here in one commit; gate with the WebGL|WebGPU eye + rise20 plate pair. */
import { dFdx, dFdy, float, max, mix, sampler, smoothstep, sqrt, step, vec2, vec3, wgsl, wgslFn } from 'three/tsl';
import type { Node } from 'three/webgpu';
import slotSrc from '../../shaders/ground/groundSlot.wgsl?raw';
import slotLib from '../../shaders/ground/groundSlotLib.wgsl?raw';
import { GROUND_NOISE_WGSL } from './groundNoiseWgsl';
import type { TerrainSharedTsl } from './terrainSharedTsl';

/** Layer-budget band width and runner-up floor (groundUniforms.glsl constants). */
const BAND_M = 150;
const TWO_FLOOR = 0.28;
const SHARP_NEAR_M = 20;
const SHARP_FAR_M = 60;

export interface TexGround {
  /** linear, per-layer-tinted fetched albedo (b.alb / b.hs) */
  albedo: Node<'vec3'>;
  rough: Node<'float'>;
  ao: Node<'float'>;
  /** world-space detail normal (b.det / b.hs) */
  nDetail: Node<'vec3'>;
  /** textured -> stored mean mix weight (groundFades.texFade) */
  fade: Node<'float'>;
}

type SlotFn = (args: Record<string, unknown>) => Node<'mat4'>;
const slotFn = wgslFn(slotSrc, [wgsl(slotLib, [GROUND_NOISE_WGSL])]) as unknown as SlotFn;

interface SlotSample {
  alb: Node<'vec3'>;
  nWorld: Node<'vec3'>;
  sr: Node<'vec2'>;
  hgt: Node<'float'>;
  hBlend: Node<'float'>;
}

/** One fetched layer (groundLayers.glsl groundLayer, ground-plane form), native so a
 * layer with no weight, or one hidden under rock or soil, costs no texture read.
 * `farMix` is groundBlend.glsl's dual-scale blend for the DOMINANT slot: the same scan at
 * `tile.y`, mixed in by distance, which keeps a far hillside from one flat mean. */
function fetchLayer(
  layer: Node<'float'>,
  w: Node<'float'>,
  world: Node<'vec3'>,
  tables: TerrainSharedTsl,
  farMix: Node<'float'>
): SlotSample {
  const m = slotFn({
    ta: tables.matAlbedo, sa: sampler(tables.matAlbedo),
    td: tables.matDetail, sd: sampler(tables.matDetail),
    ts: tables.matSRAO, ss: sampler(tables.matSRAO),
    xz: world.xz, dx: dFdx(world.xz), dy: dFdy(world.xz), layer,
    tile: tables.atDyn('tile', layer).xy, flipShare: tables.groundC.x, farMix, w
  }).toVar() as unknown as { element(k: number): Node<'vec4'> };
  const c0 = m.element(0), c1 = m.element(1);
  const nxy = c1.xy; // already a world x/z tilt (groundSlotLib.wgsl slotBump)
  return {
    alb: c0.xyz.mul(tables.atDyn('tint', layer).xyz),
    nWorld: vec3(nxy.x, sqrt(max(0, float(1).sub(nxy.dot(nxy)))), nxy.y),
    sr: c1.zw,
    hgt: c0.w,
    hBlend: tables.atDyn('hBlend', layer).x
  };
}

/** The distance fades of groundRules.glsl groundFades + texNearFade. */
function groundFades(
  viewZ: Node<'float'>,
  gd: Node<'float'>,
  tables: TerrainSharedTsl
): { fade2: Node<'float'>; fade34: Node<'float'>; fade: Node<'float'>; farMix: Node<'float'> } {
  const a = tables.groundA;
  const c = tables.groundC;
  // groundRules.glsl:128 - the meso tile's growth toward the far tile.
  const farMix = smoothstep(c.z, max(tables.farScale, c.z.add(1)), viewZ);
  const fade34 = float(1).sub(
    smoothstep(a.x, max(a.y, a.x.add(BAND_M)), viewZ)
  );
  const fade2 = float(1).sub(
    float(1 - TWO_FLOOR).mul(smoothstep(a.z, max(a.z, a.y).add(BAND_M), viewZ))
  );
  // base texture fade: 1 near, 0 exactly where useTex stops (uGroundC.w)
  let fade = float(1).sub(smoothstep(c.z, c.w, viewZ));
  // grass-covered pixels fade to the stored mean across (D, 2D); rock and bare
  // soil keep their texture at every distance. Guard e0<e1 so D=0 (off) is safe.
  const tn = tables.texNear;
  const covered = step(tn.y, gd).mul(step(0.0001, tn.x));
  const nearFade = float(1).sub(smoothstep(tn.x, max(tn.x.mul(2), tn.x.add(1)), viewZ));
  fade = mix(fade, fade.min(nearFade), covered);
  return { fade2, fade34, fade, farMix };
}

/** The WG2b texture blend (R4-P1). `ids`/`ws` are the splat's ranked top-4 (slot 0
 *  = winner); `gd` is the grass cover from the BY-ID weights (same one the far
 *  under-grass tint uses). */
export function groundTexBlendTsl(
  world: Node<'vec3'>,
  viewZ: Node<'float'>,
  gd: Node<'float'>,
  ids: Node<'vec4'>,
  ws: Node<'vec4'>,
  tables: TerrainSharedTsl,
  /** share of the pixel that rock or soil does not hide: 0 skips every read */
  seen: Node<'float'> = float(1)
): TexGround {
  const { fade2, fade34, fade, farMix } = groundFades(viewZ, gd, tables);
  const slotFade = [float(1), fade2, fade34, fade34];
  const idLanes = [ids.x, ids.y, ids.z, ids.w];
  const wLanes = [ws.x, ws.y, ws.z, ws.w];

  // the strongest faded rule weight, needed by the height-blend cut rule before
  // any sharpening (groundBlendLayers.glsl)
  let wMax: Node<'float'> = float(0);
  for (let i = 0; i < 4; i++) {
    wMax = max(wMax, wLanes[i]!.mul(slotFade[i]!));
  }
  // the height-blend sharpening is a NEAR effect only
  const sharp = float(1).sub(smoothstep(SHARP_NEAR_M, SHARP_FAR_M, viewZ));
  const a = tables.groundA;

  let alb: Node<'vec3'> = vec3(0);
  let det: Node<'vec3'> = vec3(0);
  let sr: Node<'vec2'> = vec2(0);
  let hs: Node<'float'> = float(0);
  let srW: Node<'float'> = float(0);
  for (let i = 0; i < 4; i++) {
    const layer = idLanes[i]!;
    const w = wLanes[i]!.mul(slotFade[i]!);
    // the far-tile tap is the DOMINANT slot's (groundBlend.glsl `i == 0`)
    const s = fetchLayer(layer, w.mul(step(0.002, seen)).mul(step(0.0001, fade)), world, tables, i === 0 ? farMix : float(0));
    // McCutcheon dynamic height blending: s_i = max(w + h*blend*sharp - wMax +
    // heightCut*sharp, 0); w2 = mix(w, s_i, sharp)
    const wSharp = max(
      w.add(s.hgt.mul(s.hBlend).mul(sharp)).sub(wMax).add(a.w.mul(sharp)),
      0
    );
    const w2 = mix(w, wSharp, sharp);
    alb = alb.add(s.alb.mul(w2));
    det = det.add(s.nWorld.mul(w2));
    sr = sr.add(s.sr.mul(w2));
    hs = hs.add(w2);
    srW = srW.add(w2);
  }
  const hsN = max(hs, 1e-4);
  const srN = max(srW, 1e-4);
  return {
    albedo: alb.div(hsN),
    nDetail: det.div(hsN),
    rough: sr.x.div(srN),
    ao: sr.y.div(srN),
    fade
  };
}
