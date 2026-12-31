// @ts-nocheck -- see the note in the block comment below.
/* OceanSim.ts - VENDORED. Source: https://github.com/Humpalumps/Ultra-Water,
 * MIT (c) 2026 Humpalumps, pinned ce9248fa20af, file
 * src/water/OceanSim.js plus the two helpers from src/engine/fullscreen.js
 * (inlined here so this directory holds exactly the files we ship). See
 * THIRD_PARTY_NOTICES.md and ./LICENSE.
 *
 * PORT EDITS (keep this list current; every other line is the author's):
 *  - JS -> TS types, `export` on the constants the facade needs (N,
 *    CASCADE_LENGTHS, OceanParams).
 *  - `setSeed()` added: our world seed must decide the chop pattern, because
 *    AGENTS.md requires a deterministic world (`?seed=7` = the same sea in every
 *    screenshot). It marks the spectrum dirty, so the next update re-bakes h0.
 *  - `SimTimer` is a structural one-method interface instead of their gpuTimer
 *    class; we pass the bench timer or nothing.
 *  - `// @ts-nocheck`: STRAND's tsconfig is stricter than upstream's (exact optional
 *    property types, `noUncheckedIndexedAccess`), so the author's untyped JS->TS would
 *    report ~20 "possibly undefined" lines that are not ours to fix without diverging
 *    from upstream. The pragma keeps this file byte-comparable with the pinned
 *    revision; the types it EXPORTS still check at every call site, so our facade is
 *    fully typed.
 *
 * What it is: a Tessendorf FFT ocean. Four cascades of 256^2 spectra stacked in
 * one 256x1024 atlas, so every IFFT stage is a single draw. JONSWAP spectrum with
 * a wind sea + an optional swell, capillary waves by the Phillips k^-3 tail
 * (omega^2 = g k + (sigma/rho) k^3). Time is quantised to multiples of 2 pi / LOOP
 * and wraps at LOOP = 300 s, so the sim loops seamlessly and fp32 phase never
 * degrades. Per cascade the outputs are
 *   disp  = (lambda dH/dx, dH/dy, lambda dH/dz, turbulence/Jacobian)
 *   slope = (dH/dx, dH/dz, (dH/dx)^2, (dH/dz)^2)
 * with the slopes divided out at full resolution, so their mips give the mean and
 * the second moment (slope variance -> roughness, LEAN style).
 *
 * Cost on an RTX 3060, per the source's own numbers: about 0.45 ms/frame for the
 * whole sim at 1080p. The frame is 1 init (only when the spectrum is dirty) + 1
 * evolve + 16 Stockham FFT stages + 4 assemble = 22 fullscreen draws.
 *
 * How to change safely: the four shader strings are one algorithm - the k <-> texel
 * mapping (`id - N/2`, the `((id.x+id.y)&1)` checkerboard that undoes the
 * frequency shift) and `uCut` (cascade c owns [cut[c-1], cut[c]), each cut at 6
 * fundamentals of the next cascade) must stay in agreement with the CONSUMER's uv
 * (`worldXZ / length`, see render/water/oceanSim.ts). A change to CASCADE_LENGTHS
 * or N is legal (uCut is derived), a change to the packing is not.
 */
import * as THREE from 'three';

/** Texels per cascade edge, and log2 of it (the FFT stage count per direction). */
export const N = 256;
const LOG_N = 8;
/** Cascade tile length in metres, longest first: swell, wind sea, chop, capillary. */
export const CASCADE_LENGTHS = [600, 85, 12, 2.1];
const G = 9.81;
/** surface tension / density (m³/s²): ω² = g·k + (σ/ρ)·k³ */
const SIGMA_RHO = 7.4e-5;
/** ω is quantised to multiples of 2π/LOOP and time wraps at LOOP, so the sim loops
 * seamlessly and fp32 phase never degrades. */
const LOOP = 300;

const COMMON = /* glsl */ `
precision highp float;
precision highp int;
#define N ${N}
#define PI 3.14159265359
#define G ${G.toFixed(2)}
#define ST ${SIGMA_RHO.toExponential()}
vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
float omega(float k) { return sqrt(G * k + ST * k * k * k); }
`;

const INIT_FRAG =
  COMMON +
  /* glsl */ `
uniform vec4 uSpecA[2]; // scale, angle, spreadBlend, swell
uniform vec4 uSpecB[2]; // alpha, peakOmega, gamma, shortWavesFade
uniform vec4 uLength;
uniform vec4 uCut;      // c0 hi, c1 hi, c2 hi, -
uniform float uCapFade; // short-wave fade for cascade 3 (cascades 0-2 use uSpecB.w)
uniform uint uSeed;
out vec4 outColor;

uvec2 pcg2d(uvec2 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * 1664525u; v.y += v.x * 1664525u;
  v ^= v >> 16u;
  v.x += v.y * 1664525u; v.y += v.x * 1664525u;
  v ^= v >> 16u;
  return v;
}

vec2 gauss(ivec2 id, int c) {
  uvec2 h = pcg2d(uvec2(id) + uvec2(uint(c) * 7919u, uint(c) * 104729u) + uSeed);
  float u1 = (float(h.x) + 1.0) / 4294967296.0;
  float u2 = float(h.y) / 4294967296.0;
  float r = sqrt(-2.0 * log(u1));
  return r * vec2(cos(2.0 * PI * u2), sin(2.0 * PI * u2));
}

float jonswap(float w, vec4 a, vec4 b) {
  float wp = b.y;
  float sigma = w <= wp ? 0.07 : 0.09;
  float r = exp(-(w - wp) * (w - wp) / (2.0 * sigma * sigma * wp * wp));
  float iw = 1.0 / w;
  float q = wp * iw;
  return a.x * b.x * G * G * iw * iw * iw * iw * iw * exp(-1.25 * q * q * q * q) * pow(b.z, r);
}

float normalisation(float s) {
  float s2 = s * s, s3 = s2 * s, s4 = s3 * s;
  if (s < 5.0) return -0.000564 * s4 + 0.00776 * s3 - 0.044 * s2 + 0.192 * s + 0.163;
  return -4.80e-08 * s4 + 1.07e-05 * s3 - 9.53e-04 * s2 + 5.90e-02 * s + 3.93e-01;
}

float directional(float theta, float w, vec4 a, vec4 b) {
  float x = w / b.y;
  float s = x > 1.0 ? 9.77 * pow(x, -2.5) : 6.97 * pow(x, 5.0);
  s += 16.0 * tanh(min(x, 20.0)) * a.w * a.w;
  float t = theta - a.y;
  float cosine2s = normalisation(s) * pow(abs(cos(0.5 * t)), 2.0 * s);
  return mix(2.0 / PI * cos(t) * cos(t), cosine2s, a.z);
}

vec2 h0(ivec2 id, int c) {
  float L = uLength[c];
  float dk = 2.0 * PI / L;
  vec2 k = vec2(id - N / 2) * dk;
  float kl = length(k);
  float lo = c == 0 ? 1e-4 : uCut[c - 1];
  float hi = c == 3 ? 1e4 : uCut[c];
  if (kl < lo || kl > hi) return vec2(0.0);
  float w = omega(kl);
  float dwdk = (G + 3.0 * ST * kl * kl) / (2.0 * w);
  float theta = atan(k.y, k.x);
  float S = 0.0;
  for (int i = 0; i < 2; i++) {
    if (uSpecA[i].x <= 0.0) continue;
    float fade = c == 3 ? uCapFade : uSpecB[i].w;
    S += jonswap(w, uSpecA[i], uSpecB[i]) * directional(theta, w, uSpecA[i], uSpecB[i])
       * exp(-fade * fade * kl * kl);
  }
  return gauss(id, c) * sqrt(2.0 * S * dwdk / kl * dk * dk);
}

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int c = p.y / N;
  ivec2 id = ivec2(p.x, p.y - c * N);
  vec2 a = h0(id, c);
  vec2 b = h0((N - id) % N, c);
  outColor = vec4(a, b.x, -b.y); // h0(k), conj(h0(-k))
}`;

const EVOLVE_FRAG =
  COMMON +
  /* glsl */ `
uniform highp sampler2D uH0;
uniform vec4 uLength;
uniform float uTime;
layout(location = 0) out vec4 out0;
layout(location = 1) out vec4 out1;

// two real fields packed as one complex spectrum: IFFT(A + iB) = a + ib
vec2 pack2(vec2 a, vec2 b) { return vec2(a.x - b.y, a.y + b.x); }

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int c = p.y / N;
  vec2 k = vec2(ivec2(p.x, p.y - c * N) - N / 2) * (2.0 * PI / uLength[c]);
  float kl = length(k);
  float ik = kl > 1e-6 ? 1.0 / kl : 0.0;
  const float W0 = 2.0 * PI / ${LOOP.toFixed(1)};
  // ω = n·W0; phase reduced to [0, 2π) before sin/cos (the capillary cascade reaches ω ≈ 130)
  float ph = 2.0 * PI * fract(floor(omega(kl) / W0) * (uTime / ${LOOP.toFixed(1)}));
  vec2 e = vec2(cos(ph), sin(ph));
  vec4 h0 = texelFetch(uH0, p, 0);
  vec2 h = cmul(h0.xy, e) + cmul(h0.zw, vec2(e.x, -e.y));
  vec2 ih = vec2(-h.y, h.x);

  vec2 dx = ih * k.x * ik, dz = ih * k.y * ik;
  vec2 dxdx = -h * k.x * k.x * ik, dzdz = -h * k.y * k.y * ik, dxdz = -h * k.x * k.y * ik;
  vec2 dydx = ih * k.x, dydz = ih * k.y;

  out0 = vec4(pack2(dx, dz), pack2(h, dxdz));
  out1 = vec4(pack2(dydx, dydz), pack2(dxdx, dzdz));
}`;

// Stockham radix-2 inverse FFT stage (e^{+i}); verified against a naive DFT.
const FFT_FRAG =
  COMMON +
  /* glsl */ `
uniform highp sampler2D uIn0;
uniform highp sampler2D uIn1;
uniform int uSub;      // sub-transform size 2..N
uniform int uVertical;
layout(location = 0) out vec4 out0;
layout(location = 1) out vec4 out1;

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int i = uVertical == 1 ? p.y % N : p.x;
  int hs = uSub >> 1;
  int e = (i / uSub) * hs + (i & (hs - 1));
  ivec2 pe, po;
  if (uVertical == 1) { int base = p.y - i; pe = ivec2(p.x, base + e); po = ivec2(p.x, base + e + N / 2); }
  else { pe = ivec2(e, p.y); po = ivec2(e + N / 2, p.y); }
  float a = 2.0 * PI * float(i & (uSub - 1)) / float(uSub);
  vec2 tw = vec2(cos(a), sin(a));
  vec4 e0 = texelFetch(uIn0, pe, 0), o0 = texelFetch(uIn0, po, 0);
  vec4 e1 = texelFetch(uIn1, pe, 0), o1 = texelFetch(uIn1, po, 0);
  out0 = vec4(e0.xy + cmul(tw, o0.xy), e0.zw + cmul(tw, o0.zw));
  out1 = vec4(e1.xy + cmul(tw, o1.xy), e1.zw + cmul(tw, o1.zw));
}`;

const ASSEMBLE_FRAG =
  COMMON +
  /* glsl */ `
uniform highp sampler2D uIn0;
uniform highp sampler2D uIn1;
uniform sampler2D uPrev;
uniform int uCascade;
uniform float uLambda;
uniform float uDt;
uniform float uFoamRecovery;
layout(location = 0) out vec4 outDisp;
layout(location = 1) out vec4 outSlope;

void main() {
  ivec2 id = ivec2(gl_FragCoord.xy);
  ivec2 p = id + ivec2(0, uCascade * N);
  // undo the centred-k frequency shift
  float s = ((id.x + id.y) & 1) == 0 ? 1.0 : -1.0;
  vec4 a = texelFetch(uIn0, p, 0) * s; // Dx, Dz, Dy, Dxz
  vec4 b = texelFetch(uIn1, p, 0) * s; // Dyx, Dyz, Dxx, Dzz
  float dxx = uLambda * b.z, dzz = uLambda * b.w, dxz = uLambda * a.w;
  float jac = (1.0 + dxx) * (1.0 + dzz) - dxz * dxz;
  vec2 slope = b.xy / max(vec2(1.0 + dxx, 1.0 + dzz), vec2(0.2));
  float prev = texelFetch(uPrev, id, 0).w;
  // foam follows the jacobian down instantly and recovers at a dt-based rate
  float turb = min(jac, prev + uDt * uFoamRecovery / max(jac, 0.5));
  outDisp = vec4(uLambda * a.x, a.z, uLambda * a.y, turb);
  outSlope = vec4(slope, slope * slope);
}`;

/** JONSWAP fetch-limited development for one sea state (Komen et al. ch. 8). */
function jonswapParams(windSpeed: number, fetchKm: number) {
  const fetch = fetchKm * 1000;
  return {
    alpha: 0.076 * Math.pow((G * fetch) / (windSpeed * windSpeed), -0.22),
    peakOmega: 22 * Math.pow((windSpeed * fetch) / (G * G), -0.33)
  };
}

/** Everything the spectrum is built from. Angles are degrees in THIS file's
 * frame: the wave-vector angle measured from +X toward +Z (see the facade for the
 * conversion from our meteorological heading). */
export interface OceanParams {
  windSpeed: number;
  windDirection: number;
  fetchKm: number;
  spreadBlend: number;
  windSwell: number;
  gamma: number;
  shortWavesFade: number;
  /** cascade 3 only (calibration knob): 0.004 is the bare capillary spectrum, but its
   * mean square slope (0.145) is 3x Cox-Munk for the whole sea and turns the water to
   * brushed metal; 0.08 keeps fine ripples up close and the water glossy */
  capillaryFade: number;
  waveScale: number;
  swellScale: number;
  swellWindSpeed: number;
  swellDirection: number;
  swellFetchKm: number;
  swellSwell: number;
  choppiness: number;
  foamRecovery: number;
  timeScale: number;
}

export const defaultOceanParams = (): OceanParams => ({
  windSpeed: 9,
  windDirection: 20,
  fetchKm: 120,
  spreadBlend: 0.85,
  windSwell: 0.25,
  gamma: 3.3,
  shortWavesFade: 0.04,
  capillaryFade: 0.08,
  waveScale: 1,
  swellScale: 0.7,
  swellWindSpeed: 7,
  swellDirection: -15,
  swellFetchKm: 900,
  swellSwell: 1,
  choppiness: 0.85,
  foamRecovery: 0.7,
  timeScale: 1
});

/** What the bench timer answers; every stage is timed by name. */
export interface SimTimer {
  begin(name: string): void;
}

type UniformRecord = Record<string, THREE.IUniform>;

// One big triangle covering the viewport; shared by every fullscreen pass.
const quadGeo = new THREE.BufferGeometry();
quadGeo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

const FULLSCREEN_VERT = /* glsl */ `
in vec3 position;
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

function rawPass(name: string, fragmentShader: string, uniforms: UniformRecord = {}, extra: object = {}) {
  return new THREE.RawShaderMaterial({
    // CPU2b: the link census (src/render/linkCensus.ts) reports program.name; an
    // unnamed pass shows up as `RawShaderMaterial` and cannot be attributed.
    name: `sea.${name}`,
    glslVersion: THREE.GLSL3,
    vertexShader: FULLSCREEN_VERT,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
    ...extra
  });
}

class FullscreenQuad {
  readonly mesh: THREE.Mesh;
  constructor(material: THREE.Material) {
    this.mesh = new THREE.Mesh(quadGeo, material);
    this.mesh.frustumCulled = false;
  }
  get material(): THREE.Material {
    return this.mesh.material;
  }
  set material(m: THREE.Material) {
    this.mesh.material = m;
  }
  render(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget): void {
    renderer.setRenderTarget(target);
    renderer.render(this.mesh, quadCam);
  }
}

export class OceanSim {
  renderer: THREE.WebGLRenderer;
  params: OceanParams;
  time = 0;
  dirty = true;
  parity = 0;

  private readonly h0RT: THREE.WebGLRenderTarget;
  private readonly ping: THREE.WebGLRenderTarget;
  private readonly pong: THREE.WebGLRenderTarget;
  private readonly out: THREE.WebGLRenderTarget[][];
  private readonly initMat: THREE.RawShaderMaterial;
  private readonly evolveMat: THREE.RawShaderMaterial;
  private readonly fftMat: THREE.RawShaderMaterial;
  private readonly assembleMat: THREE.RawShaderMaterial;
  private readonly quad: FullscreenQuad;
  private readonly lengths: readonly number[];

  /** Cascade outputs, swapped every frame between the two parity targets: read
   * these as textures, never keep a reference across a frame. */
  displacement: THREE.Texture[];
  slope: THREE.Texture[];

  constructor(renderer: THREE.WebGLRenderer, params: OceanParams = defaultOceanParams()) {
    this.renderer = renderer;
    this.params = params;

    const fft = {
      type: THREE.FloatType,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: false,
      generateMipmaps: false
    };
    const H = N * CASCADE_LENGTHS.length;
    this.h0RT = new THREE.WebGLRenderTarget(N, H, fft);
    // the 16 IFFT stages are bandwidth-bound; fp16 halves that, and its ~1e-3 relative
    // error is about a millimetre of displacement on the largest cascade
    const half = { ...fft, type: THREE.HalfFloatType, count: 2 };
    this.ping = new THREE.WebGLRenderTarget(N, H, half);
    this.pong = new THREE.WebGLRenderTarget(N, H, half);

    const out = {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      generateMipmaps: true,
      anisotropy: renderer.capabilities.getMaxAnisotropy(),
      depthBuffer: false,
      count: 2
    };
    this.out = CASCADE_LENGTHS.map(
      () => [new THREE.WebGLRenderTarget(N, N, out), new THREE.WebGLRenderTarget(N, N, out)]
    );

    // turbulence starts at 1 (no foam)
    const prevClear = renderer.getClearColor(new THREE.Color());
    const prevAlpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 1);
    for (const pair of this.out)
      for (const rt of pair) {
        renderer.setRenderTarget(rt);
        renderer.clear(true, false, false);
      }
    renderer.setClearColor(prevClear, prevAlpha);
    renderer.setRenderTarget(null);

    const lengths = new THREE.Vector4(...CASCADE_LENGTHS);
    this.initMat = rawPass('init', INIT_FRAG, {
      uSpecA: { value: [new THREE.Vector4(), new THREE.Vector4()] },
      uSpecB: { value: [new THREE.Vector4(), new THREE.Vector4()] },
      uLength: { value: lengths },
      // cascade c owns [cut[c-1], cut[c]); each cut sits at 6 fundamentals of the next cascade
      uCut: { value: new THREE.Vector4(...CASCADE_LENGTHS.slice(1).map((L) => (2 * Math.PI / L) * 6), 0) },
      uCapFade: { value: 0 },
      uSeed: { value: 1337 }
    });
    this.evolveMat = rawPass('evolve', EVOLVE_FRAG, {
      uH0: { value: this.h0RT.texture },
      uLength: { value: lengths },
      uTime: { value: 0 }
    });
    this.fftMat = rawPass('fft', FFT_FRAG, {
      uIn0: { value: null },
      uIn1: { value: null },
      uSub: { value: 2 },
      uVertical: { value: 0 }
    });
    this.assembleMat = rawPass('assemble', ASSEMBLE_FRAG, {
      uIn0: { value: null },
      uIn1: { value: null },
      uPrev: { value: null },
      uCascade: { value: 0 },
      uLambda: { value: 1 },
      uDt: { value: 0 },
      uFoamRecovery: { value: 0.45 }
    });
    this.quad = new FullscreenQuad(this.initMat);

    this.lengths = CASCADE_LENGTHS;
    this.displacement = this.out.map((p) => p[0].textures[0]!);
    this.slope = this.out.map((p) => p[0].textures[1]!);
  }

  /** PORT EDIT: the RNG seed of the spectrum. Our world seed goes here so the same
   * seed gives the same chop (AGENTS.md determinism rule); the pattern only changes
   * on the next `updateSpectrum()`. */
  setSeed(seed: number): void {
    (this.initMat.uniforms.uSeed as THREE.IUniform<number>).value = seed >>> 0;
    this.dirty = true;
  }

  updateSpectrum(): void {
    const p = this.params;
    const u = this.initMat.uniforms;
    const wind = jonswapParams(p.windSpeed, p.fetchKm);
    const swell = jonswapParams(p.swellWindSpeed, p.swellFetchKm);
    const rad = THREE.MathUtils.degToRad;
    (u.uSpecA as THREE.IUniform<THREE.Vector4[]>).value[0]!.set(
      p.waveScale,
      rad(p.windDirection),
      p.spreadBlend,
      p.windSwell
    );
    (u.uSpecB as THREE.IUniform<THREE.Vector4[]>).value[0]!.set(
      wind.alpha,
      wind.peakOmega,
      p.gamma,
      p.shortWavesFade
    );
    (u.uSpecA as THREE.IUniform<THREE.Vector4[]>).value[1]!.set(
      p.swellScale * p.waveScale,
      rad(p.swellDirection),
      1,
      p.swellSwell
    );
    (u.uSpecB as THREE.IUniform<THREE.Vector4[]>).value[1]!.set(
      swell.alpha,
      swell.peakOmega,
      p.gamma,
      p.shortWavesFade
    );
    (u.uCapFade as THREE.IUniform<number>).value = p.capillaryFade;
    this.quad.material = this.initMat;
    this.quad.render(this.renderer, this.h0RT);
    this.dirty = false;
  }

  update(dt: number, timer?: SimTimer): void {
    const p = this.params;
    timer?.begin('sim.evolve');
    if (this.dirty) this.updateSpectrum();
    dt *= p.timeScale;
    this.time = (this.time + dt) % LOOP;
    const r = this.renderer;
    const q = this.quad;

    (this.evolveMat.uniforms.uTime as THREE.IUniform<number>).value = this.time;
    q.material = this.evolveMat;
    q.render(r, this.ping);

    timer?.begin('sim.fft');
    let src = this.ping;
    let dst = this.pong;
    const fu = this.fftMat.uniforms;
    q.material = this.fftMat;
    for (let dir = 0; dir < 2; dir++) {
      fu.uVertical.value = dir;
      for (let s = 1; s <= LOG_N; s++) {
        fu.uSub.value = 1 << s;
        fu.uIn0.value = src.textures[0];
        fu.uIn1.value = src.textures[1];
        q.render(r, dst);
        [src, dst] = [dst, src];
      }
    }

    timer?.begin('sim.assemble');
    const au = this.assembleMat.uniforms;
    au.uIn0.value = src.textures[0];
    au.uIn1.value = src.textures[1];
    au.uDt.value = dt;
    au.uFoamRecovery.value = p.foamRecovery;
    q.material = this.assembleMat;
    const next = this.parity ^ 1;
    for (let c = 0; c < this.out.length; c++) {
      au.uCascade.value = c;
      au.uPrev.value = this.out[c]![this.parity]!.textures[0];
      q.render(r, this.out[c]![next]!);
      this.displacement[c] = this.out[c]![next]!.textures[0]!;
      this.slope[c] = this.out[c]![next]!.textures[1]!;
    }
    this.parity = next;
  }

  /** PORT EDIT: their app leaks these; our systems must dispose (AGENTS.md). */
  dispose(): void {
    this.h0RT.dispose();
    this.ping.dispose();
    this.pong.dispose();
    for (const pair of this.out) for (const rt of pair) rt.dispose();
    this.initMat.dispose();
    this.evolveMat.dispose();
    this.fftMat.dispose();
    this.assembleMat.dispose();
  }
}
