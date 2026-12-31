/* horizonBake.ts - the CP1.8 boot bake: a map of the skyline around every point.
 *
 * Purpose: at 7 a.m. a fjord wall takes the sun off the valley floor for minutes,
 * and no cascade covers it - the terrain beyond the shadow maps is invisible to the
 * shadow system. The answer only depends on the DEM and the azimuth, so render it
 * ONCE at boot into two RGBA8 textures (four azimuths each, tan(horizon)/4) and let
 * consumers ask `horizonShade(xz, sunDir)` (shaders/lib/horizon.glsl).
 * Inputs: the WebGLRenderer (same session helper as the macro bake) and the decoded
 * DemMap; REAL_V1.horizon for the march and the shade.
 * Outputs: the shared singletons uHorizonA / uHorizonB / uHorizon, spread into the
 * ground bag (render/materials/groundUniformGroups.ts) like uMacroTex, so one write
 * after the bake reaches every material that includes lib/horizon.glsl.
 * Invariants:
 * - The bake runs only when its caller asks AND the group is alive: render/backend.ts
 *   calls it if `horizon.enabled` is on or `?dbg=65` wants to see the map (CP1.8b -
 *   real mode alone must not pay boot time for a map nothing shades with, since CP1.9
 *   is parked), and nothing runs outside real mode or when `?rk=HORIZON` kills the
 *   group. The singletons then hold 1x1 zero textures and uHorizon.w = 0, which is
 *   the identity in horizonShade - so live is byte-identical and the kill is honest.
 * - uHorizon.w says "a bake exists", NOT `horizon.enabled`: with `enabled` false and
 *   no dbg view there is no bake at all, so w is 0 everywhere.
 * - A texel is a function of its own world (x, z) alone (the march never leaves the
 *   ray), so the two passes and the texel order do not matter and the bake is
 *   deterministic across runs.
 * How to change safely: the /4 scale and the 8-way azimuth layout are mirrored in
 * shaders/horizonBake.frag.glsl and lib/horizon.glsl - change all three. The DEM is
 * sampled over `n * cellM` metres (16 000 m), NOT LOD_V1.worldSizeM (16 384 m, 2.4 %
 * apart); the CPU twin `horizonTanCpu` below is checked against the bake by
 * `probeHorizonBake` at the foot of this file, so keep it in step with the fragment. */
import * as THREE from 'three';
import { REAL_V1 } from '../../config/realism';
import { LOD_V1 } from '../../config/terrain';
import type { DemMap } from '../../world/dem/demMap';
import fragSrc from '../../shaders/horizonBake.frag.glsl?raw';
import vertSrc from '../../shaders/macroBake.vert.glsl?raw';
import { bakeFieldQuad, bakeTarget, createBakeSession } from '../scatter/bakeSession';
import { resolveGlsl } from '../shared/glslIncludes';
import { realGroupArmed } from '../shared/realDefines';

/** 1x1 "horizon = 0" stand-in until the bake lands, so an unbaked sample is
 * defined (flat, i.e. no skyline) instead of unit-0 garbage. */
function zeroTexture(): THREE.Texture {
  const tex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

/** tan(horizon)/4 for azimuths 0..3 (N, NE, E, SE), world square -> uv. */
export const uHorizonA: { value: THREE.Texture } = { value: zeroTexture() };
/** tan(horizon)/4 for azimuths 4..7 (S, SW, W, NW). */
export const uHorizonB: { value: THREE.Texture } = { value: zeroTexture() };
/** x strength, y softness (tangent units), z 1/worldSizeM, w baked(1)/off(0). */
export const uHorizon: { value: THREE.Vector4 } = {
  value: new THREE.Vector4(REAL_V1.horizon.strength, REAL_V1.horizon.softness, 1 / LOD_V1.worldSizeM, 0)
};

/** CP1.9s: how much sky-visibility AO sits on the hemisphere ambient (Recipe B: the
 * value is `horizon.skyAo`, never a shader literal). It stays 0 in live mode and until a
 * bake exists, which is what makes horizonSkyVis() the identity there. */
export const uSkyAo: { value: number } = { value: 0 };

/** The `?dbg=` number that paints the map (terrain/terrainDebug.glsl case 65; 63
 * and 64 were already taken by the world-space and cascade-depth views). */
export const HORIZON_DEBUG_VIEW = 65;
/** CP1.9s: the same textures read the OTHER way round - how much sky each ground point
 * sees (terrain/terrainDebug.glsl case 66). */
export const HORIZON_SKY_DEBUG_VIEW = 66;

const AZIMUTH_STEP = 0.7853982; // pi/4, the eight-way split both passes share

let bakeTargets: THREE.WebGLRenderTarget[] = [];
let demSource: THREE.DataTexture | null = null;

/** The DEM's level-0 grid as a float texture. R32F + LinearFilter needs
 * OES_texture_float_linear (true on the 3060); without it the grid becomes
 * half-float, which is filterable everywhere and 10 cm accurate at these heights. */
function demTexture(renderer: THREE.WebGLRenderer, dem: DemMap): THREE.DataTexture {
  const n = dem.n;
  const floatLinear = renderer.extensions.has('OES_texture_float_linear');
  let data: Float32Array | Uint16Array = dem.level0M;
  if (!floatLinear) {
    const half = new Uint16Array(n * n);
    for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(Math.min(dem.level0M[i] ?? 0, 65_000));
    data = half;
  }
  const tex = new THREE.DataTexture(
    data, n, n, THREE.RedFormat, floatLinear ? THREE.FloatType : THREE.HalfFloatType
  );
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** The bake program for one pass: the DEM, the world/DEM spans, the march, and
 * which four azimuths this pass writes. */
function bakeMaterial(
  dem: THREE.DataTexture, demSpanM: number, px: number, dirBase: number,
  h: (typeof REAL_V1)['horizon']
): THREE.RawShaderMaterial {
  return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uDem: { value: dem },
      uWorldSize: { value: LOD_V1.worldSizeM },
      uDemSpan: { value: demSpanM },
      uTargetPx: { value: px },
      uDirBase: { value: dirBase },
      uSteps: { value: h.steps },
      uFirstM: { value: h.firstStepM },
      uGrowth: { value: h.stepGrowth },
      uMaxM: { value: h.maxDistM },
      uLift: { value: h.eyeLiftM }
    },
    vertexShader: resolveGlsl(vertSrc),
    fragmentShader: resolveGlsl(fragSrc)
  });
}

/** Render the skyline map. Call AFTER the renderer exists and AFTER the DEM has
 * decoded; idempotent, and a no-op outside real mode or with the group killed. */
export function bakeHorizonField(
  renderer: THREE.WebGLRenderer, dem: DemMap | null, probe = false
): void {
  if (bakeTargets.length > 0 || dem === null || !realGroupArmed('HORIZON')) return;
  const h = REAL_V1.horizon;
  const px = h.bakePx;
  const t0 = performance.now();
  demSource = demTexture(renderer, dem);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const made: THREE.WebGLRenderTarget[] = [];
  // One pass per four azimuths; a fresh material each pass because the bake
  // session disposes the material it is handed (bakeSession.end()).
  for (let pass = 0; pass < 2; pass++) {
    const mat = bakeMaterial(demSource, dem.n * dem.cellM, px, pass * 4, h);
    const rt = bakeTarget(px);
    const quad = bakeFieldQuad(mat);
    const session = createBakeSession(renderer, rt, mat);
    session.fullViewport(px, px);
    renderer.render(quad.scene, cam);
    session.end();
    quad.mesh.geometry.dispose();
    made.push(rt);
  }
  demSource.dispose();
  demSource = null;
  bakeTargets = made;
  const a = made[0];
  const b = made[1];
  if (a === undefined || b === undefined) return;
  uHorizonA.value = a.texture;
  uHorizonB.value = b.texture;
  uHorizon.value.set(h.strength, h.softness, 1 / LOD_V1.worldSizeM, 1);
  // CP1.9s: the map has a second reader now - the sky-visibility ambient. Written here
  // and nowhere else, so "a bake exists" and "the term is live" are the same instant.
  uSkyAo.value = h.skyAo;
  console.info(`[horizon] baked in ${(performance.now() - t0).toFixed(1)} ms `
    + `(${px}^2 x 2 passes, ${h.steps} steps to ${h.maxDistM} m, dem ${dem.n} @ ${dem.cellM.toFixed(1)} m)`);
  if (probe) probeHorizonBake(renderer, dem, made, px);
}

/** Dev-only cross-check (`?real=1&dbg=63`): read 16 texels of the bake and compare
 * them with `horizonTanCpu` run over the same DEM grid. A byte or two apart is the
 * RGBA8 quantization (1/255 of the 4.0 tangent range); anything larger means the
 * GLSL march and its CPU twin have drifted apart. */
export function probeHorizonBake(
  renderer: THREE.WebGLRenderer, dem: DemMap, targets: THREE.WebGLRenderTarget[], px: number
): void {
  const h = REAL_V1.horizon;
  const march: HorizonMarch = {
    steps: h.steps, firstStepM: h.firstStepM, stepGrowth: h.stepGrowth,
    maxDistM: h.maxDistM, eyeLiftM: h.eyeLiftM
  };
  const span = dem.n * dem.cellM;
  const buf = new Uint8Array(4);
  // 16 fixed texels on a diagonal sweep: deterministic, and spread over the map.
  let worst = 0;
  for (let p = 0; p < 16; p++) {
    const tx = Math.floor(((p * 37) % 16 + 0.5) * px / 16);
    const ty = Math.floor(((p * 61) % 16 + 0.5) * px / 16);
    const xz = ((tx + 0.5) / px - 0.5) * LOD_V1.worldSizeM;
    const zz = ((ty + 0.5) / px - 0.5) * LOD_V1.worldSizeM;
    const pass = p % 2;
    const target = targets[pass];
    if (target === undefined) continue;
    renderer.readRenderTargetPixels(target, tx, ty, 1, 1, buf);
    const dir = pass * 4 + (p >> 1) % 4;
    // the channel inside THIS pass's texture is dir - 4 for the second pass
    const gpu = (buf[dir % 4] ?? 0) / 255 * 4;
    const cpu = Math.min(horizonTanCpu(dem.level0M, dem.n, span, xz, zz, horizonAzimuth(dir), march), 4);
    const d = Math.abs(gpu - cpu);
    worst = Math.max(worst, d);
    console.info(`[horizon-probe] texel ${tx},${ty} dir ${dir} xz ${xz.toFixed(0)},${zz.toFixed(0)} `
      + `gpu ${gpu.toFixed(4)} cpu ${cpu.toFixed(4)} d ${d.toFixed(4)}`);
  }
  console.info(`[horizon-probe] max |d| ${worst.toFixed(4)} tan over 16 texels `
    + `(quantization ${((1 / 255) * 4).toFixed(4)}) ${worst < 0.05 ? 'ok' : 'MISMATCH'}`);
}

/** Free the bake and fall back to the identity (tests, device loss). */
export function disposeHorizonBake(): void {
  for (const rt of bakeTargets) rt.dispose();
  bakeTargets = [];
  uHorizonA.value = zeroTexture();
  uHorizonB.value = zeroTexture();
  uHorizon.value.w = 0;
}

/** CPU twin of the bake fragment's march, used by horizonBake.test.ts (a synthetic
 * ridge) and by tools/horizon_probe.mjs (the real bake, read back). `spanM` is the
 * DEM grid span, n * cellM - the same number the fragment gets as uDemSpan. */
export interface HorizonMarch {
  readonly steps: number;
  readonly firstStepM: number;
  readonly stepGrowth: number;
  readonly maxDistM: number;
  readonly eyeLiftM: number;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi);

/** Bilinear, clamp-to-edge, on the texel-centre convention the GPU's LinearFilter
 * uses: uv * n - 0.5 is the continuous texel index. */
export function demSampleCpu(g: Float32Array, n: number, spanM: number, x: number, z: number): number {
  const u = clamp(x / spanM + 0.5, 0, 1) * n - 0.5;
  const v = clamp(z / spanM + 0.5, 0, 1) * n - 0.5;
  const x0 = Math.floor(u);
  const y0 = Math.floor(v);
  const fx = u - x0;
  const fy = v - y0;
  const i0 = clamp(x0, 0, n - 1);
  const i1 = clamp(x0 + 1, 0, n - 1);
  const j0 = clamp(y0, 0, n - 1);
  const j1 = clamp(y0 + 1, 0, n - 1);
  const a = g[j0 * n + i0] ?? 0;
  const b = g[j0 * n + i1] ?? 0;
  const c = g[j1 * n + i0] ?? 0;
  const d = g[j1 * n + i1] ?? 0;
  const row0 = a + (b - a) * fx;
  const row1 = c + (d - c) * fx;
  return row0 + (row1 - row0) * fy;
}

/** tan(elevation) of the skyline at world (x, z) toward azimuth `az` (0 = north,
 * clockwise). Mirrors horizonTan() in shaders/horizonBake.frag.glsl line for line. */
export function horizonTanCpu(
  grid: Float32Array, n: number, spanM: number, x: number, z: number, az: number, m: HorizonMarch
): number {
  const dx = Math.sin(az);
  const dz = -Math.cos(az);
  const h0 = demSampleCpu(grid, n, spanM, x, z) + m.eyeLiftM;
  let best = 0;
  let r = m.firstStepM;
  for (let k = 0; k < 64; k++) {
    if (k >= m.steps || r > m.maxDistM) break;
    best = Math.max(best, (demSampleCpu(grid, n, spanM, x + dx * r, z + dz * r) - h0) / r);
    r *= m.stepGrowth;
  }
  return best;
}

/** The azimuth of direction index `i` (the layout both the bake and the reader use). */
export function horizonAzimuth(i: number): number { return i * AZIMUTH_STEP; }
