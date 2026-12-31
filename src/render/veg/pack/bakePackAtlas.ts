/* bakePackAtlas.ts — R4 faithful port of SmartImposter PR1 bake.rgen: an N×N HEMI-OCTAHEDRAL
 * atlas (ortho cameras along frameDir, basis frameBasis) baked from the full object.
 *
 * Map A = albedo.rgb (PREMULTIPLIED by MSAA coverage) + coverage.a. Map B = object-space oct normal.rg + depth.b + coverage.a.
 * Depth is `1.05 - t/R` (bake.rgen's hsum), t = distance from the ortho eye along -f. Coverage is
 * MSAA-resolved alpha so mips can be coverage-weighted (mip.comp). NO scene lighting is baked.
 *
 * Inputs: renderer (borrowed), full tree-space geometry, leaf texture/colours, radius, grid N, cell px.
 * Outputs: two Uint8Array RGBA atlases (N*px square). Invariants: renderer state restored byte-for-byte;
 *   frame (gx,gy) sits at pixel (gx*px, gy*px); view dir = hemiOctDecode(cell/(N-1)).
 * How to change safely: oct/depth encoding is shared with the runtime impostor shader — change both. */
import * as THREE from 'three';
import { saveRendererState, restoreRendererState } from '../../shared/rendererState';
import { frameDir, frameBasis } from './hemiOct';

const VERT = /* glsl */ `
in float aPart;
out vec2 vUv; out float vPart; out vec3 vN; out vec3 vView;
void main() {
  vUv = uv; vPart = aPart; vN = normal;
  vec4 vp = modelViewMatrix * vec4(position, 1.0);
  vView = vp.xyz;
  gl_Position = projectionMatrix * vp;
}`;

const ALBEDO_FRAG = /* glsl */ `
precision highp float;
in vec2 vUv; in float vPart; in vec3 vN; in vec3 vView;
uniform sampler2D uLeafTex; uniform vec3 uLeafColor; uniform vec3 uBarkColor;
out vec4 outColor;
void main() {
  vec3 c = vPart > 0.5
    ? uLeafColor * texture(uLeafTex, vUv).rgb
    : uBarkColor;
  // MSAA resolves this against a clear colour of 0, so rgb is ALREADY premultiplied by
  // coverage. Baking sqrt(albedo) here (the reference's storage trick for a sRGB atlas)
  // breaks at minification: (mean(sqrt(A)*C))^2 / mean(C) is not mean(A), and the runtime's
  // un-premultiply then paints a pale, desaturated crown. Linear albedo keeps rgb/a exact
  // at every mip level, including the 3-4 mips a 100 m crown is sampled at.
  outColor = vec4(clamp(c, 0.0, 1.0), 1.0); // bake.rgen stores premultiplied albedo
}`;

const NORMAL_FRAG = /* glsl */ `
precision highp float;
in vec2 vUv; in float vPart; in vec3 vN; in vec3 vView;
uniform float uRadius; uniform vec3 uFrame; uniform float uDepthFull;
out vec4 outColor;
vec2 octEncode(vec3 n) {
  float s = abs(n.x) + abs(n.y) + abs(n.z);
  vec2 p = n.xz / max(s, 1e-5);
  if (n.y < 0.0) p = (vec2(1.0) - abs(p.yx)) * vec2(n.x < 0.0 ? -1.0 : 1.0, n.z < 0.0 ? -1.0 : 1.0);
  return p;
}
void main() {
  vec3 n = normalize(vN);
  if (dot(n, uFrame) < 0.0) n = -n; // face the frame camera (bake.rgen flips n toward f)
  vec2 oct = octEncode(n) * 0.5 + 0.5;
  float hs = 1.05 - (-vView.z) / uRadius; // hsum = 1.05 - t/R = frame-axis depth / R, in [-1.05, 1.05]
  // uDepthFull: store the WHOLE [-1.05,1.05] range as (hs+1.05)/2.1. The legacy [0,1] clamp zeroes
  // everything behind the frame-centre plane, so an off-centre trunk (big oaks lean ~4 m) vanished in
  // half the frames and the tree read as floating over its shadow (demo fix, 11-20).
  float depth = uDepthFull > 0.5 ? clamp((hs + 1.05) / 2.1, 0.0, 1.0) : clamp(hs, 0.0, 1.0);
  outColor = vec4(oct, depth, 1.0);
}`;

export interface AtlasResult {
  albedo: Uint8Array;
  normal: Uint8Array;
  width: number;
  height: number;
  frames: number;
}

export interface AtlasOpts {
  renderer: THREE.WebGLRenderer;
  /** full tree-space geometry with position/normal/uv/aPart */
  geometry: THREE.BufferGeometry;
  leafTex: THREE.Texture;
  leafColor: THREE.Color;
  barkColor: THREE.Color;
  radius: number;
  /** hemi-oct grid N (8 for trees, 6 for patches) */
  grid?: number;
  cellPx?: number;
  /** B2: L0 AABB from the pack report; the bake pivot MUST match the near mesh's meta bounds. */
  bounds?: readonly number[];
  /** store depth over the full [-1.05R, 1.05R] frame range (runtime decodes z = d*2.1-1.05).
   * Default false = legacy front-half [0,1] encoding the game impostors still read. */
  depthFull?: boolean;
}

/** Bake both hemi-oct atlas maps. The renderer is left exactly as found. */
export function bakePackAtlas(o: AtlasOpts): AtlasResult {
  const N = o.grid ?? 8, cell = o.cellPx ?? 320;
  const width = N * cell, height = N * cell;
  const targetA = atlasTarget(width, height), targetB = atlasTarget(width, height);
  const albedoMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: ALBEDO_FRAG,
    uniforms: { uLeafTex: { value: o.leafTex }, uLeafColor: { value: o.leafColor }, uBarkColor: { value: o.barkColor } },
    side: THREE.DoubleSide
  });
  const normalMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: NORMAL_FRAG,
    uniforms: { uRadius: { value: o.radius }, uFrame: { value: new THREE.Vector3(0, 1, 0) }, uDepthFull: { value: o.depthFull ? 1 : 0 } },
    side: THREE.DoubleSide
  });
  const scene = new THREE.Scene();
  const R = o.radius, dist = R * 1.05; // bake.rgen eye at 1.05R; depth = 1.05 - t/R
  const center = new THREE.Vector3(0, R * 0.9, 0);
  // The oak source is NOT centred on the origin (its crown leans ~3.8 m to -X). Frame every
  // cell around the tree's own bbox centre moved to `center`, otherwise side frames clip it
  // and the runtime ray-march (which uses this same centre) finds no coverage.
  const src = o.geometry.clone();
  // B2: pivot from the SAME L0 AABB the near mesh uses, not the bake proxy's own (shorter)
  // bbox. Using the proxy bbox shifted the atlas tree ~0.1 m up relative to the mesh.
  if (o.bounds) {
    const b = o.bounds;
    src.translate(-(b[0]! + b[3]!) * 0.5, center.y - (b[1]! + b[4]!) * 0.5, -(b[2]! + b[5]!) * 0.5);
  } else {
    src.computeBoundingBox();
    const bc = src.boundingBox!.getCenter(new THREE.Vector3());
    src.translate(-bc.x, center.y - bc.y, -bc.z);
  }
  const mesh = new THREE.Mesh(src, albedoMat);
  mesh.frustumCulled = false;
  scene.add(mesh);
  const cam = new THREE.OrthographicCamera(-R * 1.05, R * 1.05, R * 1.05, -R * 1.05, 0.01, dist + R * 1.5);
  const renderer = o.renderer;
  const saved = saveRendererState(renderer);
  // 1:1 texels. setViewport/setScissor are multiplied by the pixel ratio, and the game runs
  // an adaptive ratio (0.85 in the bake rig): at 0.85 every cell drew into 85 % of its box,
  // so the gx = N-1 column and gy = N-1 row stayed empty and all 64 frames sat 15 % off their
  // texels - the runtime then sampled the wrong frame. The bake always wants one texel per
  // pixel, so pin the ratio and let restoreRendererState hand the game's back.
  renderer.setPixelRatio(1);

  try {
    for (const [target, mat] of [[targetA, albedoMat], [targetB, normalMat]] as const) {
      mesh.material = mat;
      renderer.setRenderTarget(target);
      renderFrames({ renderer, scene, cam, centre: center, dist, grid: N, cell },
        (f) => (normalMat.uniforms.uFrame!.value as THREE.Vector3).copy(f));
    }
    const albedo = new Uint8Array(width * height * 4);
    const normal = new Uint8Array(width * height * 4);
    renderer.readRenderTargetPixels(targetA, 0, 0, width, height, albedo);
    renderer.readRenderTargetPixels(targetB, 0, 0, width, height, normal);
    return { albedo, normal, width, height, frames: N };
  } finally {
    src.dispose();
    restoreRendererState(renderer, saved);
    targetA.dispose(); targetB.dispose(); albedoMat.dispose(); normalMat.dispose();
  }
}

/** One RGBA8 atlas target with 4x MSAA: the resolve against a zero clear is what premultiplies
 *  every texel by its coverage (the layout the runtime march un-premultiplies). */
export function atlasTarget(width: number, height: number): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(width, height, {
    type: THREE.UnsignedByteType, format: THREE.RGBAFormat, samples: 4,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false
  });
}

export interface FrameRig {
  renderer: THREE.WebGLRenderer; scene: THREE.Scene; cam: THREE.OrthographicCamera;
  centre: THREE.Vector3; dist: number; grid: number; cell: number;
}

/** Draw every hemi-oct frame into its cell of the bound target: ortho eye at centre + f * dist,
 *  up = frameBasis(f).u, frame (gx, gy) at pixel (gx * cell, gy * cell). `onFrame` sets the
 *  per-frame uniforms before the draw. The one frame convention both bakes share. */
export function renderFrames(rig: FrameRig, onFrame: (f: THREE.Vector3) => void): void {
  const { renderer, scene, cam, centre, dist, grid, cell } = rig;
  renderer.setClearColor(0x000000, 0);
  renderer.autoClear = false;
  renderer.setScissorTest(true);
  for (let fi = 0; fi < grid * grid; fi++) {
    const gx = fi % grid, gy = Math.floor(fi / grid);
    const f = frameDir(gx, gy, grid);
    cam.position.copy(centre).addScaledVector(f, dist);
    cam.up.copy(frameBasis(f).u);
    cam.lookAt(centre); cam.updateMatrixWorld();
    onFrame(f);
    renderer.setScissor(gx * cell, gy * cell, cell, cell);
    renderer.setViewport(gx * cell, gy * cell, cell, cell);
    renderer.clear(true, true, false);
    renderer.render(scene, cam);
  }
  renderer.setScissorTest(false);
}

/** PNG data URL from an RGBA byte array (browser only) — flips bottom-up render rows to top-down. */
export function atlasPng(pixels: Uint8Array, width: number, height: number, flipRows = true): string {
  const cv = document.createElement('canvas');
  cv.width = width; cv.height = height;
  const ctx = cv.getContext('2d')!;
  const img = ctx.createImageData(width, height);
  img.data.set(pixels);
  if (!flipRows) { // WebGPU readbacks are already top-down (PT.8c dump probe)
    ctx.putImageData(img, 0, 0);
    return cv.toDataURL('image/png');
  }
  const row = width * 4;
  const flip = new Uint8ClampedArray(img.data.length);
  for (let y = 0; y < height; y++) flip.set(img.data.subarray(y * row, (y + 1) * row), (height - 1 - y) * row);
  ctx.putImageData(new ImageData(flip, width, height), 0, 0);
  return cv.toDataURL('image/png');
}
