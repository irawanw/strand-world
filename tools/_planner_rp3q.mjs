/* TEMP planner tool (not committed): run the rp3 flight recorder for ad-hoc query arms.
 * Usage: node tools/_planner_rp3q.mjs name1='&real=1&rk=A,B' name2='...' */
import fs from 'node:fs';
import path from 'node:path';
process.env.STRAND_BENCH_MAX_S ??= '900';
const { createRemote } = await import('./lib/remote.mjs');
const { shipRunPull } = await import('./lib/shipRun.mjs');
const remote = createRemote({ timeout: 900000, label: 'planner rp3' });
remote.build(true);
for (const a of process.argv.slice(2)) {
  const i = a.indexOf('='); const arm = a.slice(0, i); const q = a.slice(i + 1);
  console.log(`== arm ${arm} ${q}`);
  const localDir = `/var/tmp/strand/rp3_keep/${arm}`;
  fs.rmSync(localDir, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(localDir), { recursive: true });
  shipRunPull(remote, { script: 'rp3_fly.mjs', args: ` --arm ${arm} --q '${q}' ${process.env.RP_EXTRA ?? ''}`, outRel: `rp3_${arm}`, localDir, dist: '' });
}
