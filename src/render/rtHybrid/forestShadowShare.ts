/* forestShadowShare.ts - FS4a: the forest's two sun cascades, owned by THREE,
 * shared with the terrain TSL material. The forest system fills the uniforms/textures;
 * terrain multiplies its existing key shadow by the forest PCF term only when `on` = 1,
 * so ?forest=0 / WebGL / si_fs1 stay byte-identical.
 * The cascade rule and bias are an exact port of forestSun.wgsl:sunCascadePCF/forestSunShadow.
 */
import * as THREE from 'three';
import { texture, float, mix, step, vec2, vec4, clamp, smoothstep } from 'three/tsl';
import { sceneUniform } from '../shared/sceneUniform';
import type { Node } from 'three/webgpu';
import { FOREST_SHADOW_V1 } from '../../config/forestShadow';

const blank = new THREE.DepthTexture(1, 1); // 1x1 placeholder until the real maps land
const tex0 = texture(blank);
const tex1 = texture(blank);
const vp0 = sceneUniform(new THREE.Matrix4());
const vp1 = sceneUniform(new THREE.Matrix4());
const bias0 = sceneUniform(0);
const bias1 = sceneUniform(0);
const enabled = sceneUniform(0);
// FX8: per-cascade texel (near / far map sizes from config/forestShadow.ts, re-read from the maps
// handed to setMaps).
const mapSize = [FOREST_SHADOW_V1.nearMapPx, FOREST_SHADOW_V1.farMapPx];
const texel0 = sceneUniform(1 / mapSize[0]!);
const texel1 = sceneUniform(1 / mapSize[1]!);

/** Exact WGSL metre bias: (biasM + biasTexels*2*halfW/dim) * |row2(vp)|, from the cascade's own matrix. */
export function cascadeBias(m: THREE.Matrix4, dim: number): number {
  const e = m.elements; // column-major: row0 = (e0,e4,e8), row2 = (e2,e6,e10)
  const row0 = Math.hypot(e[0]!, e[4]!, e[8]!);
  const row2 = Math.hypot(e[2]!, e[6]!, e[10]!);
  return (FOREST_SHADOW_V1.biasM + FOREST_SHADOW_V1.biasTexels * 2 * (1 / row0) / dim) * row2;
}

export const forestShadowTsl = {
  maps: [] as THREE.DepthTexture[],
  setMaps(maps: THREE.DepthTexture[]): void {
    this.maps = maps;
    const w = (t: THREE.DepthTexture): number => (t.image as { width: number }).width;
    if (maps[0]) { tex0.value = maps[0]; mapSize[0] = w(maps[0]); texel0.value = 1 / w(maps[0]); }
    if (maps[1]) { tex1.value = maps[1]; mapSize[1] = w(maps[1]); texel1.value = 1 / w(maps[1]); }
  },
  setCascades(a: THREE.Matrix4, b: THREE.Matrix4, on: boolean): void {
    (vp0.value as THREE.Matrix4).copy(a);
    (vp1.value as THREE.Matrix4).copy(b);
    bias0.value = cascadeBias(a, mapSize[0]!);
    bias1.value = cascadeBias(b, mapSize[1]!);
    enabled.value = on ? 1 : 0;
  },
  /** Exact port of forestSun.wgsl sunCascadePCF: 3x3 compare PCF in one layer. */
  sample(tex: typeof tex0, vp: typeof vp0, bias: typeof bias0, texel: typeof texel0,
    world: Node<'vec3'>): { lit: Node<'float'>; edge: Node<'float'>; inside: Node<'float'> } {
    const c = vp.mul(vec4(world, 1));
    const p = c.xyz.div(c.w);
    const q = p.xy.mul(0.5).add(0.5);
    // Same v flip as the WGSL (sun map row 0 = top).
    const uv = vec2(q.x, float(1).sub(q.y));
    const inside = step(float(0), q.x).mul(step(q.x, float(1)))
      .mul(step(float(0), q.y)).mul(step(q.y, float(1)))
      .mul(step(float(0), p.z)).mul(step(p.z, float(1)));
    const t = texel;
    const tap = (o: Node<'vec2'>): Node<'float'> =>
      tex.sample(uv.add(o)).compare(p.z.sub(bias)) as unknown as Node<'float'>;
    const taps: Node<'float'>[] = [];
    for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++)
      taps.push(tap(vec2(t.mul(x), t.mul(y))));
    const sum = taps.reduce((a, b) => a.add(b));
    const edge = clamp(q.x.mul(2).sub(1).abs().max(q.y.mul(2).sub(1).abs()), 0, 1);
    return { lit: mix(float(1), sum.div(9), inside), edge, inside };
  },
  /** R8b: the near-map term alone, for the one-sampler shade bake material. */
  staticTerm(world: Node<'vec3'>): Node<'float'> {
    return this.sample(tex0, vp0, bias0, texel0, world).lit;
  },
  /** R8b bake debug: r = projected depth, g = inside mask, b = uv.x. */
  debug(world: Node<'vec3'>): Node<'vec4'> {
    const c = vp0.mul(vec4(world, 1));
    const p = c.xyz.div(c.w);
    const q = p.xy.mul(0.5).add(0.5);
    const inside = step(float(0), q.x).mul(step(q.x, float(1)))
      .mul(step(float(0), q.y)).mul(step(q.y, float(1)))
      .mul(step(float(0), p.z)).mul(step(p.z, float(1)));
    return vec4(p.z, inside, q.x, 1);
  },
  /** Exact port of forestSun.wgsl forestSunShadow: near core, 15% cross-fade, far outer-20% fade. */
  term(world: Node<'vec3'>, _viewZ: Node<'float'>): Node<'float'> {
    const near = this.sample(tex0, vp0, bias0, texel0, world);
    const far = this.sample(tex1, vp1, bias1, texel1, world);
    const cross = clamp(near.edge.sub(0.85).div(0.11), 0, 1);
    const nearBranch = mix(near.lit, far.lit, cross.mul(far.inside));
    const nearValid = near.inside.mul(step(near.edge, float(0.96)));
    const farBranch = mix(float(1), mix(far.lit, float(1), smoothstep(0.8, 1.0, far.edge)),
      far.inside);
    const raw = mix(farBranch, nearBranch, nearValid);
    return mix(float(1), raw, enabled);
  }
};
