/* causticsTsl.ts - WebGPU twin of shaders/causticsPass.{vert,frag}.glsl and the
 * CPU pass in render/water/caustics.ts (port of ultra-water src/water/Caustics.js,
 * MIT (c) 2026 Humpalumps - recorded in THIRD_PARTY_NOTICES.md).
 * PORT EDITS: the GLSL `out vec2 vOld` / `in vec2 vOld` varying becomes a TSL
 *   varying() node assigned by vertexNode and read by fragmentNode;
 *   `gl_Position`/`outColor` become the vertexNode/fragmentNode returns;
 *   `textureSize(uSlope,int(lod))`/`textureLod(...)` become textureSize()/
 *   texture().sample().level(); the attribute `position` becomes
 *   positionGeometry; RawShaderMaterial GLSL3 -> MeshBasicNodeMaterial;
 *   WebGLRenderTarget -> RenderTarget. The colour output is written through
 *   fragmentNode, never colorNode (NodeMaterial.js:537 clamps colorNode >= 0,
 *   which would fold every area ratio > 1 down to 1 and destroy the net).
 * No constant (refract eta 1/1.33, MAX_RATIO 16, depths, cells, margins, MSAA 4)
 * differs from the GLSL source.
 * How to change safely: keep SLICES/TARGETS/TILE_M in step with lib/caustics.glsl
 *   and caustics.ts; re-run both caustics numeric dumps after any edit. */
import * as THREE from 'three';
import { MeshBasicNodeMaterial, type Node, type WebGPURenderer } from 'three/webgpu';
import {
  Fn, abs, clamp, dFdx, dFdy, float, floor, int, max, min, normalize, positionGeometry,
  refract, texture, textureSize, uniform, varying, vec2, vec3, vec4
} from 'three/tsl';
import { N } from '../../third_party/ultra-water/OceanSim';
import { WATER_V1 } from '../../config/water';
import { realKilled } from '../shared/realDefines';
import type { OceanSimHandle } from './oceanSim';
import type { SeaCaustics, SeaCausticsUniforms } from './caustics';
import { TILE_M, TARGETS, SLICES, causticsUniforms, addCausticsMesh, drawCausticsTargets } from './causticsShared';
const T = (v: unknown): Node<'float'> => (typeof v === 'number' ? float(v) : v) as Node<'float'>;

class SeaCausticsTslSystem implements SeaCaustics {
  readonly uniforms: SeaCausticsUniforms;
  private readonly targets: THREE.RenderTarget[];
  private readonly slope = texture(new THREE.Texture());
  private readonly sun = uniform(new THREE.Vector3(0, 1, 0));
  private readonly tileM = uniform(TILE_M);
  private readonly scenes: THREE.Scene[] = TARGETS.map(() => new THREE.Scene());
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly clearColour = new THREE.Color();
  private readonly camera = Object.assign(new THREE.Camera(), { updateProjectionMatrix() {} });
  private msEma = 0;
  private flat = false;

  constructor(private readonly renderer: WebGPURenderer, private readonly sim: OceanSimHandle) {
    this.targets = TARGETS.map(({ res, format }) => new THREE.RenderTarget(res, res, {
      type: THREE.HalfFloatType, format,
      samples: 4,
      minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
      generateMipmaps: true, depthBuffer: false
    }));
    this.uniforms = causticsUniforms(this.targets);
    this.buildSlices();
    this.update(this.sun.value);
  }

  /** One additive splat material per slice; uSlope/uSun/uTileM are shared nodes,
   *  so one per-frame write reaches every material (as the GLSL shared bag did). */
  private buildSlices(): void {
    for (const [slice, { depth, target, channel, cells, margin }] of SLICES.entries()) {
      const uDepth = uniform(depth), uCells = uniform(cells);
      const uLod = uniform(Math.max(0, Math.log2(N / cells)));
      const uMargin = uniform((margin - 1) / cells);
      const uRes = uniform(TARGETS[target].res);
      const uMask = uniform(new THREE.Vector3().setComponent(channel, 1));
      const vOld = varying(vec2(), `vOld_caustics${slice}`);

      // slopeBSpline from causticsPass.vert.glsl: cubic B-spline from 4 bilinear
      // taps (GPU Gems 2 ch.20) - the area ratio needs a smooth derivative.
      const slopeBSpline = (uv: Node<'vec2'>, lod: Node<'float'>): Node<'vec2'> => {
        // TextureSizeNode is already a vec2; the typed vec2() wrapper rejects it.
        const size = textureSize(this.slope, int(lod)) as unknown as Node<'vec2'>;
        const st = uv.mul(size).sub(0.5), i = floor(st), f = st.sub(i);
        const f2 = f.mul(f), f3 = f2.mul(f);
        const w0 = vec2(1).sub(f.mul(3)).add(f2.mul(3)).sub(f3).div(6);
        const w1 = vec2(4).sub(f2.mul(6)).add(f3.mul(3)).div(6);
        const w2 = vec2(1).add(f.mul(3)).add(f2.mul(3)).sub(f3.mul(3)).div(6);
        const w3 = f3.div(6);
        const g0 = w0.add(w1), g1 = w2.add(w3);
        const h0 = i.sub(0.5).add(w1.div(g0)).div(size);
        const h1 = i.add(1.5).add(w3.div(g1)).div(size);
        return g0.y.mul(
          g0.x.mul(this.slope.sample(h0).level(lod).xy)
            .add(g1.x.mul(this.slope.sample(vec2(h1.x, h0.y)).level(lod).xy)))
          .add(g1.y.mul(
            g0.x.mul(this.slope.sample(vec2(h0.x, h1.y)).level(lod).xy)
              .add(g1.x.mul(this.slope.sample(h1).level(lod).xy))));
      };

      const mat = new MeshBasicNodeMaterial({
        fog: false, premultipliedAlpha: false, transparent: true,
        blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
        side: THREE.DoubleSide, depthTest: false, depthWrite: false
      });
      mat.name = `sea.caustics${slice}.tsl`;
      mat.vertexNode = Fn(() => {
        const t = positionGeometry.xy.add(T(uCells).mul(0.5)).add(0.5).div(uCells);
        const s = slopeBSpline(t, uLod);
        const nrm = normalize(vec3(s.x.negate(), 1, s.y.negate()));
        const r = refract(this.sun.negate(), nrm, float(0.751879699));
        const rf = refract(this.sun.negate(), vec3(0, 1, 0), float(0.751879699));
        const d = r.xz.div(max(r.y.negate(), float(0.05)))
          .sub(rf.xz.div(rf.y.negate())).mul(uDepth.div(this.tileM)).toVar() as Node<'vec2'>;
        d.assign(clamp(d, uMargin.negate(), uMargin));
        vOld.assign(t.mul(uRes));
        return vec4(t.add(d).mul(2).sub(1), 0, 1);
      })() as never;
      mat.fragmentNode = Fn(() => {
        const a = dFdx(vOld), b = dFdy(vOld);
        // MAX_RATIO 16: the fold singularity's firefly guard.
        return vec4(uMask.mul(min(abs(a.x.mul(b.y).sub(a.y.mul(b.x))), 16.0)), 0.0);
      })() as never;

      addCausticsMesh({ scenes: this.scenes, geometries: this.geometries, materials: this.materials },
        target, cells, margin, mat);
    }
  }

  update(sunDir: THREE.Vector3): void {
    const t0 = performance.now();
    const lit = sunDir.y > 0 && WATER_V1.enabled && WATER_V1.caustics.enabled && !realKilled('CAUSTICS');
    if (!lit && this.flat) return;
    this.flat = !lit;
    const r = this.renderer;
    const prevT = r.getRenderTarget(), prevA = r.autoClear, prevAlpha = r.getClearAlpha();
    r.getClearColor(this.clearColour);
    this.sun.value.copy(sunDir).normalize();
    this.slope.value = this.sim.slope[2]!;
    r.autoClear = false; // clear once per target; each additive slice must accumulate
    drawCausticsTargets(r, this.targets, this.scenes, this.camera, lit);
    r.setRenderTarget(prevT as never);
    r.autoClear = prevA;
    r.setClearColor(this.clearColour, prevAlpha);
    this.msEma += (performance.now() - t0 - this.msEma) * 0.1;
  }

  get ms(): number { return +this.msEma.toFixed(3); }

  dispose(): void {
    for (const rt of this.targets) rt.dispose();
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }
}

export function createSeaCausticsTsl(renderer: WebGPURenderer, sim: OceanSimHandle): SeaCaustics {
  return new SeaCausticsTslSystem(renderer, sim);
}
