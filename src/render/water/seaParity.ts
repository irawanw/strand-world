/* seaParity.ts - debug-only numeric readback of named sea render targets.
 * One registry shared by the vendored sim and the port; the harness pulls the same
 * named texture from the WebGL oracle and the WebGPU twin at a fixed sim time.
 * Inputs: a target name and the live renderer. Outputs: a plain array of channel
 * values plus the target's size. No live-frame effect; only ?debug=1 calls it. */
import * as THREE from 'three';
import { MeshBasicNodeMaterial, QuadMesh, type WebGPURenderer } from 'three/webgpu';
import { Fn, bitXor, float, ivec2, screenCoordinate, shiftRight, texture, uint, uniform, uvec2, vec2, vec4 } from 'three/tsl';
import { urlParam } from '../../core/urlQuery';
import { hashString } from '../../core/rng';

type RT = THREE.WebGLRenderTarget | THREE.RenderTarget;
const targets = new Map<string, RT>();
const draws = new Map<string, (time: number) => void>();
const textures = new Map<string, THREE.Texture>();

export function registerSeaDraw(name: string, fn: (time: number) => void): void {
  draws.set(name, fn);
}

export function registerSeaTarget(name: string, rt: RT): void {
  targets.set(name, rt);
}

/** Harness-only: a live texture (not a render target) for numeric readback. */
export function registerSeaTexture(name: string, tex: THREE.Texture): void {
  textures.set(name, tex);
}

/** One hand-written pass proving screenCoordinate -> integer RT row on each backend. */
function drawGlQuad(renderer: THREE.WebGLRenderer | WebGPURenderer, mat: THREE.Material, rt: RT): void {
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat));
  renderer.setRenderTarget(rt as never);
  renderer.render(scene, new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1));
}

function drawWgQuad(renderer: THREE.WebGLRenderer | WebGPURenderer, mat: MeshBasicNodeMaterial, rt: RT): void {
  const quad = new QuadMesh(mat);
  renderer.setRenderTarget(rt as never);
  quad.render(renderer as never);
}

function uvProbe(renderer: THREE.WebGLRenderer | WebGPURenderer,
  webgpu: boolean): RT {
  const rt = new THREE.WebGLRenderTarget(256, 1024, {
    type: THREE.FloatType, format: THREE.RGBAFormat, depthBuffer: false,
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter
  });
  const prevT = renderer.getRenderTarget(), prevA = renderer.autoClear;
  renderer.autoClear = false;
  if (webgpu) {
    const mat = new MeshBasicNodeMaterial();
    mat.colorNode = vec4(screenCoordinate.x, screenCoordinate.y, float(0), float(1));
    drawWgQuad(renderer, mat, rt);
  } else {
    const mat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: `in vec3 position; void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: `precision highp float; out vec4 fragColor;
        void main(){ fragColor = vec4(gl_FragCoord.xy, 0.0, 1.0); }`,
      depthTest: false, depthWrite: false
    });
    drawGlQuad(renderer, mat, rt);
  }
  renderer.setRenderTarget(prevT as never);
  renderer.autoClear = prevA;
  targets.set('uvProbe', rt);
  return rt;
}

function runMipProbe(renderer: THREE.WebGLRenderer | WebGPURenderer, webgpu: boolean, name: string): RT {
  const parts = name.split('_');            // mip<level>_<target>
  const level = Number(parts[0]!.slice(3));
  const src = targets.get(parts[1]!) as RT;
  const size = Math.max(1, src.width >> level);
  const rt = new THREE.WebGLRenderTarget(size, size, {
    type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false,
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
    generateMipmaps: false
  });
  const prevT = renderer.getRenderTarget(), prevA = renderer.autoClear;
  renderer.autoClear = false;
  if (webgpu) {
    const mat = new MeshBasicNodeMaterial({ fog: false, premultipliedAlpha: false,
      transparent: true, blending: THREE.NoBlending });
    mat.fragmentNode = Fn(() => {
      const uv = screenCoordinate.xy.div(float(size));
      return texture(src.texture).sample(uv).level(float(level));
    })() as never;
    drawWgQuad(renderer, mat, rt);
  } else {
    const mat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: { uTex: { value: src.texture } },
      vertexShader: `in vec3 position; out vec2 vUv; void main(){ vUv = position.xy*0.5+0.5; gl_Position = vec4(position.xy,0.0,1.0); }`,
      fragmentShader: `precision highp float; uniform sampler2D uTex; in vec2 vUv;
        out vec4 outColor;
        void main(){ outColor = textureLod(uTex, vUv, ${level}.0); }`,
      depthTest: false, depthWrite: false
    });
    drawGlQuad(renderer, mat, rt);
  }
  renderer.setRenderTarget(prevT as never);
  renderer.autoClear = prevA;
  targets.set(name, rt);
  return rt;
}

function hashSeed(): number {
  const override = urlParam('seaProbeSeed');
  if (override !== null && Number.isFinite(Number(override))) return Number(override) >>> 0;
  return (Number(urlParam('seed') ?? 7) >>> 0) ^ hashString('water.fft');
}

/** ?seaProbe=hash: the gauss() hash stages for cascade 0, written to a float RT. */
function runHashProbe(renderer: THREE.WebGLRenderer | WebGPURenderer, webgpu: boolean): RT {
  const rt = new THREE.WebGLRenderTarget(256, 256, {
    type: THREE.FloatType, format: THREE.RGBAFormat, depthBuffer: false,
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter
  });
  const seed = hashSeed();
  const prevT = renderer.getRenderTarget(), prevA = renderer.autoClear;
  renderer.autoClear = false;
  if (webgpu) {
    const uSeed = uniform(seed, 'uint');
    const mat = new MeshBasicNodeMaterial({ fog: false, premultipliedAlpha: false,
      transparent: true, blending: THREE.NoBlending });
    mat.fragmentNode = Fn(() => {
      const p = uvec2(ivec2(screenCoordinate.xy)).add(uSeed as never);
      let v = p.mul(uint(1664525)).add(uint(1013904223));
      let x = v.x.add(v.y.mul(uint(1664525)));
      v = uvec2(x, v.y.add(x.mul(uint(1664525))));
      v = bitXor(v as never, shiftRight(v as never, uvec2(16) as never)) as never;
      x = v.x.add(v.y.mul(uint(1664525)));
      v = uvec2(x, v.y.add(x.mul(uint(1664525))));
      v = bitXor(v as never, shiftRight(v as never, uvec2(16) as never)) as never;
      const hx = float(v.x).div(4294967296), hy = float(v.y).div(4294967296);
      return vec4(hx, hy, hx.add(1 / 4294967296), hy);
    })() as never;
    drawWgQuad(renderer, mat, rt);
  } else {
    const mat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: { uSeed: { value: seed } },
      vertexShader: `in vec3 position; void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: `precision highp float; precision highp int; precision highp usampler2D;
        uniform uint uSeed; out vec4 outColor;
        uvec2 pcg2d(uvec2 v) {
          v = v * 1664525u + 1013904223u;
          v.x += v.y * 1664525u; v.y += v.x * 1664525u;
          v ^= v >> 16u;
          v.x += v.y * 1664525u; v.y += v.x * 1664525u;
          v ^= v >> 16u;
          return v;
        }
        void main(){
          ivec2 p = ivec2(gl_FragCoord.xy);
          uvec2 h = pcg2d(uvec2(p) + uSeed);
          float hx = float(h.x) / 4294967296.0, hy = float(h.y) / 4294967296.0;
          outColor = vec4(hx, hy, hx + 1.0 / 4294967296.0, hy);
        }`,
      depthTest: false, depthWrite: false
    });
    drawGlQuad(renderer, mat, rt);
  }
  renderer.setRenderTarget(prevT as never);
  renderer.autoClear = prevA;
  targets.set('hashProbe', rt);
  return rt;
}

/** A depth texture cannot be read with readRenderTargetPixels, so sample it
 *  into a float colour RT on both backends and read that. O5 uses this for the
 *  refraction pass's raw (non-linear) depth. */
function runDepthProbe(renderer: THREE.WebGLRenderer | WebGPURenderer,
  webgpu: boolean, src: RT): RT {
  const w = src.width, h = src.height;
  const rt = new THREE.WebGLRenderTarget(w, h, {
    type: THREE.FloatType, format: THREE.RGBAFormat, depthBuffer: false,
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter
  });
  const prevT = renderer.getRenderTarget();
  const prevA = renderer.autoClear;
  if (webgpu) {
    const mat = new MeshBasicNodeMaterial({ fog: false, premultipliedAlpha: false,
      transparent: true, blending: THREE.NoBlending });
    mat.fragmentNode = Fn(() => {
      const uv = screenCoordinate.xy.div(vec2(float(w), float(h)));
      return vec4(texture((src as THREE.RenderTarget).depthTexture as THREE.Texture).sample(uv).r,
        float(0), float(0), float(1));
    })() as never;
    renderer.autoClear = false;
    drawWgQuad(renderer, mat, rt);
  } else {
    const mat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: { uDepth: { value: (src as THREE.WebGLRenderTarget).depthTexture } },
      vertexShader: `in vec3 position; out vec2 vUv; void main(){ vUv = position.xy*0.5+0.5; gl_Position = vec4(position.xy,0.0,1.0); }`,
      fragmentShader: `precision highp float; uniform sampler2D uDepth; in vec2 vUv;
        out vec4 outColor; void main(){ outColor = vec4(texture(uDepth, vUv).r, 0.0, 0.0, 1.0); }`,
      depthTest: false, depthWrite: false
    });
    renderer.autoClear = false;
    drawGlQuad(renderer, mat, rt);
  }
  renderer.setRenderTarget(prevT as never);
  renderer.autoClear = prevA;
  targets.set('sceneDepthProbe', rt);
  return rt;
}
export async function seaDump(name: string,
  renderer: THREE.WebGLRenderer | WebGPURenderer, webgpu: boolean): Promise<{
    name: string; width: number; height: number; channels: number; data: number[]
  }> {
  const texName = /^(texSlope[A-D]|texArray[0-3])(?:m(\d+))?$/.exec(name);
  if (webgpu && texName) {
    const key = texName[1]!.startsWith('texArray') ? 'texArray' : texName[1]!;
    const tex = textures.get(key);
    if (!tex) throw new Error(`seaDump: unknown texture ${name}`);
    const size = tex.image as { width: number; height: number };
    const mip = Number(texName[2] ?? 0);
    const w = size.width >> mip, h = size.height >> mip;
    const layer = texName[1]!.startsWith('texArray') ? Number(texName[1]!.slice(-1)) : 0;
    const backend = (renderer as WebGPURenderer).backend as unknown as {
      get: (t: THREE.Texture) => { texture: unknown };
      copyTextureToBuffer: (t: THREE.Texture, x: number, y: number, w: number, h: number, layer: number) => Promise<ArrayLike<number>>;
    };
    if (mip === 0) {
      const buf = await backend.copyTextureToBuffer(tex, 0, 0, w, h, layer);
      return { name, width: w, height: h, channels: 4, data: Array.from(buf) };
    }
    // r186's copyTextureToBuffer() has no mipLevel argument: copy the wanted
    // mip into a temporary mip0 texture through three's validated API instead.
    const tmp = new THREE.DataTexture(new Uint16Array(w * h * 4), w, h);
    tmp.type = THREE.HalfFloatType;
    tmp.format = THREE.RGBAFormat;
    tmp.minFilter = THREE.NearestFilter;
    tmp.magFilter = THREE.NearestFilter;
    tmp.needsUpdate = true;
    const wr = renderer as WebGPURenderer;
    wr.initTexture(tmp);
    // 3D region: min.z = the ARRAY LAYER. A Box2 reads layer 0 only, which made
    // the earlier mip3 gate compare layer 0 against every cascade.
    wr.copyTextureToTexture(tex, tmp,
      new THREE.Box3(new THREE.Vector3(0, 0, layer), new THREE.Vector3(w, h, layer + 1)), null, mip, 0);
    const buf = await backend.copyTextureToBuffer(tmp, 0, 0, w, h, 0);
    tmp.dispose();
    return { name, width: w, height: h, channels: 4, data: Array.from(buf) };
  }
  const idx = name.endsWith('1') ? 1 : 0;
  const base = idx ? name.slice(0, -1) : name;
  if (base.startsWith('mip')) {
    const rt = targets.has(base) ? targets.get(base)! : runMipProbe(renderer, webgpu, base);
    const r = renderer as unknown as {
      readRenderTargetPixelsAsync?: (t: unknown, x: number, y: number, w: number, h: number) => Promise<ArrayLike<number>>;
    };
    const buf = webgpu
      ? await r.readRenderTargetPixelsAsync!(rt, 0, 0, rt.width, rt.height)
      : ((): ArrayLike<number> => {
          const t = new Uint16Array(rt.width * rt.height * 4);
          (renderer as THREE.WebGLRenderer).readRenderTargetPixels(rt as never, 0, 0, rt.width, rt.height, t);
          return t;
        })();
    return { name, width: rt.width, height: rt.height, channels: 4, data: Array.from(buf) };
  }
  // Any system may register a harness-only draw for its named target (e.g. the
  // caustics pass, skipped by ?seaOnly=sim). Keep the fixed ?seaT clock so a dump
  // is deterministic on both backends.
  if (draws.has(base)) {
    const t = urlParam('seaT');
    draws.get(base)?.(t !== null && Number.isFinite(Number(t)) ? Number(t) : 0);
  }
  const rt = base === 'uvProbe' && !targets.has(base) ? uvProbe(renderer, webgpu)
    : base === 'hashProbe' && !targets.has(base) ? runHashProbe(renderer, webgpu)
    : base === 'sceneDepth' ? runDepthProbe(renderer, webgpu, targets.get('sceneDepth')!)
    : base === 'pingEvolve' ? targets.get('ping')
    : targets.get(base);
  if (!rt) throw new Error(`seaDump: unknown target ${name}`);
  const w = rt.width, h = rt.height;
  const r = renderer as unknown as {
    readRenderTargetPixelsAsync?: (t: unknown, x: number, y: number, w: number, h: number, i?: number) => Promise<ArrayLike<number>>;
    readRenderTargetPixels?: (t: unknown, x: number, y: number, w: number, h: number,
      buffer: ArrayLike<number>, cube?: number, tex?: number) => void;
  };
  const channels = (rt as THREE.WebGLRenderTarget).textures[idx]?.format === THREE.RedFormat ? 1 : 4;
  const buf = webgpu
    ? await r.readRenderTargetPixelsAsync!(rt, 0, 0, w, h, idx)
    : ((): ArrayLike<number> => {
        const n = w * h * channels;
        const texType = (rt as THREE.WebGLRenderTarget).textures[idx]!.type;
        // RGBA8 foam is byte data; half-float RTs are read as raw uint16 bits
        // (the harness decodes them). Float RTs keep their native floats.
        const typed = texType === THREE.HalfFloatType ? new Uint16Array(n)
          : texType === THREE.FloatType ? new Float32Array(n) : new Uint8Array(n);
        r.readRenderTargetPixels!(rt, 0, 0, w, h, typed, 0, idx);
        return typed;
      })();
  return { name, width: w, height: h, channels, data: Array.from(buf) };
}
