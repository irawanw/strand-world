/* lod_probe.mjs - local driver for bench/remote/lod_probe.mjs: load the DEPLOYED URL on the
 * 3060 like a player, click, hold W for --secs, and let window.__LODPROBE (debug/lodProbe.ts,
 * debug/flowerProbe.ts) record every drawn-form change of the tracked instances.
 * Usage: node tools/lod_probe.mjs --url '<deployed url>' [--secs 12] [--per 12] [--minM 30]
 *        [--maxM 600] [--flowers 24] [--fMinM 2] [--fMaxM 40] [--fCone 0.8] [--mode walk|fly] [--shot <local.jpg>]
 *        [--pose x,z,yaw,pitch] (re-seat on the ground after boot, like pop_detect)
 *        [--stage <dir>] rsync <dir>/dist to the box FIRST (with --dist: A/B arms alternate
 *         the served dist; the GPU lock covers the transfer, same as a run)
 * Output: SUMMARY line (per kind: raw max = the gate number, visible max/median = the
 *   gpuKeep>0.02 rule, metres flown, fps, changes per 100 m) then the raw JSON line.
 * Invariants: the URL is quoted for the remote shell; only our script is killed on failure,
 *   never Chrome (the box is shared). */
import { createRemote, flag } from './lib/remote.mjs';

const argv = process.argv.slice(2);
const arg = (n, d) => flag(argv, n, d);
const URL_ = arg('--url', 'https://strand.example.com/preview/?seed=7&pose=c1&bench=1&debug=1');
const remote = createRemote({ timeout: 360000, label: 'lod probe' });

/** Per-kind roll-up: `rawMax` is today's gate number (every logged flip), `visMax`/
 * `visMed` apply the visibility rule (gpuKeep > 0.02 before or after the flip). */
const summary = (d) => {
  const byKind = new Map();
  for (const r of d.report ?? []) {
    const k = byKind.get(r.kind) ?? { n: 0, rawMax: 0, visMax: 0, rawSum: 0, visSum: 0, vis: [], formJumps: 0, jumpMax: 0 };
    const raw = r.rawChanges ?? r.changes.length;
    const vis = r.visibleChanges ?? 0;
    k.n++; k.rawMax = Math.max(k.rawMax, raw); k.visMax = Math.max(k.visMax, vis);
    k.rawSum += raw; k.visSum += vis; k.vis.push(vis);
    k.formJumps += r.formJumps ?? 0; k.jumpMax = Math.max(k.jumpMax, r.maxJump ?? 0);
    byKind.set(r.kind, k);
  }
  const med = (a) => {
    const s = [...a].sort((x, y) => x - y);
    const h = s.length >> 1;
    return s.length % 2 ? s[h] : +((s[h - 1] + s[h]) / 2).toFixed(2);
  };
  const metres = d.stats?.metresFlown ?? 0;
  const per100 = (n) => (metres > 0 ? +(n / (metres / 100)).toFixed(1) : null);
  const kinds = {};
  let rawTot = 0, visTot = 0;
  for (const [kind, k] of byKind) {
    rawTot += k.rawSum; visTot += k.visSum;
    kinds[kind] = {
      n: k.n, rawMax: k.rawMax, visMax: k.visMax, visMed: med(k.vis),
      formJumps: k.formJumps, jumpMax: +k.jumpMax.toFixed(3)
    };
  }
  return { kinds, metresFlown: metres, fps: d.fps ?? null, rawPer100m: per100(rawTot), visPer100m: per100(visTot) };
};

try {
  if (arg('--stage', '')) remote.shipDistFrom(arg('--stage', ''));
  remote.shipHarness();
  remote.shipChromeFlags();
  remote.shipScript('lod_probe.mjs');
  const out = remote.runScript('lod_probe.mjs', ` ${arg('--secs', '12')} '${URL_}'`, {
    cwd: true,
    // --dist: `--url` is a PATH and the box serves its staged dist (see the remote header).
    env: `${argv.includes('--dist') ? 'SERVE_DIST=1 ' : ''}PER=${arg('--per', '12')} MINM=${arg('--minM', '30')} MAXM=${arg('--maxM', '600')} ` +
      `FLOWERS=${arg('--flowers', '0')} FMINM=${arg('--fMinM', '2')} FMAXM=${arg('--fMaxM', '40')} ` +
      `FCONE=${arg('--fCone', '0.8')} WALK=${arg('--walk', '0')} MODE=${arg('--mode', '')}` +
      (arg('--shot', '') ? ' SHOT=lod_probe_end.jpg' : '') +
      (arg('--shotStart', '') ? ' STARTSHOT=lod_probe_start.jpg' : '') +
      (arg('--pose', '') ? ` SETPOSE=${arg('--pose', '')} SETTLEMS=${arg('--settleMs', '6000')}` : '')
  });
  let data = null;
  try { data = JSON.parse(out.trim().split('\n').at(-1)); } catch { /* older page, raw passthrough */ }
  if (data) console.log(`SUMMARY ${JSON.stringify(summary(data))}`);
  console.log(out.trim());
  if (arg('--shot', '')) remote.pull('lod_probe_end.jpg', arg('--shot', ''));
  if (arg('--shotStart', '')) remote.pull('lod_probe_start.jpg', arg('--shotStart', ''));
} catch (e) {
  remote.killScript('lod_probe.mjs');
  remote.offline(e);
}
remote.killScript('lod_probe.mjs');
