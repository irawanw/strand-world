/* windPose.ts - OAK4 Step C2: the SHARED hierarchical-wind pose service.
 * Purpose: one tiny GPU pass per frame renders the pose (rigid tree-space transform) of
 *   every branch axis, for K phase copies. Any vegetation kind with an axis table
 *   (windAxes.ts) then applies a pose with 2 texel fetches + 1 quaternion rotate at ANY
 *   hierarchy depth - the ≤8-step parent walk runs once per axis here, not per vertex.
 *   Grass/turf do NOT use this (1-level analytic); agents own animation.
 * Inputs: a WebGLRenderer, a WindAxes table, a WindPoseTuning row. Per frame: time, wind
 *   direction/speed/gust from world/wind.ts.
 * Outputs: two Float textures (quaternion + translation) indexed by (axis, phase copy).
 * Invariants: data, not colour (NoColorSpace, Nearest, no mipmaps); the rest/pose targets use a
 *   BOUNDED 2D layout (256 axes per row, rows stacked, K phase copies stacked after the rest
 *   rows) so a 38k-axis hero never exceeds MAX_TEXTURE_SIZE; renderer state is saved/restored
 *   so this pass is invisible to the main scene.
 * How to change safely: the texel layout (rest = 768 x rows, pose = 256 x rows*K) is the
 *   CPU<->GPU contract with windPose.frag.glsl / the WIND_POSE shader chunk; change all three
 *   together. DataTexture arrays must be PADDED to a whole row (texImage2D needs exactly
 *   width*height*4 floats) or the texture is incomplete and the tree vanishes. */
import * as THREE from 'three';
import type { WindAxes } from './windAxes';
import { WIND_POSE_V1, type WindPoseTuning } from '../../config/wind';
import vertSrc from '../../shaders/windPose.vert.glsl?raw';
import fragSrc from '../../shaders/windPose.frag.glsl?raw';

export interface WindPoseTextures {
  q: THREE.Texture;
  t: THREE.Texture;
  /** node -> axis id, one RGBA32F texel per tree node (r = axis). */
  nodeAxis: THREE.Texture;
  /** axes per row of the pose texture (fixed 256). */
  width: number;
  /** number of phase copies (each occupies `rowsPerCopy` rows). */
  copies: number;
  /** rows per phase copy in the pose target. */
  rowsPerCopy: number;
}

export interface WindFrame {
  time: number;
  dirX: number;
  dirZ: number;
  speedMps: number;
  gust: number;
}

interface PoseUniforms {
  [key: string]: THREE.IUniform;
  uRest: { value: THREE.Texture };
  uCount: { value: number };
  uRowsPerCopy: { value: number };
  uWhich: { value: number };
  uTime: { value: number };
  uSpeed: { value: number };
  uGust: { value: number };
  uWindDir: { value: THREE.Vector2 };
  uGain: { value: THREE.Vector4 };
  uFreq: { value: THREE.Vector4 };
}

export class WindPoseService {
  private readonly targetQ: THREE.WebGLRenderTarget;
  private readonly targetT: THREE.WebGLRenderTarget;
  private readonly rest: THREE.DataTexture;
  private readonly nodeAxis: THREE.DataTexture;
  private readonly material: THREE.RawShaderMaterial;
  private readonly uniforms: PoseUniforms;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.Camera;
  private readonly quad: THREE.Mesh;
  private readonly copies: number;
  private readonly width: number;
  private readonly rowsPerCopy: number;

  constructor(renderer: THREE.WebGLRenderer, axes: WindAxes, cfg: WindPoseTuning = WIND_POSE_V1) {
    this.copies = Math.max(1, Math.floor(cfg.copies));
    // Bounded 2D layout: a 65k-wide target would exceed MAX_TEXTURE_SIZE on many GPUs
    // (the hero has ~38k axes). 256 axes per row, rows stacked; copies stack after those rows.
    this.width = 256;
    this.rowsPerCopy = Math.ceil(axes.count / this.width);

    // rest table: 3 RGBA32F texels per axis, 256 axes/row => 768 px wide, rows stacked.
    // PAD the tail: texImage2D needs EXACTLY width*height*4 floats; a partial last row
    // otherwise produces GL_INVALID_OPERATION and an incomplete texture (the tree vanishes).
    const restPx = this.width * 3 * this.rowsPerCopy * 4;
    const restData = new Float32Array(restPx);
    restData.set(axes.rest);
    this.rest = new THREE.DataTexture(restData, this.width * 3, this.rowsPerCopy, THREE.RGBAFormat, THREE.FloatType);
    this.rest.minFilter = THREE.NearestFilter;
    this.rest.magFilter = THREE.NearestFilter;
    this.rest.colorSpace = THREE.NoColorSpace;
    this.rest.needsUpdate = true;

    // node -> axis map: one texel per node, r = axis id. The wood shader fetches this with
    // `vnode` so a bark vertex and its twig's leaves land on the same pose row.
    const naW = 256, naH = Math.ceil(axes.nodeAxis.length / naW);
    const naData = new Float32Array(naW * naH * 4);
    for (let i = 0; i < axes.nodeAxis.length; i++) naData[i * 4] = axes.nodeAxis[i]!;
    this.nodeAxis = new THREE.DataTexture(naData, naW, naH, THREE.RGBAFormat, THREE.FloatType);
    this.nodeAxis.minFilter = THREE.NearestFilter;
    this.nodeAxis.magFilter = THREE.NearestFilter;
    this.nodeAxis.colorSpace = THREE.NoColorSpace;
    this.nodeAxis.needsUpdate = true;

    // Two single-output targets instead of one 2-attachment MRT: MRT left the main draw's
    // framebuffer state dirty on some drivers (a GL_INVALID_OPERATION on an unrelated draw).
    // Each pass is ~150k texels, so two passes are still negligible.
    const make = (name: string): THREE.WebGLRenderTarget => {
      const rt = new THREE.WebGLRenderTarget(this.width, this.rowsPerCopy * this.copies, {
        type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
        depthBuffer: false, stencilBuffer: false
      });
      rt.texture.name = name;
      rt.texture.colorSpace = THREE.NoColorSpace;
      return rt;
    };
    this.targetQ = make('windPoseQ');
    this.targetT = make('windPoseT');

    this.uniforms = {
      uRest: { value: this.rest }, uCount: { value: axes.count }, uRowsPerCopy: { value: this.rowsPerCopy },
      uWhich: { value: 0 },
      uTime: { value: 0 }, uSpeed: { value: 0 }, uGust: { value: 0 },
      uWindDir: { value: new THREE.Vector2(0, 1) },
      uGain: { value: new THREE.Vector4(...cfg.gain) },
      uFreq: { value: new THREE.Vector4(...cfg.freq) }
    };
    this.material = new THREE.RawShaderMaterial({
      name: 'veg.windPose', glslVersion: THREE.GLSL3,
      vertexShader: vertSrc, fragmentShader: fragSrc,
      uniforms: this.uniforms, depthTest: false, depthWrite: false
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.quad.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.name = 'windPose'; // PT.9a: GPU timer label
    this.scene.add(this.quad);
    this.camera = new THREE.Camera();
    // Touch a float target at construction so a compile/link failure surfaces here, not mid-frame.
    void renderer.capabilities.isWebGL2;
  }

  /** Render all (axis, copy) texels for this frame. Two tiny single-output passes. */
  update(renderer: THREE.WebGLRenderer, frame: WindFrame): void {
    const u = this.uniforms;
    u.uTime.value = frame.time;
    u.uSpeed.value = frame.speedMps;
    u.uGust.value = frame.gust;
    (u.uWindDir.value as THREE.Vector2).set(frame.dirX, frame.dirZ);
    const oldTarget = renderer.getRenderTarget();
    const oldAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    u.uWhich.value = 0;
    renderer.setRenderTarget(this.targetQ);
    renderer.render(this.scene, this.camera);
    u.uWhich.value = 1;
    renderer.setRenderTarget(this.targetT);
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(oldTarget);
    renderer.autoClear = oldAutoClear;
  }

  textures(): WindPoseTextures {
    return { q: this.targetQ.texture, t: this.targetT.texture, nodeAxis: this.nodeAxis,
      width: this.width, copies: this.copies, rowsPerCopy: this.rowsPerCopy };
  }

  dispose(): void {
    this.rest.dispose();
    this.nodeAxis.dispose();
    this.targetQ.dispose();
    this.targetT.dispose();
    this.material.dispose();
    this.quad.geometry.dispose();
  }
}

/** Which phase copy a tree uses - seeded from its ground position, so neighbours differ. */
export function poseRow(x: number, z: number, copies: number): number {
  const h = Math.abs(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453);
  return Math.floor((h - Math.floor(h)) * copies) % copies;
}
