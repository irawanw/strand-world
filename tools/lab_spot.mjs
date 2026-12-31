/* lab_spot.mjs - pick the flower-lab spot (docs/G10_FLOWERS.md).
 * Scans a grid around a world point on the REAL seed-7 field (DEM + material
 * fields, CPU only, no browser) and prints the flattest grass-covered points with
 * the forb rule's own density, so config/flowerLab.ts can name one spot instead of
 * hunting one. The field comes from tools/demField.mjs, the same loader the shipped
 * mesh agrees with. Height and slope come from heightAt - the number the mesh and
 * the plant seat use - NOT the splat query's heightM, which is the band rule's
 * warped frame and can sit 20 m above the real ground (that trap put the first lab
 * spot under the sea).
 * Run: node tools/lab_spot.mjs [cx,cz] [radiusM] [stepM]  (default -1861.5,-4315 300 2)
 * Output: the centre point, the best grass in the box, then up to 20 candidates
 * ranked by |slope|: x z y slope grass forb forest moisture distance. */
import { createServer } from 'vite';
import { loadField } from './demField.mjs';

const [cx0, cz0] = (process.argv[2] ?? '-1861.5,-4315').split(',').map(Number);
const radius = Number(process.argv[3] ?? 300);
const step = Number(process.argv[4] ?? 2);

const { field: height } = await loadField(7);
const s = await createServer({ server: { middlewareMode: true }, logLevel: 'silent' });
const FM = await s.ssrLoadModule('/src/world/materials/fields.ts');
const SM = await s.ssrLoadModule('/src/world/materials/splat.ts');
const MT = await s.ssrLoadModule('/src/config/materials.ts');
const FB = await s.ssrLoadModule('/src/world/scatter/forbs.ts');
await s.close();
const fields = new FM.MaterialFields(7, height);
const grassIdx = MT.MATERIALS_V1.findIndex((m) => m.id === 'grass_ground');
if (grassIdx < 0) throw new Error('grass_ground missing from MATERIALS_V1');

/** mesh ground slope in degrees from 1 m taps (the same step bakeForbCell seats on) */
const slopeDeg = (x, z) => {
  const gx = (height.heightAt(x + 1, z) - height.heightAt(x - 1, z)) / 2;
  const gz = (height.heightAt(x, z + 1) - height.heightAt(x, z - 1)) / 2;
  return (Math.atan(Math.hypot(gx, gz)) * 180) / Math.PI;
};

const probe = (x, z) => {
  const y = height.heightAt(x, z);
  const q = SM.queryAt(height, fields, x, z);
  const w = SM.splatWeights(q);
  const gw = w.find((l) => l.layer === grassIdx)?.weight ?? 0;
  return {
    x,
    z,
    y,
    s: slopeDeg(x, z),
    g: gw,
    fd: FB.forbDensityAt(q, w),
    f: q.forest,
    m: q.moisture,
    d: Math.hypot(x - cx0, z - cz0)
  };
};

const cands = [];
let best = { g: -1 };
for (let x = cx0 - radius; x <= cx0 + radius; x += step) {
  for (let z = cz0 - radius; z <= cz0 + radius; z += step) {
    const p = probe(x, z);
    if (p.y < 3) continue;
    if (p.g > best.g) best = p;
    if (p.s > 3 || p.g < 0.5) continue;
    cands.push(p);
  }
}
const c = probe(cx0, cz0);
console.log(
  `centre: y=${c.y.toFixed(2)} slope=${c.s.toFixed(2)} grass=${c.g.toFixed(2)} forb=${c.fd.toFixed(3)}`
);
console.log(
  `best grass in the box: ${best.g.toFixed(2)} at ${best.x},${best.z} y=${best.y.toFixed(1)} slope=${best.s.toFixed(2)}`
);
cands.sort((a, b) => a.s - b.s || b.g - a.g || a.d - b.d);
console.log(`${cands.length} candidates (slope <= 3, grass >= 0.5, y >= 3) within ${radius} m`);
for (const p of cands.slice(0, 20)) {
  console.log(
    `${p.x.toFixed(1)},${p.z.toFixed(1)} y=${p.y.toFixed(2)} slope=${p.s.toFixed(2)} grass=${p.g.toFixed(2)} forb=${p.fd.toFixed(3)} forest=${p.f.toFixed(2)} moist=${p.m.toFixed(2)} d=${p.d.toFixed(0)}m`
  );
}
