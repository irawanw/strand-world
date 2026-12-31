/* diagD2Main.ts - D2: ortho-render the L0 mesh along each atlas frame direction at frame
 * resolution and IoU it against that frame's atlas alpha. If IoU < 0.97 the bake is wrong;
 * if >= 0.97 but the march disagrees, the bug is in march/interp. Publishes window.__D2.
 */
import * as THREE from 'three';
import { loadPack } from '../render/veg/pack/packLoader';
import { frameDir, frameBasis } from '../render/veg/pack/hemiOct';
import { oakAtlasSource } from '../render/veg/pack/buildOakPack';

const W = 320, N = 8, R = 4.0;
const result: { done: boolean; error?: string; frames?: unknown[]; crops?: Record<string, string>; sunMask?: string; sunCov?: string } = { done: false };
(window as unknown as Record<string, unknown>).__D2 = result;

function iou(a: Uint8Array, b: Uint8Array): number {
  let inter = 0, uni = 0;
  for (let i = 0; i < a.length; i++) { if (a[i] || b[i]) { uni++; if (a[i] && b[i]) inter++; } }
  return uni ? inter / uni : 1;
}
function softIou(a: Float32Array, b: Float32Array): number {
  let inter = 0, uni = 0;
  for (let i = 0; i < a.length; i++) { inter += Math.min(a[i]!, b[i]!); uni += Math.max(a[i]!, b[i]!); }
  return uni ? inter / uni : 1;
}
function flipRows(src: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(src.length), row = w * 4;
  for (let y = 0; y < h; y++) out.set(src.subarray((h - 1 - y) * row, (h - y) * row), y * row);
  return out;
}

async function main(): Promise<void> {
  const pack = await loadPack(`${import.meta.env.BASE_URL}packs`, 'oak', 0);
  // Same geometry as the near-mesh reference: L0 wood + pack leaf quads at real sizes.
  const group = new THREE.Group(), white = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  group.add(new THREE.Mesh(pack.wood, white));
  const L = pack.leaves, n = L.count;
  if (n > 0) {
    const blade = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), white, n);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      p.set(L.pos[i * 3]!, L.pos[i * 3 + 1]!, L.pos[i * 3 + 2]!);
      q.set(L.quat[i * 4]!, L.quat[i * 4 + 1]!, L.quat[i * 4 + 2]!, L.quat[i * 4 + 3]!);
      const sz = L.data[i * 4]! * 0.15; s.set(sz, sz, sz);
      m.compose(p, q, s); blade.setMatrixAt(i, m);
    }
    blade.instanceMatrix.needsUpdate = true; blade.frustumCulled = false; group.add(blade);
  }
  const bb = pack.meta.bounds;
  const bcx = (bb[0]! + bb[3]!) * 0.5, bcy = (bb[1]! + bb[4]!) * 0.5, bcz = (bb[2]! + bb[5]!) * 0.5;
  group.position.set(-bcx, R * 0.9 - bcy, -bcz);
  const scene = new THREE.Scene(); scene.add(group);

  const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
  renderer.setSize(W, W); renderer.setPixelRatio(1);
  const rt = new THREE.WebGLRenderTarget(W, W, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, samples: 4 });

  // Atlas PNG -> canvas for alpha extraction.
  const img = await createImageBitmap(await (await fetch(`${import.meta.env.BASE_URL}packs/${pack.meta.atlas.url}`)).blob());
  const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height;
  const ctx = cv.getContext('2d')!; ctx.drawImage(img, 0, 0);

  const out: unknown[] = [], crops: Record<string, string> = {};
  let sunMesh: Uint8Array | null = null, sunCov: Float32Array | null = null;
  const centre = new THREE.Vector3(0, R * 0.9, 0), dist = R * 1.05;
  const SUNQ = new URLSearchParams(location.search).get('sun') === '1';
  for (const k of (SUNQ ? [7] : [0, 5, 7, 9, 18, 21, 27, 36, 45, 54, 63])) {
    const gx = k % N, gy = Math.floor(k / N);
    const f = SUNQ ? new THREE.Vector3(0.4, 0.8, -0.45).normalize() : frameDir(gx, gy, N), { u } = frameBasis(f);
    const cam = new THREE.OrthographicCamera(-R * 1.05, R * 1.05, R * 1.05, -R * 1.05, 0.01, dist + R * 1.5);
    cam.position.copy(centre).addScaledVector(f, dist);
    cam.up.copy(u); cam.lookAt(centre); cam.updateMatrixWorld();
    renderer.setRenderTarget(rt); renderer.setClearColor(0x000000, 0); renderer.clear();
    renderer.render(scene, cam);
    const px = new Uint8Array(W * W * 4);
    renderer.readRenderTargetPixels(rt, 0, 0, W, W, px);
    renderer.setRenderTarget(null);
    const meshM = new Uint8Array(W * W), meshCov = new Float32Array(W * W);
    const flipped = flipRows(px, W, W);
    for (let i = 0; i < meshM.length; i++) {
      meshCov[i] = flipped[i * 4]! / 255; // white material: red = MSAA coverage
      meshM[i] = meshCov[i]! > 0.5 ? 1 : 0;
    }
    const ax = gx * W, ay = (N - 1 - gy) * W; // PNG is top-down; bake scissor gy counted from bottom
    const apx = ctx.getImageData(ax, ay, W, W).data;
    const atlasM = new Uint8Array(W * W), atlasCov = new Float32Array(W * W);
    for (let i = 0; i < atlasM.length; i++) { atlasCov[i] = apx[i * 4 + 3]! / 255; atlasM[i] = atlasCov[i]! > 0.5 ? 1 : 0; }
    out.push({ k, gx, gy, iou: iou(meshM, atlasM), soft: softIou(meshCov, atlasCov),
      meshPx: meshM.reduce((a, b) => a + b, 0), atlasPx: atlasM.reduce((a, b) => a + b, 0) });
    if (k === 7 || k === 9) crops['k' + k] = canvasOf(meshM, atlasM);
    if (SUNQ && k === 7) { sunMesh = meshM.slice(); sunCov = meshCov.slice(); }
  }
  // Decisive B1 test: render the EXACT bake-source geometry with the same ortho camera.
  const src = oakAtlasSource(7, 6);
  const g2 = src.geometry.clone(); g2.computeBoundingBox();
  const c2 = g2.boundingBox!.getCenter(new THREE.Vector3());
  g2.translate(-c2.x, R * 0.9 - c2.y, -c2.z);
  const scene2 = new THREE.Scene();
  scene2.add(new THREE.Mesh(g2, new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide })));
  const f7 = frameDir(7, 0, N), u7 = frameBasis(f7).u;
  const c7 = new THREE.OrthographicCamera(-R * 1.05, R * 1.05, R * 1.05, -R * 1.05, 0.01, dist + R * 1.5);
  c7.position.copy(centre).addScaledVector(f7, dist); c7.up.copy(u7); c7.lookAt(centre); c7.updateMatrixWorld();
  renderer.setRenderTarget(rt); renderer.setClearColor(0x000000, 0); renderer.clear(); renderer.render(scene2, c7);
  const px2 = new Uint8Array(W * W * 4);
  renderer.readRenderTargetPixels(rt, 0, 0, W, W, px2);
  renderer.setRenderTarget(null);
  const f2 = flipRows(px2, W, W), bsrc = new Uint8Array(W * W);
  for (let i = 0; i < bsrc.length; i++) bsrc[i] = f2[i * 4]! > 128 ? 1 : 0;
  console.info('[D2] bakeSourcePx', bsrc.reduce((a, b) => a + b, 0), 'bboxCentre', c2.toArray());
  crops.bakeSource = canvasOf(bsrc, new Uint8Array(W * W));
  if (sunMesh) {
    const mc = document.createElement('canvas'); mc.width = W; mc.height = W;
    const x2 = mc.getContext('2d')!, im2 = x2.createImageData(W, W);
    for (let i = 0; i < W * W; i++) { const v = sunMesh[i] ? 255 : 0; im2.data[i*4]=v; im2.data[i*4+1]=v; im2.data[i*4+2]=v; im2.data[i*4+3]=255; }
    x2.putImageData(im2, 0, 0);
    result.sunMask = mc.toDataURL('image/png').split(',')[1] ?? '';
  }
  if (sunCov) {
    const cc = document.createElement('canvas'); cc.width = W; cc.height = W;
    const x3 = cc.getContext('2d')!, im3 = x3.createImageData(W, W);
    for (let i = 0; i < W * W; i++) { const v = Math.round(sunCov[i]! * 255); im3.data[i*4]=v; im3.data[i*4+1]=v; im3.data[i*4+2]=v; im3.data[i*4+3]=255; }
    x3.putImageData(im3, 0, 0);
    result.sunCov = cc.toDataURL('image/png').split(',')[1] ?? '';
  }
  Object.assign(result, { done: true, frames: out, crops, bakeSourcePx: bsrc.reduce((a, b) => a + b, 0) });
}
function canvasOf(a: Uint8Array, b: Uint8Array): string {
  const c = document.createElement('canvas'); c.width = W * 2; c.height = W;
  const x = c.getContext('2d')!; const A = x.createImageData(W, W), B = x.createImageData(W, W);
  for (let i = 0; i < a.length; i++) { const v = a[i] ? 255 : 0; for (let k = 0; k < 4; k++) A.data[i * 4 + k] = k === 3 ? 255 : v; }
  for (let i = 0; i < b.length; i++) { const v = b[i] ? 255 : 0; for (let k = 0; k < 4; k++) B.data[i * 4 + k] = k === 3 ? 255 : v; }
  x.putImageData(A, 0, 0); x.putImageData(B, W, 0);
  return c.toDataURL('image/png').split(',')[1]!;
}
main().catch((e) => Object.assign(result, { done: true, error: String((e as Error)?.stack || e).slice(0, 600) }));
