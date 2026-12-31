/* tools/prof/callers.mjs - who pays for a hot leaf (e.g. '^writeBuffer'), from a frame.cpuprofile.
 * Usage: node tools/prof/callers.mjs shots/fast/<run>/frame.cpuprofile '<leaf regex>'
 * Output: the leaf's ms grouped by the nearest two src/ frames above it.
 * How to change safely: read-only; names come from names.mjs. */
import { loadProfile, nameOf } from './names.mjs';

const [file, rx] = process.argv.slice(2);
const { prof, byId, parent } = loadProfile(file);
const re = new RegExp(rx);
const agg = new Map();
let tot = 0;
prof.samples.forEach((id, i) => {
  if (!re.test(nameOf(byId.get(id).callFrame))) return;
  const dt = (prof.timeDeltas[i] ?? 0) / 1000;
  tot += dt;
  const chain = [];
  for (let p = id; p !== undefined; p = parent.get(p)) chain.push(nameOf(byId.get(p).callFrame));
  const app = chain.filter((c) => c.includes('src/')).slice(0, 2).join(' <- ') || '(no app frame)';
  agg.set(app, (agg.get(app) ?? 0) + dt);
});
console.log(`total ${tot.toFixed(0)} ms`);
for (const [k, v] of [...agg.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25))
  console.log(`${v.toFixed(0).padStart(6)}  ${k}`);
