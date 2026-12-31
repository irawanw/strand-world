/* bakeTreeBin.mjs - FW3: bake the built TreeData to public/trees/*.bin.
 * Purpose: a cold browser profile otherwise rebuilds the 12 m oak in a worker
 * (~6 s). The file is fetched before any worker build; IDB still wins if warm.
 * Inputs: the SAME buildData.ts the worker uses (bundled with rolldown). Outputs:
 * public/trees/sotm_<profileHash>_<seed>.bin + a one-line report of bytes and ms.
 * Invariants: encodeTreeData is byte-exact (unit test), so a baked file is the
 * same TreeData as a worker build. How to change safely: bump BUILD_VERSION for
 * any data-layout change, re-bake, and commit the new file (old one stays until
 * no URL needs it). */
import { rolldown } from 'rolldown';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const raw = {
  name: 'raw',
  load(id) {
    if (!id.endsWith('?raw')) return null;
    return `export default ${JSON.stringify(readFileSync(id.slice(0, -4), 'utf8'))};`;
  }
};
const bundle = await rolldown({
  input: path.join(ROOT, 'tools/treeBakeEntry.ts'),
  plugins: [raw],
  define: { 'import.meta.env.BASE_URL': '"/"' }
});
const { output } = await bundle.generate({ format: 'es' });
await bundle.close();
const tmp = path.join('/tmp', 'opencode', 'fw3_tree_bundle.mjs');
mkdirSync(path.dirname(tmp), { recursive: true });
writeFileSync(tmp, output[0].code);
const m = await import(`file://${tmp}?t=${Date.now()}`);

const seed = Number(process.env.SEED || 1);
const profile = m.defaultProfile();
profile.seed = seed; // profileFromQuery(?seed=N) writes the same field
if (process.env.HEIGHT) profile.heightM = Number(process.env.HEIGHT);
if (process.env.DENSITY) profile.leafDensity = Number(process.env.DENSITY); // the variant row's leafDensity
const hash = m.profileHash(profile);
const t0 = performance.now();
const data = m.buildTreeData(profile, seed);
const buf = m.encodeTreeData(data);
const out = path.join(ROOT, 'public', 'trees', m.treeFileName(hash, seed));
mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, Buffer.from(buf));
console.log(JSON.stringify({ out: path.relative(ROOT, out), hash, seed,
  bytes: buf.byteLength, leaves: data.leafCount, nodes: data.sc.count,
  buildAndBakeMs: Math.round(performance.now() - t0) }));
