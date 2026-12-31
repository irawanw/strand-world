/* probe_grass_cull.mjs (PV-b, throwaway) - why does the CPU patch cull reject
 * everything at a still pose? Rebuilds the eye patch and its ring on the real
 * field (seed 7 + Iceland DEM), builds the same camera the shot harness sets for
 * pose veg_walk, and prints what `rebuild` sees: candidate count, each patch's
 * Y span, and the frustum test per patch. No browser, no GPU.
 * Run: node tools/probe_grass_cull.mjs */
import fs from 'node:fs';
import { createServer } from 'vite';
import * as THREE from 'three';

const s = await createServer({ middlewareMode: true, server: { host: false } });
const ssr = (p) => s.ssrLoadModule(p);
const HM = await ssr('/src/world/height/createField.ts');
const DM = await ssr('/src/world/dem/demMap.ts');
const FM = await ssr('/src/world/materials/fields.ts');
const GM = await ssr('/src/world/scatter/grass.ts');
const GV = await ssr('/src/config/grass.ts');
const MV = await ssr('/src/config/materials.ts');
const WV = await ssr('/src/config/water.ts');
await s.close();

const cfg = GV.GRASS_V1;
const file = fs.readFileSync('public/dem/isafjordur.bin');
const height = HM.createHeightField(7, DM.decodeDem(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength)));
const probe = { height, fields: new FM.MaterialFields(7, height), seaLevelM: WV.WATER_V1.seaLevelM };
const means = new Float32Array(MV.MATERIALS_V1.length * 3).fill(0.3);

// pose veg_walk, exactly as App.applyPose sets it
const cam = new THREE.PerspectiveCamera(70, 1280 / 720, 0.3, 20000);
cam.rotation.order = 'YXZ'; // App.ts sets this before any pose is applied
cam.position.set(-2000, 769.7, 5250);
cam.rotation.set(-0.26, 3.14, 0);
cam.updateMatrixWorld();
cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
const pm = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
const frustum = new THREE.Frustum().setFromProjectionMatrix(pm);
const box = new THREE.Box3();
const fwd = new THREE.Vector3();
cam.getWorldDirection(fwd);
console.log('eye', cam.position.toArray().map((v) => v.toFixed(1)).join(','), 'fwd', fwd.toArray().map((v) => v.toFixed(2)).join(','));

const pm2 = cfg.patchM;
const cx0 = Math.floor(cam.position.x / pm2);
const cz0 = Math.floor(cam.position.z / pm2);
const far = Math.max(cfg.grass.farM, cfg.moss.farM);
let inside = 0;
let tested = 0;
for (let ix = cx0 - 8; ix <= cx0 + 8; ix++) {
  for (let iz = cz0 - 8; iz <= cz0 + 8; iz++) {
    const px = (ix + 0.5) * pm2;
    const pz = (iz + 0.5) * pm2;
    const d = Math.hypot(px - cam.position.x, pz - cam.position.z);
    if (d > far) continue;
    const p = GM.buildPatch(probe, ix, iz, means, cfg);
    const minY = p.minY;
    const maxY = p.maxY + cfg.grass.heightMaxM;
    box.min.set(ix * pm2, minY, iz * pm2);
    box.max.set(ix * pm2 + pm2, maxY, iz * pm2 + pm2);
    const hit = frustum.intersectsBox(box);
    tested++;
    if (hit) inside++;
    if (tested <= 12) {
      console.log(
        `patch ${ix},${iz} d ${d.toFixed(0)} baseY ${p.baseY.toFixed(2)} ` +
          `relY [${p.minY.toFixed(2)}, ${p.maxY.toFixed(2)}] absY [${minY.toFixed(2)}, ${maxY.toFixed(2)}] ` +
          `keys ${Object.keys(p).join('/')} ${hit ? 'IN' : 'out'}`
      );
    }
  }
}
console.log(`${tested} candidates within ${far} m, ${inside} inside the frustum`);
