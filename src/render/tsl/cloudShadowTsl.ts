/* cloudShadowTsl.ts - CP3 (a): the WebGPU cloud-shadow term.
 * Purpose: a term-for-term TSL port of shaders/lib/clouds.glsl cloudFetch,
 * cloudBand, cloudDensityAt, cloudMacro, cloudMacroCover, cloudThrough and
 * cloudShadowAt for the high sheet's shade on ground, grass and PT tree key light.
 * Inputs: the baked cloud field texture (bindCloudTexTsl, set by cloudSystem right
 * after U.uCloudTex) and the shared cloud/sun/wind/time uniform slots, copied once
 * per frame by syncCloudShadowTsl(). The uniform nodes are passed as explicit Fn
 * arguments because r186 mis-binds module uniform nodes captured by a Fn closure.
 * Outputs: cloudShadowAtTsl(xz, vertexStage?) shade 0..1; vertexStage=true samples
 * a pinned mip level so per-tree vertex callers do not need fragment derivatives.
 * Invariants: ?cloudShade=0 returns 0 at graph build; a page that never calls
 * syncCloudShadowTsl (labs with no cloudSystem) starts with cover 0 so shade 0;
 * wind drift is U.uWindDir * U.uWindSpeed * U.uTime and the uv math mirrors clouds.glsl.
 * How to change safely: change clouds.glsl and this file together; vertex callers use
 * the same formula at pinned mip 0, fragment callers use the auto mip path. */
import { pageSearch } from '../../core/pageSearch';
import * as THREE from 'three';
import {
  Fn, If, abs, asin, atan, cameraPosition, clamp, dot, exp, float, fract, fwidth, length, log2, max, min, mix,
  normalize, pow, select, smoothstep, step, texture, vec2, vec3
} from 'three/tsl';
import { sceneUniform } from '../shared/sceneUniform';
import type { Node } from 'three/webgpu';
import { U } from '../shared/uniforms';
import { hillShadeTsl } from './landLookTsl';

const CLOUD_SHADE_ON = typeof location === 'undefined'
  || new URLSearchParams(pageSearch()).get('cloudShade') !== '0';
const CLOUD_TEXELS = 256;
const CLOUD_MIN_DIR_Y = 0.02;
const CLOUD_PHASE_REF = 0.1113;
const CLOUD_PHASE_MAX = 4.0;
const CLOUD_LOD_TOP = 1.0;
const CLOUD_ONE_OVER_4PI = 0.07957747154594767;
/* CP7 A: shadow-only density gain. A linear shadowStrength low enough to keep the
 * thickest cloud's key >= 0.35 (0.6) drops flyA's shade>.2 coverage from 31 % to
 * 18.6 %; raising CLOUD_V1.density instead would double the sky sheet. Sampling the
 * shadow's through at 2x density caps shade at 0.6 (key 0.40) and leaves the
 * >0.2 coverage (30.97 % vs 31.02 %) and the sky sheet unchanged. */
const SHADOW_DENSITY_GAIN = 2;
const SKY_BRIGHT = 8;
const SKY_ALPHA = 10;
const MACRO_COS = 0.8253356, MACRO_SIN = 0.5646425, MACRO_UV_X = 0.19, MACRO_UV_Y = 0.73;

const blank = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
blank.needsUpdate = true;
const cloudTex = texture(blank);
const labBlank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
labBlank.needsUpdate = true;
const cloudLabTex = texture(labBlank);
// A5: ping-pong shadow map baked from the Cloud Lab field.
const shadowBlank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
shadowBlank.needsUpdate = true;
const shadowTex = texture(shadowBlank);
/** Half a texel of one 512-row slot: keeps filtering inside the slot. */
const SHADE_HALF_TEXEL = 0.5 / 512;
const uShadowMapSlots = sceneUniform(new THREE.Vector2(0, 0.5)); // active/inactive V offsets
const uShadowMapBlend = sceneUniform(1);
const uShadowMapCentre = sceneUniform(new THREE.Vector4(0, 0, 0, 0)); // active slot x, z, inactive slot x, z (m)
const uShadowMapExtent = sceneUniform(new THREE.Vector2(60, 0)); // halfExtentKm, on
/* The A5 map (traced from the visible Cloud Lab deck) is the default; ?cloudShadowOld=1
 * selects the legacy 2D sheet, whose shade does not follow the visible clouds. */
const CLOUD_SHADOW_OLD = typeof location !== 'undefined'
  && new URLSearchParams(pageSearch()).get('cloudShadowOld') === '1';
/** Whether the A5 sun-transmittance map is read (else no need to bake it). */
export function cloudShadowMapUsed(): boolean { return !CLOUD_SHADOW_OLD; }
const CLOUD_LAB_TWO_PI_INV = 0.15915494309189535;
const CLOUD_LAB_HALF_PI_INV = 0.6366197723675814;

const uShape = sceneUniform(new THREE.Vector4(0, 0, 0, 0));
const uGeom = sceneUniform(new THREE.Vector4(2000, 600, 6000, 0.7));
const uMacro = sceneUniform(new THREE.Vector3(0.173, 0.3, 0.5));
const uShadow = sceneUniform(0);
const uLit = sceneUniform(new THREE.Vector3(0, 0, 0));
const uAmbient = sceneUniform(new THREE.Vector3(0, 0, 0));
const uSunDir = sceneUniform(new THREE.Vector3(0, 1, 0));
const uWindDir = sceneUniform(new THREE.Vector2(1, 0));
const uWindSpeed = sceneUniform(0);
const uTime = sceneUniform(0);
const uCloudLabOn = sceneUniform(0);
const uCloudScreenOn = sceneUniform(0);

/** Re-point the cloud field texture node at the baked field (cloudSystem). */
export function bindCloudTexTsl(tex: THREE.Texture): void {
  (cloudTex as unknown as { value: THREE.Texture }).value = tex;
}

/** Re-point the Cloud Lab equirect layer node at its traced texture. */
export function bindCloudLabTexTsl(tex: THREE.Texture): void {
  (cloudLabTex as unknown as { value: THREE.Texture }).value = tex;
}

/** A5: bind the stacked ping-pong Cloud Lab shadow map and world footprint. */
export function bindCloudShadowMapTsl(
  tex: THREE.Texture, halfExtentKm: number
): void {
  (shadowTex as unknown as { value: THREE.Texture }).value = tex;
  uShadowMapExtent.value.set(halfExtentKm, 1);
}

/** A5: sync the shadow map cross-fade (0..1), slot V offsets and slot middles once per frame. */
export function syncCloudShadowMapTsl(blend: number, slots: readonly number[], centres?: readonly THREE.Vector2[]): void {
  uShadowMapBlend.value = blend;
  uShadowMapSlots.value.set(slots[0]!, slots[1]!);
  if (centres) uShadowMapCentre.value.set(centres[0]!.x, centres[0]!.y, centres[1]!.x, centres[1]!.y);
}

/** Copy the shared Cloud Lab enable flag into the sky composite node. */
export function syncCloudLabTsl(): void {
  uCloudLabOn.value = U.uCloudLabOn.value;
  uCloudScreenOn.value = U.uCloudScreenOn.value;
}

/** The screen-space cloud switch node (1 = dome shows clear sky; clouds are
 * composited into the frame by the screen apply pass). */
export function cloudScreenOnTsl(): Node<'float'> {
  return uCloudScreenOn as unknown as Node<'float'>;
}

/** Copy the shared U cloud rig into the TSL uniform nodes; once per frame. */
export function syncCloudShadowTsl(): void {
  uShape.value.copy(U.uCloudShape.value);
  uGeom.value.copy(U.uCloudGeom.value);
  uMacro.value.copy(U.uCloudMacro.value);
  uShadow.value = CLOUD_SHADE_ON ? U.uCloudShadow.value : 0;
  const lit = U.uCloudLit.value, amb = U.uCloudAmbient.value;
  uLit.value.set(lit.r, lit.g, lit.b);
  uAmbient.value.set(amb.r, amb.g, amb.b);
  uSunDir.value.copy(U.uSunDir.value);
  uWindDir.value.copy(U.uWindDir.value);
  uWindSpeed.value = U.uWindSpeed.value;
  uTime.value = U.uTime.value;
}

/** The uniform nodes, shared by the sky-sheet port (skyTsl.ts). */
export const cloudTslU = {
  shape: uShape, geom: uGeom, macro: uMacro, lit: uLit, ambient: uAmbient,
  sunDir: uSunDir, windDir: uWindDir, windSpeed: uWindSpeed, time: uTime
};
export const CLOUD_TEXELS_TSL = CLOUD_TEXELS;
export const CLOUD_MIN_DIR_Y_TSL = CLOUD_MIN_DIR_Y;

/** clouds.glsl cloudFetch: auto mip when pin is null, explicit level otherwise. */
export function cloudFetchTsl(uv: Node<'vec2'>, pin: Node<'float'> | null): Node<'vec4'> {
  const s = cloudTex.sample(uv);
  return (pin === null ? s : s.level(pin)) as unknown as Node<'vec4'>;
}

/** clouds.glsl cloudBand: cross-fade the R/G/B scale bands at lod 0..2. */
export function cloudBandTsl(b: Node<'vec4'>, lod: Node<'float'>): Node<'float'> {
  const l = clamp(lod, 0, 2);
  const w0 = exp(l.mul(l).mul(-1.5));
  const d1 = l.sub(1), d2 = l.sub(2);
  const w1 = exp(d1.mul(d1).mul(-1.5));
  const w2 = exp(d2.mul(d2).mul(-1.5));
  return b.x.mul(w0).add(b.y.mul(w1)).add(b.z.mul(w2)).div(w0.add(w1).add(w2));
}

/** clouds.glsl cloudMacro: rotated weather read at tile uv. */
export function cloudMacroTsl(uv: Node<'vec2'>, macroU: typeof uMacro, pin: Node<'float'> | null): Node<'vec3'> {
  const mu = uv.x.mul(MACRO_COS).sub(uv.y.mul(MACRO_SIN)).mul(macroU.x).add(MACRO_UV_X).toVar();
  const mv = uv.y.mul(MACRO_COS).add(uv.x.mul(MACRO_SIN)).mul(macroU.x).add(MACRO_UV_Y).toVar();
  const m = cloudFetchTsl(vec2(mu, mv), pin).toVar();
  return vec3(m.y.sub(0.5).mul(macroU.y), m.w.sub(0.5).mul(macroU.y), m.x.sub(0.5));
}

/** clouds.glsl cloudMacroCover: local cover moved by the macro read. */
export function cloudMacroCoverTsl(cover: Node<'float'>, mz: Node<'float'>, macroU: typeof uMacro): Node<'float'> {
  const room = min(float(1), cover.mul(float(4)).mul(float(1).sub(cover)));
  return clamp(cover.add(mz.mul(macroU.z).mul(room)), 0, 1);
}

/** clouds.glsl cloudDensityAt (the caller applies cloudMacroCover + uv warp). */
export function cloudDensityAtTsl(uv: Node<'vec2'>, lod: Node<'float'>, cover: Node<'float'>,
  density: Node<'float'>, soft: Node<'float'>, pin: Node<'float'> | null): Node<'float'> {
  const b = cloudFetchTsl(uv, pin).toVar();
  const n = cloudBandTsl(b, lod).mul(b.w.mul(0.5).add(0.75));
  const lo = float(1).sub(cover);
  const val = smoothstep(lo, lo.add(soft), n).mul(density);
  return select(cover.greaterThan(float(0)), val, float(0));
}

/** clouds.glsl cloudThrough: two taps up the sun through the layer thickness. */
export function cloudThroughTsl(uv: Node<'vec2'>, sunDir: Node<'vec3'>, lod: Node<'float'>, tileM: Node<'float'>,
  thicknessM: Node<'float'>, cover: Node<'float'>, density: Node<'float'>, soft: Node<'float'>,
  pin: Node<'float'> | null): Node<'float'> {
  const stepM = thicknessM.div(max(sunDir.y, 0.05));
  const stepUv = vec2(sunDir.x, sunDir.z).mul(stepM.div(tileM)).toVar();
  const s = cloudDensityAtTsl(uv.add(stepUv.mul(0.5)), lod, cover, density, soft, pin)
    .add(cloudDensityAtTsl(uv.add(stepUv), lod, cover, density, soft, pin));
  return clamp(s.mul(0.5), 0, 1);
}

function buildShadow(xz: Node<'vec2'>, pin: Node<'float'> | null, shape: typeof uShape, geom: typeof uGeom,
  macroU: typeof uMacro, shadowU: typeof uShadow, sunDir: typeof uSunDir, windDir: typeof uWindDir,
  windSpeed: typeof uWindSpeed, timeU: typeof uTime): Node<'float'> {
  const uv = xz.add(windDir.mul(windSpeed).mul(timeU)).div(geom.z).toVar();
  const m = cloudMacroTsl(uv, macroU, pin).toVar();
  const cover = cloudMacroCoverTsl(shape.x, m.z, macroU).toVar();
  const through = cloudThroughTsl(uv.add(m.xy), sunDir, float(0), geom.z, geom.y, cover,
    shape.y.mul(SHADOW_DENSITY_GAIN), shape.z, pin);
  const active = step(0.0001, shape.x).mul(step(CLOUD_MIN_DIR_Y, sunDir.y));
  return through.mul(shadowU).mul(active);
}

const shadowArgs = [uShape, uGeom, uMacro, uShadow, uSunDir, uWindDir, uWindSpeed, uTime] as const;
type ShadowArgs = [Node<'vec2'>, typeof uShape, typeof uGeom, typeof uMacro, typeof uShadow,
  typeof uSunDir, typeof uWindDir, typeof uWindSpeed, typeof uTime];

const shadowAutoFn = Fn((args: ShadowArgs) => buildShadow(args[0], null, args[1], args[2], args[3],
  args[4], args[5], args[6], args[7], args[8]));
const shadowVertexFn = Fn((args: ShadowArgs) => buildShadow(args[0], float(0), args[1], args[2], args[3],
  args[4], args[5], args[6], args[7], args[8]));

/** A ground point in one slot of the stacked map. Past the slot's border the map goes on mirrored:
 * no stretched border texels, no seam. */
function shadeUv(p: Node<'vec2'>, centre: Node<'vec2'>, slotV: Node<'float'>): Node<'vec2'> {
  const uv = p.sub(centre).div(uShadowMapExtent.x.mul(2000)).add(0.5);
  const m = float(1).sub(abs(fract(uv.mul(0.5)).mul(2).sub(1)));
  return vec2(m.x, clamp(m.y, SHADE_HALF_TEXEL, 1 - SHADE_HALF_TEXEL).mul(0.5).add(slotV));
}

/** The shade 0..1 the visible Cloud Lab deck and the hills cast at world XZ.
 * A5 sources this from the 512^2 sun-transmittance map baked from the Cloud Lab
 * field; ?cloudShadowOld=1 reads the legacy 2D sheet. y (world m) slides the point
 * down the sun onto the map's y = 0 trace plane; null treats the point as on it. */
export function cloudShadowAtTsl(xz: Node<'vec2'>, vertexStage = false, y: Node<'float'> | null = null): Node<'float'> {
  if (!CLOUD_SHADE_ON) return float(0);
  if (CLOUD_SHADOW_OLD) {
    const fn = vertexStage ? shadowVertexFn : shadowAutoFn;
    return fn(xz, ...shadowArgs) as unknown as Node<'float'>;
  }
  // The map is traced from the world y = 0 plane up the sun (webgpuShadowMap.wgsl):
  // slide this point down the sun ray onto that plane so the shade lands under its cloud.
  const sy = max(uSunDir.y, 0.08);
  const onPlane = y === null ? xz : xz.sub(vec2(uSunDir.x, uSunDir.z).mul(y.div(sy)));
  const pin = vertexStage ? float(0) : null;
  const uva = shadeUv(onPlane, uShadowMapCentre.xy, uShadowMapSlots.x);
  const uvb = shadeUv(onPlane, uShadowMapCentre.zw, uShadowMapSlots.y);
  const sa = (pin === null ? shadowTex.sample(uva) : shadowTex.sample(uva).level(pin)) as unknown as Node<'vec4'>;
  const sb = (pin === null ? shadowTex.sample(uvb) : shadowTex.sample(uvb).level(pin)) as unknown as Node<'vec4'>;
  // blend 0 = the previous (inactive) slot, 1 = the fresh active slot.
  const shade = mix(sb.r, sa.r, uShadowMapBlend);
  const cloud = clamp(shade.mul(uShadow).mul(step(0.5, uShadowMapExtent.y)), 0, 1);
  return float(1).sub(float(1).sub(cloud).mul(float(1).sub(hillShadeTsl(xz, vertexStage)))) as unknown as Node<'float'>;
}


/** Clouds.glsl cloudLabOverSky: one fetch of the traced upper-hemisphere map.
 * This map's rgb was traced with webgpuSky.wgsl:42 skyRadiance (the same air the
 * visible clouds use), so the dome and GLSL fog share one sky radiance. */
function cloudLabOverSkyTsl(skyIn: Node<'vec3'>, dir: Node<'vec3'>): Node<'vec3'> {
  const d = normalize(dir);
  const u = atan(d.x, d.z).mul(CLOUD_LAB_TWO_PI_INV).add(0.5);
  const v = asin(clamp(d.y, 0.0, 1.0)).mul(CLOUD_LAB_HALF_PI_INV);
  const c = cloudLabTex.sample(vec2(u, v)).level(float(0)) as unknown as Node<'vec4'>;
  return c.xyz.add(clamp(c.w, 0.0, 1.0).mul(skyIn)) as unknown as Node<'vec3'>;
}

/** CP3 (b): cloudOverSky + cloudLayer/cloudComposite, high sheet only (the low bank and
 * the inside-cloud branch are skipped here). Sky rays hit the sheet far from the eye; the
 * composite samples the same field as cloudShadowAtTsl so sky and ground shadow agree.
 * Fetch count: 4 per sky pixel (macro 1, cover 1, thickness shadow 2). When Cloud Lab
 * is active (uCloudLabOn > 0.5) the dome samples its equirect layer instead. */
const skyCloudArgs = [uShape, uGeom, uMacro, uLit, uAmbient, uSunDir, uWindDir, uWindSpeed, uTime,
  uCloudLabOn] as const;
type SkyCloudArgs = [Node<'vec3'>, Node<'vec3'>, typeof uShape, typeof uGeom, typeof uMacro, typeof uLit,
  typeof uAmbient, typeof uSunDir, typeof uWindDir, typeof uWindSpeed, typeof uTime, typeof uCloudLabOn];

function buildSkyCloud(skyIn: Node<'vec3'>, dirIn: Node<'vec3'>, shape: typeof uShape, geom: typeof uGeom,
  macroU: typeof uMacro, litU: typeof uLit, ambientU: typeof uAmbient, sunDirIn: typeof uSunDir,
  windDir: typeof uWindDir, windSpeed: typeof uWindSpeed, timeU: typeof uTime,
  labOnU: typeof uCloudLabOn): Node<'vec3'> {
  const dir = normalize(dirIn).toVar();
  const out = vec3(0).toVar();
  If(labOnU.greaterThan(0.5), () => {
    out.assign(cloudLabOverSkyTsl(skyIn, dir));
  }).Else(() => {
    const sunDir = normalize(sunDirIn).toVar();
    const wind = windDir.mul(windSpeed).mul(timeU).toVar();
    const tileM = geom.z.toVar();
    const t = geom.x.sub(cameraPosition.y).div(max(dir.y, float(CLOUD_MIN_DIR_Y))).toVar();
    const hit = vec2(cameraPosition.x, cameraPosition.z).add(vec2(dir.x, dir.z).mul(t)).toVar();
    const uv = hit.add(wind).div(tileM).toVar();
    const footM = length(fwidth(uv)).mul(tileM);
    const texelM = tileM.div(float(CLOUD_TEXELS));
    const lod = clamp(float(CLOUD_LOD_TOP).sub(log2(max(footM, texelM).div(texelM)).mul(0.5)), 0, 2).toVar();
    const m = cloudMacroTsl(uv, macroU, null).toVar();
    const uvW = uv.add(m.xy).toVar();
    const cover = cloudMacroCoverTsl(shape.x, m.z, macroU).toVar();
    const a = cloudDensityAtTsl(uvW, lod, cover, shape.y, shape.z, null).toVar();
    const shadow = cloudThroughTsl(uvW, sunDir, lod, tileM, geom.y, cover, shape.y, shape.z, null).toVar();
    const cosT = dot(dir, sunDir);
    const g = geom.w, g2 = g.mul(g);
    const hg = float(CLOUD_ONE_OVER_4PI).mul(float(1).sub(g2))
      .div(pow(float(1).sub(g.mul(2).mul(cosT)).add(g2), 1.5));
    const phase = min(hg.div(float(CLOUD_PHASE_REF)), float(CLOUD_PHASE_MAX));
    const col = ambientU.mul(float(1).sub(a.mul(0.6))).add(litU.mul(phase).mul(float(1).sub(shadow))).mul(float(SKY_BRIGHT)).toVar();
    const haze = float(1).sub(exp(t.negate().div(max(shape.w, 1.0))));
    const colH = mix(col, skyIn, haze).toVar();
    const alpha = clamp(a.mul(float(SKY_ALPHA)).mul(float(1).sub(haze.mul(0.85))), 0, 1);
    const active = step(0.0001, shape.x).mul(step(CLOUD_MIN_DIR_Y, dir.y)).mul(step(0.00001, t));
    out.assign(mix(skyIn, colH, clamp(alpha.mul(active), 0, 1)));
  });
  return out;
}

const skyCloudFn = Fn((args: SkyCloudArgs) => buildSkyCloud(args[0], args[1], args[2], args[3], args[4],
  args[5], args[6], args[7], args[8], args[9], args[10], args[11]));

export function cloudOverSkyTsl(sky: Node<'vec3'>, dir: Node<'vec3'>): Node<'vec3'> {
  return skyCloudFn(sky, dir, ...skyCloudArgs) as unknown as Node<'vec3'>;
}
