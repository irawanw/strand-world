/* dbg_splat.mjs (throwaway) - CPU twin of the ?dbg=1/3 debug views.
 * Prints the rule inputs and the winning splat layers at world XZ points, so a
 * false-colour shot can be cross-checked against world/materials/splat.ts.
 * Run: node tools/dbg_splat.mjs x,z [x,z ...]   (seed 7, real DEM field) */
import fs from 'node:fs';
import { createServer } from 'vite';

const s = await createServer({ server: { middlewareMode: true }, logLevel: 'silent' });
const HM = await s.ssrLoadModule('/src/world/height/createField.ts');
const DM = await s.ssrLoadModule('/src/world/dem/demMap.ts');
const FM = await s.ssrLoadModule('/src/world/materials/fields.ts');
const SM = await s.ssrLoadModule('/src/world/materials/splat.ts');
const MT = await s.ssrLoadModule('/src/config/materials.ts');
await s.close();

const file = fs.readFileSync('public/dem/isafjordur.bin');
const bytes = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
const map = DM.decodeDem(bytes);
const height = HM.createHeightField(7, map);
const fields = new FM.MaterialFields(7, height);
const ids = MT.MATERIALS_V1.map((m) => m.id);

for (const arg of process.argv.slice(2)) {
  const [x, z] = arg.split(',').map(Number);
  const q = SM.queryAt(height, fields, x, z);
  const top = SM.splatWeights(q)
    .map((l) => `${ids[l.layer]}=${l.weight.toFixed(2)}`)
    .join(' ');
  console.log(
    `${x},${z} y=${q.heightM.toFixed(1)} slope=${q.slopeDeg.toFixed(1)} ` +
      `curv=${q.curvature.toFixed(2)} moist=${q.moisture.toFixed(2)} forest=${q.forest.toFixed(2)}` +
      ` | ${top}`
  );
}
