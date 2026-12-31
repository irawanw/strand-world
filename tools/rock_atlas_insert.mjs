/* rock_atlas_insert.mjs <geo.json> <map dir> <rock name>: step 3 of tools/bake_rock_atlas.sh.
 * Swaps one rock's geometry in public/models/rocks/rocks_lod{0,1}.glb for the rebaked one, copies
 * its three maps beside them and points its manifest row at them. Every other rock is untouched. */
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
const [, , geoFile, maps, name] = process.argv, DIR = 'public/models/rocks';
const geo = JSON.parse(fs.readFileSync(geoFile, 'utf8')), io = new NodeIO();
const manifest = JSON.parse(fs.readFileSync(path.join(DIR, 'manifest.json'), 'utf8'));
const row = manifest.models.find((m) => m.name === name);
if (!row) throw new Error(`${name} is not in the manifest`);
for (const lod of [0, 1]) {
  const file = path.join(DIR, `rocks_lod${lod}.glb`), doc = await io.read(file);
  const prim = doc.getRoot().listNodes().find((n) => n.getName() === name).getMesh().listPrimitives()[0];
  const g = geo[lod], set = (sem, arr) => prim.getAttribute(sem).setArray(Float32Array.from(arr)).setNormalized(false);
  set('POSITION', g.p); set('NORMAL', g.n); set('TEXCOORD_0', g.t);
  prim.getIndices().setArray(Uint16Array.from(g.i));
  await io.write(file, doc);
  row[`tris${lod}`] = g.i.length / 3;
}
for (const [key, m] of [['albedo', 'diff'], ['normal', 'nor_gl'], ['arm', 'arm']]) {
  row[key] = `${name}_${m}.webp`;
  fs.copyFileSync(path.join(maps, row[key]), path.join(DIR, row[key]));
}
fs.writeFileSync(path.join(DIR, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(row);
