/* depthProbeSystem.ts — R4 spike (playbook §7), no visuals. Proves the three<->compute bridge:
 * three rasterises its scene (plus a plane at a known distance) into a RenderTarget with a
 * DepthTexture; our own compute reads that depth via gpuTextureOf and writes linear ray distance
 * into a StorageTexture; a centre-texel readback checks t == known distance ± 1%.
 * Inputs: renderer/scene/camera. Outputs: window.__RT4 = { centreT, knownT, pass } + console line.
 * Invariants: our queue submit happens AFTER three's render (same device queue, so ordered); we
 * never read a three texture inside an encoder three is still recording. Gate: ?rt=1 only.
 * How to change safely: keep the WGSL Params layout in depthToT.wgsl and packParams() in lockstep. */
import { pageSearch } from '../../core/pageSearch';
import * as THREE from 'three';
import { StorageTexture } from 'three/webgpu';
import type { WebGPURenderer } from 'three/webgpu';
import type { System } from '../../app/systems';
import { gpuDeviceOf, gpuTextureOf } from './gpuTextureOf';
import depthToTSrc from './shaders/depthToT.wgsl?raw';

const KNOWN_T = 5; // metres, test plane straight ahead of the camera

interface Spike {
  renderer: WebGPURenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera;
  rt: THREE.RenderTarget; outTex: StorageTexture; box: THREE.Mesh;
  probe: { centreT: number; expectedT: number; knownT: number; pass: boolean; plate: string };
  W: number; H: number; logged: boolean; busy: boolean; plateMode: boolean; plateBusy: boolean;
  plateBuf: GPUBuffer | null; colorGpu: GPUTexture | null;
  pipe: GPUComputePipeline | null; bind: GPUBindGroup | null;
  depthGpu: GPUTexture | null; outGpu: GPUTexture | null;
  paramsBuf: GPUBuffer | null; readBuf: GPUBuffer | null;
  fwd: THREE.Vector3; dbuf: THREE.Vector2; quat: THREE.Quaternion; projInv: THREE.Matrix4;
}

/** Build GPU objects once three has uploaded the RT depth + storage textures. */
function build(s: Spike, device: GPUDevice): void {
  // three creates backend texture objects lazily; force them before gpuTextureOf().
  s.renderer.initRenderTarget(s.rt);
  s.renderer.initTexture(s.outTex);
  const mod = device.createShaderModule({ code: depthToTSrc });
  s.pipe = device.createComputePipeline({ layout: 'auto', compute: { module: mod, entryPoint: 'main' } });
  s.paramsBuf = device.createBuffer({ size: 112, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  s.readBuf = device.createBuffer({ size: 256, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  s.depthGpu = gpuTextureOf(s.renderer, s.rt.depthTexture!);
  s.colorGpu = gpuTextureOf(s.renderer, s.rt.texture);
  s.outGpu = gpuTextureOf(s.renderer, s.outTex);
  if (s.plateMode) s.plateBuf = device.createBuffer({
    size: s.W * s.H * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ
  });
  s.bind = device.createBindGroup({ layout: s.pipe.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: s.paramsBuf } },
    { binding: 1, resource: s.depthGpu.createView() },
    { binding: 2, resource: s.outGpu.createView() }
  ]});
  s.W = Math.floor(s.dbuf.x); s.H = Math.floor(s.dbuf.y);
}

/** invViewProj + camera + near/far into the WGSL Params layout (112 B). */
function packParams(s: Spike): Float32Array<ArrayBuffer> {
  const prm = new Float32Array(new ArrayBuffer(112));
  const viewProj = new THREE.Matrix4().multiplyMatrices(s.camera.projectionMatrix, s.camera.matrixWorldInverse);
  s.projInv.copy(viewProj).invert();
  prm.set(s.projInv.elements, 0);
  prm.set([s.camera.position.x, s.camera.position.y, s.camera.position.z, s.camera.near], 16);
  prm.set([s.fwd.x, s.fwd.y, s.fwd.z, s.camera.far], 20);
  const u32 = new Uint32Array(prm.buffer);
  u32[24] = s.W; u32[25] = s.H;
  return prm;
}

/** Expected centre-pixel t of the plane FRONT face, using three's exact projection (TAA jitter
 *  included) and the same WebGPU depth->viewZ formula as depthToT.wgsl. */
function expectedT(s: Spike): number {
  const m = new THREE.Matrix4().multiplyMatrices(s.camera.projectionMatrix, s.camera.matrixWorldInverse);
  const v = new THREE.Vector4(s.box.position.x, s.box.position.y, s.box.position.z, 1).applyMatrix4(m);
  const d = v.z / v.w;
  const near = s.camera.near, far = s.camera.far;
  return near * far / (far - d * (far - near));
}

/** Map the readback and publish the ±1 % check to window.__RT4 and the console. */
function publish(s: Spike, t: number): void {
  const expect = expectedT(s);
  s.probe.centreT = t;
  s.probe.expectedT = expect;
  s.probe.pass = Math.abs(t - expect) <= 0.01 * expect;
  if (!s.logged) {
    console.log(`[RT4] centre t=${t.toFixed(3)} m, expected ${expect.toFixed(3)} m -> ${s.probe.pass ? 'PASS' : 'FAIL'}`);
    s.logged = true;
  }
  s.busy = false;
}

/** One raw submit: compute depth->t, copy the centre texel, map it asynchronously. */
function dispatch(s: Spike, device: GPUDevice): void {
  if (!s.pipe || !s.bind || !s.paramsBuf || !s.readBuf) return;
  device.queue.writeBuffer(s.paramsBuf, 0, packParams(s));
  const enc = device.createCommandEncoder();
  const cp = enc.beginComputePass();
  cp.setPipeline(s.pipe); cp.setBindGroup(0, s.bind);
  cp.dispatchWorkgroups(Math.ceil(s.W / 8), Math.ceil(s.H / 8));
  cp.end();
  enc.copyTextureToBuffer(
    { texture: s.outGpu!, origin: { x: Math.floor(s.W / 2), y: Math.floor(s.H / 2) } },
    { buffer: s.readBuf, bytesPerRow: 256 },
    { width: 1, height: 1 }
  );
  device.queue.submit([enc.finish()]);
  s.busy = true;
  void s.readBuf.mapAsync(GPUMapMode.READ).then(() => {
    const t = new Float32Array(s.readBuf!.getMappedRange().slice(0, 4))[0] ?? 0;
    s.readBuf!.unmap();
    publish(s, t);
  }).catch(() => { s.busy = false; });
}

/** A changed drawing buffer invalidates every GPU object. */
function resize(s: Spike, w: number, h: number): void {
  if (w === s.W && h === s.H) return;
  s.rt.setSize(w, h); s.outTex.image = { width: w, height: h };
  s.W = 0; s.H = 0; s.pipe = null; s.bind = null; s.depthGpu = null; s.outGpu = null;
  s.paramsBuf = null; s.readBuf = null; s.plateBuf = null; s.colorGpu = null;
}

/** Copy the PRESENTED canvas texture into a PNG data URL - what the USER sees (tone mapped,
 *  sRGB encoded), not the raw linear HDR RT. Called in a microtask AFTER the frame's main draw
 *  has submitted, and three configures the canvas with COPY_SRC. */
function readPlate(s: Spike): void {
  if (!s.plateMode || s.plateBusy || !s.plateBuf) return;
  const be = s.renderer.backend as unknown as {
    context: GPUCanvasContext;
    utils: { getPreferredCanvasFormat(): GPUTextureFormat };
  };
  const canvasTex = be.context.getCurrentTexture();
  const w = canvasTex.width, h = canvasTex.height;
  const bgra = be.utils.getPreferredCanvasFormat().startsWith('bgra');
  const device = gpuDeviceOf(s.renderer);
  const bpr = Math.ceil(w * 4 / 256) * 256;
  if (s.plateBuf.size < bpr * h) {
    s.plateBuf.destroy();
    s.plateBuf = device.createBuffer({ size: bpr * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  }
  const enc = device.createCommandEncoder();
  enc.copyTextureToBuffer({ texture: canvasTex }, { buffer: s.plateBuf, bytesPerRow: bpr },
    { width: w, height: h });
  device.queue.submit([enc.finish()]);
  s.plateBusy = true;
  void s.plateBuf.mapAsync(GPUMapMode.READ).then(() => {
    const raw = new Uint8Array(s.plateBuf!.getMappedRange());
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d')!;
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      const row = raw.subarray(y * bpr, y * bpr + w * 4);
      if (bgra) for (let x = 0; x < w; x++) {
        const o = x * 4, d = y * w * 4 + o;
        img.data[d] = row[o + 2]!; img.data[d + 1] = row[o + 1]!;
        img.data[d + 2] = row[o]!; img.data[d + 3] = row[o + 3]!;
      } else img.data.set(row, y * w * 4);
    }
    ctx.putImageData(img, 0, 0);
    s.probe.plate = cv.toDataURL('image/png');
    s.plateBuf!.unmap(); s.plateBusy = false;
  }).catch(() => { s.plateBusy = false; });
}

/** three renders the scene (with the test plane) to the depth RT; our compute reads it after. */
function renderFrame(s: Spike): void {
  s.renderer.getDrawingBufferSize(s.dbuf);
  const w = Math.max(1, Math.floor(s.dbuf.x)), h = Math.max(1, Math.floor(s.dbuf.y));
  resize(s, w, h);
  s.camera.getWorldDirection(s.fwd);
  s.camera.getWorldQuaternion(s.quat);
  s.box.quaternion.copy(s.quat); // front face exactly SZ/2 along the view axis
  s.camera.localToWorld(s.box.position.set(0, 0, -KNOWN_T));
  if (!s.logged) console.log('[RT4] camera', s.camera.position.toArray().map(v => v.toFixed(1)).join(','),
    '-> box', s.box.position.toArray().map(v => v.toFixed(1)).join(','));
  s.box.visible = !s.logged; // keep the probe plane out of published plates
  s.renderer.setRenderTarget(s.rt);
  const prevCamName = s.camera.name; s.camera.name = 'depthProbe'; // PT.9a: GPU timer label
  s.renderer.render(s.scene, s.camera);
  s.camera.name = prevCamName;
  s.renderer.setRenderTarget(null);
  s.box.visible = false;
  if (s.busy || s.readBuf?.mapState === 'pending') return;
  try {
    const device = gpuDeviceOf(s.renderer);
    if (s.W === 0) build(s, device);
    dispatch(s, device);
    if (s.plateMode) queueMicrotask(() => readPlate(s)); // after the frame's main draw submits
  } catch (e) {
    console.warn('[RT4] spike not ready yet:', String(e).slice(0, 160));
  }
}

export function createRtDepthProbe(
  renderer: WebGPURenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera
): System {
  const rt = new THREE.RenderTarget(1, 1, { depthBuffer: true });
  rt.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
  rt.depthTexture!.minFilter = THREE.NearestFilter;
  rt.depthTexture!.magFilter = THREE.NearestFilter;
  const outTex = new StorageTexture(1, 1);
  outTex.format = THREE.RedFormat; // three maps RedFormat+FloatType -> r32float (matches the WGSL binding)
  outTex.type = THREE.FloatType;
  outTex.minFilter = THREE.NearestFilter;
  outTex.magFilter = THREE.NearestFilter;
  outTex.generateMipmaps = false; // storage texture views must expose exactly one mip level
  const box = new THREE.Mesh(new THREE.PlaneGeometry(2, 2),
    new THREE.MeshBasicMaterial({ color: 0xff00ff, side: THREE.DoubleSide }));
  box.visible = false;
  scene.add(box);
  const probe = { centreT: 0, expectedT: 0, knownT: KNOWN_T, pass: false, plate: '' };
  const plateMode = new URLSearchParams(pageSearch()).get('plate') === '1';
  (window as unknown as Record<string, unknown>).__RT4 = probe;
  const s: Spike = { renderer, scene, camera, rt, outTex, box, probe,
    W: 0, H: 0, logged: false, busy: false, plateMode, plateBusy: false, plateBuf: null, colorGpu: null,
    pipe: null, bind: null, depthGpu: null, outGpu: null,
    paramsBuf: null, readBuf: null, fwd: new THREE.Vector3(), dbuf: new THREE.Vector2(),
    quat: new THREE.Quaternion(), projInv: new THREE.Matrix4() };
  return {
    name: 'rt-depth-probe',
    update(): void { /* the camera rig drives pose; nothing CPU-side */ },
    render(): void { renderFrame(s); },
    dispose(): void {
      box.geometry.dispose(); (box.material as THREE.Material).dispose(); scene.remove(box);
      rt.dispose(); outTex.dispose(); s.paramsBuf?.destroy(); s.readBuf?.destroy(); s.plateBuf?.destroy();
    }
  };
}
