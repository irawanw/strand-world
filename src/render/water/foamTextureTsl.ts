/* foamTextureTsl.ts - WebGPU twin of the inline FOAM_FRAG / QUAD_VERT bake in
 * render/water/foamTexture.ts (port of ultra-water src/water/bakeTextures.js,
 * MIT (c) 2026 Humpalumps - recorded in THIRD_PARTY_NOTICES.md).
 * PORT EDITS: the GLSL `vUv = uv` varying becomes screenCoordinate.xy / FOAM_SIZE
 *   (the bake is one fullscreen pass at exactly FOAM_SIZE, so this is the same
 *   (x+0.5,y+0.5)/size the rasteriser interpolated); `gl_FragColor` becomes the
 *   fragmentNode return; the two constant 3x3 voronoi loops are unrolled in JS
 *   (fixed bounds) and the nested `if/else if` minima become branchless select()
 *   pairs evaluated from the OLD f1/f2, exactly as the GLSL assigns them.
 *   WebGLRenderTarget -> RenderTarget; FullscreenQuad -> QuadMesh.
 * No hash, constant, scale or colour encoding differs from FOAM_FRAG.
 * How to change safely: R/G/BA encoding is shared with shaders/lib/foam.glsl;
 *   change both sides in one commit, then re-run the foam numeric dump gate. */
import * as THREE from 'three';
import { MeshBasicNodeMaterial, QuadMesh, type Node, type WebGPURenderer } from 'three/webgpu';
import {
  Fn, clamp, float, floor, fract, length, screenCoordinate, select, smoothstep,
  sqrt, vec2, vec3, vec4
} from 'three/tsl';
import { registerSeaTarget } from './seaParity';

const FOAM_SIZE = 1024;
const T = (v: unknown): Node<'float'> => (typeof v === 'number' ? float(v) : v) as Node<'float'>;

/** hash22 from FOAM_FRAG, verbatim (Dave Hoskins' fract/hash, no RNG state). */
function hash22(p: Node<'vec2'>): Node<'vec2'> {
  const p3 = fract(vec3(p.x, p.y, p.x).mul(vec3(0.1031, 0.1030, 0.0973))).toVar() as Node<'vec3'>;
  const d = p3.dot(vec3(p3.y, p3.z, p3.x).add(33.33));
  p3.addAssign(d);
  return fract(vec2(p3.x, p3.x).add(vec2(p3.y, p3.z)).mul(vec2(p3.z, p3.y)));
}

/** Tileable Voronoi: cell ids wrap at `period`, so the bake has no seam. */
function voronoi(p: Node<'vec2'>, period: number): Node<'vec2'> {
  const i = floor(p), f = fract(p);
  const f1 = float(8).toVar() as Node<'float'>, f2 = float(8).toVar() as Node<'float'>;
  for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
    const g = vec2(x, y);
    const o = hash22(i.add(g).mod(period));
    const d = length(g.add(o).sub(f));
    // GLSL: if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
    // TSL stores the *expression*, not its value: assigning f1 first would make
    // f2's select read the NEW f1 and collapse both minima to d. Assign f2 first
    // (it reads the old f1/f2), then f1, so both selects see the pre-step values.
    f2.assign(select(d.lessThan(f1), f1, select(d.lessThan(f2), d, f2)));
    f1.assign(select(d.lessThan(f1), d, f1));
  }
  return vec2(f1, f2);
}

/** Cauliflower whitewater: three scales of Voronoi cell domes. */
function billow(uv: Node<'vec2'>): Node<'float'> {
  const a = voronoi(uv.mul(7).add(0.3), 7);
  const b = voronoi(uv.mul(17).add(0.7), 17);
  const c = voronoi(uv.mul(41).add(0.1), 41);
  const dome = (v: Node<'vec2'>): Node<'float'> => sqrt(clamp(v.y.sub(v.x).mul(2.2), 0, 1));
  return T(T(dome(a).mul(0.5)).add(dome(b).mul(0.32)).add(dome(c).mul(0.18)));
}

/** FOAM_FRAG main(), 1:1. */
function foamFrag(): Node<'vec4'> {
  const uv = screenCoordinate.xy.div(float(FOAM_SIZE));
  const a = voronoi(uv.mul(9), 9);
  const b = voronoi(uv.mul(23).add(0.5), 23);
  const c = voronoi(uv.mul(61), 61);
  const lace = float(1).sub(smoothstep(0, 0.22, a.y.sub(a.x)));
  const fine = float(1).sub(smoothstep(0, 0.16, b.y.sub(b.x)));
  const bubbles = smoothstep(0.55, 0.15, c.x);
  const v = T(T(T(lace.mul(0.55)).add(fine.mul(0.3))).add(bubbles.mul(0.25)))
    .add(T(float(1).sub(a.x)).mul(0.25));
  const e = 1 / FOAM_SIZE;
  const g = vec2(
    billow(uv.add(vec2(e, 0))).sub(billow(uv.sub(vec2(e, 0)))),
    billow(uv.add(vec2(0, e))).sub(billow(uv.sub(vec2(0, e))))
  ).div(2 * e);
  return vec4(
    clamp(v.mul(0.85), 0, 1),
    billow(uv),
    clamp(vec2(0.5).add(g.div(64)), 0, 1)
  );
}

/** Bake the foam sheet on WebGPU. Deterministic (no Math.random); the RT is
 *  registered under `foamTex` so the parity harness can read the raw RGBA8. */
export function bakeFoamTextureTsl(renderer: WebGPURenderer): THREE.Texture {
  const rt = new THREE.RenderTarget(FOAM_SIZE, FOAM_SIZE, {
    type: THREE.UnsignedByteType, format: THREE.RGBAFormat,
    wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
    generateMipmaps: true, depthBuffer: false,
    anisotropy: renderer.getMaxAnisotropy()
  });
  const mat = new MeshBasicNodeMaterial({ fog: false, premultipliedAlpha: false,
    transparent: true, blending: THREE.NoBlending });
  mat.fragmentNode = Fn(() => foamFrag())() as never;
  const quad = new QuadMesh(mat);
  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(rt);
  quad.render(renderer);
  renderer.setRenderTarget(prev as never);
  quad.dispose();
  registerSeaTarget('foamTex', rt);
  return rt.texture;
}
