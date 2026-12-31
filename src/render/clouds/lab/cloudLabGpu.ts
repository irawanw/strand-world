/* cloudLabGpu.ts - raw WebGL2 passes for the Cloud Lab volumetric cloud layer.
 * Purpose: own the 3D volume textures (noise cells, seeded form, density field,
 * light cache) and the three full-screen programs (field bake, light bake,
 * equirect layer trace) ported from Cloud Lab engine/index.mjs
 * (https://github.com/lovisdotio/cloud-lab, MIT, Copyright (c) 2026 Lovis Odin;
 * commit ca81df11147cdfc32b9a65cac83fc8c7dc6e5ba3). Runs on STRAND's existing
 * WebGL2 context between systems and the main draw; the caller resets three's
 * cached GL state after.
 * Inputs: the WebGL2 context, the 96-cube noise tile, form bytes and per-frame
 * light/camera/sky uniforms; the trace result goes into a three RenderTarget's
 * framebuffer (HalfFloat RGBA: premultiplied cloud radiance, transmittance).
 * Outputs: mutates the supplied framebuffer; nothing is left bound after calls.
 * trace() honours p.rowStart/p.rowCount with a scissor band and clears only on
 * a full-map trace. Invariants: programs compile with the same GLSL the Cloud
 * Lab engine ships (volume + bake + adapted layer); 3D volumes use mipmaps
 * because scatter() samples `field` and `lighting` at explicit LODs. All GPU
 * resources are freed in dispose(); a second renderer boot must not leak them.
 * How to change safely: keep update/draw in one place; the caller owns the
 * model-space origin and the shared U slot. Raw GL state is restored by the
 * caller's renderer.resetState() after the last call of the frame. */
import volumeSrc from '../../../shaders/cloudlab/volume.glsl?raw';
import bakeSrc from '../../../shaders/cloudlab/bake.glsl?raw';
import layerSrc from '../../../shaders/cloudlab/layer.glsl?raw';
import skySrc from '../../../shaders/lib/sky.glsl?raw';
import {
  CLOUD_LAB_CELLS_SIZE,
  CLOUD_LAB_FIELD_SIZE,
  CLOUD_LAB_FORM_GRID,
  CLOUD_LAB_LIGHT_SIZE,
} from './cloudLabCatalog';

const HEADER = '#version 300 es\n';
const VERT = `${HEADER}void main(){gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);}`;

type UniformValue = number | number[] | Float32Array;
type UniformMap = Map<string, { loc: WebGLUniformLocation; type: number }>;

interface GpuProgram {
  prog: WebGLProgram;
  uniforms: UniformMap;
}

export interface CloudLabCommon {
  span: [number, number, number];
  center: number;
  offset: [number, number, number];
  sun: [number, number, number];
  extinction: number;
  erosion: number;
  kind: number;
}

export interface CloudLabTrace extends CloudLabCommon {
  width: number;
  height: number;
  /** Equirect rows to trace in this call; a full map is 0..height. */
  rowStart: number;
  rowCount: number;
  eye: [number, number, number];
  astroSun: [number, number, number];
  direct: [number, number, number];
  sky: [number, number, number];
  bounce: [number, number, number];
  skyParams: [number, number, number, number];
  skyTune: [number, number, number, number];
  skyMoon: number;
  seconds: number;
  scattering: number;
  haze: number;
  quality: number;
  flow: [number, number, number];
}

export interface CloudLabGpu {
  setForm(data: Uint8Array): void;
  bakeField(common: CloudLabCommon): void;
  bakeLight(common: CloudLabCommon): void;
  trace(p: CloudLabTrace, framebuffer: WebGLFramebuffer): void;
  dispose(): void;
}

function compileShader(gl: WebGL2RenderingContext, type: number, src: string, label: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error(`[cloudLab] ${label}: could not create shader`);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh) ?? 'unknown compile error';
    gl.deleteShader(sh);
    throw new Error(`[cloudLab] ${label}: ${log}`);
  }
  return sh;
}

function compileProgram(
  gl: WebGL2RenderingContext,
  fragSrc: string,
  label: string
): GpuProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, VERT, `${label} vertex`);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc, `${label} fragment`);
  const prog = gl.createProgram();
  if (!prog) throw new Error(`[cloudLab] ${label}: could not create program`);
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) ?? 'unknown link error';
    gl.deleteProgram(prog);
    throw new Error(`[cloudLab] ${label}: ${log}`);
  }
  const uniforms: UniformMap = new Map();
  const count = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS) as number;
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(prog, i);
    if (!info) continue;
    const loc = gl.getUniformLocation(prog, info.name);
    if (loc) uniforms.set(info.name, { loc, type: info.type });
  }
  return { prog, uniforms };
}

function setUniforms(
  gl: WebGL2RenderingContext,
  program: GpuProgram,
  values: Record<string, UniformValue>
): void {
  for (const name of Object.keys(values)) {
    const u = program.uniforms.get(name);
    if (!u) continue;
    const v = values[name];
    if (v === undefined) continue;
    switch (u.type) {
      case gl.FLOAT:
        gl.uniform1f(u.loc, v as number);
        break;
      case gl.FLOAT_VEC2:
        gl.uniform2fv(u.loc, v as number[] | Float32Array);
        break;
      case gl.FLOAT_VEC3:
        gl.uniform3fv(u.loc, v as number[] | Float32Array);
        break;
      case gl.FLOAT_VEC4:
        gl.uniform4fv(u.loc, v as number[] | Float32Array);
        break;
      default:
        gl.uniform1i(u.loc, v as number);
        break;
    }
  }
}

function create3DTexture(
  gl: WebGL2RenderingContext,
  size: readonly [number, number, number],
  levels: number,
  format: 'rgba' | 'r8',
  wrap: 'repeat' | 'clamp' | 'mirror-xz'
): WebGLTexture {
  const tex = gl.createTexture();
  if (!tex) throw new Error('[cloudLab] could not create 3D texture');
  const [w, h, d] = size;
  const internal = format === 'rgba' ? gl.RGBA8 : gl.R8;
  gl.bindTexture(gl.TEXTURE_3D, tex);
  gl.texStorage3D(gl.TEXTURE_3D, levels, internal, w, h, d);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  const wrapS = wrap === 'repeat' ? gl.REPEAT : wrap === 'mirror-xz' ? gl.MIRRORED_REPEAT : gl.CLAMP_TO_EDGE;
  const wrapT = wrap === 'repeat' ? gl.REPEAT : gl.CLAMP_TO_EDGE;
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, wrapS);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, wrapT);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, wrapS);
  return tex;
}

function setXZWrap(gl: WebGL2RenderingContext, tex: WebGLTexture, mirror: boolean): void {
  gl.bindTexture(gl.TEXTURE_3D, tex);
  const mode = mirror ? gl.MIRRORED_REPEAT : gl.CLAMP_TO_EDGE;
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, mode);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, mode);
}

function levelsFor(size: readonly [number, number, number]): number {
  return 1 + Math.floor(Math.log2(Math.max(size[0], size[1], size[2])));
}

function commonValues(p: CloudLabCommon): Record<string, UniformValue> {
  return {
    span: [...p.span],
    origin: [0, p.center, 0],
    offset: [...p.offset],
    sun: [...p.sun],
    extinction: p.extinction,
    erosion: p.erosion,
    kind: p.kind,
  };
}

/** Full-screen triangle draw with depth/blend/cull off. */
function baseGlState(gl: WebGL2RenderingContext): void {
  gl.disable(gl.DEPTH_TEST);
  gl.disable(gl.BLEND);
  gl.disable(gl.CULL_FACE);
  gl.disable(gl.SCISSOR_TEST);
  gl.disable(gl.DITHER);
  gl.colorMask(true, true, true, true);
}

class CloudLabGpuDevice implements CloudLabGpu {
  private readonly gl: WebGL2RenderingContext;
  private readonly fieldProgram: GpuProgram;
  private readonly lightProgram: GpuProgram;
  private readonly traceProgram: GpuProgram;
  private readonly cellsTex: WebGLTexture;
  private readonly formTex: WebGLTexture;
  private readonly fieldTex: WebGLTexture;
  private readonly lightTex: WebGLTexture;
  private readonly bakeFbo: WebGLFramebuffer;
  private readonly vao: WebGLVertexArrayObject;

  constructor(gl: WebGL2RenderingContext, cells: Uint8Array) {
    if (cells.length !== CLOUD_LAB_CELLS_SIZE ** 3 * 4) {
      throw new Error(`[cloudLab] noise tile is ${cells.length} bytes, expected ${CLOUD_LAB_CELLS_SIZE ** 3 * 4}`);
    }
    this.gl = gl;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    this.fieldProgram = compileProgram(gl, `${HEADER}#define BUILD_FIELD\n${volumeSrc}${bakeSrc}`, 'field bake');
    this.lightProgram = compileProgram(gl, `${HEADER}${volumeSrc}${bakeSrc}`, 'light bake');
    this.traceProgram = compileProgram(gl, `${HEADER}${volumeSrc}${skySrc}${layerSrc}`, 'layer trace');
    this.cellsTex = create3DTexture(gl, [CLOUD_LAB_CELLS_SIZE, CLOUD_LAB_CELLS_SIZE, CLOUD_LAB_CELLS_SIZE], 1, 'rgba', 'repeat');
    gl.texSubImage3D(
      gl.TEXTURE_3D, 0, 0, 0, 0, CLOUD_LAB_CELLS_SIZE, CLOUD_LAB_CELLS_SIZE, CLOUD_LAB_CELLS_SIZE,
      gl.RGBA, gl.UNSIGNED_BYTE, cells
    );
    this.formTex = create3DTexture(gl, CLOUD_LAB_FORM_GRID, 1, 'r8', 'clamp');
    this.fieldTex = create3DTexture(gl, CLOUD_LAB_FIELD_SIZE, levelsFor(CLOUD_LAB_FIELD_SIZE), 'rgba', 'clamp');
    this.lightTex = create3DTexture(gl, CLOUD_LAB_LIGHT_SIZE, levelsFor(CLOUD_LAB_LIGHT_SIZE), 'rgba', 'clamp');
    const bakeFbo = gl.createFramebuffer();
    const vao = gl.createVertexArray();
    if (!bakeFbo || !vao) throw new Error('[cloudLab] could not create framebuffer/VAO');
    this.bakeFbo = bakeFbo;
    this.vao = vao;
  }

  setForm(data: Uint8Array): void {
    const { gl, formTex } = this;
    const [w, h, d] = CLOUD_LAB_FORM_GRID;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.bindTexture(gl.TEXTURE_3D, formTex);
    gl.texSubImage3D(gl.TEXTURE_3D, 0, 0, 0, 0, w, h, d, gl.RED, gl.UNSIGNED_BYTE, data);
    gl.bindTexture(gl.TEXTURE_3D, null);
  }

  bakeField(common: CloudLabCommon): void {
    this.bake(this.fieldProgram, this.fieldTex, CLOUD_LAB_FIELD_SIZE, common);
  }

  bakeLight(common: CloudLabCommon): void {
    this.bake(this.lightProgram, this.lightTex, CLOUD_LAB_LIGHT_SIZE, common);
  }

  trace(p: CloudLabTrace, framebuffer: WebGLFramebuffer): void {
    const { gl } = this;
    const rowStart = Math.max(0, Math.min(p.height, Math.floor(p.rowStart)));
    const rowCount = Math.min(p.height - rowStart, Math.max(0, Math.ceil(p.rowCount)));
    if (rowCount <= 0) return;
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    gl.viewport(0, 0, p.width, p.height);
    baseGlState(gl);
    if (rowStart === 0 && rowCount === p.height) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    } else {
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0, rowStart, p.width, rowCount);
    }
    gl.useProgram(this.traceProgram.prog);
    this.bindAll3D();
    setUniforms(gl, this.traceProgram, {
      ...commonValues(p),
      cells: 0,
      form: 1,
      field: 2,
      lighting: 3,
      resolution: [p.width, p.height],
      eye: [...p.eye],
      astroSun: [...p.astroSun],
      direct: [...p.direct],
      sky: [...p.sky],
      bounce: [...p.bounce],
      uSkyParams: [...p.skyParams],
      uSkyTune: [...p.skyTune],
      uSkyMoon: p.skyMoon,
      seconds: p.seconds,
      scattering: p.scattering,
      haze: p.haze,
      quality: p.quality,
      flow: [...p.flow],
    });
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  dispose(): void {
    const { gl } = this;
    gl.deleteProgram(this.fieldProgram.prog);
    gl.deleteProgram(this.lightProgram.prog);
    gl.deleteProgram(this.traceProgram.prog);
    gl.deleteTexture(this.cellsTex);
    gl.deleteTexture(this.formTex);
    gl.deleteTexture(this.fieldTex);
    gl.deleteTexture(this.lightTex);
    gl.deleteFramebuffer(this.bakeFbo);
    gl.deleteVertexArray(this.vao);
  }

  private bindAll3D(): void {
    const { gl } = this;
    const texs: [number, WebGLTexture][] = [
      [0, this.cellsTex],
      [1, this.formTex],
      [2, this.fieldTex],
      [3, this.lightTex],
    ];
    for (const [unit, tex] of texs) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_3D, tex);
    }
  }

  private bake(
    program: GpuProgram,
    targetTex: WebGLTexture,
    size: readonly [number, number, number],
    common: CloudLabCommon
  ): void {
    const { gl } = this;
    const [w, h, d] = size;
    setXZWrap(gl, targetTex, common.kind === 5 || common.kind === 7);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.bakeFbo);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2, gl.COLOR_ATTACHMENT3]);
    gl.viewport(0, 0, w, h);
    baseGlState(gl);
    gl.useProgram(program.prog);
    this.bindAll3D();
    setUniforms(gl, program, {
      ...commonValues(common),
      cells: 0,
      form: 1,
      field: 2,
      lighting: 3,
      texel: [1 / w, 1 / h, 1 / d],
    });
    const slice = program.uniforms.get('slice');
    for (let z = 0; z < d; z += 4) {
      for (let i = 0; i < 4; i++) {
        gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, targetTex, 0, z + i);
      }
      if (z === 0 && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        throw new Error('[cloudLab] bake framebuffer is incomplete');
      }
      if (slice) gl.uniform1f(slice.loc, z);
      gl.bindVertexArray(this.vao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_3D, targetTex);
    gl.generateMipmap(gl.TEXTURE_3D);
  }
}

export function createCloudLabGpu(gl: WebGL2RenderingContext, cells: Uint8Array): CloudLabGpu {
  return new CloudLabGpuDevice(gl, cells);
}
