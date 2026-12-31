/* forestShadeMap.ts - R8b: the static tree shade baked into a PLAIN colour texture.
 * A top-down 2048^2 R8 map over the stand footprint, written once from the static sun depth
 * map and re-baked only when the sun changes. Grass and terrain sample it with texture(),
 * never with a second depth-compare sampler (that path breaks WebGPU WGSL).
 * How to change safely: keep minXZ/sizeXZ in sync with the bake camera in staticForestShadow. */
import * as THREE from 'three';
import { texture, float, vec2, step, mix, vec4 } from 'three/tsl';
import { sceneUniform } from '../shared/sceneUniform';
import type { Node } from 'three/webgpu';
import { farShadeMap } from './farShadeMap';

const blank = new THREE.DataTexture(new Uint8Array([255]), 1, 1, THREE.RedFormat);
blank.needsUpdate = true;
const shadeTex = texture(blank);
const on = sceneUniform(0);
const origin = sceneUniform(new THREE.Vector2());
const invSize = sceneUniform(1);

export const forestShadeMap = {
  /** Bake result bounds (world XZ) and the plain texture node. */
  minXZ: new THREE.Vector2(),
  sizeXZ: 1,
  set(tex: THREE.Texture, minXZ: THREE.Vector2, sizeXZ: number): void {
    shadeTex.value = tex;
    this.minXZ.copy(minXZ);
    this.sizeXZ = sizeXZ;
    origin.value.copy(minXZ);
    invSize.value = 1 / sizeXZ;
    on.value = 1;
  },
  /** The stand's own shade only - this is what the stand bake writes, so the far field's
   *  map must never leak into the texture the bake samples. */
  standTerm(world: Node<'vec3'>): Node<'float'> {
    const raw = world.xz.sub(origin).mul(invSize);
    const uv = raw; // render-target row 0 is world -Z = minZ on WebGPU
    const inside = step(float(0), uv.x).mul(step(uv.x, float(1)))
      .mul(step(float(0), uv.y)).mul(step(uv.y, float(1)));
    const s = shadeTex.sample(vec2(uv.x, uv.y)).r as unknown as Node<'float'>;
    return mix(float(1), s, inside.mul(on));
  },
  /** Sample both maps at a world XZ; 1 outside the stand footprint and past the cascade. */
  term(world: Node<'vec3'>): Node<'float'> {
    return this.standTerm(world).mul(farShadeMap.term(world));
  },
  /** vec4 form for the stand bake material's colorNode (stand shade only). */
  rgba(world: Node<'vec3'>): Node<'vec4'> {
    const s = this.standTerm(world);
    return vec4(s, s, s, float(1));
  }
};
