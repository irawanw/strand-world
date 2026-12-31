/* r2MatchMain.ts - X5 reference: render oak-0 L0 (wood + leaf instances) from the real pack
 * (public/packs/oak-0.bin) unlit white on black, at the SAME makeCam pose as the impostor.
 * The runner reads window.__RT.plate (base64 PNG silhouette) and computes IoU vs the impostor.
 */
import * as THREE from 'three';
import { loadPack } from '../render/veg/pack/packLoader';

const q = new URLSearchParams(location.search);
const W = 960, H = 540;
const DIST = Number(q.get('dist') || 60), ANG = Number(q.get('ang') || 0);
const PITCH = Number(q.get('pitch') || 0), CAMY = Number(q.get('camY') || 6);
const JIT = Number(q.get('jp') || 0);   // X5j: sub-pixel camera jitter (pixels)
const SS = Number(q.get('ss') || 1);    // X5j: supersample factor
const LIT = q.get('lit') === '1';       // X5: lit colour render for side-by-side
const result: Record<string, unknown> = { done: false };
(window as unknown as Record<string, unknown>).__RT = result;

async function main(): Promise<void> {
  const pack = await loadPack(`${import.meta.env.BASE_URL}packs`, 'oak', 0);
  const R = 4.0; // oak-0 atlas orthographic radius (meta.atlas / AR[0])
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(W * SS, H * SS); renderer.setClearColor(0x000000, 1);
  document.body.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const group = new THREE.Group();
  const white = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  const woodMat = LIT ? new THREE.MeshLambertMaterial({ color: 0x5a4632, side: THREE.DoubleSide }) : white;
  const leafMat = LIT ? new THREE.MeshLambertMaterial({ color: 0x3f7a24, side: THREE.DoubleSide }) : white;
  if (LIT) {
    scene.add(new THREE.AmbientLight(0xffffff, 0.55));
    const dl = new THREE.DirectionalLight(0xffffff, 0.9);
    dl.position.set(0.4, 0.8, -0.45); scene.add(dl);
  }
  group.add(new THREE.Mesh(pack.wood, woodMat));
  const L = pack.leaves, n = L.count;
  if (n > 0) {
    // Pack stores leaf size normalized to maxSize (0.15 m); a unit quad scaled by the
    // real size matches the geometry the atlas was baked from (packView's debug scale is ~3x).
    const blade = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), leafMat, n);
    const m = new THREE.Matrix4(), quat = new THREE.Quaternion(), pos = new THREE.Vector3(), sc = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      pos.set(L.pos[i * 3]!, L.pos[i * 3 + 1]!, L.pos[i * 3 + 2]!);
      quat.set(L.quat[i * 4]!, L.quat[i * 4 + 1]!, L.quat[i * 4 + 2]!, L.quat[i * 4 + 3]!);
      const s = L.data[i * 4]! * 0.15;
      sc.set(s, s, s);
      m.compose(pos, quat, sc);
      blade.setMatrixAt(i, m);
    }
    blade.instanceMatrix.needsUpdate = true;
    blade.frustumCulled = false;
    group.add(blade);
  }
  // X5e: pivot from the L0 AABB (meta.bounds), the SAME origin the bake now uses, so the
  // impostor and mesh do not sit a few pixels apart vertically.
  const bb = pack.meta.bounds;
  const bcx = (bb[0]! + bb[3]!) * 0.5, bcy = (bb[1]! + bb[4]!) * 0.5, bcz = (bb[2]! + bb[5]!) * 0.5;
  group.position.set(-bcx, R * 0.9 - bcy, -bcz);
  scene.add(group);

  const cam = new THREE.PerspectiveCamera(70, W / H, 0.1, 10000);
  cam.position.set(DIST * Math.sin(ANG), CAMY, DIST * Math.cos(ANG));
  cam.up.set(0, 1, 0);
  const cp = Math.cos(PITCH), sp = Math.sin(PITCH);
  cam.lookAt(cam.position.x - Math.sin(ANG) * cp, CAMY + sp, cam.position.z - Math.cos(ANG) * cp);
  if (JIT !== 0) cam.setViewOffset(W, H, JIT, JIT, W, H); // exact sub-pixel frustum shift
  renderer.render(scene, cam);
  let plate: string;
  if (SS > 1) {
    const small = document.createElement('canvas'); small.width = W; small.height = H;
    small.getContext('2d')!.drawImage(renderer.domElement, 0, 0, W, H);
    plate = small.toDataURL('image/png').split(',')[1]!;
  } else {
    plate = renderer.domElement.toDataURL('image/png').split(',')[1]!;
  }
  Object.assign(result, { done: true, W, H, plate, dist: DIST, ang: ANG, pitch: PITCH,
    provenance: { role: 'mesh', pack: 'oak-0', variant: 0, seed: 7, heightM: 6,
      genHash: pack.meta.genHash, packUrl: `${import.meta.env.BASE_URL}packs/oak-0.bin`,
      atlasUrl: `${import.meta.env.BASE_URL}packs/${pack.meta.atlas.url}` } });
}
main().catch((e) => Object.assign(result, { done: true, error: String((e as Error)?.stack || e).slice(0, 500) }));
