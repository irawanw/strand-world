/* tuftMaterialTsl.ts - PT.11: the tuft level's material (instanced TreeGen tufts).
 * Purpose: draw ONE tuft geometry thousands of times from per-instance
 * attributes (iOrigin vec3, iYawScale vec2) with TreeGen's own breeze math
 * (node_modules/threejs-tree-gen/src/grass.js grassMaterial, ported to TSL:
 * the package material is WebGL-only onBeforeCompile). The distance fade is
 * the playbook curve (in 20-30 m, out 120-150 m) computed in the vertex
 * shader from the camera distance and applied as a Bayer dither mask -
 * live under a moving camera, where a per-instance attr written at mount
 * would go stale between remounts.
 * Inputs: per-instance iOrigin/iYawScale; geometry position/normal/color/uv
 * (uv.x = tuft phase, uv.y = along-blade, from veg/grass/tuftGeo);
 * uniforms uTime/uGust (driven by tuftField from the shared wind/time bag),
 * uTint (the blade palette match, set at build), uSeedTint/uStrawTint (the
 * shared look ratios from config/grass/meadowLook) and uLookAmp (?g11look=0
 * kills the colour drift).
 * Outputs: one MeshStandardNodeMaterial (opaque, roughness 0.84, DoubleSide,
 * backlight lift emissive = diffuse x 0.14 like TreeGen's).
 * Colour: per-instance world-position value noise (45 m and 14 m octaves)
 * picks dark tussock / seed head / straw drift so tufts read against the
 * ground; the sedge preset keeps its fixed blue-green tint.
 * Invariants: the root never moves (bend scales with uv.y^2); alphaToCoverage
 * stays off (opaque blades, the dither is the only discard); no shadow
 * casting (the depth pass would need the same wind node).
 * How to change safely: fade distances are TUFT_FADE_IN_M / TUFT_FADE_OUT_M;
 * the wind constants mirror grass.js - change both or neither. */
import * as THREE from 'three';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import {
  Fn, attribute, cameraPosition, cos, dot, float, length, mix, normalLocal, positionLocal,
  screenCoordinate, sin, smoothstep, uniform, uv, varying, vec2, vec3, vertexColor
} from 'three/tsl';
import type { Node, UniformNode } from 'three/webgpu';
import { bayer4 } from '../shared/ditherTsl';
import { gNoiseTsl } from '../tsl/noiseTsl';
import { MEADOW_LOOK } from '../../config/grass/meadowLook';

/** Tufts fade in over this band (the blade field dissolves here too), metres. */
export const TUFT_FADE_IN_M = [20, 30] as const;
/** Tufts dissolve out over this band (the patch impostors are full by 120 m). */
export const TUFT_FADE_OUT_M = [120, 150] as const;

export interface TuftLookParams {
  /** yellow-green seeding-grass tint ratio vs the blade mean (linear RGB) */
  readonly seed: THREE.Vector3;
  /** dry straw drift tint ratio vs the blade mean (linear RGB) */
  readonly straw: THREE.Vector3;
  /** 0 = colour drift off, 1 = full drift */
  readonly amp: number;
  /** sedge preset: fixed blue-green tint instead of the noise drift */
  readonly sedge: boolean;
}

export interface TuftMaterialSet {
  readonly material: MeshStandardNodeMaterial;
  /** seconds, the shared clock (drives the same phase the blades use) */
  readonly uTime: UniformNode<'float', number>;
  /** bend gain in metres (tuft height x wind strength; TUFT field drives it) */
  readonly uGust: UniformNode<'float', number>;
  /** blade-palette tint multiplied over the vertex colour */
  readonly uTint: UniformNode<'vec3', THREE.Vector3>;
  dispose(): void;
}

/** The per-instance look factor k: dark tussock (0.72 x M), seed head and
 * straw drifts from two world-space value-noise octaves (45 m, 14 m), or the
 * fixed sedge tint for the wet-ground preset. */
function makeLookFactor(
  seed: UniformNode<'vec3', THREE.Vector3>,
  straw: UniformNode<'vec3', THREE.Vector3>,
  sedge: boolean
): () => Node<'vec3'> {
  return (): Node<'vec3'> => {
    if (sedge) return vec3(...MEADOW_LOOK.sedgeRatio);
    const o = attribute('iOrigin', 'vec3');
    const look = gNoiseTsl(o.xz.div(45)).mul(0.75).add(gNoiseTsl(o.xz.div(14)).mul(0.25));
    return mix(vec3(MEADOW_LOOK.darkRatio), vec3(1), smoothstep(float(0.25), float(0.45), look))
      .mul(mix(vec3(1), seed, smoothstep(float(0.45), float(0.62), look)))
      .mul(mix(vec3(1), straw, smoothstep(float(0.62), float(0.8), look)));
  };
}

/** One preset's tuft material. `tint` is the linear-space blade/tuft colour
 * ratio for this preset (computed by the field from the geometry mean). */
export function makeTuftMaterial(tint: THREE.Vector3, look: TuftLookParams): TuftMaterialSet {
  const uTime = uniform(0);
  const uGust = uniform(0);
  const uTint = uniform(tint.clone());
  const uSeedTint = uniform(look.seed.clone());
  const uStrawTint = uniform(look.straw.clone());
  const uLookAmp = uniform(look.amp);
  const lookK = makeLookFactor(uSeedTint, uStrawTint, look.sedge);
  const vFade = varying(float(1), 'tuftFade');
  const mat = new MeshStandardNodeMaterial({
    roughness: 0.84, metalness: 0, side: THREE.DoubleSide, alphaToCoverage: false
  });
  mat.positionNode = Fn(() => {
    const o = attribute('iOrigin', 'vec3');
    const ys = attribute('iYawScale', 'vec2');
    const c = cos(ys.x), s = sin(ys.x);
    const p = positionLocal.mul(ys.y);
    const w = vec3(c.mul(p.x).sub(s.mul(p.z)), p.y, s.mul(p.x).add(c.mul(p.z)));
    // TreeGen breeze: whole-tuft phase from the world root, root pinned.
    const ph = dot(o.xz, vec2(1.5, 0.64));
    const wave = sin(uTime.mul(2.2).add(ph))
      .add(sin(uTime.mul(4.1).add(uv().x.mul(6.28)).add(ph.mul(2.3))).mul(0.38));
    const flow = vec2(wave.mul(0.105).add(0.052), cos(ph.add(uTime.mul(1.75))).mul(0.061));
    const bend = flow.mul(uGust).mul(uv().y.mul(uv().y));
    const bw = vec3(c.mul(bend.x).sub(s.mul(bend.y)), 0, s.mul(bend.x).add(c.mul(bend.y)));
    // distance fade (same curve as the playbook's per-instance iFade, live)
    const d = length(cameraPosition.sub(o));
    const fadeIn = smoothstep(float(TUFT_FADE_IN_M[0]), float(TUFT_FADE_IN_M[1]), d);
    const fadeOut = float(1).sub(smoothstep(float(TUFT_FADE_OUT_M[0]), float(TUFT_FADE_OUT_M[1]), d));
    vFade.assign(fadeIn.mul(fadeOut));
    return o.add(w).add(bw);
  })() as never;
  mat.normalNode = Fn(() => {
    const ys = attribute('iYawScale', 'vec2');
    const c = cos(ys.x), s = sin(ys.x);
    const n = normalLocal;
    return vec3(c.mul(n.x).sub(s.mul(n.z)), n.y, s.mul(n.x).add(c.mul(n.z)));
  })() as never;
  mat.colorNode = Fn(() => vertexColor().rgb.mul(uTint).mul(mix(vec3(1), lookK(), uLookAmp)))() as never;
  mat.emissiveNode = Fn(() =>
    vertexColor().rgb.mul(uTint).mul(mix(vec3(1), lookK(), uLookAmp)).mul(0.14))() as never;
  mat.maskNode = Fn(() => bayer4(screenCoordinate.xy).lessThanEqual(vFade))() as never;
  return {
    material: mat, uTime, uGust, uTint,
    dispose(): void { mat.dispose(); }
  };
}

/** The tint matching a preset's tufts to the blade palette: blade mean
 * (lush/straw mix, linear) over the tuft geometry's vertex-colour mean,
 * clamped so a pale preset cannot blow out. */
export function tuftTintFor(geo: THREE.BufferGeometry, bladeMean: readonly [number, number, number]): THREE.Vector3 {
  const col = geo.getAttribute('color') as THREE.BufferAttribute | undefined;
  const mean = [0, 0, 0];
  if (col) {
    const a = col.array as Float32Array;
    const n = Math.max(1, col.count);
    for (let i = 0; i < col.count; i++) { mean[0]! += a[i * 3]!; mean[1]! += a[i * 3 + 1]!; mean[2]! += a[i * 3 + 2]!; }
    mean[0]! /= n; mean[1]! /= n; mean[2]! /= n;
  }
  const clamp255 = (v: number): number => Math.min(2.5, Math.max(0.3, v));
  return new THREE.Vector3(
    clamp255(bladeMean[0]! / Math.max(mean[0]!, 1e-3)),
    clamp255(bladeMean[1]! / Math.max(mean[1]!, 1e-3)),
    clamp255(bladeMean[2]! / Math.max(mean[2]!, 1e-3))
  );
}
