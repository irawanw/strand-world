/* p2g_flicker.mjs - local driver for the P2g per-frame flash table
 * (bench/remote/p2g_flicker.mjs on the 3060, docs/arch/P2G_BRIEF.md UPDATE 23:05).
 * Flow: build (or --noBuild / --dist <dir>) -> clear remote out -> rsync dist +
 * probe -> ssh under the golden flock -> print the per-frame tables -> pull only
 * the small artifacts (rows JSON, strip PNG, plate PNG; RP1 RULE: raw frames
 * stay on the box).
 * Usage: node tools/p2g_flicker.mjs --boot live [--label L] [--noBuild]
 *        [--dist DIR] [--plateOnly] [--far x,y,w,h] [--near x,y,w,h] [--cam ...]
 * The run is capped by STRAND_BENCH_MAX_S (this tool sets 600: the brief names
 * this multi-arm probe; one boot + up to 6 arms is minutes, not a bench sweep).
 * Output: bench/p2g/<label>_<boot>/. Exit 2 = 3060 offline. Chrome is never
 * killed here; only our own remote script is, and the flock serialises the GPU. */
import fs from 'node:fs';
import path from 'node:path';

process.env.STRAND_BENCH_MAX_S ??= '600';
const { createRemote, flag } = await import('./lib/remote.mjs');
const { shipAndRun } = await import('./lib/shipRun.mjs');

const argv = process.argv.slice(2);
const arg = (n, d) => flag(argv, n, d);
const LABEL = arg('--label', 'p2g');
const BOOT = arg('--boot', 'live');
const OUTD = `shots/p2g/${LABEL}_${BOOT}`;
const localDir = path.join(process.cwd(), 'bench', 'p2g', `${LABEL}_${BOOT}`);

const remote = createRemote({ timeout: 900000, label: 'p2g flicker' });
remote.build(argv.includes('--noBuild'));

const args =
  ` --label ${LABEL} --boot ${BOOT}` +
  ` --far ${arg('--far', '430,220,420,300')} --near ${arg('--near', '300,520,300,220')}` +
  (arg('--arms', '') ? ` --arms '${arg('--arms', '')}'` : '') +
  (arg('--cam', '') ? ` --cam '${arg('--cam', '')}'` : '') +
  (argv.includes('--plateOnly') ? ' --plateOnly' : '');

let out = '';
try {
  out = shipAndRun(remote, {
    script: 'p2g_flicker.mjs', args, outRel: OUTD, dist: arg('--dist', '')
  });
} catch (e) {
  remote.killScript('p2g_flicker.mjs');
  remote.offline(e);
}
remote.killScript('p2g_flicker.mjs');

fs.rmSync(localDir, { recursive: true, force: true });
fs.mkdirSync(path.dirname(localDir), { recursive: true });
remote.pull(OUTD, localDir);

for (const line of out.trim().split('\n').slice(0, -1)) console.log(line);
const json = JSON.parse(out.trim().split('\n').at(-1));
if (!argv.includes('--plateOnly')) {
  console.log('arm            frames rebuilds grows farMed farMax nearMed nearMax flash');
  for (const a of json.arms ?? []) {
    console.log(
      `${a.arm.padEnd(14)} ${String(a.frames).padStart(6)} ${String(a.rebuilds).padStart(8)} ` +
        `${String(a.grows).padStart(5)} ${String(a.farMed).padStart(6)} ${String(a.farMax).padStart(6)} ` +
        `${String(a.nearMed).padStart(7)} ${String(a.nearMax).padStart(7)} ${String(a.flashFrames).padStart(5)}`
    );
  }
  if (json.verdict) console.log('verdict:', json.verdict);
}
console.log('artifacts ->', localDir);
