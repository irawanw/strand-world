/* shadowTsl.ts — R4-P2: the WebGPU twin of `shaders/lib/shadow.glsl`.
 * Purpose: answer "how much of the sun reaches this ground point" from the three
 * cascaded depth maps `shadowSystem` writes (on either backend), and multiply it into
 * the key light only - the hemisphere, specular sky and fog stay untouched, so a cast
 * shadow darkens toward the sky colour rather than to black (SHADING.md §4).
 * Inputs: world position, the GEOMETRIC normal (bias must follow the occluded surface),
 * positive view depth and `TERRAIN_TSL` (the three compare samplers, the light-viewProj
 * matrices and the split/bias/strength uniforms).
 * Output: a scalar in [0,1], 1 = fully lit.
 * Invariants: no `select()` over the mat4 uniforms. The GLSL path measured a dead shadow
 * on ANGLE-Vulkan when a varying-derived ternary picked a mat4 (CP1.3c) - here all three
 * cascades are projected and sampled unconditionally, then combined with float masks,
 * which lowers to intrinsics and keeps the samplers in uniform control flow. The 5-tap
 * rotated kernel (centre + four diagonals, one map texel apart) is ground.glsl's; one tap
 * would band the penumbra at the map resolution.
 * How to change safely: mirror a change in lib/shadow.glsl here in one commit; gate with
 * the WebGL|WebGPU ?real=1 eye + rise20 pair. */
import { clamp, dot, float, mix, smoothstep, step, vec2, vec4 } from 'three/tsl';
import type { Node } from 'three/webgpu';
import type { TerrainSharedTsl } from './terrainSharedTsl';

/** One map, one projection: project, reject, compare. Outside the map the answer is lit
 *  (a neighbour cascade covers that ground). The depth bias is in map space, already. */
function shadowMap(
  tex: TerrainSharedTsl['shadow0'],
  vp: TerrainSharedTsl['shadowVP0'],
  sizeInv: Node<'float'>,
  world: Node<'vec3'>,
  bias: Node<'float'>
): Node<'float'> {
  const c = vp.mul(vec4(world, 1));
  const p = c.xyz.div(c.w);
  const inside = step(float(0), p.x)
    .mul(step(p.x, float(1)))
    .mul(step(float(0), p.y))
    .mul(step(p.y, float(1)))
    .mul(step(p.z.sub(bias), float(1)));
  const uv = p.xy;
  const d = p.z.sub(bias);
  const t = sizeInv;
  // A depth-compare sample returns f32 in WGSL, but @types/three types TextureNode as
  // vec4; name the scalar explicitly so the 5-tap sum stays float-typed.
  const tap = (o: Node<'vec2'>): Node<'float'> =>
    tex.sample(uv.add(o)).compare(d) as unknown as Node<'float'>;
  // centre + four diagonals at one texel (the rotated grid of Mikkelsen/JCGT 2022 PCF)
  const sum = tap(vec2(0, 0))
    .add(tap(vec2(t, t)))
    .add(tap(vec2(t.negate(), t)))
    .add(tap(vec2(t, t.negate())))
    .add(tap(vec2(t.negate(), t.negate())));
  return mix(float(1), sum.div(5), inside);
}

/** The sun's coverage at one point: same cascade choice, normal-offset slide, blend and
 *  far fade as lib/shadow.glsl sunShadowAt. */
export function sunShadowAtTsl(
  world: Node<'vec3'>,
  n: Node<'vec3'>,
  viewZ: Node<'float'>,
  tables: TerrainSharedTsl
): Node<'float'> {
  const s = tables.shadowSplit;
  const prm = tables.shadowParams;
  // one-hot cascade membership (viewZ < near split, between, or beyond the middle split)
  const i0 = float(1).sub(step(s.x, viewZ));
  const i1 = step(s.x, viewZ).mul(float(1).sub(step(s.y, viewZ)));
  const i2 = step(s.y, viewZ);
  const texelM = i0
    .mul(tables.shadowTexel.x)
    .add(i1.mul(tables.shadowTexel.y))
    .add(i2.mul(tables.shadowTexel.z));
  const ndl = clamp(dot(n, tables.keyDir), 0, 1);
  // Wronski normal-offset: a surface facing away needs the largest slide along its
  // normal to clear the caster's own texels.
  const off = world.add(n.mul(prm.x.mul(texelM).mul(float(1.2).sub(ndl))));
  const inv = tables.shadowSizeInv;
  const bias = prm.y;
  const c0 = shadowMap(tables.shadow0, tables.shadowVP0, inv.x, off, bias);
  const c1 = shadowMap(tables.shadow1, tables.shadowVP1, inv.y, off, bias);
  const c2 = shadowMap(tables.shadow2, tables.shadowVP2, inv.z, off, bias);
  const nearer = i0.mul(c0).add(i1.mul(c1)).add(i2.mul(c2));
  const following = i0.mul(c1).add(i1.mul(c2)); // cascade 2 has no successor
  const edge = i0.mul(s.x).add(i1.mul(s.y)).add(i2.mul(s.z));
  const blend = smoothstep(edge.sub(s.w), edge, viewZ);
  let shadow = mix(nearer, following, blend.mul(i0.add(i1)));
  shadow = mix(shadow, float(1), smoothstep(prm.z, s.z, viewZ));
  // strength (w = 0 is the off switch; a hidden system also pins it to 0)
  return mix(float(1), shadow, prm.w);
}
