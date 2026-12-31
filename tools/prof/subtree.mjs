/* tools/prof/subtree.mjs - top-down call tree under a function, from a fastshot frame.cpuprofile.
 * Usage: node tools/prof/subtree.mjs shots/fast/<run>/frame.cpuprofile '<fn regex>' [depth=4]
 * Output: inclusive ms (>= 15) per resolved function, indented by depth; same-name paths merged.
 * How to change safely: read-only; names come from names.mjs (dist/ must be the build that ran). */
import { loadProfile, nameOf } from './names.mjs';

const [file, rx, depthS = '4'] = process.argv.slice(2);
const { prof, byId, self } = loadProfile(file);
const incl = (n) => (self.get(n.id) ?? 0) + (n.children ?? []).reduce((a, c) => a + incl(byId.get(c)), 0);
const re = new RegExp(rx);
const agg = new Map();
const walk = (n, d, key) => {
  const k = key + ' > ' + nameOf(n.callFrame);
  const v = agg.get(k) ?? { t: 0, d };
  v.t += incl(n);
  agg.set(k, v);
  if (d < Number(depthS)) for (const c of n.children ?? []) walk(byId.get(c), d + 1, k);
};
for (const r of prof.nodes.filter((n) => re.test(nameOf(n.callFrame)))) walk(r, 0, '');
for (const [k, v] of [...agg.entries()].filter(([, x]) => x.t >= 15).sort((a, b) => (a[0] < b[0] ? -1 : 1)))
  console.log(`${v.t.toFixed(0).padStart(6)} ${'  '.repeat(v.d)}${k.split(' > ').at(-1)}`);
