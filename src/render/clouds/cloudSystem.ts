/* cloudSystem.ts - the cloud layer system.
 * Purpose: bake this seed's cloud field once, bind it to the shared uniforms,
 * and copy the CLOUD_V1 knobs into `U` every frame, so the GUI - and later the
 * weather machine - can move the weather without touching a material.
 * Inputs: the renderer (only for the anisotropy cap), the camera (for the
 * telemetry sample below), the world seed, and U: this system READS
 * uTime/uWindDir/uWindSpeed, so it must be registered after render/wind.ts.
 * Outputs: U.uCloudTex / U.uCloudShape / U.uCloudGeom / U.uCloudLow /
 * U.uFogBank, plus params.cloudShadow - how much cloud sits above the eye - and
 * params.cloudBank, the low bank's coverage at the eye (non-zero only while the
 * eye is INSIDE the bank's altitude band). uFogBank = cloudBank x
 * CLOUD_V1.bankFogDensityM is the extra fog that hides the world around you. All
 * three are computed on the CPU with the same uv formula and sample offsets as the
 * shader, so a screenshot of a shaded valley or of a white-out can be traced to a
 * number in shots/info.
 * Model: no geometry of its own. The two layers are drawn inside the sky function
 * (shaders/lib/clouds.glsl) by the dome, the sea mirror and the terrain, so this
 * system is data plus uniforms only.
 * Invariants: the bake is deterministic (world/cloudNoise.ts), so the uploaded
 * bytes are identical on every box and in every shot; dispose() frees the texture
 * and puts the placeholder sampler back, so a second App instance never leaves a
 * stale 256k upload behind.
 * How to change safely: the HIGH layer's uv math here must stay in step with
 * clouds.glsl - tile uv = (groundXZ + wind * time) / scaleM, offset along the sun
 * by the layer thickness. Change one and you must change the other, then re-run
 * `npm run shots` and watch that cloudShadow tracks the darkening in the image. */
import * as THREE from 'three';
import { CLOUD_V1 } from '../../config/clouds';
import { sampleCloudBand } from '../../world/cloudNoise';
import type { System } from '../../app/systems';
import type { Params } from '../../app/params';
import { createCloudTexture } from './cloudField';
import { U } from '../shared/uniforms';
import { bindCloudTexTsl, syncCloudShadowTsl } from '../tsl/cloudShadowTsl';

/** Texel edge of the field; must match CLOUD_TEXELS in shaders/lib/clouds.glsl. */
const TEXELS = CLOUD_V1.textureSize;
/** The low bank tiles at CLOUD_LOW_TILE of the sheet's tile, offset by
 * CLOUD_LOW_UV; both must match shaders/lib/clouds.glsl. */
const CLOUD_LOW_TILE = 0.4;
const CLOUD_LOW_UV_X = 0.37;
const CLOUD_LOW_UV_Y = 0.61;
/** cos/sin of the macro read's rotation and its uv offset; must match
 * CLOUD_MACRO_ROT / CLOUD_MACRO_UV in shaders/lib/clouds.glsl. */
const MACRO_COS = 0.8253356;
const MACRO_SIN = 0.5646425;
const MACRO_UV_X = 0.19;
const MACRO_UV_Y = 0.73;
/** Scratch for the eye's view direction; module scope, not inside
 * createCloudSystem: everything after the system's `return` never runs, so a
 * `const` there is in permanent TDZ and throws on the first update. */
const viewDir = new THREE.Vector3();

type AnisoRenderer = { getMaxAnisotropy?: () => number; capabilities?: { getMaxAnisotropy?: () => number } };

export function createCloudSystem(
  renderer: AnisoRenderer,
  camera: THREE.Camera,
  seed: number,
  params: Params
): System {
  const tex = createCloudTexture(seed, TEXELS);
  // grazing rays stretch a 3 km tile over thousands of pixels near the horizon;
  // anisotropic filtering is what stops that band from shimmering
  const aniso = renderer.capabilities?.getMaxAnisotropy?.() ?? renderer.getMaxAnisotropy?.() ?? 1;
  tex.anisotropy = Math.min(8, aniso);
  const data = tex.image.data as Uint8Array;
  const placeholder = U.uCloudTex.value;
  U.uCloudTex.value = tex;
  bindCloudTexTsl(tex);

  return {
    name: 'clouds',
    update(): void {
      U.uCloudShape.value.set(CLOUD_V1.cover, CLOUD_V1.density, CLOUD_V1.edgeSoftness, CLOUD_V1.hazeM);
      U.uCloudGeom.value.set(CLOUD_V1.baseYm, CLOUD_V1.thicknessM, CLOUD_V1.scaleM, CLOUD_V1.hgG);
      U.uCloudLow.value.set(CLOUD_V1.lowBaseYm, CLOUD_V1.lowThicknessM, CLOUD_V1.lowCover, CLOUD_V1.lowDensity);
      U.uCloudShadow.value = CLOUD_V1.shadowStrength;
      U.uCloudMacro.value.set(CLOUD_V1.macroScale, CLOUD_V1.macroWarp, CLOUD_V1.macroCover);
      params.cloudShadow = shadowAtEye(data, camera);
      params.cloudBank = bankAtEye(data, camera);
      U.uFogBank.value = params.cloudBank * CLOUD_V1.bankFogDensityM;
      syncCloudShadowTsl();
    },
    dispose(): void {
      tex.dispose();
      U.uCloudTex.value = placeholder;
      bindCloudTexTsl(placeholder);
      params.cloudShadow = 0;
      params.cloudBank = 0;
      U.uFogBank.value = 0;
    }
  };
}

/** Twin of cloudMacro() + cloudMacroCover() in clouds.glsl: the warp offset
 * in tile units at tile uv (u, v), and the cover moved by the macro read. */
function macroAt(
  data: Uint8Array,
  u: number,
  v: number,
  cover: number
): { du: number; dv: number; cover: number } {
  const s = CLOUD_V1.macroScale;
  const mu = ((MACRO_COS * u - MACRO_SIN * v) * s + MACRO_UV_X) * TEXELS;
  const mv = ((MACRO_SIN * u + MACRO_COS * v) * s + MACRO_UV_Y) * TEXELS;
  const w = CLOUD_V1.macroWarp;
  const room = Math.min(1, 4 * cover * (1 - cover));
  const m = sampleCloudBand(data, TEXELS, 0, mu, mv) - 0.5;
  return {
    du: (sampleCloudBand(data, TEXELS, 1, mu, mv) - 0.5) * w,
    dv: (sampleCloudBand(data, TEXELS, 3, mu, mv) - 0.5) * w,
    cover: Math.max(0, Math.min(1, cover + m * CLOUD_V1.macroCover * room))
  };
}

/** Cloud shade 0..1 at the eye's ground point: the same two-step walk up the
 * sun the terrain shader does, on the coarse band (the footprint of a whole
 * valley is coarse, whatever the pixel is doing). */
function shadowAtEye(data: Uint8Array, camera: THREE.Camera): number {
  const sun = U.uSunDir.value;
  // a sun below the horizon casts no cloud shadow: the moon's is not worth a
  // second field, and at night the ambient term dominates anyway
  if (sun.y <= 0.02 || CLOUD_V1.cover <= 0) return 0;
  const t = U.uTime.value;
  const w = U.uWindDir.value;
  const driftX = w.x * U.uWindSpeed.value * t;
  const driftY = w.y * U.uWindSpeed.value * t;
  const sunStepM = CLOUD_V1.thicknessM / Math.max(sun.y, 0.05);
  const scaleM = CLOUD_V1.scaleM;
  // tile uv -> texels for sampleCloudBand (which wraps for us)
  const toTexel = (u: number): number => u * TEXELS;
  // the macro read at the ground point (no sun offset), shared by both taps
  const mac = macroAt(
    data,
    (camera.position.x + driftX) / scaleM,
    (camera.position.z + driftY) / scaleM,
    CLOUD_V1.cover
  );
  const cover = mac.cover;
  if (cover <= 0) return 0;
  const soft = Math.max(CLOUD_V1.edgeSoftness, 1e-3);
  let shade = 0;
  // the exact twin of cloudDensityAt() + cloudThrough(): coarse band shaped by
  // the detail channel, smoothstepped per tap, then the two taps averaged
  for (let i = 1; i <= 2; i++) {
    const f = (i / 2) * sunStepM;
    const u = toTexel((camera.position.x + sun.x * f + driftX) / scaleM + mac.du);
    const v = toTexel((camera.position.z + sun.z * f + driftY) / scaleM + mac.dv);
    const n =
      sampleCloudBand(data, TEXELS, 0, u, v) * (0.75 + 0.5 * sampleCloudBand(data, TEXELS, 3, u, v));
    const x = Math.max(0, Math.min(1, (n - (1 - cover)) / soft));
    shade += x * x * (3 - 2 * x) * CLOUD_V1.density;
  }
  shade = Math.min(1, shade * 0.5) * CLOUD_V1.shadowStrength;
  return shade;
}

/** The low bank's coverage 0..1 at the eye, before opacity: 0 unless the eye is
 * inside the bank's altitude band, else the max of two samples along the view
 * between the eye and the layer top - the same taps cloudInside() does, at
 * tTop/3 and 2*tTop/3 on the fine band. Feeds params.cloudBank (the shot
 * telemetry that proves a walk entered cloud) and, scaled by bankFogDensityM,
 * the fog that makes the world disappear around you. */
function bankAtEye(data: Uint8Array, camera: THREE.Camera): number {
  if (CLOUD_V1.lowCover <= 0) return 0;
  const y = camera.position.y;
  const top = CLOUD_V1.lowBaseYm + CLOUD_V1.lowThicknessM;
  if (y < CLOUD_V1.lowBaseYm || y >= top) return 0;
  const t = U.uTime.value;
  const w = U.uWindDir.value;
  const driftX = w.x * U.uWindSpeed.value * t;
  const driftY = w.y * U.uWindSpeed.value * t;
  const tileM = CLOUD_V1.scaleM * CLOUD_LOW_TILE;
  // three's default forward is -Z, which is the App pose convention (yaw 0
  // faces -Z), so the camera quaternion alone gives the shader's view ray
  viewDir.set(0, 0, -1).applyQuaternion(camera.quaternion);
  const tTop = (top - y) / Math.max(viewDir.y, 1e-4);
  // cloudBand(b, 2.0): the fine band with the middle one at exp(-1.5) and the
  // coarse one at exp(-6)
  const wMid = Math.exp(-1.5);
  const wCoarse = Math.exp(-6);
  const soft = Math.max(CLOUD_V1.edgeSoftness, 1e-3);
  const coverAt = (f: number): number => {
    // tile uv -> texels for sampleCloudBand (which wraps for us); the shader's
    // CLOUD_LOW_UV bias is in tile units, so it scales the same way. Each tap
    // takes its own macro read, as cloudDensityMacro() does.
    const tu = (camera.position.x + viewDir.x * f + driftX) / tileM + CLOUD_LOW_UV_X;
    const tv = (camera.position.z + viewDir.z * f + driftY) / tileM + CLOUD_LOW_UV_Y;
    const mac = macroAt(data, tu, tv, CLOUD_V1.lowCover);
    if (mac.cover <= 0) return 0; // cloudDensityAt's cover <= 0 early-out
    const lo = 1 - mac.cover;
    const u = (tu + mac.du) * TEXELS;
    const v = (tv + mac.dv) * TEXELS;
    const band = (i: number): number => sampleCloudBand(data, TEXELS, i, u, v);
    const n = (band(0) * wCoarse + band(1) * wMid + band(2)) / (wCoarse + wMid + 1);
    const shaped = n * (0.75 + 0.5 * band(3));
    const x = Math.max(0, Math.min(1, (shaped - lo) / soft));
    return x * x * (3 - 2 * x);
  };
  return Math.max(coverAt(tTop / 3), coverAt((2 * tTop) / 3));
}
