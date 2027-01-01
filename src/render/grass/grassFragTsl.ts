/* grassFragTsl.ts - the WebGPU twin of grass.frag.glsl and its include tree.
 * Purpose: shade one blade pixel exactly as the GLSL path does: the baked strip
 * detail, fold, crease, wetness, the half-lambert key (with translucency and
 * spec/sheen lobes), the shared atmosphere and the screen-door dissolve.
 * Inputs: `FragVaryings` - the values grass.vert writes (the same names/units as
 * the GLSL varyings), and the uniform bag of the corresponding grass material.
 * Output: LINEAR HDR radiance for MeshBasicNodeMaterial.colorNode.
 * Invariants: every number comes from the material's uniform bag (the same
 * source the GLSL uniform reads), so the two backends cannot drift in a knob.
 * The fog colour uses the shared sky radiance the terrain fog uses, so a blade
 * melts into the same sky band as the ground behind it.
 * How to change safely: change the GLSL chunk and this function in one commit;
 * the paired u1 gate plate is the proof. */
import { pageSearch } from '../../core/pageSearch';
import * as THREE from 'three';
import type { Node } from 'three/webgpu';
import {
  If, Discard, abs, cameraPosition, clamp, cos, dot, exp2, float, fwidth,
  log2, max, min, mix, normalize, pow, screenCoordinate, select, smoothstep, step,
  texture, uniform, vec2, vec3, vec4,
} from 'three/tsl';
import { bayer4 } from '../shared/ditherTsl';
import { createSkyRadianceTsl } from '../tsl/skyRadianceTsl';
import { TERRAIN_TSL } from '../tsl/terrainSharedTsl';
import { sunShadowAtTsl } from '../tsl/shadowTsl';
import { forestShadeMap } from '../shadow/forestShadeMap';
import { cloudShadowAtTsl } from '../tsl/cloudShadowTsl';
import { U } from '../shared/uniforms';
import { realGroupArmed, realKilled } from '../shared/realDefines';
import { REAL_V1 } from '../../config/realism';
import { SWARD_SELF_SHADOW } from '../../config/realismGrass';
import { CANOPY_V1 } from '../../config/canopy';

/** X10SEA_R3 R2: the fade is drawn with ALPHA-TO-COVERAGE when the scene target is
 * multisampled (real=1, `REAL_V1.post.msaaSamples = 4` on WebGPU: backend.ts hands the
 * samples to the scene target, so the canvas itself is single-sampled). The 4x4 bayer
 * screen door turns any fade below one blade-width into a grid of pale dots - the
 * "dithered dots on thin grass" the user reported three times. A2C lets the MSAA samples
 * carry the fraction, so a thin or fading blade is DIM and CONTINUOUS instead of dotted.
 * With 0 samples (a backend or a preset without MSAA) this is false and the shipped bayer
 * path runs unchanged. */
export const GRASS_A2C = REAL_V1.post.msaaSamples > 0
  // `?a2c=0` is the A/B escape for the R2 before|after pair and the dot metric: it
  // restores the bayer path in the same build, so both arms share every other byte.
  && (typeof location === 'undefined' || new URLSearchParams(pageSearch()).get('a2c') !== '0');
/** A blade faded below this draws nothing at all (a discard before the lighting). */
const A2C_FLOOR = 0.02;

/** The uniform nodes mirror the GLSL declarations one for one. */
export const fragU = {
  uRootShade: uniform(0.7), uTipShade: uniform(1), uMidribGain: uniform(1),
  uBladeEdge: uniform(0.8), uFoldScale: uniform(1),
  uCrease: uniform(new THREE.Vector3()), uBack: uniform(new THREE.Vector3()),
  uVein: uniform(new THREE.Vector2()), uHair: uniform(new THREE.Vector2()),
  uRootAo: uniform(0.7), uAmbUp: uniform(1.5), uTranslucency: uniform(0),
  uSpecular: uniform(0), uTipFade: uniform(new THREE.Vector2()),
  uBladeStrip: texture(new THREE.DataTexture(new Uint8Array([128, 0, 0, 255]), 1, 1)),
  uStripMean: uniform(new THREE.Vector3(1, 0.5, 0.5)),
  uStripK: uniform(new THREE.Vector4()),
  uTipBrown: uniform(new THREE.Vector3()), uRootYellow: uniform(new THREE.Vector3()),
  uTintToward: uniform(new THREE.Vector3(1, 1, 1)), uTintK: uniform(0),
  uWet: uniform(0), uWetDarken: uniform(0),
  uSpecFade: uniform(new THREE.Vector2()), uStripFade: uniform(0),
  uTransmitTint: uniform(new THREE.Vector3(1, 1, 1)), uSheen: uniform(new THREE.Vector2()),
  uKeyColor: uniform(new THREE.Vector3()), uKeyDir: uniform(new THREE.Vector3()),
  uSunDir: uniform(new THREE.Vector3()), uSkyColor: uniform(new THREE.Vector3()),
  uGroundColor: uniform(new THREE.Vector3()), uWindDir: uniform(new THREE.Vector2()),
  uWindSpeed: uniform(0), uTime: uniform(0), uFogDensity: uniform(0),
  uFogBank: uniform(0), uFogHeight: uniform(new THREE.Vector2()),
};

/** Values the vertex stage carries to the fragment, mirroring grass.frag.glsl. */
export interface FragVaryings {
  up: Node<'float'>; colour: Node<'vec3'>; across: Node<'float'>;
  round: Node<'vec3'>; normal: Node<'vec3'>; world: Node<'vec3'>;
  viewZ: Node<'float'>; keep: Node<'float'>; skyAo: Node<'float'>;
  /** The blade's own coin (grass.vert.glsl vCoin), for the hairline keep. */
  coin: Node<'float'>;
}

const sky = createSkyRadianceTsl();
/** X7 A/B: `?gshadow=0` removes the grass cascade lookup without changing the
 *  material set, so the same build measures the before/after cost and plate pair. */
const GRASS_SHADOW_ON = typeof location === 'undefined'
  || new URLSearchParams(pageSearch()).get('gshadow') !== '0';

/** Copy one uniform value in the shape TSL accepts (Color -> Vector3). */
function bindable(v: unknown): unknown {
  if (v && typeof v === 'object' && (v as { isColor?: boolean }).isColor === true) {
    const c = v as { r: number; g: number; b: number };
    return new THREE.Vector3(c.r, c.g, c.b);
  }
  return v;
}

/** Bind the fragment uniforms from the same bag the GLSL material reads. */
export function bindFragUniforms(bag: Record<string, { value: unknown }>): void {
  for (const [name, node] of Object.entries(fragU)) {
    const src = (bag[name] ?? (U as unknown as Record<string, { value: unknown }>)[name]);
    if (src && src.value !== undefined && src.value !== null && 'value' in node)
      (node as { value: unknown }).value = bindable(src.value);
  }
  sky.sync();
}

export { bayer4 } from '../shared/ditherTsl';

/** The screen-door dissolve: an opaque blade pixel either draws or is discarded. */
export function dissolve(keep: Node<'float'>): void {
  const px = vec2(screenCoordinate.x, screenCoordinate.y.oneMinus());
  If(keep.lessThan(1).and(bayer4(px).greaterThan(keep)), () => { Discard(); });
}

/** The dark core on the blade axis (grass/bladeCrease.glsl). */
export function creaseMask(across: Node<'float'>): Node<'float'> {
  const perPx = max(fwidth(abs(across)), float(1e-4));
  const core = float(1).sub(
    smoothstep(fragU.uCrease.x, fragU.uCrease.x.add(perPx.mul(2)), abs(across))
  );
  return core.mul(
    smoothstep(fragU.uCrease.z, max(fragU.uCrease.z.mul(2), fragU.uCrease.z.add(0.5)), float(2).div(perPx))
  );
}

/** The projected width in pixels and the strip's kept contrast (bladeFootprint.glsl). */
export function stripDetail(stUv: Node<'vec2'>): Node<'float'> {
  const tex = vec2(256, 32).mul(fwidth(stUv));
  const lod = log2(max(max(tex.x, tex.y), 1));
  return exp2(fragU.uStripFade.negate().mul(lod));
}

export function bladeScreenPx(across: Node<'vec2'> | Node<'float'>): Node<'float'> {
  return float(2).div(max(fwidth(abs(across as Node<'float'>)), float(1e-4)));
}

/** The share of a per-pixel highlight that survives minification. */
export function lobeFade(across: Node<'float'>): Node<'float'> {
  return smoothstep(fragU.uSpecFade.x, fragU.uSpecFade.y, bladeScreenPx(across));
}

/** Wet darkening shared by every plant (lib/rain.glsl wetAlbedo). */
export function wetAlbedo(albedo: Node<'vec3'>, upness: Node<'float'>): Node<'vec3'> {
  const w = clamp(fragU.uWet, 0, 1).mul(smoothstep(0.65, 0.95, upness));
  const lum = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
  const saturated = albedo.sub(lum).mul(float(1).sub(clamp(fragU.uWetDarken, 0, 1)));
  return mix(albedo, saturated.add(lum), w);
}

/** The blade's own colour at one pixel (grass/bladeFragAlbedo.glsl). */
export function bladeAlbedo(v: FragVaryings, up: Node<'float'>): Node<'vec3'> {
  let albedo = v.colour.mul(mix(fragU.uRootShade, fragU.uTipShade, up));
  albedo = albedo.mul(
    mix(1, mix(fragU.uMidribGain, fragU.uBladeEdge, min(abs(v.across), 1)), fragU.uFoldScale)
  );
  albedo = albedo.mul(float(1).sub(fragU.uCrease.y.mul(creaseMask(v.across))));
  const stUv = vec2(up, v.across.mul(0.5).add(0.5));
  const st = fragU.uBladeStrip.sample(stUv);
  const detail = stripDetail(stUv);
  const rib = mix(fragU.uStripMean.x, st.r.mul(2), detail);
  const tipMask = mix(fragU.uStripMean.y, st.g, detail);
  albedo = albedo.mul(mix(1, rib, fragU.uStripK.x));
  const mean = dot(albedo, vec3(1 / 3));
  const brown = fragU.uTipBrown.mul(albedo.div(max(mean, float(1e-3)))).mul(fragU.uStripK.y);
  albedo = mix(albedo, brown, tipMask.mul(fragU.uStripK.x));
  albedo = mix(albedo, albedo.mul(fragU.uRootYellow), st.b.mul(fragU.uStripK.z));
  albedo = max(albedo, vec3(0));
  const l0 = dot(albedo, vec3(1 / 3));
  albedo = mix(albedo, albedo.mul(fragU.uTintToward), fragU.uTintK);
  albedo = albedo.mul(min(l0.div(max(dot(albedo, vec3(1 / 3)), float(1e-3))), 1.25));
  return wetAlbedo(min(albedo, vec3(1)), v.normal.y);
}

/** The lengthwise furrows tilt the normal, fading when they alias (bladeVein.glsl). */
export function veinNormal(nGeom: Node<'vec3'>, v: FragVaryings): Node<'vec3'> {
  const across = abs(v.across);
  const ripple = cos(across.mul(fragU.uVein.x).mul(3.1415927));
  const resolves = float(1).sub(clamp(fwidth(across).mul(fragU.uVein.x).mul(2), 0, 1));
  return normalize(nGeom.add(v.round.mul(ripple.mul(fragU.uVein.y).mul(resolves))));
}

/** Light through a thin leaf (bladeBacklight.glsl). */
function backlight(key: Node<'vec3'>, albedo: Node<'vec3'>, nGeom: Node<'vec3'>,
  viewDir: Node<'vec3'>, up: Node<'float'>): Node<'vec3'> {
  const thin = pow(float(1).sub(abs(dot(nGeom, viewDir))), 2);
  return key.mul(albedo).mul(fragU.uBack.y).mul(thin)
    .mul(pow(max(dot(viewDir, fragU.uKeyDir.negate()), 0), fragU.uBack.x))
    .mul(mix(1, up, fragU.uBack.z)).mul(fragU.uTransmitTint);
}

/** The spec + transmission group (bladeSpecGroup.glsl, bladeSheen.glsl). */
function specGroup(key: Node<'vec3'>, albedo: Node<'vec3'>, nGeom: Node<'vec3'>,
  n: Node<'vec3'>, viewDir: Node<'vec3'>, up: Node<'float'>, across: Node<'float'>): Node<'vec3'> {
  // The same three branches bladeSpecGroup.glsl compiles: real mode with SPEC killed (the
  // default kill list in debug/kills.ts) -> nothing; live -> lobes without the footprint
  // fade; real with SPEC armed -> faded lobes.
  if (realKilled('SPEC')) return vec3(0);
  const hv = normalize(fragU.uKeyDir.add(viewDir));
  const lobe = key.mul(pow(max(dot(n, hv), 0), 22)).mul(fragU.uSpecular).mul(vec3(1, 0.98, 0.92));
  const sheen = key.mul(fragU.uSheen.x).mul(pow(max(dot(n, hv), 0), fragU.uSheen.y))
    .mul(up).mul(vec3(1, 0.98, 0.92));
  const fade = realGroupArmed('SPEC') ? lobeFade(across) : float(1);
  return backlight(key, albedo, nGeom, viewDir, up)
    .add(lobe.mul(fade)).add(sheen.mul(fade));
}

/** Half-lambert thin-foliage lighting (grass/bladeFragLight.glsl). */
export function bladeLight(v: FragVaryings, albedo: Node<'vec3'>, up: Node<'float'>): Node<'vec3'> {
  const nGeom = veinNormal(normalize(v.normal.add(v.round.mul(v.across))), v);
  const viewDir = normalize(cameraPosition.sub(v.world));
  const n = nGeom.mul(select(dot(nGeom, viewDir).lessThan(0), float(-1), float(1)));
  const ao = mix(fragU.uRootAo, 1, up);
  // X7: the GLSL twin multiplies key by vRootShade (CP1.6) and vSun (G_SHADE);
  // the WebGPU port dropped both, so trees cast onto terrain HIDDEN under the grass.
  // WebGPU forbids depth-COMPARE sampling in a vertex stage, so the per-blade root
  // lookup of GLSL becomes one per-pixel cascade lookup here (same PCF kernel, world
  // XZ of this blade pixel, up-normal bias). vSun (G_SHADE) is off in the lab.
  // `?gshadow=0` is the before-arm: it keeps the pipeline but skips the lookup.
  const rootShade = GRASS_SHADOW_ON ? sunShadowAtTsl(v.world, vec3(0, 1, 0), v.viewZ, TERRAIN_TSL) : float(1);
  const cloudKey = float(1).sub(cloudShadowAtTsl(v.world.xz, false, v.world.y));
  const key = fragU.uKeyColor.mul(rootShade).mul(forestShadeMap.term(v.world)).mul(cloudKey); // R8b baked static tree shade
  // R-S1: the sward's own leaf layer over this point, crossed along the sun's slant path.
  const swardSun = exp2(float(-SWARD_SELF_SHADOW.sigma * 1.442695).mul(float(1).sub(up))
    .div(max(fragU.uKeyDir.y, SWARD_SELF_SHADOW.minSunY)));
  const keyS = key.mul(swardSun);
  const ndl = dot(nGeom, fragU.uKeyDir);
  const hl = max(ndl.mul(0.5).add(0.5), 0);
  const nAmb = normalize(nGeom.add(vec3(0, fragU.uAmbUp, 0)));
  const amb = mix(fragU.uGroundColor, fragU.uSkyColor, nAmb.y.mul(0.5).add(0.5))
    .mul(clamp(ao, 0, 1)).mul(v.skyAo)
    .mul(float(1).sub(float(CANOPY_V1.castShadeSkyOcc).mul(float(1).sub(rootShade)))); // R-T2 sky under a crown
  let lit = albedo.mul(amb.add(keyS.mul(hl.mul(hl))));
  const back = pow(max(dot(viewDir, fragU.uKeyDir.negate()), 0), 2);
  lit = lit.add(keyS.mul(albedo).mul(fragU.uTranslucency).mul(up).mul(float(0.35).add(back.mul(0.65))));
  return lit.add(specGroup(keyS, albedo, nGeom, n, viewDir, up, v.across));
}

/** Altitude and bank fog density (lib/fog.glsl), then the exp2 blend. */
export function atmosphere(lit: Node<'vec3'>, v: FragVaryings): Node<'vec3'> {
  const V = v.world.sub(cameraPosition);
  const fogDir = normalize(vec3(V.x, max(V.y, 0.02), V.z));
  // A5 one sky: same analytic skyRadiance as webgpuSky.wgsl:42 (clouds' air).
  const fogColor = sky.air(fogDir); // no sun disc in the fog
  const fogD = fragU.uFogDensity
    .mul(exp2(fragU.uFogHeight.y.negate().mul(max(v.world.y.sub(fragU.uFogHeight.x), 0))))
    .add(fragU.uFogBank);
  const f = float(1).sub(exp2(fogD.negate().mul(v.viewZ).mul(1.442695)));
  return mix(lit, fogColor, clamp(f, 0, 1));
}

/** The whole GLSL fragment pipeline, one function per named stage. The return is
 * vec4 on the A2C path (rgb = radiance, a = fade coverage) and vec3 otherwise: the
 * material's colorNode feeds MeshBasicNodeMaterial, which uses .a as opacity. */
export function shadeBlade(v: FragVaryings): Node<'vec4'> {
  const up = clamp(v.up, 0, 1);
  const keep = v.keep.mul(float(1).sub(smoothstep(fragU.uTipFade.x, fragU.uTipFade.y, v.up)));
  /* The hairline blade and its per-blade keep, as in grass.frag.glsl main(). Without it a
   * sub-pixel blade goes through the 4x4 screen door and draws as a row of pale dots.
   * uHair = 0 (live, ?rk=MINPX) folds it away. */
  const thin = float(1).sub(smoothstep(0, max(fragU.uHair.x, 1e-3), bladeScreenPx(v.across)));
  const hairOn = fragU.uHair.y.greaterThan(0);
  /* A2C carries the fade as coverage, so the hairline's tone trade is not needed (it
   * only existed because a dithered blade lost its coverage); on the bayer path it is
   * the shipped term. */
  const hair = GRASS_A2C ? float(0) : select(hairOn, fragU.uHair.y.mul(thin), float(0));
  /* A2C coverage (12-13 fix of the stipple): hardware A2C turns ANY alpha between 0 and 1
   * into a fixed per-pixel sample pattern, so a tip fade spread over the top 18 % of a
   * blade, or a distance fade over whole blades, drew as a stippled screen door. So:
   * the tip fade is SHARPENED (Golus, "Anti-aliased Alpha Test": (a-0.5)/fwidth(a)+0.5)
   * - partial coverage only on the one-pixel edge where the tip ends - and the distance
   * fade drops whole blades by their own coin (fewer blades, never half-drawn ones). */
  const tipA = float(1).sub(smoothstep(fragU.uTipFade.x, fragU.uTipFade.y, v.up));
  const tipSharp = clamp(tipA.sub(0.5).div(max(fwidth(tipA), float(1e-4))).add(0.5), 0, 1);
  const cover = tipSharp.mul(step(v.coin, v.keep));
  if (GRASS_A2C) {
    // A blade that is essentially gone draws nothing (before lighting).
    If(cover.lessThan(A2C_FLOOR), () => { Discard(); });
  } else {
    const hairGate = select(hairOn, thin, float(0));
    dissolve(mix(keep, step(v.coin, keep), hairGate));
  }
  const albedo = bladeAlbedo(v, up);
  const lit = bladeLight(v, albedo, up).mul(float(1).sub(hair)); // coverage traded for the dots, before fog
  // The alpha IS the coverage in A2C mode; on the bayer path 1 keeps the blade opaque.
  const col = atmosphere(lit, v);
  return GRASS_A2C ? vec4(col, cover) : vec4(col, float(1));
}
