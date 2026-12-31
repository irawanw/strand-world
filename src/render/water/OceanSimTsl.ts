/* OceanSimTsl.ts - WebGPU twin of vendored Ultra-Water (upstream ce9248fa20af,
 * MIT (c) 2026 Humpalumps), mirroring INIT_FRAG/EVOLVE_FRAG/FFT_FRAG/ASSEMBLE_FRAG.
 * PORT EDITS: gl_FragCoord -> screenCoordinate; layout outputs -> mrt(out0,out1);
 * uniform arrays -> separate vec4 uniforms; texelFetch -> texture().load();
 * FullscreenQuad -> QuadMesh; WebGLRenderTarget -> RenderTarget;
 * getMaxAnisotropy() -> renderer.getMaxAnisotropy(); h0 zero-clear at construction;
 * colorNode output is clamped to >=0 (NodeMaterial.js:537), so signed sim passes
 * use fragmentNode. No algorithm or constant differs. */
import * as THREE from 'three';
import { MeshBasicNodeMaterial, QuadMesh, type WebGPURenderer } from 'three/webgpu';
import {
  Fn, abs, atan, bitXor, cos, exp, float, floor, fract, int, ivec2, length, log,
  max, min, mix, mrt, pow, tanh, screenCoordinate, select, shiftRight, sin, sqrt, texture,
  uint, uvec2, uniform, vec2, vec4
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import { CASCADE_LENGTHS, N, type OceanParams } from '../../third_party/ultra-water/OceanSim';
import { urlParam } from '../../core/urlQuery';
import { registerSeaTarget } from './seaParity';

const G = 9.81, SIGMA_RHO = 7.4e-5, LOOP = 300;
const PI = 3.14159265359;
/** Cast helper: numeric literals must become TSL float nodes before arithmetic. */
const T = (v: unknown): Node<'float'> => (typeof v === 'number' ? float(v) : v) as Node<'float'>;
const V2 = (v: unknown): Node<'vec2'> => v as Node<'vec2'>;
const V4 = (v: unknown): Node<'vec4'> => v as Node<'vec4'>;
const TI = (v: unknown): Node<'int'> => v as Node<'int'>;
const TU = (v: unknown): Node<'uint'> => v as Node<'uint'>;

/** Same JONSWAP shape parameters as the vendored JS helper. */
export function jonswapParams(windSpeed: number, fetchKm: number): { alpha: number; peakOmega: number } {
  const fetch = fetchKm * 1000;
  return {
    alpha: 0.076 * Math.pow((G * fetch) / (windSpeed * windSpeed), -0.22),
    peakOmega: 22 * Math.pow((windSpeed * fetch) / (G * G), -0.33)
  };
}

function cmul(a: Node<'vec2'>, b: Node<'vec2'>): Node<'vec2'> {
  return vec2(a.x.mul(b.x).sub(a.y.mul(b.y)), a.x.mul(b.y).add(a.y.mul(b.x)));
}
function omega(k: Node<'float'>): Node<'float'> {
  return sqrt(T(T(G).mul(k)).add(T(SIGMA_RHO).mul(pow(k, 3))));
}

interface SimTargets {
  h0: THREE.RenderTarget;
  ping: THREE.RenderTarget;
  pong: THREE.RenderTarget;
  out: THREE.RenderTarget[][];
}

/** The full public surface of the vendored engine, minus the not-yet-ported
 *  FFT stages: displacement/slope point at the evolve target until O3 lands. */
export class OceanSimTsl {
  time = 0;
  dirty = true;
  parity = 0;
  displacement: THREE.Texture[];
  slope: THREE.Texture[];

  private readonly targets: SimTargets;
  private readonly specA = [uniform(new THREE.Vector4()), uniform(new THREE.Vector4())];
  private readonly specB = [uniform(new THREE.Vector4()), uniform(new THREE.Vector4())];
  private readonly capFade = uniform(0);
  private readonly seed = uniform(1337, 'uint');
  private readonly evolveTime = uniform(0);
  private readonly fftA = texture(new THREE.Texture());
  private readonly fftB = texture(new THREE.Texture());
  private readonly fftSub = uniform(2, 'int');
  private readonly fftV = uniform(0, 'int');
  private readonly fftMat: MeshBasicNodeMaterial;
  private readonly asmA = texture(new THREE.Texture());
  private readonly asmB = texture(new THREE.Texture());
  private readonly asmPrev = texture(new THREE.Texture());
  private readonly asmCascade = uniform(0, 'int');
  private readonly asmLambda = uniform(1);
  private readonly asmDt = uniform(0);
  private readonly asmRecovery = uniform(0);
  private readonly asmMat: MeshBasicNodeMaterial;
  private readonly probeStages: number | null;
  private probed = false;
  private readonly initMat: MeshBasicNodeMaterial;
  private readonly evolveMat: MeshBasicNodeMaterial;
  private readonly quad: QuadMesh;

  constructor(private readonly renderer: WebGPURenderer, private readonly params: OceanParams) {
    const N4 = N, H = N4 * CASCADE_LENGTHS.length;
    const fft = { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
      depthBuffer: false, generateMipmaps: false };
    this.targets = {
      h0: new THREE.RenderTarget(N4, H, fft),
      ping: new THREE.RenderTarget(N4, H, { ...fft, type: THREE.HalfFloatType, count: 2 }),
      pong: new THREE.RenderTarget(N4, H, { ...fft, type: THREE.HalfFloatType, count: 2 }),
      out: CASCADE_LENGTHS.map(() => [0, 1].map(() => new THREE.RenderTarget(N4, N4, {
        type: THREE.HalfFloatType, minFilter: THREE.LinearMipmapLinearFilter,
        magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
        generateMipmaps: true, anisotropy: renderer.getMaxAnisotropy(), depthBuffer: false, count: 2
      })))
    };
    for (const pair of this.targets.out) for (const rt of pair) {
      rt.textures[0]!.name = 'out0'; rt.textures[1]!.name = 'out1';
    }
    this.targets.pong.textures[0]!.name = 'out0';
    this.targets.pong.textures[1]!.name = 'out1';
    this.targets.ping.textures[0]!.name = 'out0';
    this.targets.ping.textures[1]!.name = 'out1';
    const prevColor = renderer.getClearColor(new THREE.Color()).clone(), prevAlpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 1);
    renderer.setRenderTarget(this.targets.h0);
    renderer.clear(true, false, false);
    for (const pair of this.targets.out) for (const rt of pair) {
      renderer.setRenderTarget(rt);
      renderer.clear(true, false, false);
    }
    renderer.setClearColor(prevColor, prevAlpha);
    renderer.setRenderTarget(null);
    this.initMat = new MeshBasicNodeMaterial({ fog: false, premultipliedAlpha: false,
      transparent: true, blending: THREE.NoBlending });
    this.initMat.fragmentNode = Fn(() => this.initFrag())() as never;
    this.evolveMat = new MeshBasicNodeMaterial({ transparent: true, blending: THREE.NoBlending });
    this.evolveMat.colorNode = vec4(0) as never;
    this.evolveMat.mrtNode = mrt({
      out0: Fn(() => this.evolveFrag().x)() as never,
      out1: Fn(() => this.evolveFrag().y)() as never
    }) as never;
    const mrtOpts = { fog: false, premultipliedAlpha: false, transparent: true, blending: THREE.NoBlending } as const;
    this.fftMat = new MeshBasicNodeMaterial(mrtOpts);
    this.fftMat.colorNode = vec4(0) as never;
    this.fftMat.mrtNode = mrt({
      out0: Fn(() => this.fftFrag().x)() as never,
      out1: Fn(() => this.fftFrag().y)() as never
    }) as never;
    this.asmMat = new MeshBasicNodeMaterial(mrtOpts);
    this.asmMat.colorNode = vec4(0) as never;
    this.asmMat.mrtNode = mrt({
      out0: Fn(() => this.asmFrag().x)() as never,
      out1: Fn(() => this.asmFrag().y)() as never
    }) as never;
    this.quad = new QuadMesh(this.initMat);
    const ps = urlParam('fftStage');
    this.probeStages = ps !== null && Number.isFinite(Number(ps)) ? Math.max(0, Math.min(16, Number(ps))) : null;
    this.displacement = this.targets.out.map((p) => p[0]!.textures[0]!);
    this.slope = this.targets.out.map((p) => p[0]!.textures[1]!);
  }

  setSeed(seed: number): void {
    this.seed.value = seed >>> 0;
    this.dirty = true;
  }

  private spec(index: 0 | 1, kind: 'a' | 'b'): Node<'vec4'> {
    return (kind === 'a' ? this.specA : this.specB)[index] as Node<'vec4'>;
  }

  private select4(v: THREE.Vector4, c: Node<'int'>): Node<'float'> {
    return T(select(c.equal(0), float(v.x), select(c.equal(1), float(v.y),
      select(c.equal(2), float(v.z), float(v.w)))));
  }

  private pcg2d(v0: Node<'uvec2'>): Node<'uvec2'> {
    let v = v0.mul(uint(1664525)).add(uint(1013904223));
    // GLSL updates x first; the second statement reads the NEW x (not the old one).
    let x = v.x.add(v.y.mul(uint(1664525)));
    v = uvec2(x, v.y.add(x.mul(uint(1664525))));
    v = bitXor(v as never, shiftRight(v as never, uvec2(16) as never)) as never;
    x = v.x.add(v.y.mul(uint(1664525)));
    v = uvec2(x, v.y.add(x.mul(uint(1664525))));
    return bitXor(v as never, shiftRight(v as never, uvec2(16) as never)) as never;
  }

  private gauss(id: Node<'ivec2'>, c: Node<'int'>): Node<'vec2'> {
    const off = uvec2(TU(TI(c).mul(7919)), TU(TI(c).mul(104729)));
    const h = this.pcg2d(uvec2(id).add(off).add(this.seed as Node<'uint'>));
    const u1 = T(float(TU(h.x)).add(1).div(4294967296));
    const u2 = T(float(TU(h.y)).div(4294967296));
    const r = sqrt(T(-2).mul(log(u1)));
    return vec2(r.mul(cos(T(2).mul(PI).mul(u2))), r.mul(sin(T(2).mul(PI).mul(u2))));
  }

  private normalisation(s: Node<'float'>): Node<'float'> {
    const s2 = pow(s, 2), s3 = pow(s, 3), s4 = pow(s, 4);
    return T(select(s.lessThan(5),
      T(T(-0.000564).mul(s4)).add(T(0.00776).mul(s3)).sub(T(0.044).mul(s2)).add(T(0.192).mul(s)).add(0.163),
      T(T(-4.80e-08).mul(s4)).add(T(1.07e-05).mul(s3)).sub(T(9.53e-04).mul(s2)).add(T(5.90e-02).mul(s)).add(3.93e-01)));
  }

  private jonswap(w: Node<'float'>, a: Node<'vec4'>, b: Node<'vec4'>): Node<'float'> {
    const wp = b.y, sigma = T(select(w.lessThanEqual(wp), float(0.07), float(0.09)));
    const r = exp(T(w.sub(wp)).mul(w.sub(wp)).div(T(T(2).mul(sigma).mul(sigma).mul(wp).mul(wp)).negate()));
    const iw = float(1).div(w), q = wp.mul(iw);
    return T(a.x.mul(b.x).mul(G * G).mul(pow(iw, 5)).mul(exp(T(-1.25).mul(pow(q, 4)))).mul(pow(b.z, r)));
  }

  private directional(theta: Node<'float'>, w: Node<'float'>, a: Node<'vec4'>, b: Node<'vec4'>): Node<'float'> {
    const x = w.div(b.y);
    let s = T(select(x.greaterThan(1), T(9.77).mul(pow(x, -2.5)), T(6.97).mul(pow(x, 5))));
    s = T(s.add(T(T(16).mul(tanh(min(x, 20)))).mul(a.w).mul(a.w)));
    const t = theta.sub(a.y);
    const cosine2s = T(this.normalisation(s).mul(pow(abs(cos(T(0.5).mul(t))), T(2).mul(s))));
    return T(mix(T(T(2).div(PI)).mul(cos(t)).mul(cos(t)), cosine2s, a.z));
  }

  private h0(id: Node<'ivec2'>, c: Node<'int'>): Node<'vec2'> {
    const L = this.select4(new THREE.Vector4(...CASCADE_LENGTHS, 0), c);
    const dk = T(T(2).mul(PI).div(L));
    const k = V2(vec2(float(id.x.sub(N / 2)).mul(dk) as never,
      float(id.y.sub(N / 2)).mul(dk) as never));
    const kl = length(k);
    const cuts = new THREE.Vector4(...CASCADE_LENGTHS.slice(1).map((x) => (2 * Math.PI / x) * 6), 0);
    // GLSL: uCut[c-1] with uCut = (cut0, cut1, cut2, 0); no shifted copy here.
    const lo = T(select(c.equal(0), float(1e-4), this.select4(cuts, TI(c.sub(1)))));
    const hi = T(select(c.equal(3), float(1e4), this.select4(cuts, c)));
    let S = float(0).toVar() as Node<'float'>;
    for (let i = 0; i < 2; i++) {
      const A = this.spec(i as 0 | 1, 'a'), B = this.spec(i as 0 | 1, 'b');
      const fade = T(select(c.equal(3), this.capFade as Node<'float'>, B.w));
      const term = T(this.jonswap(omega(kl), A, B).mul(this.directional(atan(k.y, k.x), omega(kl), A, B))
        .mul(exp(T(fade).mul(fade).mul(kl).mul(kl).negate())));
      S = T(S.add(T(select(A.x.greaterThan(0), term, float(0))))) as Node<'float'>;
    }
    const dwdk = T(T(G).add(T(T(3).mul(SIGMA_RHO)).mul(pow(kl, 2)))).div(T(T(2).mul(omega(kl))));
    const amp = sqrt(T(T(2).mul(S).mul(dwdk).div(kl)).mul(dk).mul(dk));
    return V2(select(kl.lessThan(lo).or(kl.greaterThan(hi)) as never, vec2(0) as never, this.gauss(id, c).mul(amp) as never));
  }

  private initFrag(): Node<'vec4'> {
    const p = ivec2(screenCoordinate.xy), c = TI(p.y.div(N));
    const id = ivec2(p.x, p.y.sub(TI(c).mul(N)));
    const a = this.h0(id, TI(c));
    const b = this.h0(ivec2(int(N).sub(id.x).mod(int(N)), int(N).sub(id.y).mod(int(N))), TI(c));
    return vec4(a.x, a.y, b.x, T(b.y).negate());
  }

  private evolveFrag(): { x: Node<'vec4'>; y: Node<'vec4'> } {
    const p = ivec2(screenCoordinate.xy), c = TI(p.y.div(N));
    const L = this.select4(new THREE.Vector4(...CASCADE_LENGTHS, 0), c);
    const k = V2(vec2(float(p.x.sub(N / 2)).mul(T(T(2).mul(PI).div(L))) as never,
      float(p.y.sub(TI(c).mul(N)).sub(N / 2)).mul(T(T(2).mul(PI).div(L))) as never));
    const kl = length(k), ik = T(select(kl.greaterThan(1e-6), float(1).div(kl), float(0)));
    const w0 = float(2 * PI / LOOP);
    const n = floor(omega(kl).div(w0));
    const ph = T(float(2 * PI).mul(fract(T(n).mul(T(this.evolveTime).div(LOOP)))));
    const e = vec2(cos(ph), sin(ph));
    const h0 = texture(this.targets.h0.texture).load(p);
    const hv = V2(cmul(V2(h0.xy), e).add(cmul(V2(h0.zw), vec2(e.x, T(e.y).negate()))));
    const ih = V2(vec2(T(hv.y).negate(), hv.x));
    const dx = V2(ih.mul(k.x).mul(ik)), dz = V2(ih.mul(k.y).mul(ik));
    const dxdx = V2(T(hv).mul(T(k.x).mul(k.x)).mul(ik).negate());
    const dzdz = V2(T(hv).mul(T(k.y).mul(k.y)).mul(ik).negate());
    const dxdz = V2(T(hv).mul(k.x).mul(k.y).mul(ik).negate());
    const dydx = V2(ih.mul(k.x)), dydz = V2(ih.mul(k.y));
    const pack2 = (a: Node<'vec2'>, b: Node<'vec2'>): Node<'vec2'> =>
      vec2(a.x.sub(b.y), a.y.add(b.x));
    return { x: V4(vec4(pack2(dx, dz) as never, pack2(hv, dxdz) as never)), y: V4(vec4(pack2(dydx, dydz) as never, pack2(dxdx, dzdz) as never)) };
  }

  private fftFrag(): { x: Node<'vec4'>; y: Node<'vec4'> } {
    const p = ivec2(screenCoordinate.xy);
    const vert = int(this.fftV as never), sub = int(this.fftSub as never), hs = int(sub.div(2));
    const i = int(select(vert.equal(1), float(p.y).mod(float(N)), float(p.x)));
    const e = int(floor(float(i).div(float(sub))).mul(float(hs)).add(float(i).mod(float(hs))));
    const base = float(p.y).sub(float(i));
    const pe = vec2(select(vert.equal(1), float(p.x), float(e)),
      select(vert.equal(1), base.add(float(e)), float(p.y)));
    const po = vec2(select(vert.equal(1), float(p.x), float(e).add(N / 2)),
      select(vert.equal(1), base.add(float(e)).add(N / 2), float(p.y)));
    const angle = T(T(2).mul(PI).mul(float(T(float(i).mod(float(sub))))).div(float(sub)));
    const tw = vec2(cos(angle), sin(angle));
    const load = (tex: ReturnType<typeof texture>, xy: Node<'vec2'>): Node<'vec4'> =>
      V4(tex.load(ivec2(xy) as never));
    const e0 = load(this.fftA as never, pe), o0 = load(this.fftA as never, po);
    const e1 = load(this.fftB as never, pe), o1 = load(this.fftB as never, po);
    const mix2 = (even: Node<'vec4'>, odd: Node<'vec4'>): Node<'vec4'> =>
      V4(vec4(V2(even.xy).add(cmul(tw, V2(odd.xy))) as never,
        V2(even.zw).add(cmul(tw, V2(odd.zw))) as never));
    return { x: mix2(e0, o0), y: mix2(e1, o1) };
  }

  private asmFrag(): { x: Node<'vec4'>; y: Node<'vec4'> } {
    const id = ivec2(screenCoordinate.xy);
    const p = ivec2(id.x, id.y.add(TI(this.asmCascade).mul(N)));
    const sgn = T(select(float(id.x.add(id.y)).mod(2).equal(0), float(1), float(-1)));
    const a = V4(this.asmA.load(p).mul(sgn) as never);
    const b = V4(this.asmB.load(p).mul(sgn) as never);
    const lambda = T(this.asmLambda);
    const dxx = T(lambda.mul(b.z)), dzz = T(lambda.mul(b.w)), dxz = T(lambda.mul(a.w));
    const jac = T(float(1).add(dxx).mul(float(1).add(dzz)).sub(dxz.mul(dxz)));
    const slope = V2(V4(b).xy.div(max(vec2(float(1).add(dxx), float(1).add(dzz)), vec2(0.2))) as never);
    const prev = this.asmPrev.load(id).w;
    const turb = min(jac, T(prev.add(T(T(this.asmDt).mul(this.asmRecovery)).div(max(jac, float(0.5))))));
    return { x: V4(vec4(T(lambda.mul(a.x)), a.z, T(lambda.mul(a.y)), turb) as never),
      y: V4(vec4(slope, V2(slope.mul(slope)) as never) as never) };
  }

  private run(mat: MeshBasicNodeMaterial, rt: THREE.RenderTarget): void {
    const prevT = this.renderer.getRenderTarget();
    this.quad.material = mat;
    this.renderer.setRenderTarget(rt);
    this.quad.render(this.renderer as never);
    this.renderer.setRenderTarget(prevT as never);
  }

  updateSpectrum(): void {
    const p = this.params;
    const wind = jonswapParams(p.windSpeed, p.fetchKm), swell = jonswapParams(p.swellWindSpeed, p.swellFetchKm);
    const rad = Math.PI / 180;
    this.specA[0]!.value.set(p.waveScale, rad * p.windDirection, p.spreadBlend, p.windSwell);
    this.specB[0]!.value.set(wind.alpha, wind.peakOmega, p.gamma, p.shortWavesFade);
    this.specA[1]!.value.set(p.swellScale * p.waveScale, rad * p.swellDirection, 1, p.swellSwell);
    this.specB[1]!.value.set(swell.alpha, swell.peakOmega, p.gamma, p.shortWavesFade);
    this.capFade.value = p.capillaryFade;
    this.run(this.initMat, this.targets.h0);
    this.dirty = false;
  }

  update(dt: number): void {
    if (this.probeStages !== null && !this.probed) {
      if (this.dirty) this.updateSpectrum();
      this.evolveTime.value = this.time;
      this.run(this.evolveMat, this.targets.ping);
      let src = this.targets.ping, dst = this.targets.pong;
      for (let k = 0; k < this.probeStages; k++) {
        const dir = k >= 8 ? 1 : 0, stage = (k % 8) + 1;
        this.fftV.value = dir; this.fftSub.value = 1 << stage;
        this.fftA.value = src.textures[0]!; this.fftB.value = src.textures[1]!;
        this.run(this.fftMat, dst);
        [src, dst] = [dst, src];
      }
      registerSeaTarget('fftStage', src);
      this.probed = true;
      return;
    }
    if (this.probeStages !== null) return;
    if (this.dirty) this.updateSpectrum();
    dt *= this.params.timeScale;
    this.time = (this.time + dt) % LOOP;
    this.evolveTime.value = this.time;
    this.run(this.evolveMat, this.targets.ping);
    let src = this.targets.ping, dst = this.targets.pong;
    for (let vertical = 0; vertical < 2; vertical++) {
      this.fftV.value = vertical;
      for (let stage = 1; stage <= 8; stage++) {
        this.fftSub.value = 1 << stage;
        this.fftA.value = src.textures[0]!;
        this.fftB.value = src.textures[1]!;
        this.run(this.fftMat, dst);
        [src, dst] = [dst, src];
      }
    }
    for (let c = 0; c < 4; c++) {
      this.asmCascade.value = c;
      this.asmLambda.value = 1;
      this.asmPrev.value = this.targets.out[c]![this.parity]!.textures[0]!;
      this.asmDt.value = dt;
      this.asmRecovery.value = this.params.foamRecovery;
      this.asmA.value = src.textures[0]!;
      this.asmB.value = src.textures[1]!;
      const next = this.parity ^ 1;
      this.run(this.asmMat, this.targets.out[c]![next]!);
      this.displacement[c] = this.targets.out[c]![next]!.textures[0]!;
      this.slope[c] = this.targets.out[c]![next]!.textures[1]!;
    }
    this.parity ^= 1;
  }

  targetsByName(): Record<string, THREE.RenderTarget> {
    const out: Record<string, THREE.RenderTarget> = { h0: this.targets.h0, ping: this.targets.ping, pong: this.targets.pong };
    for (let c = 0; c < this.targets.out.length; c++) {
      out[`out${c}a`] = this.targets.out[c]![0]!;
      out[`out${c}b`] = this.targets.out[c]![1]!;
    }
    return out;
  }

  dispose(): void {
    this.targets.h0.dispose(); this.targets.ping.dispose(); this.targets.pong.dispose();
    for (const pair of this.targets.out) for (const rt of pair) rt.dispose();
    this.initMat.dispose(); this.evolveMat.dispose(); this.fftMat.dispose(); this.asmMat.dispose();
  }
}
