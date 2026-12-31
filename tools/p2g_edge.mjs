/* p2g_edge.mjs - local driver for the P2g step 2A far-edge probe
 * (bench/remote/p2g_edge.mjs on the 3060, planner brief 05:40 cam 1).
 * Flow: build (or --noBuild) -> clear remote out -> rsync dist + probe ->
 * ssh under the golden flock -> pull ONLY the small artifacts: edge json,
 * rows json, the contact sheet jpg (RP1 RULE: raw frames stay on the box).
 * Usage: node tools/p2g_edge.mjs [--noBuild] [--secs 3] [--crop x,y,w,h]
 *        [--sheetFrom N] [--cam ...]
 * Output: /var/tmp/strand/p2g_edge_local/. Exit 2 = 3060 offline. */
import fs from 'node:fs';
import path from 'node:path';

process.env.STRAND_BENCH_MAX_S ??= '600';
const { createRemote, flag } = await import('./lib/remote.mjs');
const { shipRunPull } = await import('./lib/shipRun.mjs');

const argv = process.argv.slice(2);
const arg = (n, d) => flag(argv, n, d);
const OUTD = 'p2g_edge_B';
const localDir = '/var/tmp/strand/p2g_edge_local'; // RP1: no copies under bench/

const remote = createRemote({ timeout: 900000, label: 'p2g edge' });
remote.build(argv.includes('--noBuild'));

const args =
  ` --secs ${arg('--secs', '3')} --sheetFrom ${arg('--sheetFrom', '24')}` +
  (arg('--crop', '') ? ` --crop ${arg('--crop', '')}` : '') +
  (arg('--cam', '') ? ` --cam '${arg('--cam', '')}'` : '');

fs.rmSync(localDir, { recursive: true, force: true });
fs.mkdirSync(path.dirname(localDir), { recursive: true });
shipRunPull(remote, {
  script: 'p2g_edge.mjs', args, outRel: OUTD, localDir, dist: arg('--dist', '')
});
