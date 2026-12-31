/* cost_remote.mjs — local-side driver for the 3060 cost probe (bench/remote/
 * cost_probe.mjs). Flow: vite build -> rsync dist + harness -> ssh under the
 * golden flock -> parse the probe's last stdout line -> write
 * bench/<date>_<task>.json. The flock is the same lock the golden gate uses:
 * one Chrome at a time on the shared box (AGENTS.md 3060 rules); on failure
 * we kill OUR script, never Chrome.
 * Usage: node tools/cost_remote.mjs --task g8cost --poses 'user;walker'
 *        [--query '&gNear=1&gShade=1&gTone=2']
 *        [--arms 'tk=MOSS,gk=ALLFRAG'] [--stageMatrix '5,15,40,100'] [--stages 'TEX']
 *        [--repeats 3] [--capped] [--noBuild]
 * Invariants: poses/arms/query are single-quoted for the remote shell (a `;`
 * pose separator executed a second command once before; keep the quotes).
 * Output: the JSON file + a compact per-pose/per-system table on stdout. */
import path from 'node:path';
import { createRemote, flag, HOST, REMOTE, SSH, lockCmd } from './lib/remote.mjs';

const argv = process.argv.slice(2);
const arg = (n, d) => flag(argv, n, d);
const TASK = arg('--task', 'cost');
const remote = createRemote({ timeout: 3600000, label: 'cost probe' });
remote.build(argv.includes('--noBuild'));

const args =
  `--poses '${arg('--poses', 'user')}'` +
  (arg('--query', '') ? ` --query '${arg('--query', '')}'` : '') +
  (arg('--arms', '') ? ` --arms '${arg('--arms', '')}'` : '') +
  (arg('--stageMatrix', '') ? ` --stageMatrix '${arg('--stageMatrix', '')}'` : '') +
  (arg('--stages', '') ? ` --stages '${arg('--stages', '')}'` : '') +
  (arg('--combos', '') ? ` --combos '${arg('--combos', '')}' --comboBase` : '') +
  (arg('--comboPoses', '') ? ` --comboPoses '${arg('--comboPoses', '')}'` : '') +
  ` --settle ${arg('--settle', '150')} --window ${arg('--window', '100')}` +
  ` --repeats ${arg('--repeats', '3')}` +
  (argv.includes('--capped') ? ' --capped' : '') +
  (argv.includes('--noHide') ? ' --noHide' : '');

let json;
try {
  remote.ensureDirs(['dist']);
  remote.shipDist();
  remote.shipFiles('cost_probe.mjs');
  // The GPU lock (lib/remote.mjs) covers ships too, so no rsync can replace
  // dist/ while a probe is rendering - see docs/G8_PERF.md, 11-06.
  const out = remote.run('ssh', [...SSH, HOST,
    lockCmd(`cd ${REMOTE} && node ${REMOTE}/cost_probe.mjs ${args}`)]);
  json = JSON.parse(out.trim().split('\n').at(-1));
} catch (e) {
  remote.killScript('cost_probe.mjs');
  remote.offline(e);
}
remote.killScript('cost_probe.mjs');

const date = new Date().toISOString().slice(0, 10);
remote.writeJson(`bench/${date}_${TASK}.json`, json);

for (const [pose, p] of Object.entries(json.poses ?? {})) {
  const gn = p.info?.grassNear ?? {};
  console.log(`pose ${pose}: main ${p.base?.gpu} ms | calls ${p.info?.calls} tris ${p.info?.triangles}` +
    ` | grassNear enabled=${gn.enabled} visible=${gn.visible} (0-tri rows are honest when enabled=false)`);
  for (const [sys, h] of Object.entries(p.hideOne ?? {})) {
    console.log(`  hide ${sys.padEnd(10)} mean ${String(h.mean).padStart(6)} ms  noise ${h.noise}  deltas [${h.deltas}]`);
  }
  if (p.stage) {
    const flats = (json.meta?.stageFlats ?? []).slice().sort((a, b) => a - b);
    const band = flats.map((d, i) => (i === 0 ? p.stage.full - p.stage['flat' + d]
      : p.stage['flat' + flats[i - 1]] - p.stage['flat' + d])).concat(p.stage['flat' + flats.at(-1)]);
    const label = ['0-' + flats[0], ...flats.slice(1).map((d, i) => flats[i] + '-' + d), flats.at(-1) + '+'];
    console.log(`  stage full ${p.stage.full} | ` + flats.map((d) => `flat${d} ${p.stage['flat' + d]}`).join(' | '));
    console.log('  bands (ms): ' + label.map((l, i) => `${l} ${band[i].toFixed(2)}`).join(', '));
    const stageNames = [...new Set(Object.keys(p.stage).map((k) => k.split(':')[1]).filter(Boolean))];
    for (const s of stageNames)
      console.log(`  stage ${s.padEnd(7)} beyond ` + flats.map((d) => `${d}m ${p.stage['flat' + d + ':' + s]}`).join(', '));
  }
}
for (const [pose, v] of Object.entries(Array.isArray(json.arms)
  ? { '': { base: null, rows: json.arms } } : json.arms ?? {})) {
  console.log(`arm ${pose.slice(0, 12).padEnd(12)} base ${v.base} ms`);
  for (const a of v.rows ?? []) if (a.arm !== 'base') console.log(
    `  ${a.arm.padEnd(14)} ${a.gpu} ms (delta ${(a.gpu - v.base).toFixed(2)}, tris ${a.triangles})`);
}
if (json.armDrift !== undefined) console.log(`arm base re-measure drift: ${json.armDrift} ms`);
console.log('wrote', path.join('bench', `${date}_${TASK}.json`));
