/* foamTexture.ts - the procedural foam sheet erodes its whitewater against.
 * Purpose: ONE tileable RGBA8 texture, baked once on the GPU at boot:
 *   R = lace coverage (a three-scale tileable Voronoi, eroded),
 *   G = the whitewater billow height,
 *   BA = 0.5 + d(billow)/duv / 64, so the shader can bump its own normal without a
 *        separate derivative pass.
 * `shaders/lib/foam.glsl` thresholds R against foam density (dense foam is nearly
 * solid, ageing foam thins out to the lace network), reads G as the lump height for
 * the crease AO, and turns BA back into a world-space gradient for the normal.
 *
 * Port of ultra-water `src/water/bakeTextures.js` (MIT; pin in
 * THIRD_PARTY_NOTICES.md). The shader is a pure function of the uv and a hash of the
 * Voronoi cell ids, so the bake is deterministic and identical on every machine -
 * no `Math.random()` anywhere, which keeps the shot matrix reproducible.
 *
 * Inputs: the renderer. Outputs: a `THREE.Texture` for `uFoamTex`.
 * Cost: one 1024^2 fullscreen pass plus one mipmap chain at boot; ~5 ms on the 3060,
 * 4 MB of VRAM as RGBA8 + mips.
 *
 * Invariants: RepeatWrapping and a mip chain are both required - the surface samples
 * the same tile at world scales 0.023..0.15 and at four different flow offsets, and
 * the far shore reads the small mips.
 * How to change safely: the gradient encoding (`0.5 + g / 64`) and the texel epsilon
 * are shared with `foam.glsl`, which multiplies the decoded value by the sample
 * scale. Change both sides or the billows light from the wrong side. */
import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import { registerSeaTarget } from './seaParity';
import { bakeFoamTextureTsl } from './foamTextureTsl';

const FOAM_SIZE = 1024;

const FOAM_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
// tileable voronoi: the cell ids wrap at 'period', so the tile has no seam
vec2 voronoi(vec2 p, float period) {
  vec2 i = floor(p), f = fract(p);
  float f1 = 8.0, f2 = 8.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(x, y);
    vec2 o = hash22(mod(i + g, period));
    float d = length(g + o - f);
    if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
  }
  return vec2(f1, f2);
}
// cauliflower whitewater: every voronoi cell bulges (a dome over the distance to its
// edge, creased where cells meet), at three scales
float billow(vec2 uv) {
  vec2 a = voronoi(uv * 7.0 + 0.3, 7.0), b = voronoi(uv * 17.0 + 0.7, 17.0), c = voronoi(uv * 41.0 + 0.1, 41.0);
  return 0.5 * sqrt(clamp((a.y - a.x) * 2.2, 0.0, 1.0)) + 0.32 * sqrt(clamp((b.y - b.x) * 2.2, 0.0, 1.0))
       + 0.18 * sqrt(clamp((c.y - c.x) * 2.2, 0.0, 1.0));
}
void main() {
  vec2 a = voronoi(vUv * 9.0, 9.0);
  vec2 b = voronoi(vUv * 23.0 + 0.5, 23.0);
  vec2 c = voronoi(vUv * 61.0, 61.0);
  float lace = 1.0 - smoothstep(0.0, 0.22, a.y - a.x);
  float fine = 1.0 - smoothstep(0.0, 0.16, b.y - b.x);
  float bubbles = smoothstep(0.55, 0.15, c.x);
  float v = lace * 0.55 + fine * 0.3 + bubbles * 0.25 + (1.0 - a.x) * 0.25;
  const float e = 1.0 / 1024.0;
  vec2 g = vec2(billow(vUv + vec2(e, 0.0)) - billow(vUv - vec2(e, 0.0)), billow(vUv + vec2(0.0, e)) - billow(vUv - vec2(0.0, e))) / (2.0 * e);
  gl_FragColor = vec4(clamp(v * 0.85, 0.0, 1.0), billow(vUv), clamp(0.5 + g / 64.0, 0.0, 1.0));
}`;

const QUAD_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/** Bake the foam sheet. Call once, after the renderer exists; dispose the returned
 * texture with the system that holds it. The WebGPU path uses the hand-mirrored
 * TSL twin of FOAM_FRAG; the algorithm and encoding are identical. */
export function bakeFoamTexture(renderer: THREE.WebGLRenderer | WebGPURenderer,
  backend: 'webgl' | 'webgpu' = 'webgl'): THREE.Texture {
  if (backend === 'webgpu') {
    // Lazy import keeps the WebGL bundle free of the WebGPU node modules.
    return bakeFoamTextureTsl(renderer as unknown as WebGPURenderer);
  }
  const target = new THREE.WebGLRenderTarget(FOAM_SIZE, FOAM_SIZE, {
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: true,
    depthBuffer: false,
    anisotropy: (renderer as { capabilities?: { getMaxAnisotropy?: () => number } }).capabilities?.getMaxAnisotropy?.() ?? 1
  });
  const material = new THREE.ShaderMaterial({
    name: 'sea.foamBake',
    vertexShader: QUAD_VERT,
    fragmentShader: FOAM_FRAG,
    depthTest: false,
    depthWrite: false
  });
  const geometry = new THREE.PlaneGeometry(2, 2);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const mesh = new THREE.Mesh(geometry, material);
  const bakeScene = new THREE.Scene();
  bakeScene.add(mesh);
  renderer.setRenderTarget(target);
  renderer.render(bakeScene, camera);
  renderer.setRenderTarget(null);
  geometry.dispose();
  material.dispose();
  // Debug-only: the parity harness reads the raw 1024^2 RGBA8 bake on both backends.
  registerSeaTarget('foamTex', target);
  return target.texture;
}
