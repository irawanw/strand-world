/* groundReliefTsl.ts - the GPU side of the ONE near-ground relief (user 12-28 "no
 * bump in foot ground, pls not just texture").
 * Purpose: displace the near terrain AND every grass blade by the same field, with
 * the same fade, so blades sit exactly on the bumps; and the terrain's shading normal.
 * Inputs: world xz, the ground y under it (before relief), the camera position.
 * Outputs: relief metres (faded, beach-gated); the field's slope for shading.
 * Invariants: table + uv maths are world/groundRelief.ts (CPU twin, same bytes);
 * fade = 1 - smoothstep(GROUND_BUMP_V1.nearM, farM, 3D camera distance), identical in
 * every caller; explicit lod 0 (vertex stages have no derivatives); native WGSL
 * (shaders/ground/groundRelief*.wgsl), whose branch skips everything past the fade.
 * How to change safely: change GROUND_RELIEF_V1 only; never add a caller-specific fade. */
import * as THREE from 'three';
import { cameraPosition, float, length, reference, sampler, smoothstep, texture, vec3, wgsl, wgslFn } from 'three/tsl';
import type { Node } from 'three/webgpu';
import { GROUND_BUMP_V1, GROUND_RELIEF_V1 } from '../../config/terrain';
import { RELIEF_N, reliefTableRgba } from '../../world/groundRelief';
import { GROUND_SOIL_V1 as S } from '../../config/ground/groundSurface';
import libSrc from '../../shaders/ground/groundReliefLib.wgsl?raw';
import { GROUND_NOISE_WGSL } from './groundNoiseWgsl';
import dySrc from '../../shaders/ground/groundRelief.wgsl?raw';
import varySrc from '../../shaders/ground/groundReliefSlope.wgsl?raw';
import { U } from '../shared/uniforms';
import { urlParam } from '../../core/urlQuery';

/** `?reliefK=` debug amplitude multiplier (plain URL: 1). */
const RELIEF_K = Number(urlParam('reliefK') ?? '1') || 1;

const tex = new THREE.DataTexture(reliefTableRgba(), RELIEF_N, RELIEF_N, THREE.RGBAFormat, THREE.UnsignedByteType);
tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
tex.magFilter = tex.minFilter = THREE.LinearFilter;
tex.generateMipmaps = false;
tex.needsUpdate = true;

const seaY = reference('value', 'float', U.uSeaLevel as unknown as Record<string, unknown>);

const f = (v: number): string => v.toFixed(6);
const [O0, O1] = GROUND_RELIEF_V1.octaves;
const rot = (deg: number): string => `vec2<f32>(${f(Math.cos((deg * Math.PI) / 180))}, ${f(Math.sin((deg * Math.PI) / 180))})`;
const [S0, S1] = S.octaves;
const SW = S0.w + S1.w;
const lib = wgsl(`
const RL_ROT0 = ${rot(O0.rotDeg)};
const RL_ROT1 = ${rot(O1.rotDeg)};
const RL_OCT0 = vec2<f32>(${f(1 / O0.periodM)}, ${f(O0.ampM * RELIEF_K)});
const RL_OCT1 = vec2<f32>(${f(1 / O1.periodM)}, ${f(O1.ampM * RELIEF_K)});
const RL_W = vec2<f32>(${f(S0.w / SW)}, ${f(S1.w / SW)});
const RL_CELL = vec2<f32>(${f(S0.cellM)}, ${f(S1.cellM)});
const RL_OFF = vec2<f32>(${f(S0.off)}, ${f(S1.off)});
const RL_DIP = vec3<f32>(${f(S.dipM * RELIEF_K)}, ${f(S.dipBand[0])}, ${f(S.dipBand[1])});
const RL_CRATER_CELL: f32 = ${f(S.crater.cellM)};
const RL_CRATER_SHARE: f32 = ${f(S.crater.share)};
const RL_CRATER_R = vec2<f32>(${f(S.crater.radiusM[0])}, ${f(S.crater.radiusM[1])});
const RL_CRATER_FORM = vec2<f32>(${f(S.crater.depth * RELIEF_K)}, ${f(S.crater.rim * RELIEF_K)});
const RL_STEP: f32 = ${f(GROUND_RELIEF_V1.normalStepM)};
const RL_GAIN: f32 = ${f(GROUND_RELIEF_V1.normalGain)};
const RL_DARK = vec3<f32>(${f(GROUND_RELIEF_V1.dipM[0])}, ${f(GROUND_RELIEF_V1.dipM[1])}, ${f(GROUND_RELIEF_V1.dipDark)});
${libSrc}`, [GROUND_NOISE_WGSL]);
type ReliefFn<T extends string> = (args: Record<string, unknown>) => Node<T>;
const dyFn = wgslFn(dySrc, [lib]) as unknown as ReliefFn<'float'>;
const varyFn = wgslFn(varySrc, [lib]) as unknown as ReliefFn<'vec3'>;
const field = (): { t: Node; s: Node } => { const t = texture(tex); return { t, s: sampler(t) }; };

/** Distance fade x beach gate for ground at (xz, groundY). */
export function reliefWeightTsl(xz: Node<'vec2'>, groundY: Node<'float'>): Node<'float'> {
  const d = length(vec3(xz.x.sub(cameraPosition.x), groundY.sub(cameraPosition.y), xz.y.sub(cameraPosition.z)));
  const fade = float(1).sub(smoothstep(GROUND_BUMP_V1.nearM, GROUND_BUMP_V1.farM, d));
  const [a, b] = GROUND_RELIEF_V1.seaFadeM;
  return fade.mul(smoothstep(seaY.add(a), seaY.add(b), groundY));
}

/** THE displacement every near-ground caller adds to its ground y. Past the fade the
 * field is skipped (most blades stand there), and so it is where `live` is 0 (a slot that
 * grows nothing). */
export function reliefDyTsl(xz: Node<'vec2'>, groundY: Node<'float'>, live: Node<'float'> = float(1)): Node<'float'> {
  return dyFn({ ...field(), xz, w: reliefWeightTsl(xz, groundY).mul(live) });
}

/** The terrain's ONE relief varying: xy = shading slope of the field (forward differences)
 * x weight x gain, z = dip albedo factor. A varying because the terrain fragment stage is
 * at the 16-sampled-texture limit; the vertex lattice (0.5 m) holds features >= 0.7 m. */
export function reliefVaryingTsl(xz: Node<'vec2'>, weight: Node<'float'>): Node<'vec3'> {
  return varyFn({ ...field(), xz, w: weight });
}

/** Tilt a normal by the varying's slope. */
export function reliefTiltTsl(n: Node<'vec3'>, slope: Node<'vec2'>): Node<'vec3'> {
  return n.sub(vec3(slope.x, 0, slope.y)).normalize();
}
