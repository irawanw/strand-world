/* lensWater.ts - water on the camera's glass: the one texture its state travels in, and the composite's read of it.
 * Purpose: a cloud wets the lens (render/clouds/screen/cloudLens.ts writes the state), the composite looks through it.
 * Inputs: LENS_STATE (1 x 1: wetness, run phase, cloud at the eye). Outputs: wetScene(), the scene and bloom radiance.
 * Invariants: dry glass costs one texel read and returns the scene's own pixel, unfiltered as before.
 * How to change safely: shapes live in shaders/post/lensWater.wgsl. */
import * as THREE from 'three';
import { StorageTexture, type Node } from 'three/webgpu';
import { float, mix, texture, uv, vec2, wgslFn } from 'three/tsl';
import src from '../../shaders/post/lensWater.wgsl?raw';

export const LENS_STATE = new StorageTexture(1, 1);
Object.assign(LENS_STATE, { name: 'lens.state', type: THREE.HalfFloatType, format: THREE.RGBAFormat, colorSpace: THREE.NoColorSpace,
  minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });

type Tex = Node<'vec4'> & { sample(at: Node<'vec2'>): Tex; level(l: Node<'float'>): Tex };
const lensFn = wgslFn(src) as unknown as (a: Record<string, unknown>) => Node<'vec4'>;
/** Mist on the glass: how far its blur reaches, in screen heights. */
const MIST = 0.006;

/** Scene and bloom through the glass; `aspect` = width / height. */
export function wetScene(scene: THREE.Texture, bloom: THREE.Texture, aspect: number): { scene: Node<'vec3'>; bloom: Node<'vec3'> } {
  // WebGPU render textures have row 0 at the top; uv() has v=0 at the bottom.
  const coord = vec2(uv().x, float(1).sub(uv().y));
  const state = (texture(LENS_STATE) as unknown as Tex).sample(vec2(0.5)).level(float(0));
  const look = lensFn({ uv: coord, aspect: float(aspect), state }).toVar();
  const s = texture(scene) as unknown as Tex, at = (x: number, y: number): Node<'vec3'> =>
    s.sample(look.xy.add(vec2(x / aspect, y).mul(look.w.mul(MIST)))).level(float(0)).rgb;
  const near = at(0, 0), mist = at(1, 0.3).add(at(-0.3, 1)).add(at(-1, -0.3)).add(at(0.3, -1)).mul(0.25);
  return { scene: mix(near, mist, look.w.mul(0.75)).mul(look.z), bloom: (texture(bloom) as unknown as Tex).sample(look.xy).rgb };
}
