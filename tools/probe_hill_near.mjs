/* probe_hill_near.mjs - throwaway: find the `hill_near` gate pose spot:
 * grass_ground hillside, slope 10-25 deg, eye 1.7 m, pitch -25 deg (3-5 m ahead
 * at frame centre). Scores a 100 m grid: grass_ground splat weight, slope in
 * the window, prefers points within 1.5 km of the veg_walk camera (the meadow
 * the user walks in). Prints the top candidates with ground height for the pose.
 * Run: node tools/probe_hill_near.mjs [seed] */
import fs from 'node:fs';
import { createServer } from 'vite';

const SEED = Number(process.argv[2] ?? 7);

const s = await createServer({ server: { middlewareMode: true }, logLevel: 'silent' });
const HM = await s.ssrLoadModule('/src/world/height/createField.ts');
const DM = await s.ssrLoadModule('/src/world/dem/demMap.ts');
const FM = await s.ssrLoadModule('/src/world/materials/fields.ts');
const SM = await s.ssrLoadModule('/src/world/materials/splat.ts');
const WV = await s.ssrLoadModule('/src/config/water.ts');
const MV = await s.ssrLoadModule('/src/config/materials.ts');
await s.close();

const file = fs.readFileSync('public/dem/isafjordur.bin');
const bytes = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
const height = HM.createHeightField(SEED, DM.decodeDem(bytes));
const fields = new FM.MaterialFields(SEED, height);
const seaLevelM = WV.WATER_V1.seaLevelM;
const names = MV.MATERIALS_V1.map((m) => m.id);
const gi = names.indexOf('grass_ground');

const H0 = { x: -2000, z: 5250 }; // veg_walk
const best = [];
for (let x = H0.x - 1500; x <= H0.x + 1500; x += 100) {
  for (let z = H0.z - 1500; z <= H0.z + 1500; z += 100) {
    const y = height.heightAt(x, z);
    if (y < seaLevelM + 5) continue;
    const q = SM.queryAt(height, fields, x, z);
    const w = SM.splatWeights(q);
    const grass = w.find((l) => l.layer === gi)?.weight ?? 0;
    if (grass < 0.6) continue;
    const e = 1;
    const sx = (height.heightAt(x + e, z) - height.heightAt(x - e, z)) / (2 * e);
    const sz = (height.heightAt(x, z + e) - height.heightAt(x, z - e)) / (2 * e);
    const slopeDeg = (Math.atan(Math.hypot(sx, sz)) * 180) / Math.PI;
    if (slopeDeg < 10 || slopeDeg > 25) continue;
    // yaw that looks DOWN the fall line (steepest descent), so the centre ray
    // runs 3-5 m along the hillside.
    const yaw = Math.atan2(-sx, sz);
    const d = Math.hypot(x - H0.x, z - H0.z);
    best.push({
      x, z, y: +y.toFixed(2), slopeDeg: +slopeDeg.toFixed(1),
      grass: +grass.toFixed(2), yaw: +yaw.toFixed(3), d: Math.round(d)
    });
  }
}
best.sort((a, b) => a.d - b.d);
for (const b of best.slice(0, 10)) console.log(JSON.stringify(b));
