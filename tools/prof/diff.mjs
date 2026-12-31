/* tools/prof/diff.mjs - per-frame inclusive ms of every function, run B minus run A.
 * Usage: node tools/prof/diff.mjs A.cpuprofile framesA B.cpuprofile framesB
 *   frames = the "PROF frames N" line each fastshot --frameProf run printed.
 * Use: an A/B arm (e.g. ?oak=off vs on) - the top rows are what the arm costs per frame.
 * How to change safely: read-only; names come from names.mjs. */
import { loadProfile, nameOf } from './names.mjs';

function inclusivePerFrame(file, frames) {
  const { prof, byId, parent } = loadProfile(file);
  const tot = new Map();
  prof.samples.forEach((id, i) => {
    const dt = (prof.timeDeltas[i] ?? 0) / 1000;
    const seen = new Set();
    for (let p = id; p !== undefined; p = parent.get(p)) {
      const k = nameOf(byId.get(p).callFrame);
      if (seen.has(k)) continue;
      seen.add(k);
      tot.set(k, (tot.get(k) ?? 0) + dt);
    }
  });
  for (const [k, v] of tot) tot.set(k, v / frames);
  return tot;
}

const [a, fa, b, fb] = process.argv.slice(2);
const A = inclusivePerFrame(a, Number(fa));
const B = inclusivePerFrame(b, Number(fb));
const rows = [...new Set([...A.keys(), ...B.keys()])].map((k) => {
  const x = A.get(k) ?? 0, y = B.get(k) ?? 0;
  return [k, x, y, y - x];
});
rows.sort((p, q) => q[3] - p[3]);
console.log('  diff     A     B  (ms per frame)');
for (const [k, x, y, d] of rows.slice(0, 45))
  console.log(`${d.toFixed(2).padStart(6)} ${x.toFixed(2).padStart(5)} ${y.toFixed(2).padStart(5)}  ${k}`);
